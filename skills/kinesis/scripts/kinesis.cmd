@echo off
rem kinesis launcher for Windows (cmd and PowerShell): finds Bun, checks its version, runs kinesis.ts.
rem Git Bash and WSL use the sh launcher next to this file.
setlocal
set "bun="
for %%b in (bun.exe) do set "bun=%%~$PATH:b"
if not defined bun set "bun=%USERPROFILE%\.bun\bin\bun.exe"
set "v="
for /f "delims=" %%v in ('call "%bun%" --version 2^>nul') do set "v=%%v"
set n=0
for /f "tokens=1-3 delims=.-+" %%a in ("%v%") do set /a "n=%%a*1000000+%%b*1000+%%c" 2>nul
if %n% geq 1004004 goto run
>&2 echo kinesis: needs Bun ^>= 1.4.4 (https://bun.sh)
exit /b 127
:run
rem The current directory is the user's project, so it must not steer kinesis: --no-env-file skips its .env files
rem (KINESIS_DEPS there would pick the code kinesis loads) and --config=NUL its bunfig.toml (preload scripts).
rem Bun opens any absolute path ending in \NUL as the null device, so NUL resolved against the cwd is an empty config.
"%bun%" --no-env-file --config=NUL "%~dp0kinesis.ts" %*
