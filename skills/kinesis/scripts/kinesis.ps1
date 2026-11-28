# kinesis launcher for PowerShell (Windows PowerShell 5.1 and PowerShell 7): finds Bun, checks its version, runs kinesis.ts.
# Run it as & '<skill>\scripts\kinesis.ps1' <command>, with each argument in single quotes.
# cmd uses kinesis.cmd; Git Bash and WSL use the sh launcher kinesis.
$ErrorActionPreference = 'Continue'
$bun = (Get-Command bun.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Path
if (-not $bun) { $bun = Join-Path $env:USERPROFILE '.bun\bin\bun.exe' }
# The current directory is the user's project, so it must not steer kinesis; kinesis.cmd explains both flags.
$flags = '--no-env-file', '--config=NUL'
$ok = $false
if (Test-Path -LiteralPath $bun -PathType Leaf) {
  & $bun @flags -e "process.exit(Bun.semver.satisfies(Bun.version,'>=1.4.4')?0:1)" 2>&1 | Out-Null
  $ok = $LASTEXITCODE -eq 0
}
if (-not $ok) { [Console]::Error.WriteLine('kinesis: needs Bun >= 1.4.4 (https://bun.sh)'); exit 127 }
# The arguments reach kinesis.ts as JSON in KINESIS_ARGV, not on Bun's command line: Windows PowerShell 5.1 drops empty
# arguments, embedded double quotes and trailing backslashes when it builds a native command line.
# [string] keeps an unquoted number's text (01 stays 01).
$argv = @(foreach ($a in $args) {
  if ($a -is [array]) { [Console]::Error.WriteLine("kinesis: quote an argument that holds commas, as in --only '01,02'"); exit 2 }
  [string]$a
})
$env:KINESIS_ARGV = ConvertTo-Json -InputObject $argv -Compress
try { & $bun @flags (Join-Path $PSScriptRoot 'kinesis.ts') } finally { Remove-Item Env:KINESIS_ARGV -ErrorAction SilentlyContinue }
exit $LASTEXITCODE
