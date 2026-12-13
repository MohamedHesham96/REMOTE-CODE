@echo off
setlocal EnableExtensions
chcp 65001 >nul 2>&1

REM ==========================================================================
REM  RemoteCode - Windows background service
REM  --------------------------------------------------------------------------
REM  Run this file once. It checks the build, opens the firewall port, adds a
REM  hidden Startup shortcut, and starts the server in the background.
REM
REM  Autostart happens when you sign in, not before it. OpenCode reads its auth
REM  and sessions from your user profile, so a LocalSystem service would run
REM  against the wrong home directory - and would need administrator rights.
REM
REM  Usage:
REM    service.bat            Install (default) and start
REM    service.bat install    Same as above
REM    service.bat status     Show autostart, processes and health
REM    service.bat start      Start the background server now
REM    service.bat stop       Stop it until the next sign-in
REM    service.bat restart    Stop, then start
REM    service.bat logs       Show the newest server logs
REM    service.bat rebuild    Build the current code, then restart
REM    service.bat uninstall  Stop and remove the Startup shortcut
REM ==========================================================================

cd /d "%~dp0"
title RemoteCode Service

set "POWERSHELL=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
if not exist "%POWERSHELL%" set "POWERSHELL=powershell.exe"
set "HELPER=%~dp0scripts\service-control.ps1"
set "HEALTH_SCHEME=http"
set "BACKEND_PORT=7171"
set "PAUSE_ON_EXIT="
if "%~1"=="" set "PAUSE_ON_EXIT=1"

if not exist "%HELPER%" (
  echo   [x] scripts\service-control.ps1 is missing.
  echo       Keep it next to this file, then run service.bat again.
  goto :fail
)

set "ACTION=%~1"
if not defined ACTION set "ACTION=install"

if /i "%ACTION%"=="install" goto :install
if /i "%ACTION%"=="uninstall" goto :uninstall
if /i "%ACTION%"=="start" goto :start
if /i "%ACTION%"=="stop" goto :stop
if /i "%ACTION%"=="restart" goto :restart
if /i "%ACTION%"=="status" goto :status
if /i "%ACTION%"=="logs" goto :logs
if /i "%ACTION%"=="rebuild" goto :rebuild
if /i "%ACTION%"=="help" goto :help
if /i "%ACTION%"=="-h" goto :help
if /i "%ACTION%"=="/?" goto :help

echo   Unknown option: %ACTION%
echo.
goto :help

REM ==========================================================================
REM  INSTALL (default action)
REM ==========================================================================
:install
call :banner
echo   Checking the environment...
call :check_tools
if errorlevel 1 goto :fail

call :prepare
if errorlevel 1 (
  echo   [x] The project could not be prepared. Fix the errors above and retry.
  goto :fail
)

call :firewall

echo   [ ] Registering autostart and starting the server...
call :run_action install
if errorlevel 1 goto :fail

call :wait_health
if errorlevel 1 goto :health_failed

call :ready
exit /b 0

:ready
echo.
echo   ------------------------------------------------------------
echo   [ok] RemoteCode is running in the background.
echo.
echo   This PC    %HEALTH_SCHEME%://localhost:%BACKEND_PORT%
echo   Phone      %HEALTH_SCHEME%://PC-IP:%BACKEND_PORT%   same Wi-Fi
echo.
echo   It starts when you sign in to Windows and the supervisor
echo   restarts the server if it crashes.
echo.
if "%HEALTH_SCHEME%"=="https" goto :ready_https
echo   [!] HTTPS is off: phone install and push need a trusted certificate.
echo       Run build.bat once if you have not set that up yet.
goto :ready_tail
:ready_https
echo   [ok] HTTPS is on: use the same https address for the phone.
:ready_tail
echo.
echo   Access token: APP_ACCESS_TOKEN in .env
echo   Commands: service.bat status / stop / start / restart / logs / uninstall
echo.
if defined PAUSE_ON_EXIT pause
exit /b 0

REM ==========================================================================
REM  START / STOP / RESTART
REM ==========================================================================
:start
call :banner
call :read_env
call :run_action start
if errorlevel 1 goto :fail
call :wait_health
if errorlevel 1 goto :health_failed
echo   [ok] RemoteCode is running at %HEALTH_SCHEME%://localhost:%BACKEND_PORT%
exit /b 0

:stop
call :run_action stop
if errorlevel 1 goto :fail
echo   [ok] RemoteCode stopped. It will start again at the next sign-in
echo       while the autostart shortcut is installed.
exit /b 0

:restart
call :banner
call :read_env
call :run_action restart
if errorlevel 1 goto :fail
call :wait_health
if errorlevel 1 goto :health_failed
echo   [ok] RemoteCode restarted at %HEALTH_SCHEME%://localhost:%BACKEND_PORT%
exit /b 0

REM ==========================================================================
REM  STATUS / LOGS
REM ==========================================================================
:status
call :read_env
call :run_action status
if errorlevel 1 goto :fail
curl --insecure --fail --silent --output nul --max-time 2 "%HEALTH_SCHEME%://127.0.0.1:%BACKEND_PORT%/api/health" <nul >nul 2>&1
if errorlevel 1 (
  echo   Health       not responding
) else (
  echo   Health       %HEALTH_SCHEME%://localhost:%BACKEND_PORT%  [ok]
)
exit /b 0

:logs
call :run_action logs
if errorlevel 1 goto :fail
exit /b 0

