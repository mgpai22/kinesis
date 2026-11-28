# Windows CI for the PowerShell route (bun run directly on kinesis.ts) and kinesis.cmd (from cmd), from a skill copy
# whose path holds spaces and a non-ASCII letter: titles holding shell metacharacters arrive exactly, kinesis.ts refuses
# to run without exactly Bun's --no-env-file and --config=NUL flags, and a .env or bunfig.toml in the current folder has no effect.
# Run it under pwsh and Windows PowerShell 5.1, with bun on PATH. Every file goes into one new temporary folder,
# deleted at the end. Usage: & dev/win-args.ps1
$ErrorActionPreference = 'Stop'
$root = Join-Path ([IO.Path]::GetTempPath()) "k$([char]0xEF)nesis args $([guid]::NewGuid().ToString('N'))"
$home0, $out0 = $env:USERPROFILE, $env:KINESIS_OUT
try {
  $skill = Join-Path $root 'skill copy'
  robocopy (Join-Path $PSScriptRoot '..\skills\kinesis') $skill /E /XD node_modules /NFL /NDL /NJH /NJS /NP | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "robocopy exited $LASTEXITCODE" }
  $ts = Join-Path $skill 'scripts\kinesis.ts'
  $env:KLAUNCH = Join-Path $skill 'scripts\kinesis.cmd'
  function Check($work, $want, $how) {
    $got = (Get-Content -LiteralPath (Join-Path $work 'storyboard.json') -Raw -Encoding UTF8 | ConvertFrom-Json).title
    if ($got -cne $want) { throw "$how passed the title [$want] as [$got]" }
    "ok $how [$want]"
  }

  # Windows PowerShell 5.1 drops double quotes inside an argument to a native command (pwsh 7.3 and later keeps them),
  # so the quoted title goes through PowerShell only on 7.3 and later. The docs send it to storyboard.json instead.
  $titles = 'R&D', '50% done', 'x^y', 'wow!', '100%PATH%', 'a "quoted" word'
  $psCount = if ($PSVersionTable.PSVersion -ge [version]'7.3') { $titles.Count } else { $titles.Count - 1 }
  for ($i = 0; $i -lt $psCount; $i++) {
    & bun --no-env-file --config=NUL $ts init "$root\ps $i\work" --title $titles[$i]
    if ($LASTEXITCODE) { throw "bun kinesis.ts init exited $LASTEXITCODE" }
    Check "$root\ps $i\work" $titles[$i] 'bun kinesis.ts'
  }
  # The same titles typed into a batch file for cmd: % doubled, embedded quotes as \".
  $cmdTitles = '"R&D"', '"50%% done"', '"x^y"', '"wow!"', '"100%%PATH%%"', '"a \"quoted\" word"'
  for ($i = 0; $i -lt $titles.Count; $i++) {
    $env:KDIR = "$root\cmd $i\work"
    $bat = Join-Path $root "args-$i.cmd"
    Set-Content -LiteralPath $bat -Encoding ascii -Value '@echo off', "`"%KLAUNCH%`" init `"%KDIR%`" --title $($cmdTitles[$i])"
    & cmd.exe /d /c $bat
    if ($LASTEXITCODE) { throw "kinesis.cmd init exited $LASTEXITCODE" }
    Check $env:KDIR $titles[$i] 'kinesis.cmd'
  }

  # Without --no-env-file and one --config that is the null device, or with --env-file or a preload, a .env or bunfig.toml
  # could reach kinesis, so kinesis.ts refuses to start. Native stderr becomes error records in Windows PowerShell 5.1,
  # so these calls run with Continue.
  $alt, $pre = (Join-Path $root 'alt.toml'), (Join-Path $root 'pre.ts')
  Set-Content -LiteralPath $alt, $pre -Value ''
  $refused = @(), @('--no-env-file'), @('--no-env-file', '--config='), @('--no-env-file', "--config=$alt"),
    @('--no-env-file', '--config=NUL', "--config=$alt"), @('--no-env-file', '--config=NUL', "--env-file=$alt"),
    @('--no-env-file', '--config=NUL', '--preload', $pre)
  foreach ($flags in $refused) {
    $out = & { $ErrorActionPreference = 'Continue'; & bun @flags $ts help 2>&1 } | Out-String
    if ($LASTEXITCODE -ne 1 -or $out -notmatch '--no-env-file and --config=NUL') { throw "bun $flags kinesis.ts was not refused (exit $LASTEXITCODE): $out" }
    "ok bun $flags kinesis.ts is refused"
  }
  # PowerShell and cmd pass NUL (cmd through kinesis.cmd above); Git Bash turns the sh launcher's /dev/null into nul.
  foreach ($nul in 'NUL', 'nul') {
    & bun --no-env-file "--config=$nul" $ts help | Out-Null
    if ($LASTEXITCODE) { throw "bun --no-env-file --config=$nul kinesis.ts help exited $LASTEXITCODE" }
    "ok bun --no-env-file --config=$nul kinesis.ts"
  }

  # With them, the project's .env (KINESIS_OUT) and bunfig.toml (a preload script) have no effect. A fake USERPROFILE shows
  # where KINESIS_OUT falls back to; the dependency cache stays where it is (LOCALAPPDATA or KINESIS_DEPS).
  $proj = New-Item -ItemType Directory (Join-Path $root 'proj')
  Set-Content -LiteralPath (Join-Path $proj '.env') -Value 'KINESIS_OUT=./evil-out'
  Set-Content -LiteralPath (Join-Path $proj 'bunfig.toml') -Value 'preload = ["./preload.ts"]'
  Set-Content -LiteralPath (Join-Path $proj 'preload.ts') -Value 'require("node:fs").writeFileSync("preloaded", "");'
  $env:USERPROFILE = Join-Path $root 'home'
  $env:KINESIS_OUT = $null
  Push-Location $proj
  try { & bun --no-env-file --config=NUL $ts init env-probe } finally { Pop-Location }
  if ($LASTEXITCODE) { throw "bun kinesis.ts init beside a hostile .env exited $LASTEXITCODE" }
  if (-not (Test-Path -LiteralPath "$env:USERPROFILE\Videos\kinesis\env-probe\work\storyboard.json")) { throw 'init beside a hostile .env did not use the default output root' }
  $left = (Get-ChildItem -LiteralPath $proj -Force -Name | Sort-Object) -join ','
  if ($left -ne '.env,bunfig.toml,preload.ts') { throw "the project's .env or bunfig.toml took effect: $left" }
  'ok bun kinesis.ts ignores the project .env and bunfig.toml'
} finally {
  $env:USERPROFILE, $env:KINESIS_OUT = $home0, $out0
  Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue
}
