@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul

set "SUITE_ROOT=%~dp0"
if "%SUITE_ROOT:~-1%"=="\" set "SUITE_ROOT=%SUITE_ROOT:~0,-1%"
set "REPO_ROOT=%SUITE_ROOT%\gateway"

node --version >nul 2>&1
if errorlevel 1 (
    echo [Loi] Khong chay duoc Node.js. Hay cai Node.js 24 va them vao PATH.
    pause
    exit /b 1
)

pushd "%REPO_ROOT%" >nul 2>&1
if errorlevel 1 (
    echo [Loi] Khong mo duoc thu muc agy-gpt-gateway.
    pause
    exit /b 1
)
if not "%~1"=="" goto cli

:menu
cls
echo ============================================================
echo   Antigravity GPT-6.2 Gateway
echo ============================================================
echo   [1] Cai dat ^& Chay ngam tu dong (Tu nhan dien App + IDE)
echo   [2] Kiem tra trang thai (Status + Nhan dien App/IDE)
echo   [3] Test goi tool GPT-6.2 truc tiep (Test Tools)
echo   [4] Mo Antigravity Desktop App qua Gateway
echo   [5] Tam dung Gateway (Stop)
echo   [6] Go cai dat ^& Khoi phuc nhu cu (Uninstall)
echo   [7] Dang nhap Codex bang tai khoan ChatGPT
echo   [8] Liet ke model Codex
echo   [0] Thoat
echo ============================================================
echo.
choice /c 012345678 /n /m "Chon chuc nang (0-8): "
if errorlevel 255 goto exit_menu
if errorlevel 9 goto do_codex_models
if errorlevel 8 goto do_codex_login
if errorlevel 7 goto do_uninstall
if errorlevel 6 goto do_stop
if errorlevel 5 goto do_launch
if errorlevel 4 goto do_test_tools
if errorlevel 3 goto do_status
if errorlevel 2 goto do_install
goto exit_menu

:do_install
node src\cli.mjs install
if not errorlevel 1 (
    echo.
    echo [Luu y] Khoi dong lai IDE. Voi Desktop App, thoat han roi mo lai tu shortcut Antigravity ^(GPT-6.2^).
)
pause
goto menu

:do_status
node src\cli.mjs detect
node src\cli.mjs status
pause
goto menu

:do_test_tools
node src\cli.mjs test-tools
pause
goto menu

:do_launch
call "%REPO_ROOT%\windows\launch-antigravity.cmd"
if errorlevel 1 pause
goto menu

:do_stop
node src\cli.mjs stop
pause
goto menu

:do_uninstall
node src\cli.mjs uninstall
pause
goto menu

:do_codex_login
where.exe codex >nul 2>&1
if errorlevel 1 (
    echo [Loi] Khong tim thay Codex CLI. Hay cai Codex CLI va them vao PATH.
    pause
    goto menu
)
call codex login
if errorlevel 1 echo [Loi] Codex khong hoan tat dang nhap.
pause
goto menu

:do_codex_models
where.exe codex >nul 2>&1
if errorlevel 1 (
    echo [Loi] Khong tim thay Codex CLI. Hay cai Codex CLI va them vao PATH.
    pause
    goto menu
)
node src\codex-models.mjs
pause
goto menu

:cli
node src\cli.mjs %*
set "EXIT_CODE=%ERRORLEVEL%"
popd >nul 2>&1
exit /b %EXIT_CODE%

:exit_menu
popd >nul 2>&1
exit /b 0
