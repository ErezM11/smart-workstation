#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <tlhelp32.h>
#include <dwmapi.h>
#include <physicalmonitorenumerationapi.h>
#include <highlevelmonitorconfigurationapi.h>
#include <mmdeviceapi.h>
#include <endpointvolume.h>
#include <wrl/client.h>
#include <algorithm>
#include <cmath>
#include <iostream>
#include <stdexcept>
#include <string>
#include <unordered_set>
#include <vector>

using Microsoft::WRL::ComPtr;

using std::runtime_error;
struct UnsupportedAction : runtime_error { using runtime_error::runtime_error; };

void require(bool success, const char* message) {
    if (!success) throw std::runtime_error(message);
}

int percentage(const wchar_t* argument) {
    size_t consumed = 0;
    const int value = std::stoi(argument, &consumed);
    require(consumed == wcslen(argument) && value >= 0 && value <= 100, "Expected a setting between 0 and 100.");
    return value;
}

bool samePath(const std::wstring& left, const std::wstring& right) {
    return CompareStringOrdinal(left.c_str(), -1, right.c_str(), -1, TRUE) == CSTR_EQUAL;
}

bool inSession(DWORD pid, DWORD session) {
    DWORD processSession = 0;
    return ProcessIdToSessionId(pid, &processSession) && processSession == session;
}

DWORD currentSession() {
    DWORD session = 0;
    require(ProcessIdToSessionId(GetCurrentProcessId(), &session), "Windows could not identify this desktop session.");
    return session;
}

std::wstring processPath(DWORD id) {
    HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, id);
    if (!process) return {};
    std::wstring path(32768, L'\0');
    DWORD length = static_cast<DWORD>(path.size());
    const bool found = QueryFullProcessImageNameW(process, 0, path.data(), &length) != FALSE;
    CloseHandle(process);
    path.resize(found ? length : 0);
    return path;
}

struct AppWindows {
    std::unordered_set<DWORD> processes;
    std::vector<HWND> handles;
    bool inaccessible = false;
};

BOOL CALLBACK collectWindow(HWND window, LPARAM data) {
    auto& result = *reinterpret_cast<AppWindows*>(data);
    DWORD pid = 0;
    GetWindowThreadProcessId(window, &pid);
    if (!result.processes.count(pid) || !IsWindowVisible(window) || GetWindow(window, GW_OWNER)
        || (GetWindowLongPtrW(window, GWL_EXSTYLE) & (WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE))) return TRUE;
    DWORD cloaked = 0;
    if (SUCCEEDED(DwmGetWindowAttribute(window, DWMWA_CLOAKED, &cloaked, sizeof(cloaked))) && cloaked) return TRUE;
    result.handles.push_back(window);
    return TRUE;
}

AppWindows inspect(const std::wstring& executable) {
    AppWindows result;
    const DWORD session = currentSession();
    HANDLE snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    require(snapshot != INVALID_HANDLE_VALUE, "Windows could not enumerate running applications.");
    PROCESSENTRY32W process{ sizeof(process) };
    const auto filename = executable.substr(executable.find_last_of(L'\\') + 1);
    if (Process32FirstW(snapshot, &process)) {
        do {
            if (!samePath(process.szExeFile, filename) || !inSession(process.th32ProcessID, session)) continue;
            const auto runningPath = processPath(process.th32ProcessID);
            if (runningPath.empty()) result.inaccessible = true;
            else if (samePath(runningPath, executable)) result.processes.insert(process.th32ProcessID);
        } while (Process32NextW(snapshot, &process));
    }
    CloseHandle(snapshot);
    EnumWindows(collectWindow, reinterpret_cast<LPARAM>(&result));
    return result;
}

struct Display {
    HMONITOR monitor;
    MONITORINFOEXW info;
};

std::wstring monitorId(const wchar_t* display) {
    std::wstring id;
    for (DWORD index = 0; ; ++index) {
        DISPLAY_DEVICEW device{};
        device.cb = sizeof(device);
        if (!EnumDisplayDevicesW(display, index, &device, EDD_GET_DEVICE_INTERFACE_NAME)) break;
        if (!(device.StateFlags & DISPLAY_DEVICE_ACTIVE) || !device.DeviceID[0]) continue;
        if (!id.empty()) return {}; // One desktop source may drive several cloned monitors.
        id = std::wstring(L"monitor:") + device.DeviceID;
    }
    return id;
}

BOOL CALLBACK collectDisplay(HMONITOR monitor, HDC, LPRECT, LPARAM data) {
    Display display{ monitor, {} };
    display.info.cbSize = sizeof(display.info);
    if (GetMonitorInfoW(monitor, &display.info)) reinterpret_cast<std::vector<Display>*>(data)->push_back(display);
    return TRUE;
}

std::vector<Display> displays() {
    std::vector<Display> list;
    require(EnumDisplayMonitors(nullptr, nullptr, collectDisplay, reinterpret_cast<LPARAM>(&list)) != FALSE,
        "Windows could not enumerate connected displays.");
    return list;
}

