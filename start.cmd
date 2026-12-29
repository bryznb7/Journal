@echo off
cd /d "%~dp0"
set "DOCKER=docker"
where docker >nul 2>nul || set "DOCKER=%LOCALAPPDATA%\Programs\DockerDesktop\resources\bin\docker.exe"
"%DOCKER%" compose -p daybook-local -f deploy\compose.yaml stop >nul 2>nul
"%DOCKER%" compose -p daybook-self -f deploy\compose.yaml -f deploy\compose.self.yaml up -d --build
if errorlevel 1 (
  echo Could not start Daybook. Check that Docker Desktop is running.
  pause
  exit /b 1
)
start "" "http://127.0.0.1:4318/"