REM ==========================================================================
REM  REBUILD
REM ==========================================================================
:rebuild
call :banner
call :check_tools
if errorlevel 1 goto :fail
echo   [ ] Building the production server...
call npm run build
if errorlevel 1 goto :fail
call :read_env
echo   [ ] Restarting the background server...
call :run_action restart
if errorlevel 1 goto :fail
call :wait_health
if errorlevel 1 goto :health_failed
echo   [ok] Rebuilt and restarted.
if exist "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\RemoteCode.lnk" (
  echo        Autostart is installed.
) else (
  echo        Autostart is not installed. Run service.bat install once to enable it.
)
exit /b 0

REM ==========================================================================
REM  UNINSTALL
REM ==========================================================================
:uninstall
call :banner
echo   [ ] Stopping the server and removing autostart...
call :run_action uninstall
if errorlevel 1 goto :fail
echo   [ok] Autostart removed and the server stopped.
echo       Your .env, build output and logs were left untouched.
exit /b 0

REM ==========================================================================
REM  HELP
REM ==========================================================================
:help
call :banner
echo   Usage: service.bat [command]
echo.
echo     install     Build if needed, open the firewall, add autostart, start now
echo     status      Show autostart, processes, health and the latest log
echo     start       Start the background server now
echo     stop        Stop it until the next sign-in
echo     restart     Stop, then start
echo     logs        Show the newest server logs
echo     rebuild     Rebuild the current code, then restart
echo     uninstall   Stop and remove the autostart shortcut
echo.
echo   Run it once without an argument to set everything up.
echo.
if defined PAUSE_ON_EXIT pause
exit /b 0

REM ==========================================================================
REM  INTERNAL HELPERS
REM ==========================================================================
:banner
echo.
echo   REMOTECODE  -  WINDOWS BACKGROUND SERVICE
echo   ------------------------------------------------------------
echo   Starts with Windows at sign-in and keeps the server running.
echo.
exit /b 0

:check_tools
where node >nul 2>&1
if errorlevel 1 (
  echo   [x] Node.js was not found in PATH.
  echo       Install Node.js 20 or newer, then run service.bat again.
  exit /b 1
)
where npm >nul 2>&1
if errorlevel 1 (
  echo   [x] npm was not found in PATH.
  echo       Install Node.js 20 or newer, then run service.bat again.
  exit /b 1
)
if not exist "package.json" (
  echo   [x] package.json was not found.
  echo       Run service.bat from the RemoteCode project folder.
  exit /b 1
)
if not exist "server\index.ts" (
  echo   [x] server\index.ts was not found.
  echo       Run service.bat from the RemoteCode project folder.
  exit /b 1
)
exit /b 0

REM Only do the work that is actually missing: a re-run on a ready project
REM should be instant, while a fresh clone still gets a complete setup.
:prepare
if exist ".env" goto :prepare_env
echo   [ ] Creating .env with an access token...
call npm run setup
if errorlevel 1 exit /b 1

:prepare_env
if exist "node_modules" goto :prepare_deps
echo   [ ] Installing dependencies...
call npm install
if errorlevel 1 exit /b 1

:prepare_deps
if exist "dist-server\server\index.js" if exist "dist\index.html" goto :prepare_done
echo   [ ] Building the production server...
call npm run build
if errorlevel 1 exit /b 1

:prepare_done
call :read_env
exit /b 0

:read_env
set "BACKEND_PORT=7171"
set "HEALTH_SCHEME=http"
if not exist ".env" exit /b 0
for /f "usebackq tokens=1,2 delims==" %%a in (".env") do (
  if /i "%%a"=="APP_PORT" if not "%%b"=="" set "BACKEND_PORT=%%b"
  if /i "%%a"=="APP_TLS_CERT_PATH" if not "%%b"=="" set "HEALTH_SCHEME=https"
)
exit /b 0

REM Reuse build.bat's firewall rule name so the two launchers never install
REM duplicate rules for the same port. Failure is non-fatal: the app still
REM works locally and the phone only needs the rule to reach this PC.
:firewall
netsh advfirewall firewall show rule name="PWA Prod %BACKEND_PORT%" >nul 2>&1
if not errorlevel 1 (
  echo   [ok] Firewall already allows TCP %BACKEND_PORT%.
  exit /b 0
)
netsh advfirewall firewall add rule name="PWA Prod %BACKEND_PORT%" dir=in action=allow protocol=TCP localport=%BACKEND_PORT% >nul 2>&1
netsh advfirewall firewall show rule name="PWA Prod %BACKEND_PORT%" >nul 2>&1
if errorlevel 1 (
  echo   [!] Could not open TCP %BACKEND_PORT% in Windows Firewall.
  echo       Right-click service.bat and Run as administrator once if the
  echo       phone cannot connect.
) else (
  echo   [ok] Firewall allows TCP %BACKEND_PORT%.
)
exit /b 0

:run_action
"%POWERSHELL%" -NoProfile -ExecutionPolicy Bypass -File "%HELPER%" -Action "%~1"
exit /b %ERRORLEVEL%

REM The server opens its port before OpenCode is ready, so a health answer is
REM the right readiness signal. Thirty tries cover a slow first boot.
:wait_health
set /a HEALTH_TRIES=0
:wait_health_loop
curl --insecure --fail --silent --output nul --max-time 2 "%HEALTH_SCHEME%://127.0.0.1:%BACKEND_PORT%/api/health" <nul >nul 2>&1
if not errorlevel 1 exit /b 0
set /a HEALTH_TRIES+=1
if %HEALTH_TRIES% GEQ 30 exit /b 1
ping -n 2 127.0.0.1 >nul
goto :wait_health_loop

:health_failed
echo.
echo   [x] The background process started, but the server did not answer on
echo       port %BACKEND_PORT%.
echo       Run service.bat logs to see the reason.
echo       Common causes: the port is already used, .env is invalid, or the
echo       build is stale.
goto :fail

:fail
echo.
echo   The command did not complete. Review the message above.
if defined PAUSE_ON_EXIT pause
exit /b 1