Display findDisplay(const std::wstring& id) {
    if (id.rfind(L"\\\\.\\DISPLAY", 0) == 0) {
        throw std::runtime_error("Reselect the saved display in workspace settings to use its stable monitor ID.");
    }
    for (const auto& entry : displays()) {
        if ((id == L"primary" && (entry.info.dwFlags & MONITORINFOF_PRIMARY))
            || (!id.empty() && id != L"primary" && samePath(id, monitorId(entry.info.szDevice)))) return entry;
    }
    throw std::runtime_error("The selected display is not connected. Update the workspace display selection.");
}

RECT layoutRect(RECT rect, const std::wstring& layout) {
    const LONG halfX = rect.left + (rect.right - rect.left) / 2;
    const LONG halfY = rect.top + (rect.bottom - rect.top) / 2;
    if (layout == L"fill") return rect;
    if (layout == L"left" || layout == L"top-left" || layout == L"bottom-left") rect.right = halfX;
    else if (layout == L"right" || layout == L"top-right" || layout == L"bottom-right") rect.left = halfX;
    else throw std::runtime_error("Unknown window position.");
    if (layout == L"top-left" || layout == L"top-right") rect.bottom = halfY;
    if (layout == L"bottom-left" || layout == L"bottom-right") rect.top = halfY;
    return rect;
}

RECT visibleBounds(HWND window, const RECT& frame) {
    RECT visible{};
    if (SUCCEEDED(DwmGetWindowAttribute(window, DWMWA_EXTENDED_FRAME_BOUNDS, &visible, sizeof(visible)))
        && visible.right > visible.left && visible.bottom > visible.top) return visible;
    return frame;
}

bool moveWindow(HWND window, const RECT& target) {
    RECT frame{};
    if (!GetWindowRect(window, &frame)) return false;
    const RECT visible = visibleBounds(window, frame);
    const RECT adjusted{ target.left + frame.left - visible.left, target.top + frame.top - visible.top,
        target.right + frame.right - visible.right, target.bottom + frame.bottom - visible.bottom };
    const UINT flags = SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_ASYNCWINDOWPOS;
    return SetWindowPos(window, nullptr, adjusted.left, adjusted.top, adjusted.right - adjusted.left,
        adjusted.bottom - adjusted.top, flags) != FALSE;
}

HWND ownedWindow(const std::wstring& executable, const wchar_t* id) {
    size_t consumed = 0;
    const auto window = reinterpret_cast<HWND>(static_cast<UINT_PTR>(std::stoull(id, &consumed)));
    DWORD pid = 0;
    GetWindowThreadProcessId(window, &pid);
    require(consumed == wcslen(id) && pid != 0 && inSession(pid, currentSession()) && IsWindowVisible(window)
        && samePath(processPath(pid), executable), "The application window is no longer available.");
    return window;
}

void restoreWindow(HWND window, bool restoreMaximized) {
    const auto needsRestore = [window, restoreMaximized] { return IsIconic(window) || (restoreMaximized && IsZoomed(window)); };
    if (!needsRestore()) return;
    ShowWindowAsync(window, SW_RESTORE);
    for (int check = 0; check < 10 && needsRestore(); ++check) Sleep(50);
    require(!needsRestore(), "Windows could not restore the application window.");
}

void activate(const std::wstring& executable, const wchar_t* id) {
    const HWND window = ownedWindow(executable, id);
    restoreWindow(window, false);
    std::cout << ((GetForegroundWindow() == window || SetForegroundWindow(window)) ? "foreground" : "visible");
}

void place(const std::wstring& executable, const wchar_t* id, const wchar_t* display, const wchar_t* layout) {
    const HWND window = ownedWindow(executable, id);
    const RECT target = layoutRect(findDisplay(display).info.rcWork, layout);
    restoreWindow(window, true);
    require(moveWindow(window, target),
        "Windows rejected the move. Check the application's permissions or window mode.");
    // A cross-DPI move can be followed by a resize requested by the application.
    // Allow that resize to settle and retry the requested rectangle once.
    RECT current{};
    for (int check = 0; check < 12; ++check) {
        Sleep(60);
        RECT frame{};
        if (GetWindowRect(window, &frame)) {
            current = visibleBounds(window, frame);
            if (std::abs(current.left - target.left) <= 2 && std::abs(current.top - target.top) <= 2
                && std::abs(current.right - target.right) <= 2 && std::abs(current.bottom - target.bottom) <= 2) return;
        }
        if (check == 5) moveWindow(window, target);
    }
    throw runtime_error("The window did not reach the requested bounds (requested " + std::to_string(target.right - target.left) + " x "
        + std::to_string(target.bottom - target.top) + "; observed " + std::to_string(current.right - current.left) + " x "
        + std::to_string(current.bottom - current.top) + "). The app may constrain its window.");
}

struct ComApartment {
    ComApartment() { require(SUCCEEDED(CoInitializeEx(nullptr, COINIT_MULTITHREADED)), "Windows audio could not initialize."); }
    ~ComApartment() { CoUninitialize(); }
};

