# Licensing and distribution audit

Reviewed Smart Workstation 0.5.5 for a public portfolio source repository and a separate Windows x64 package. The first-party project code has no open-source license grant. [Third-party notices](../THIRD_PARTY_NOTICES.md) identify the runtime components and their credits.

## Source repository

The source tree includes project code, manifests, build scripts, documentation, and in-app walkthrough captures. The captures use a fictional profile, example domains, and an AI-generated portrait supplied through a test camera. It references npm packages and directs users to download two checksum-pinned models from OpenCV Zoo. It contains no npm tarballs, runtime binaries, model weights, training images, personal profile data, or downloaded fonts. The workspace icons and hero are project-drawn SVG paths and CSS. The interface uses fonts available on the user's system. No external icon pack, stock image, or copied OpenCV demo source was identified. References to Windows and VS Code describe integrations. Those products are obtained separately.

The npm licenses do not require releasing Smart Workstation's source code under any of their terms for this source-only layout. npm's tooling downloads the dependencies for the developer. Model and binary redistribution should be evaluated if those files are added to any public artifact.

## npm evidence and obligations

I retrieved each exact npm tarball listed in the 0.5.5 lockfile, verified its lockfile integrity digest, and compared its package manifest and included license files. The [dependency inventory](dependency-licenses.md) covers all 74 entries, including optional platform packages. Electron's embedded native components are accounted for separately.

