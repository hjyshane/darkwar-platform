<#
  Put a shortcut to the control program (dw-control: the automation and the
  collection in one window) on the desktop.

  It runs the checkout's own Python without a console window, so a `git pull`
  is all an update takes. Run again after moving the checkout.

  Also takes away the shortcut to dw-console.exe, the older program that is now
  the "Collection" tab. The .exe itself is left where it is.
#>
$ErrorActionPreference = "Stop"

$collector = (Resolve-Path (Join-Path $PSScriptRoot "..\..\services\collector")).Path
$python = Join-Path $collector ".venv\Scripts\pythonw.exe"
if (-not (Test-Path $python)) {
    throw "$python not found: run 'uv sync' in $collector first"
}

$desktop = [Environment]::GetFolderPath("Desktop")
$shell = New-Object -ComObject WScript.Shell
$link = $shell.CreateShortcut((Join-Path $desktop "Collector Control.lnk"))
$link.TargetPath = $python
$link.Arguments = "-m dw_collector.control"
$link.WorkingDirectory = $collector
$link.Save()
Write-Output "made $($link.FullName)"

# The old build script put it in the profile's Desktop, which is another folder
# where OneDrive has moved the desktop.
foreach ($folder in @($desktop, (Join-Path $env:USERPROFILE "Desktop")) | Select-Object -Unique) {
    $old = Join-Path $folder "Dark War Collector.lnk"
    if ((Test-Path $old) -and $shell.CreateShortcut($old).TargetPath -like "*\dw-console.exe") {
        Remove-Item $old
        Write-Output "removed $old"
    }
}
