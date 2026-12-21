@echo off
setlocal
set "VSW=%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe"
set "PATH=%ProgramFiles(x86)%\Microsoft Visual Studio\Installer;%PATH%"
if defined VCINSTALLDIR if /i "%VSCMD_ARG_TGT_ARCH%"=="x64" goto compile
if not exist "%VSW%" goto missing
for /f "usebackq delims=" %%i in (`"%VSW%" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set "VSROOT=%%i"
if not defined VSROOT goto missing
call "%VSROOT%\Common7\Tools\VsDevCmd.bat" -no_logo -arch=x64 -host_arch=x64
if errorlevel 1 exit /b 1
:compile
if not exist dist\native mkdir dist\native
cl /nologo /std:c++17 /EHsc /W4 /O2 /MT /utf-8 /Fo:dist\native\windows-automation.obj /Fe:dist\native\windows-automation.exe src\native\windows-automation.cpp /link user32.lib dwmapi.lib dxva2.lib ole32.lib
if errorlevel 1 exit /b 1
del dist\native\windows-automation.obj
exit /b 0
:missing
echo Install Visual Studio Build Tools with Desktop development with C++ and a Windows SDK.
exit /b 1
