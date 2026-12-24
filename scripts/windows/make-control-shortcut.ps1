<#
  Put a shortcut to the automation control program (dw-control) on the desktop.

  It runs the checkout's own Python without a console window, so a `git pull`
  is all an update takes. Run again after moving the checkout.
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
