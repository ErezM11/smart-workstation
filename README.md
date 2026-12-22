# Smart Workstation

Smart Workstation is a Windows desktop app that opens a saved set of apps, websites, and display settings in one action. I built it to make switching between work, personal tasks, and gaming faster on the same PC. Optional face recognition selects a local profile and brings up its workspaces.

## What it does

- Open approved Windows apps, websites, and VS Code projects from a workspace.
- Reuse running apps, place windows across displays, and set volume or brightness where hardware supports it.
- Replace an app that moved after an update and keep its saved window position.
- Keep separate local profiles and choose a profile manually or through opt-in face recognition.
- Run from the Windows system tray and optionally open at Windows sign-in.

## Application Walkthrough

![Smart Workstation greets a fictional user and offers Work, Gaming, and Personal workspaces](docs/assets/workspaces.png)

After a local match, the camera closes and the dashboard shows the matched profile’s saved workspaces. Open one to run the apps and actions you chose for it.

[View the six-screen walkthrough](docs/application-walkthrough.md) · [Watch the 7-second demo](docs/assets/walkthrough/recognition-to-launch.gif)

## How it works

**Electron, React, and Node.js** provide the desktop UI and a narrow bridge to the main process. A web worker runs **YuNet** face detection and **SFace** embedding inference on the CPU through **ONNX Runtime Web and WebAssembly**. The main process compares embeddings against local enrollments. A **C++ helper** calls Windows APIs for audio, brightness, and window placement. Workspace actions run when you choose **Open workspace**.

## Privacy and security

The camera opens on request or when startup recognition is enabled. Frames are processed in memory, and Windows DPAPI protects saved face templates, workspace settings, and the local recovery copy. You can remove an enrollment or delete the full local profile. Face matching is for personalization. Anyone using the same Windows account can choose a profile manually, and the app has no liveness detection. First-time setup downloads dependencies and models. Recognition works offline afterward, and websites or apps you open use their normal network connections.

## Run on Windows

Use **Windows x64**, **Node.js 22.12+**, and a licensed **Visual Studio/MSVC** installation with the **Desktop development with C++** workload and a Windows SDK. Visual Studio Community is an option for eligible individuals.

```powershell
npm ci
npm run setup:electron
npm run setup:models
npm start
```

A webcam is optional. Choose **Continue manually** to try the app without enrolling. See the [developer guide](docs/development.md) for testing, hardware limitations, and packaging.

## AI-assisted development

I used Codex to help implement features, debug Windows behavior, and review security, tests, and documentation. I directed the product and design iterations. The app itself uses pretrained computer-vision models for local inference.

## Licensing

This is a public-facing portfolio project. The project’s own code has no open-source license grant. Third-party components retain their upstream terms. See the [third-party notices](THIRD_PARTY_NOTICES.md) and [licensing audit](docs/licensing.md) for source and Windows package details.
