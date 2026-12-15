# Review evidence from one Windows collector PC. READ-ONLY: it starts,
# stops, installs and edits nothing. Run it on BOTH collector PCs.
#
#   powershell -ExecutionPolicy Bypass -File C:\darkwar-platform\scripts\review\host-windows.ps1
#
# Elevated is better but not required: without it, BitLocker reads as
# "needs elevation" and everything else still runs.
#
# Writes <OutDir>\host-<COMPUTERNAME>.txt. Secrets never enter it: for .env
# files and environment variables only the NAMES are listed, and log lines
# are cut to 200 characters. Skim the file before it goes anywhere but this
# machine anyway - an error message can quote more than it should.
#
# The one network call is `git fetch origin main` in the main checkout, to
# say how far behind main the running code is. It moves no branch.

param(
    [string]$Repo = 'C:\darkwar-platform',
    [string]$DataDir = 'C:\DW_data',
    [string]$OutDir = (Join-Path 'C:\DW_data\review' (Get-Date -Format 'yyyy-MM-dd'))
)

$ErrorActionPreference = 'Continue'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$report = New-Object System.Collections.Generic.List[string]

function Add-Line([string]$Text) {
    $report.Add($Text)
    Write-Host $Text
}

function Add-Section([string]$Title) {
    Add-Line ''
    Add-Line "## $Title"
}

function Get-Short([string]$Text, [int]$Max = 200) {
    if ($null -eq $Text) { return '' }
    $flat = ($Text -replace '\s+', ' ').Trim()
    if ($flat.Length -gt $Max) { return $flat.Substring(0, $Max) + '...' }
    return $flat
}

# A native command's stdout and stderr as plain strings. PowerShell 5.1
# wraps redirected stderr lines in ErrorRecords and clears $?; neither matters
# here (nothing reads $?), and "$_" turns each record back into its text.
function Invoke-Native([string]$Exe, [string[]]$Arguments) {
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        return @(& $Exe @Arguments 2>&1 | ForEach-Object { "$_" })
    } finally {
        $ErrorActionPreference = $previous
    }
}

$elevated = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator)

Add-Line "# Review evidence - host $env:COMPUTERNAME"
Add-Line ("utc={0:s}Z user={1} elevated={2}" -f (Get-Date).ToUniversalTime(), $env:USERNAME, $elevated)

# ---------------------------------------------------------------- checkout
Add-Section 'main checkout'
if (Test-Path (Join-Path $Repo '.git')) {
    Invoke-Native git @('-C', $Repo, 'fetch', '--quiet', 'origin', 'main') | Out-Null
    $branch = (Invoke-Native git @('-C', $Repo, 'branch', '--show-current')) -join ''
    $head = (Invoke-Native git @('-C', $Repo, 'log', '-1', '--format=%h %cI', 'HEAD')) -join ''
    $main = (Invoke-Native git @('-C', $Repo, 'log', '-1', '--format=%h %cI', 'origin/main')) -join ''
    $counts = (Invoke-Native git @('-C', $Repo, 'rev-list', '--left-right', '--count', 'HEAD...origin/main')) -join ''
    $dirty = @(Invoke-Native git @('-C', $Repo, 'status', '--porcelain') | Where-Object { $_ }).Count
    $collectorChange = (Invoke-Native git @('-C', $Repo, 'log', '-1', '--format=%cI', 'origin/main', '--', 'services/collector')) -join ''
    Add-Line "branch=$branch (should be main)"
    Add-Line "HEAD=$head origin/main=$main ahead/behind=$counts dirty_files=$dirty"
    Add-Line "last collector change on origin/main=$collectorChange"
} else {
    Add-Line "no git checkout at $Repo"
    $collectorChange = ''
}

$collectorDir = Join-Path $Repo 'services\collector'
$uv = Get-Command uv -ErrorAction SilentlyContinue
if ($null -eq $uv) {
    $candidate = Join-Path $env:USERPROFILE '.local\bin\uv.exe'
    if (Test-Path $candidate) { $uvPath = $candidate } else { $uvPath = $null }
} else {
    $uvPath = $uv.Source
}
if ($uvPath -and (Test-Path $collectorDir)) {
    $dry = Invoke-Native $uvPath @('sync', '--locked', '--dry-run', '--directory', $collectorDir)
    Add-Line 'venv vs uv.lock (uv sync --locked --dry-run; anything but "no changes" = venv is stale):'
    foreach ($line in ($dry | Select-Object -Last 8)) { Add-Line ('  ' + (Get-Short $line)) }
} else {
    Add-Line "uv or $collectorDir not found"
}

