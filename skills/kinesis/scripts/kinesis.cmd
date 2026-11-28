@echo off
rem kinesis launcher for cmd: finds Bun, checks its version, runs kinesis.ts with the arguments exactly as cmd passed them.
rem Quote any argument holding spaces or cmd special characters. PowerShell runs kinesis.ts with bun directly; Git Bash and WSL use the sh launcher kinesis.
setlocal DisableDelayedExpansion
set "bun="
for %%b in (bun.exe) do set "bun=%%~$PATH:b"
if not defined bun set "bun=%USERPROFILE%\.bun\bin\bun.exe"
rem The current directory is the user's project, so it must not steer kinesis: --no-env-file skips its .env files
rem (KINESIS_DEPS there would pick the code kinesis loads) and --config=NUL its bunfig.toml (preload scripts).
rem Bun opens any absolute path ending in \NUL as the null device, so NUL resolved against the cwd is an empty config.
rem Bun runs directly, never through call or for /f, so cmd reads its path once and never expands percent signs or carets in it again.
"%bun%" --no-env-file --config=NUL -e "process.exit(Bun.semver.satisfies(Bun.version,'>=1.4.4')?0:1)" >nul 2>&1 && goto run
>&2 echo kinesis: needs Bun ^>= 1.4.4 (https://bun.sh)
exit /b 127
:run
"%bun%" --no-env-file --config=NUL "%~dp0kinesis.ts" %*
