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
npx electron test/windows-security.cjs .cache/security-fixture
npx electron test/windows-security.cjs .cache/security-restart .cache/security-fixture/opt-in.profile.json
```

The Windows integration tests use a fake camera and synthetic profile data. Use fresh directories for subsequent runs. The packaged x64 executable is at `release\<version>\Smart Workstation-win32-x64\Smart Workstation.exe`. Keep the folder together. Move aside an existing output of the same version before packaging again.

## Troubleshooting and manual checks

- **Camera**. Allow desktop apps to use the camera in Windows privacy settings and close other apps that might hold it. Continue manually if the camera is unavailable.
- **Startup**. Enable Windows startup from the packaged app for the current account. The registration points to that executable, so configure the new location if you move the package. Verify it under Windows **Startup apps** and at the next sign-in.
- **Audio and brightness**. Volume affects the default output. Built-in brightness uses Windows controls. External displays need DDC/CI support, which may depend on monitors, docks, drivers, and cables.
- **Windows and VS Code**. Window placement moves a visible window for the selected executable. Protected, full-screen, tray-only, or minimum-size-constrained windows may resist placement. Refresh and reselect displays after changing the monitor layout. Test that VS Code opens a folder with spaces in its path and that an invalid folder leaves the other workspace actions available.
- **Executable approval**. Choose files from a fixed local drive. Reapprove changed executables before the next launch. Saved paths through unsupported drive types or redirected paths may require choosing their real local location.

## Local data and security boundaries

The app stores its encrypted profile envelope under `%APPDATA%\Smart Workstation\profile.json`. Keep the app's `Local State` file with any same-account backup. DPAPI protects against access from other Windows accounts. Software running under the same account is outside that protection boundary. Face matching has no liveness detection and does not control access to Windows or to the app's profiles.

Deleting an enrollment or profile updates the active data store. Backups and recoverable disk contents have their own lifecycles. Recognized legacy settings are migrated and cleaned up after encrypted data is saved and verified. Keep profiles, captures, traces, credentials, and real workspace URLs out of Git and release artifacts. Use synthetic data for screenshots and demos.

The Windows packager pins the Electron archive, verifies the helper digest, and enables the ASAR integrity and ASAR-only fuses. These checks depend on the authenticity of the executable. Review the [licensing audit](licensing.md) before sharing binaries. Trusted Authenticode signatures and timestamping for the app and helper are still pending for public binary distribution.
