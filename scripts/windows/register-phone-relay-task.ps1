# Register DarkWar-PhoneRelay: the WireGuard relay a phone's game traffic
# passes through, so DarkWar-Capture sees it without a cable.
#
# ASCII only. Windows PowerShell 5.1 reads a .ps1 without a BOM as ANSI.
#
#   .\scripts\windows\register-phone-relay-task.ps1            register and start
#   .\scripts\windows\register-phone-relay-task.ps1 -Remove    stop and unregister
#   ... -OpenFirewall   also let phones on this network reach UDP 51820
#
# Then show_phone_relay_qr.py puts the tunnel on the phone.
#
# Run it again to restart the relay. Do not use Stop-ScheduledTask for that:
# it ends wscript only and leaves the relay underneath running.
#
# Same shape as register-iphone-task.ps1: at logon, plus a time trigger whose
# 5-minute repetition only ever revives a dead one, no window, a log file.
# See docs/runbooks/iphone-wifi-capture.md.

[CmdletBinding()]
param(
    [string]$ScriptDir = 'C:\DW_data',
    [string]$LogDir = 'C:\DW_data\logs',
    [string]$TaskName = 'DarkWar-PhoneRelay',
    [switch]$OpenFirewall,
    [switch]$Remove
)

$ErrorActionPreference = 'Stop'
$port = 51820  # mitmproxy's WireGuard default, and the Endpoint in the phone

$identity = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $identity.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-Output 'FAIL: run this from an elevated PowerShell (registering tasks needs it).'
    exit 1
}

$cmd = Join-Path $ScriptDir ('run-' + $TaskName + '.cmd')
$addon = Join-Path $ScriptDir 'phone_relay_log.py'
$log = Join-Path $LogDir 'phone-relay.log'
$rule = 'DarkWar phone relay (UDP 51820)'

function Stop-Relay {
    Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    # The addon's path is on the command line of every process from cmd's
    # child down; the .cmd's path is on wscript's and cmd's. Matching on those
    # leaves any other python or mitmproxy on this machine alone.
    Get-CimInstance Win32_Process |
        Where-Object {
            $_.Name -in 'wscript.exe', 'cmd.exe', 'mitmdump.exe', 'python.exe' -and
            $_.CommandLine -and
            ($_.CommandLine.Contains($cmd) -or $_.CommandLine.Contains($addon))
        } |
        ForEach-Object {
            Write-Output ('kill  pid ' + $_.ProcessId + ' (' + $_.Name + ')')
            Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
        }
    Start-Sleep -Seconds 2
}

if ($Remove) {
    Stop-Relay
    if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
        Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
    }
    Get-NetFirewallRule -DisplayName $rule -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    Write-Output ('removed ' + $TaskName + '. Turn the tunnel off on the phone too.')
    exit 0
}

# Everything that can fail comes before the running relay is touched.
$source = Join-Path $PSScriptRoot 'phone_relay_log.py'
if (-not (Test-Path $source)) {
    Write-Output ('FAIL: ' + $source + ' is missing. Pull main first.')
    exit 1
}
$mitmdump = Join-Path (& uv tool dir --bin) 'mitmdump.exe'
if (-not (Test-Path $mitmdump)) {
    Write-Output 'FAIL: mitmdump is not installed. Run: uv tool install mitmproxy'
    exit 1
}
New-Item -ItemType Directory -Force -Path $ScriptDir, $LogDir | Out-Null

$launcher = Join-Path $ScriptDir 'run-hidden.vbs'
if (-not (Test-Path $launcher)) {
    $vbs = @(
        'Option Explicit'
        'Dim shell, code'
        'If WScript.Arguments.Count < 1 Then WScript.Quit 2'
        'Set shell = CreateObject("WScript.Shell")'
        'code = shell.Run(WScript.Arguments(0), 0, True)'
        'WScript.Quit code'
    )
    [IO.File]::WriteAllLines($launcher, $vbs, [Text.UTF8Encoding]::new($false))
}

# The relay's connections leave by the default route. If dumpcap listens on
# another adapter the phone's game works and nothing is collected.
$captureCmd = Join-Path $ScriptDir 'run-Capture.cmd'
$route = Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue |
    Sort-Object { $_.RouteMetric + $_.InterfaceMetric } | Select-Object -First 1
