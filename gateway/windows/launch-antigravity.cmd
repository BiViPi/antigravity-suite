@echo off
setlocal EnableExtensions DisableDelayedExpansion
set "AGY_EXE="
if defined LOCALAPPDATA if exist "%LOCALAPPDATA%\Programs\Antigravity\Antigravity.exe" set "AGY_EXE=%LOCALAPPDATA%\Programs\Antigravity\Antigravity.exe"
if not defined AGY_EXE if defined LOCALAPPDATA if exist "%LOCALAPPDATA%\Antigravity\Antigravity.exe" set "AGY_EXE=%LOCALAPPDATA%\Antigravity\Antigravity.exe"
if not defined AGY_EXE if defined ProgramFiles if exist "%ProgramFiles%\Antigravity\Antigravity.exe" set "AGY_EXE=%ProgramFiles%\Antigravity\Antigravity.exe"
if not defined AGY_EXE (
  echo Antigravity Desktop App not found in Local AppData or Program Files.
  exit /b 1
)

set "AGY_GATEWAY_URL=http://127.0.0.1:24181"
curl.exe --noproxy "*" -fsS --max-time 1 "%AGY_GATEWAY_URL%/healthz" >nul 2>&1
if not errorlevel 1 goto launch

start "" wscript.exe "%~dp0gateway-hidden.vbs"
for /l %%I in (1,1,3) do (
  ping.exe -n 2 127.0.0.1 >nul 2>&1
  curl.exe --noproxy "*" -fsS --max-time 1 "%AGY_GATEWAY_URL%/healthz" >nul 2>&1
  if not errorlevel 1 goto launch
)
echo Gateway failed to start. Check gateway.log.
exit /b 1

:launch
set "CLOUD_CODE_URL=%AGY_GATEWAY_URL%"
set "GOOGLE_GEMINI_BASE_URL=%AGY_GATEWAY_URL%"
set "AICODE_ENDPOINT_URL=%AGY_GATEWAY_URL%"
if not defined GEMINI_API_KEY set "GEMINI_API_KEY=agy-gpt-local"
start "" "%AGY_EXE%" --remote-debugging-port=0 %*
