# Windows CI: kinesis.ps1 (from PowerShell) and kinesis.cmd (from cmd) must pass titles holding shell metacharacters
# exactly, from a skill copy whose path holds spaces and a non-ASCII letter. Run it under pwsh and Windows PowerShell 5.1.
# Needs the dependency cache that an earlier launcher run installed. Usage: & dev/win-args.ps1
$ErrorActionPreference = 'Stop'
$root = "C:\Temp\k$([char]0xEF)nesis test\ps$($PSVersionTable.PSVersion.Major)"
$skill = Join-Path $root 'skill copy'
if (Test-Path -LiteralPath $root) { Remove-Item -LiteralPath $root -Recurse -Force }
robocopy (Join-Path $PSScriptRoot '..\skills\kinesis') $skill /E /XD node_modules /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { throw "robocopy exited $LASTEXITCODE" }
$env:KLAUNCH = Join-Path $skill 'scripts\kinesis.cmd'

$titles = 'R&D', '50% done', 'a "quoted" word', 'x^y', 'wow!', '100%PATH%'
# The same titles typed into a batch file for cmd: % doubled, embedded quotes as \".
$cmdTitles = '"R&D"', '"50%% done"', '"a \"quoted\" word"', '"x^y"', '"wow!"', '"100%%PATH%%"'
function Check($work, $want, $how) {
  $got = (Get-Content -LiteralPath (Join-Path $work 'storyboard.json') -Raw -Encoding UTF8 | ConvertFrom-Json).title
  if ($got -cne $want) { throw "$how passed the title [$want] as [$got]" }
  "ok $how [$want]"
}
for ($i = 0; $i -lt $titles.Count; $i++) {
  # A trailing backslash too: Windows PowerShell 5.1 would turn it into an escaped quote on a native command line.
  & (Join-Path $skill 'scripts\kinesis.ps1') init "$root\ps $i\work\" --title $titles[$i]
  if ($LASTEXITCODE) { throw "kinesis.ps1 init exited $LASTEXITCODE" }
  Check "$root\ps $i\work" $titles[$i] 'kinesis.ps1'

  $env:KDIR = "$root\cmd $i\work"
  $bat = Join-Path ([IO.Path]::GetTempPath()) "kinesis-args-$i.cmd"
  Set-Content -LiteralPath $bat -Encoding ascii -Value '@echo off', "`"%KLAUNCH%`" init `"%KDIR%`" --title $($cmdTitles[$i])"
  & cmd.exe /d /c $bat
  if ($LASTEXITCODE) { throw "kinesis.cmd init exited $LASTEXITCODE" }
  Check $env:KDIR $titles[$i] 'kinesis.cmd'
}
Remove-Item -LiteralPath $root -Recurse -Force
