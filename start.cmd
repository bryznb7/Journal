@echo off
setlocal
cd /d "%~dp0"
set "DOCKER=docker"
where docker >nul 2>nul || set "DOCKER=%LOCALAPPDATA%\Programs\DockerDesktop\resources\bin\docker.exe"
call "%DOCKER%" info >nul 2>nul || goto failed
set "OLD="
set "NEWDATA="
set "NEWMEDIA="
for /f %%v in ('call "%DOCKER%" volume ls -q') do (
  if "%%v"=="daybook-self_daybook-postgres" set "OLD=1"
  if "%%v"=="daybook-self_daybook-media" set "OLD=1"
  if "%%v"=="nowment-self_nowment-postgres" set "NEWDATA=1"
  if "%%v"=="nowment-self_nowment-media" set "NEWMEDIA=1"
)
if defined NEWDATA if defined NEWMEDIA set "OLD="
for /f %%c in ('call "%DOCKER%" ps -aq --filter "label=com.docker.compose.project=daybook-self"') do set "OLD=1"
if defined OLD goto move
call "%DOCKER%" compose -p daybook-local -f deploy\compose.yaml stop >nul 2>nul
call "%DOCKER%" compose -p nowment-self -f deploy\compose.yaml -f deploy\compose.self.yaml up -d --build
if errorlevel 1 goto failed
start "" "http://127.0.0.1:4318/"
exit /b 0

:move
echo Your journal is still in the old daybook-self stack, so nothing was started.
echo Run the data move first: scripts\move-to-nowment.ps1
echo The steps are in docs\how-to\move-the-pc-to-the-nowment-names.md
pause
exit /b 1

:failed
echo Could not start Nowment. Check that Docker Desktop is running.
pause
exit /b 1