# ---------------------------------------------------------------- tasks
Add-Section 'scheduled tasks (DarkWar-*)'
$tasks = @(Get-ScheduledTask -TaskName 'DarkWar-*' -ErrorAction SilentlyContinue)
if ($tasks.Count -eq 0) { Add-Line 'none registered' }
foreach ($task in $tasks) {
    $info = $task | Get-ScheduledTaskInfo
    Add-Line ("{0}: state={1} last_run={2:s} last_result=0x{3:X} next_run={4:s} missed={5} runas={6} logon={7}" -f `
        $task.TaskName, $task.State, $info.LastRunTime, $info.LastTaskResult, $info.NextRunTime,
        $info.NumberOfMissedRuns, $task.Principal.UserId, $task.Principal.LogonType)
}

# ---------------------------------------------------------------- processes
Add-Section 'collector processes'
$procs = @(Get-CimInstance Win32_Process | Where-Object {
        $_.CommandLine -match 'dw-collector|dw-sync|dw-notify|dw-iphone|dw-capture|ingest-dir|dumpcap|run-[A-Za-z]+\.cmd' -and
        $_.Name -notmatch '^(powershell|pwsh)\.exe$'
    })
if ($procs.Count -eq 0) { Add-Line 'none running' }
$cutoff = $null
if ($collectorChange) { $cutoff = [datetime]::Parse($collectorChange).ToUniversalTime() }
foreach ($p in ($procs | Sort-Object CreationDate)) {
    $started = $p.CreationDate.ToUniversalTime()
    $stale = ''
    if ($cutoff -and $started -lt $cutoff -and $p.Name -match 'python') {
        $stale = '  STARTED BEFORE the last collector change on main - running old code'
    }
    Add-Line ("pid={0} parent={1} {2} started={3:s}Z{4}" -f $p.ProcessId, $p.ParentProcessId, $p.Name, $started, $stale)
    Add-Line ('  ' + (Get-Short $p.CommandLine 160))
}

# ---------------------------------------------------------------- journals
Add-Section 'journals (read-only)'
$python = Join-Path $collectorDir '.venv\Scripts\python.exe'
$stats = Join-Path $PSScriptRoot 'journal_stats.py'
# The live journal is whatever DW_SQLITE_PATH says (on June_PC_home it is
# live.db, not the collector.db the older runbook names). Read that one key's
# value - a path - from the env files the services load; list every other
# .db too, since a journal nobody writes any more still holds PCAP-derived rows.
$sqlitePath = $null
foreach ($f in @((Join-Path $collectorDir '.env'), (Join-Path $Repo '.env'))) {
    if ((-not $sqlitePath) -and (Test-Path $f)) {
        $hit = Get-Content $f -Encoding UTF8 | Where-Object { $_ -match '^\s*DW_SQLITE_PATH\s*=\s*(.+?)\s*$' } | Select-Object -First 1
        if ($hit -and ($hit -match '^\s*DW_SQLITE_PATH\s*=\s*(.+?)\s*$')) {
            $value = $Matches[1].Trim('"', "'")
            if (-not [IO.Path]::IsPathRooted($value)) { $value = Join-Path $collectorDir $value }
            $sqlitePath = $value
        }
    }
}
Add-Line "DW_SQLITE_PATH=$sqlitePath"
# Live or large journals get statistics; old probe/test files get one line.
$allDbs = @(Get-ChildItem $DataDir -Filter '*.db' -File -ErrorAction SilentlyContinue)
$recent = (Get-Date).AddDays(-14)
$notable = @($allDbs | Where-Object { $_.Length -gt 50MB -or $_.LastWriteTime -gt $recent })
$rest = @($allDbs | Where-Object { $notable -notcontains $_ })
foreach ($db in $notable) {
    Add-Line ("{0}: {1:N1} GB, mtime {2:s}Z" -f $db.FullName, ($db.Length / 1GB), $db.LastWriteTimeUtc)
}
if ($rest.Count -gt 0) {
    Add-Line ("plus {0} other .db files, {1:N2} GB together, none written in 14 days and each under 50 MB" -f `
        $rest.Count, (($rest | Measure-Object Length -Sum).Sum / 1GB))
}
$journals = @(@($sqlitePath) + @($notable | ForEach-Object { $_.FullName }) |
        Where-Object { $_ -and (Test-Path $_) } | Select-Object -Unique)
if (-not (Test-Path $python)) { Add-Line "no venv python at $python" }
elseif ($journals.Count -eq 0) { Add-Line "no journal under $DataDir" }
else {
    foreach ($line in (Invoke-Native $python (@('-I', $stats) + $journals))) { Add-Line $line }
}

