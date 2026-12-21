# Third-party notices

Smart Workstation is a portfolio project. Its own code has no open-source license grant. The terms below apply to the respective third-party components.

## Components used at runtime

| Component | Upstream terms and credit | Windows package notice |
| --- | --- | --- |
| Electron, Chromium, Node.js, and the included FFmpeg DLL | Electron contributors and GitHub Inc. Electron uses MIT and ships separate notices for Chromium, Node.js, FFmpeg, and other embedded components. | `LICENSE` and `LICENSES.chromium.html` supplied by Electron |
| React, React DOM, and Scheduler | MIT. Copyright (c) Meta Platforms, Inc. and affiliates. | `licenses/react-LICENSE.txt`, `licenses/react-dom-LICENSE.txt`, `licenses/scheduler-LICENSE.txt` |
| ONNX Runtime Web and ONNX Runtime Common code in the Web bundle | MIT. Copyright (c) Microsoft Corporation. Component-specific terms are retained in the upstream third-party notices. | `licenses/onnxruntime-LICENSE` and `licenses/onnxruntime-ThirdPartyNotices.txt` |
| YuNet, `face_detection_yunet_2023mar.onnx` | MIT. Copyright (c) 2020 Shiqi Yu. Model and paper credit to Wei Wu, Hanyang Peng, and Shiqi Yu. | `licenses/yunet.onnx.LICENSE` |
| SFace, `face_recognition_sface_2021dec.onnx` | OpenCV Zoo lists Apache-2.0 for the directory. SFace contributed by Yaoyao Zhong. ONNX conversion credit to Chengrui Wang. | `licenses/sface.onnx.LICENSE` |
| Windows helper | Compiled with Microsoft Visual C++ and the Windows SDK. The compiled helper statically links the Microsoft runtime under the applicable Microsoft toolchain and redistributable terms. | Review the Microsoft terms for the build used. The Windows SDK and Build Tools installers are separate prerequisites. |

The upstream files are the authoritative notices. The source repository provides download instructions for the pinned pretrained weights and third-party binaries. The [licensing audit](docs/licensing.md) records the model digests, supply chain, and remaining public binary checks.

## Upstream references

- [Electron](https://github.com/electron/electron) and its [ASAR integrity documentation](https://www.electronjs.org/docs/latest/tutorial/asar-integrity)
- [React](https://github.com/react/react) and the [React license](https://github.com/react/react/blob/main/LICENSE)
- [ONNX Runtime 1.23.2](https://github.com/microsoft/onnxruntime/tree/v1.23.2) and its [third-party notices](https://cdn.jsdelivr.net/gh/microsoft/onnxruntime@v1.23.2/ThirdPartyNotices.txt)
- [YuNet model documentation](https://github.com/opencv/opencv_zoo/tree/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/face_detection_yunet) and [paper](https://doi.org/10.1007/s11633-023-1423-y)
- [SFace model documentation](https://github.com/opencv/opencv_zoo/tree/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/face_recognition_sface) and [paper](https://arxiv.org/abs/2205.12010)
- [Microsoft Visual C++ redistribution terms and guidance](https://learn.microsoft.com/en-us/cpp/windows/redistributing-visual-cpp-files)
