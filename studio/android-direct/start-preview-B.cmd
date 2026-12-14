@echo off
setlocal
set "app=%~dp0AMO Studio\AMO Studio.exe"
if not exist "%app%" set "app=%~dp0..\release\workbench-desktop\AMO Studio\AMO Studio.exe"
if not exist "%app%" (
  echo Cannot find AMO Studio preview. Extract the whole ZIP before launching.
  pause
  exit /b 1
)
set "AMO_LOCAL_HOME=%LOCALAPPDATA%\AmoStudio-Direct-Preview-B"
set "AMO_HOME=%AMO_LOCAL_HOME%\Settings"
set "AMO_STUDIO_DATA_DIR=%AMO_LOCAL_HOME%\StudioData"
set "AMO_NOTES_HOME=%AMO_LOCAL_HOME%\Notes"
set "AMO_STUDIO_PORT=0"
set "ELECTRON_RUN_AS_NODE="
if /i "%~1"=="--check" (
  echo %AMO_STUDIO_DATA_DIR%
  exit /b 0
)
start "" /D "%~dp0" "%app%"
exit /b %ERRORLEVEL%