$adapter = if ($route) { Get-NetAdapter -InterfaceIndex $route.InterfaceIndex -ErrorAction SilentlyContinue }
if (-not (Test-Path $captureCmd)) {
    Write-Output ('WARN: no ' + $captureCmd + '. Without DarkWar-Capture nothing is collected (register-tasks.ps1).')
} elseif ($adapter -and -not (Get-Content $captureCmd -Raw).Contains($adapter.InterfaceGuid)) {
    Write-Output ('WARN: DarkWar-Capture listens on another adapter than ' + $adapter.InterfaceDescription + ', which the relay uses.')
    Write-Output '      A VPN on this PC? Turn it off, or re-register capture on this adapter.'
}

# Hidden, so Windows' own firewall prompt would be easy to miss. LocalSubnet:
# only devices on this network can reach the port, on any network profile.
if ($OpenFirewall -and -not (Get-NetFirewallRule -DisplayName $rule -ErrorAction SilentlyContinue)) {
    New-NetFirewallRule -DisplayName $rule -Direction Inbound -Action Allow `
        -Protocol UDP -LocalPort $port -RemoteAddress LocalSubnet | Out-Null
    Write-Output ('firewall: allowed ' + $rule + ' from this network')
}

Stop-Relay
$holder = Get-NetUDPEndpoint -LocalPort $port -ErrorAction SilentlyContinue | Select-Object -First 1
if ($holder) {
    Write-Output ('FAIL: UDP ' + $port + ' is in use by pid ' + $holder.OwningProcess + '.')
    Write-Output '      A mitmdump started by hand? Stop it and run this again.'
    exit 1
}

# Copied, so the task does not depend on which branch the checkout is on.
Copy-Item $source $addon -Force

# termlog_verbosity=warn and flow_detail=0 are NOT cosmetic. At info,
# mitmdump writes the phone's private key and every host the phone looks up
# into the log. The addon logs the game addresses instead.
#
# strip_ech=false: by default mitmproxy edits the phone's DNS answers, and
# fails with a traceback in the log on some of them. This relay edits nothing.
$body = @(
    '@echo off'
    'chcp 65001 >nul'
    'set PYTHONIOENCODING=utf-8'
    ('cd /d "' + $ScriptDir + '"')
    ('"' + $mitmdump + '" --mode wireguard --ignore-hosts ".*" --set termlog_verbosity=warn --set flow_detail=0 --set strip_ech=false -s "' + $addon + '" >> "' + $log + '" 2>&1')
)
[IO.File]::WriteAllLines($cmd, $body, [Text.UTF8Encoding]::new($false))

$settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
    -ExecutionTimeLimit (New-TimeSpan -Seconds 0) `
    -MultipleInstances IgnoreNew

# Both triggers carry the repetition, for the reasons in register-tasks.ps1:
# the logon one is not armed until the next logon, the time one is at once.
$revive = New-ScheduledTaskTrigger -Once -At (Get-Date) `
    -RepetitionInterval (New-TimeSpan -Minutes 5) `
    -RepetitionDuration (New-TimeSpan -Days 3650)
$logon = New-ScheduledTaskTrigger -AtLogOn
$logon.Repetition = $revive.Repetition

$action = New-ScheduledTaskAction -Execute 'wscript.exe' `
    -Argument ('//B //Nologo "' + $launcher + '" "' + $cmd + '"') `
    -WorkingDirectory $ScriptDir

$user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger @($logon, $revive) `
    -Settings $settings -Principal $principal -Force -ErrorAction Stop | Out-Null
$next = (Get-ScheduledTaskInfo -TaskName $TaskName).NextRunTime
if (-not $next) {
    Write-Output ('FAIL: ' + $TaskName + ' has no next run time - a dead relay would stay dead until the next logon')
    exit 1
}
Write-Output ('registered ' + $TaskName + ' for ' + $user + ' (next revive check ' + $next + ')')

# Running is not the same as listening: check the port, not the task state.
Start-ScheduledTask -TaskName $TaskName -ErrorAction Stop
$deadline = (Get-Date).AddSeconds(30)
while (-not (Get-NetUDPEndpoint -LocalPort $port -ErrorAction SilentlyContinue)) {
    if ((Get-Date) -gt $deadline) {
        Write-Output ('FAIL: started, but nothing listens on UDP ' + $port + ' after 30s')
        Write-Output ("      why:  Get-Content '" + $log + "' -Tail 20")
        exit 1
    }
    Start-Sleep -Milliseconds 500
}
Write-Output ('OK    listening on UDP ' + $port)
Write-Output ('      log: ' + $log)
