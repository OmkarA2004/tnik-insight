@echo off
setlocal
cd /d "%~dp0"
if not defined TNIK_PYTHON set "TNIK_PYTHON=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe"
if not defined TNIK_VINA set "TNIK_VINA=%~dp0..\..\work\vina_1.2.7_win.exe"
if not defined PYTHONPATH if exist "%~dp0..\..\work\tnik-live-deps\rdkit" set "PYTHONPATH=%~dp0..\..\work\tnik-live-deps"
if not exist "%TNIK_PYTHON%" (
  echo Set TNIK_PYTHON to the Python executable with the docking dependencies installed.
  pause
  exit /b 1
)
if not exist "%TNIK_VINA%" (
  echo Set TNIK_VINA to the full path of the AutoDock Vina 1.2.7 executable.
  pause
  exit /b 1
)
"%TNIK_PYTHON%" -c "import rdkit, meeko, gemmi"
if errorlevel 1 (
  echo Install the packages in server\requirements.txt into the selected Python environment.
  pause
  exit /b 1
)
echo Keep this window open and visit the address shown below.
node --preserve-symlinks --preserve-symlinks-main server/local.mjs
if errorlevel 1 pause
