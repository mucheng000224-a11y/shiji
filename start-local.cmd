@echo off
setlocal
cd /d "%~dp0"
set "FOOD_NODE=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
if not exist "%FOOD_NODE%" set "FOOD_NODE=node"
echo Food Assistant: http://localhost:3417
"%FOOD_NODE%" --disable-warning=ExperimentalWarning --env-file-if-exists=.env src/server.mjs
pause
