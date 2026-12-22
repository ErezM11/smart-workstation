# Windows developer guide

Start with the [README](../README.md) for prerequisites and local setup. Run commands from the project directory in PowerShell. The first build needs internet access to install npm packages and retrieve Electron and the checksum-pinned ONNX models. The C++ helper is compiled with MSVC and the Windows SDK. The standalone Build Tools can compile the helper when your Microsoft terms authorize that use. The open-source dependency exception alone does not cover this project's first-party helper. [Microsoft Visual Studio licensing guidance](https://www.microsoft.com/licensing/guidance/Visual-Studio)

## Project layout

- `src/renderer/` contains the React UI, camera handling, model preprocessing, and the inference worker.
- `src/main.cjs` owns the Electron session, permissions, IPC, and camera watchdog. `src/preload.cjs` exposes the operations the dashboard can request.
- `src/profile-store.cjs`, `src/recognition.cjs`, and `src/workspace-launch.cjs` handle persistent profiles, embedding comparisons, and per-action launch results.
- `src/native/windows-automation.cpp` implements the Windows helper for audio, monitors, and window placement. `scripts/` configures model downloads, compilation, and packaging.

## Test and build

```powershell
npm test
npm run test:models
npm run package:win
```

Core tests cover profile migration, matching, workspace validation, and launch orchestration. Model tests execute both real graphs with synthetic inputs. To test camera permissions, the watchdog, and startup recognition across app restarts, build first and use empty disposable directories.

```powershell
npm run build
npx electron --use-fake-device-for-media-stream test/windows-security.cjs .cache/security-fixture
npx electron --use-fake-device-for-media-stream test/windows-security.cjs .cache/security-restart .cache/security-fixture/opt-in.profile.json
npx electron --use-fake-device-for-media-stream test/windows-security.cjs .cache/security-recovery .cache/security-fixture/opt-in.profile.json recover
```

The [Windows CI workflow](../.github/workflows/windows.yml) builds the app and runs the core, model, and Electron integration tests with generated test data. The integration tests exercise enrollment storage, blocked renderer requests, executable approvals, window placement, and fake-camera release. The watchdog check verifies a renderer restart and a fresh capture permission after a forced crash. Use fresh fixture directories for local runs. CI publishes no build artifacts.

The packaged x64 executable is at `release\<version>\Smart Workstation-win32-x64\Smart Workstation.exe`. Keep the folder together. Move aside an existing output of the same version before packaging again.

## Troubleshooting and manual checks

- **Camera**. Allow desktop apps to use the camera in Windows privacy settings and close other apps that might hold it. Continue manually if the camera is unavailable.
- **Startup**. Enable Windows startup from the packaged app for the current account. The registration points to that executable, so configure the new location if you move the package. Verify it under Windows **Startup apps** and at the next sign-in.
- **Audio and brightness**. Volume affects the default output. Built-in brightness uses Windows controls. External displays need DDC/CI support, which may depend on monitors, docks, drivers, and cables.
- **Windows and VS Code**. Window placement uses windows in the current Windows session. A VS Code project configured to open a new window waits for a new window before applying placement. Protected, full-screen, tray-only, or minimum-size-constrained windows may resist placement, and Windows can prevent switching the foreground app. Saved display rules now use Windows monitor interface IDs. Reselect displays once for rules saved with older versions, or if a monitor becomes unavailable.
- **Application updates**. Executable approval is tied to a specific path and file fingerprint. Approve the changed file after an update. If the path moved, use **Replace** in the workspace editor to select it and keep the saved window position.
- **Executable approval**. Choose files from a fixed local drive. Reapprove changed executables before the next launch. Saved paths through unsupported drive types or redirected paths may require choosing their real local location.

## Hardware and session coverage

Window restoration and positioning were verified on one physical Windows display. Cross-monitor moves, docking or display reconnection, mixed DPI, and simultaneous signed-in Windows sessions still need hands-on verification. Windows exposes limited metadata for splash screens. A short-lived splash is skipped when its handle disappears before the next check, but a persistent splash can still be picked.

The fake camera verifies camera release on cancel and minimize. It has intermittently failed to reopen immediately after a forced renderer crash. The integration test checks that the app releases capture permission and can start a fresh capture attempt after the renderer recovers. Physical camera reacquisition after a forced crash still needs verification.

## Local data and security boundaries

The app stores its encrypted profile envelope under `%APPDATA%\Smart Workstation\profile.json`. Keep the app's `Local State` file with any same-account backup. DPAPI protects against access from other Windows accounts. Software running under the same account is outside that protection boundary. Face matching has no liveness detection and does not control access to Windows or to the app's profiles.

The app keeps an encrypted mirror of the latest profile save. If the active file cannot be opened, the recovery dialog can restore the mirror, recover readable profiles when available, or start fresh. It encrypts the original files before setting them aside. Deleting an enrollment or profile updates the active file and its mirror and removes recovery archives created by the app. Copies made outside the app and recoverable disk contents have their own lifecycles.

Recognized legacy settings are migrated and cleaned up after encrypted data is saved and verified. If a file is locked, startup can continue and retry cleanup on the next launch. Deletion reports a cleanup failure so it can be retried. Keep profiles, captures, traces, credentials, and real workspace URLs out of Git and release artifacts. Use synthetic data for screenshots and demos.

The sandboxed dashboard uses a local asset allowlist and a restrictive content security policy. IPC is restricted to the main dashboard frame. File-picker grants are scoped to the open editor and profile. Launching, restoring, or moving an executable still requires its approved path and fingerprint. The main-process camera watchdog retains a 1.25-second grace period after capture is revoked. [Electron security checklist](https://www.electronjs.org/docs/latest/tutorial/security#checklist-security-recommendations)

The Windows packager pins the Electron archive, verifies the helper digest, and enables the ASAR integrity and ASAR-only fuses. These checks depend on the authenticity of the executable. Review the [licensing audit](licensing.md) before sharing binaries. Trusted Authenticode signatures and timestamping for the app and helper are still pending for public binary distribution.
