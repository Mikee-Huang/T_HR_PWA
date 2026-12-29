@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 goto missing_node
if "%~1"=="" goto default_input
node "%~dp0tools\build-directory.mjs" --input "%~1"
goto finished
:default_input
node "%~dp0tools\build-directory.mjs" --input "%~dp0employees.txt"
:finished
set "build_result=%errorlevel%"
if not "%build_result%"=="0" echo Build failed. The previous valid output is retained on input errors.
pause
exit /b %build_result%
:missing_node
echo Node.js 22 or newer is required. No packages are installed automatically.
pause
exit /b 1
