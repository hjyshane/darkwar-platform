# Run the review's read-only evidence queries (scripts\review\sql\*.sql)
# against PRODUCTION, one file at a time, and save each result as JSON.
#
#   powershell -ExecutionPolicy Bypass -File C:\darkwar-platform\scripts\review\prod-evidence.ps1
#
# Every file is a single SELECT over catalogues and statistics views; none
# writes. They are still run one at a time with a pause between, and off-hours
# is kinder: introspection has saturated the micro instance before
# (docs/runbooks/traps.md, 2026-08-08).
#
# Needs the CLI linked to the project, which only the main checkout is
# (`supabase link`, once). Works with the 2.x CLI (`--linked`) and 3.x
# (`--remote`); the flag is picked from `db query --help`.
#
# Output: <OutDir>\NN_name.json plus 00_migration_list.txt. Results hold
# alliance and player names (13, 11) and relation names, no secrets - see
# each file's header for what it leaves out.

param(
    [string]$Workdir = 'C:\darkwar-platform',
    [string]$OutDir = (Join-Path 'C:\DW_data\review' (Get-Date -Format 'yyyy-MM-dd')),
    [int]$PauseSeconds = 3
)

$ErrorActionPreference = 'Continue'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$utf8 = [Text.UTF8Encoding]::new($false)

if (-not (Get-Command supabase -ErrorAction SilentlyContinue)) {
    Write-Output 'FAIL: supabase CLI not on PATH'
    exit 1
}
$help = (& supabase db query --help 2>&1 | ForEach-Object { "$_" }) -join "`n"
if ($help -match '--linked') { $target = '--linked' }
elseif ($help -match '--remote') { $target = '--remote' }
else {
    Write-Output 'FAIL: this supabase CLI has no `db query --linked` or `--remote`'
    exit 1
}

New-Item -ItemType Directory -Force $OutDir | Out-Null
$sqlDir = Join-Path $PSScriptRoot 'sql'
$failed = 0

$list = & supabase migration list $target --workdir $Workdir 2>&1 | ForEach-Object { "$_" }
[IO.File]::WriteAllLines((Join-Path $OutDir '00_migration_list.txt'), [string[]]$list, $utf8)
Write-Output "00_migration_list.txt written"

foreach ($file in (Get-ChildItem $sqlDir -Filter '*.sql' | Sort-Object Name)) {
    $out = Join-Path $OutDir ($file.BaseName + '.json')
    # stdout only: stderr (progress, the Docker noise this CLI prints) stays
    # on the console instead of corrupting the JSON.
    $json = & supabase db query $target --workdir $Workdir --output-format json -f $file.FullName
    if ($LASTEXITCODE -ne 0) {
        $failed++
        Write-Output "FAIL $($file.Name) (exit $LASTEXITCODE) - see the error above"
    } else {
        [IO.File]::WriteAllText($out, ([string[]]$json -join "`n"), $utf8)
        Write-Output ("ok   {0} -> {1:N0} bytes" -f $file.Name, (Get-Item $out).Length)
    }
    Start-Sleep -Seconds $PauseSeconds
}

Write-Output ''
Write-Output "$failed failed; output in $OutDir"
if ($failed -gt 0) { exit 1 }