# ---------------------------------------------------------------- logs
Add-Section 'logs (last 3000 lines of each)'
$logDir = Join-Path $DataDir 'logs'
$pattern = 'Traceback|\bERROR\b|CRITICAL|Exception|failed='
foreach ($log in @(Get-ChildItem $logDir -Filter '*.log' -File -ErrorAction SilentlyContinue)) {
    $tail = @(Get-Content $log.FullName -Tail 3000 -Encoding UTF8 -ErrorAction SilentlyContinue)
    $hits = @($tail | Where-Object { $_ -match $pattern -and $_ -notmatch 'failed=0' })
    # mtime lags on NTFS while a writer holds the file open, so the last
    # line's own timestamp is the one to trust.
    $last = ''
    if ($tail.Count -gt 0) { $last = Get-Short $tail[-1] 60 }
    Add-Line ("{0}: {1:N1} MB, {2} matching lines in tail, last line: {3}" -f `
        $log.Name, ($log.Length / 1MB), $hits.Count, $last)
    foreach ($h in ($hits | Select-Object -Last 5)) { Add-Line ('  ' + (Get-Short $h)) }
}

# ---------------------------------------------------------------- disk
Add-Section 'disk'
foreach ($d in @(Get-PSDrive -PSProvider FileSystem | Where-Object { $_.Used -gt 0 })) {
    Add-Line ("{0}: free {1:N1} GB of {2:N1} GB" -f $d.Name, ($d.Free / 1GB), (($d.Used + $d.Free) / 1GB))
}

# ---------------------------------------------------------------- exposure
Add-Section 'exposure if this machine is lost or reached remotely'
foreach ($mount in @('C:', (Split-Path $DataDir -Qualifier)) | Select-Object -Unique) {
    try {
        $bl = Get-BitLockerVolume -MountPoint $mount -ErrorAction Stop
        Add-Line ("bitlocker {0}: protection={1} status={2}" -f $mount, $bl.ProtectionStatus, $bl.VolumeStatus)
    } catch {
        Add-Line "bitlocker ${mount}: unknown (needs elevation)"
    }
}
try {
    $mp = Get-MpComputerStatus -ErrorAction Stop
    Add-Line ("defender: realtime={0} signatures={1:s}" -f $mp.RealTimeProtectionEnabled, $mp.AntivirusSignatureLastUpdated)
} catch {
    Add-Line 'defender: unknown'
}
$ts = Get-ItemProperty 'HKLM:\System\CurrentControlSet\Control\Terminal Server' -ErrorAction SilentlyContinue
if ($ts) { Add-Line ("remote desktop: {0}" -f $(if ($ts.fDenyTSConnections -eq 0) { 'ENABLED' } else { 'off' })) }
$sshd = Get-Service sshd -ErrorAction SilentlyContinue
if ($sshd) { Add-Line "openssh server: $($sshd.Status)" } else { Add-Line 'openssh server: not installed' }
$winlogon = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon' -ErrorAction SilentlyContinue
if ($winlogon) {
    $auto = $winlogon.AutoAdminLogon -eq '1'
    $storedPassword = $null -ne $winlogon.PSObject.Properties['DefaultPassword']
    Add-Line "auto sign-in: $auto (password stored in registry: $storedPassword)"
}

$captureRoots = @($DataDir, (Join-Path $env:USERPROFILE 'Desktop'), (Join-Path $env:USERPROFILE 'Downloads'),
    (Join-Path $env:USERPROFILE 'Documents')) | Where-Object { Test-Path $_ }
foreach ($root in $captureRoots) {
    $caps = @(Get-ChildItem $root -Recurse -Depth 3 -File -Include '*.pcap', '*.pcapng' -ErrorAction SilentlyContinue)
    if ($caps.Count -gt 0) {
        $oldest = ($caps | Sort-Object LastWriteTime | Select-Object -First 1).LastWriteTime
        Add-Line ("pcaps under {0}: {1} files, {2:N2} GB, oldest {3:yyyy-MM-dd} (carry the collector UID + session signature)" -f `
            $root, $caps.Count, (($caps | Measure-Object Length -Sum).Sum / 1GB), $oldest)
    }
}

$envFiles = @(
    (Join-Path $Repo '.env'), (Join-Path $collectorDir '.env'), (Join-Path $DataDir '.env')
) + @(Get-ChildItem (Join-Path $Repo 'apps') -Directory -ErrorAction SilentlyContinue |
        ForEach-Object { Get-ChildItem $_.FullName -Filter '.env*' -File -Force -ErrorAction SilentlyContinue } |
        ForEach-Object { $_.FullName })
foreach ($f in ($envFiles | Where-Object { Test-Path $_ } | Select-Object -Unique)) {
    $names = @(Get-Content $f -Encoding UTF8 | ForEach-Object {
            if ($_ -match '^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=') { $Matches[1] }
        })
    $wide = @((Get-Acl $f).Access | Where-Object {
            $_.IdentityReference -match 'Everyone|\\Users$|Authenticated Users' -and
            $_.FileSystemRights -match 'Read|FullControl|Modify'
        } | ForEach-Object { $_.IdentityReference.Value })
    Add-Line ("env file {0}: keys=[{1}] readable_by_all_users={2}" -f $f, ($names -join ','), ($wide.Count -gt 0))
}
$secretish = 'KEY|TOKEN|SECRET|PASSWORD|SUPABASE|DISCORD|DW_'
foreach ($scope in @('User', 'Machine')) {
    $vars = @([Environment]::GetEnvironmentVariables($scope).Keys | Where-Object { $_ -match $secretish } | Sort-Object)
    Add-Line ("{0} environment variable names: [{1}]" -f $scope, ($vars -join ','))
}

# ---------------------------------------------------------------- write
New-Item -ItemType Directory -Force $OutDir | Out-Null
$outFile = Join-Path $OutDir "host-$env:COMPUTERNAME.txt"
[IO.File]::WriteAllLines($outFile, $report, [Text.UTF8Encoding]::new($false))
Write-Host ''
Write-Host "written: $outFile"