void volume(const wchar_t* argument) {
    ComApartment com;
    ComPtr<IMMDeviceEnumerator> enumerator;
    require(SUCCEEDED(CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&enumerator))),
        "Windows could not open Core Audio.");
    ComPtr<IMMDevice> device;
    const auto output = enumerator->GetDefaultAudioEndpoint(eRender, eMultimedia, &device);
    if (output == HRESULT_FROM_WIN32(ERROR_NOT_FOUND)) throw UnsupportedAction("No default audio output is available.");
    require(SUCCEEDED(output), "Windows could not get the default audio output.");
    ComPtr<IAudioEndpointVolume> endpoint;
    const auto control = device->Activate(__uuidof(IAudioEndpointVolume), CLSCTX_INPROC_SERVER, nullptr, &endpoint);
    if (control == E_NOINTERFACE) throw UnsupportedAction("The audio output does not expose volume control.");
    require(SUCCEEDED(control), "Windows could not activate volume control for this audio output.");
    if (!argument) {
        float value = 0;
        require(SUCCEEDED(endpoint->GetMasterVolumeLevelScalar(&value)), "Windows could not read the default output volume.");
        std::cout << value;
        return;
    }
    const float value = wcsncmp(argument, L"scalar:", 7) == 0 ? std::stof(argument + 7) : percentage(argument) / 100.0f;
    require(value >= 0 && value <= 1, "Invalid audio level.");
    require(SUCCEEDED(endpoint->SetMasterVolumeLevelScalar(value, nullptr)), "Windows could not set the default output volume.");
}

bool brightness(const wchar_t* display, const wchar_t* argument) {
    const int level = argument ? percentage(argument) : 0;
    const auto monitor = findDisplay(display).monitor;
    DWORD count = 0;
    if (!GetNumberOfPhysicalMonitorsFromHMONITOR(monitor, &count) || count == 0) return false;
    std::vector<PHYSICAL_MONITOR> physical(count);
    if (!GetPhysicalMonitorsFromHMONITOR(monitor, count, physical.data())) return false;
    DWORD supported = 0, changed = 0;
    for (const auto& panel : physical) {
        DWORD caps = 0, temperature = 0, minimum = 0, current = 0, maximum = 0;
        if (!GetMonitorCapabilities(panel.hPhysicalMonitor, &caps, &temperature) || !(caps & MC_CAPS_BRIGHTNESS)
            || !GetMonitorBrightness(panel.hPhysicalMonitor, &minimum, &current, &maximum) || maximum <= minimum) continue;
        ++supported;
        if (!argument) {
            std::cout << (current - static_cast<double>(minimum)) * 100 / (maximum - minimum) << '\n';
            continue;
        }
        const auto target = minimum + static_cast<DWORD>(std::round((maximum - minimum) * level / 100.0));
        if (current == target || SetMonitorBrightness(panel.hPhysicalMonitor, target)) ++changed;
    }
    DestroyPhysicalMonitors(count, physical.data());
    if (!supported) return false;
    if (argument) require(changed == count, "Brightness was not applied to every physical panel connected to this display.");
    return true;
}

int wmain(int argc, wchar_t** argv) {
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    try {
        const std::wstring command = argc > 1 ? argv[1] : L"";
        if (command == L"displays" && argc == 2) {
            for (const auto& entry : displays()) {
                const auto& info = entry.info;
                std::wcout << info.szDevice << L'\t' << (info.dwFlags & MONITORINFOF_PRIMARY) << L'\t'
                    << info.rcMonitor.right - info.rcMonitor.left << L'\t' << info.rcMonitor.bottom - info.rcMonitor.top
                    << L'\t' << monitorId(info.szDevice) << L'\n';
            }
        } else if (command == L"check-drive" && argc == 3) {
            const std::wstring path = argv[2];
            require(path.size() >= 3 && path[1] == L':' &&
                GetDriveTypeW((path.substr(0, 2) + L"\\").c_str()) == DRIVE_FIXED,
                "Choose a path on a fixed local drive.");
        } else if (command == L"inspect" && argc == 3) {
            const auto result = inspect(argv[2]);
            std::cout << (!result.processes.empty() ? 1 : result.inaccessible ? 2 : 0) << '\n';
            for (HWND window : result.handles) std::cout << reinterpret_cast<UINT_PTR>(window) << '\n';
        } else if (command == L"activate" && argc == 4) activate(argv[2], argv[3]);
        else if (command == L"place" && argc == 6) place(argv[2], argv[3], argv[4], argv[5]);
        else if (command == L"volume" && argc == 3) volume(argv[2]);
        else if (command == L"read-volume" && argc == 2) volume(nullptr);
        else if ((command == L"brightness" && argc == 4) || (command == L"read-brightness" && argc == 3)) {
            if (!brightness(argv[2], argc == 4 ? argv[3] : nullptr)) {
                std::cerr << "This display did not expose DDC/CI brightness control. Check its settings and connection.";
                return 2;
            }
        } else throw std::runtime_error("Unknown Windows automation command.");
        return 0;
    } catch (const UnsupportedAction& error) {
        std::cerr << error.what();
        return 2;
    } catch (const std::exception& error) {
        std::cerr << error.what();
        return 1;
    }
}