| Licenses in the lockfile | Practical redistribution requirements |
| --- | --- |
| MIT and ISC | Retain upstream copyright and permission notices when distributing copies of the relevant code. |
| BSD-3-Clause | Keep the copyright, conditions, and disclaimer. Include them in accompanying materials for binary distributions and observe the non-endorsement clause. |
| Apache-2.0 | Supply the license, retain applicable upstream notices, carry through any upstream NOTICE that applies, and mark modified files as required. The model files are copied byte-for-byte. |
| Blue Oak Model License 1.0.0 | Supply the license or its official link if redistributing the component. [Blue Oak terms](https://blueoakcouncil.org/license/1.0.0) |

All 25 platform-specific esbuild tarballs declare MIT and omit a separate license file. The matching parent `esbuild@0.25.12` tarball and [tagged upstream source](https://github.com/evanw/esbuild/blob/v0.25.12/LICENSE.md) carry the MIT notice. esbuild and its platform binaries are build tools. The packager does not ship them.

`onnxruntime-web@1.23.2` and `onnxruntime-common@1.23.2` declare MIT and omit standalone license files in their npm tarballs. The package includes the verified [tagged Microsoft MIT license](https://cdn.jsdelivr.net/gh/microsoft/onnxruntime@v1.23.2/LICENSE) and [Microsoft third-party notices](https://cdn.jsdelivr.net/gh/microsoft/onnxruntime@v1.23.2/ThirdPartyNotices.txt). The WebAssembly entry point contains ONNX Runtime Common code. The ONNX Runtime notice covers a broader set of configurations than the CPU WebAssembly files shipped here. Confirm the native dependency set for the exact WASM artifact, including any applicable source-availability terms for MPL-covered components such as Eigen, before publishing binaries. [MPL 2.0](https://www.mozilla.org/en-US/MPL/2.0/)

`guid-typescript@1.0.9` declares ISC in its published package metadata. The tarball lacks the ISC text and copyright notice, and I did not find those terms in the [linked upstream repository](https://github.com/snico-dev/guid-typescript). It is an indirect installation dependency of ONNX Runtime Web. It was absent from the source map for the shipped ORT JavaScript entry point and from the app's bundle inputs. The repository does not vendor it. Obtain the exact notice from the maintainer or use an upstream runtime version that removes this dependency before mirroring or bundling it.

## Pretrained model provenance

Both exact files are pinned to OpenCV Zoo commit `48b10fa505aeb51fbd127fc60a5c660040e823b7`. The license grants published by the model directories permit use and redistribution subject to their terms. Those grants are evidence about the published artifacts. Training data and downstream rights require their own evidence.

- `face_detection_yunet_2023mar.onnx` SHA-256 `8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4`
- `face_recognition_sface_2021dec.onnx` SHA-256 `0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79`

| Model | Evidence and remaining question |
| --- | --- |
| **YuNet 2023mar** | OpenCV Zoo applies MIT to all files in the directory, names Shiqi Yu in the license, and identifies its upstream model source. The training repository documents a WIDER Face workflow. I did not verify the full training-data rights for the exact released weights. [Pinned license](https://raw.githubusercontent.com/opencv/opencv_zoo/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/face_detection_yunet/LICENSE) · [Upstream provenance question](https://github.com/opencv/opencv_zoo/issues/320) |
| **SFace 2021dec FP32** | The pinned model README applies Apache-2.0 to all files in the directory. It credits Yaoyao Zhong and the ONNX conversion by Chengrui Wang. The pinned model directory has a license and no separate NOTICE file. The public exact-checkpoint discussion does not resolve the training dataset or full authorization chain. A maintainer's response about the related quantized variant points to Apache-2.0 without supplying that missing record. [Pinned license](https://raw.githubusercontent.com/opencv/opencv_zoo/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/face_recognition_sface/LICENSE) · [Exact checkpoint discussion](https://github.com/opencv/opencv_zoo/issues/313) · [Related quantized checkpoint discussion](https://github.com/opencv/opencv_zoo/issues/318) |

For the portfolio, publish the source and synthetic demo assets. Before distributing a package containing the weights or making a commercial clearance claim, obtain clarification about the exact files from the rights holders or adopt models with a documented permission chain. The open questions are gaps in the evidence. They do not establish a license violation or prove a particular restriction on these weights.

## Windows package

The packager keeps Electron's `LICENSE` and `LICENSES.chromium.html`, adds the full React, React DOM, and Scheduler notices, and exposes the model and ONNX Runtime license texts under `licenses/`. The vendor bundle is Electron 45.8.2 with Chromium 156.0.8078.159 and Node.js 24.24.0. The Chromium notices include Node.js and FFmpeg. The build toolchain, npm dependency tree, Windows SDK installer, and VS Code executables are outside the package. [Electron dependency revisions](https://github.com/electron/electron/blob/v45.8.2/DEPS)

- **FFmpeg and codecs**. The package includes the Electron `ffmpeg.dll` as a separate DLL. Electron's pinned build arguments select Chrome FFmpeg branding and enable proprietary codecs. The vendor notice includes FFmpeg terms. Before redistributing it, verify the binary's exact licensing configuration, make the corresponding source and build inputs available using an applicable LGPL route, preserve library replacement rights, and assess codec patent obligations for the intended distribution. The vendor notice and a link to a generic FFmpeg release are insufficient by themselves. [Electron build arguments](https://github.com/electron/electron/blob/v45.8.2/build/args/all.gn) · [FFmpeg redistribution guidance](https://ffmpeg.org/legal.html)
- **Microsoft runtime**. The native helper uses Win32 and Windows SDK interfaces and is compiled with MSVC `/MT`, which includes static runtime code. Before redistributing the helper, confirm the builder's eligible Microsoft license and applicable distributable-code terms for the installed toolset, and retain the required terms. The local build used Visual Studio 2022 Build Tools 17.14. A standalone Build Tools installation does not establish the builder's entitlement. Eligible individuals can build with Visual Studio Community under its terms. [Build Tools licensing guidance](https://www.microsoft.com/licensing/guidance/Visual-Studio) · [Visual Studio 2022 redistribution list](https://learn.microsoft.com/visualstudio/releases/2022/redistribution) · [MSVC runtime library settings](https://learn.microsoft.com/cpp/build/reference/md-mt-ld-use-run-time-library)
- **Publisher identity**. Both project executables are unsigned. Code signing and timestamping are separate from third-party licensing and are still pending for the public Windows release.
