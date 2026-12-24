# Starts HealthScope on this computer if it is not already running, then opens
# it in the default browser. Run once with -Install to add a Start menu icon:
#   powershell -ExecutionPolicy RemoteSigned -File scripts\start-healthscope.ps1 -Install
param([switch]$Install, [switch]$NoBrowser, [int]$Port = 4174)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$root = Split-Path -Parent $PSScriptRoot
$url = "http://127.0.0.1:$port/?healthscope=1"

function Install-Icon {
  # Windows shortcuts need an .ico file, which can wrap a PNG unchanged.
  $png = [IO.File]::ReadAllBytes("$root\public\icons\icon-192.png")
  $folder = Join-Path $env:LOCALAPPDATA 'HealthScope'
  New-Item -ItemType Directory -Force $folder | Out-Null
  $icon = Join-Path $folder 'healthscope.ico'
  $header = [byte[]](0, 0, 1, 0, 1, 0, 192, 192, 0, 0, 1, 0, 32, 0) +
    [BitConverter]::GetBytes([uint32]$png.Length) + [BitConverter]::GetBytes([uint32]22)
  [IO.File]::WriteAllBytes($icon, [byte[]]($header + $png))

  $path = Join-Path ([Environment]::GetFolderPath('Programs')) 'HealthScope.lnk'
  $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($path)
  $shortcut.TargetPath = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
  # RemoteSigned applies to this launch only; Windows blocks all scripts by default.
  $shortcut.Arguments = "-NoLogo -NoProfile -ExecutionPolicy RemoteSigned -File `"$PSCommandPath`""
  $shortcut.WorkingDirectory = $root
  $shortcut.IconLocation = "$icon,0"
  $shortcut.Description = 'Open HealthScope'
  $shortcut.Save()
  Write-Host "Added HealthScope to the Start menu: $path"
}

function Test-Port {
  $client = New-Object Net.Sockets.TcpClient
  try { $client.Connect('127.0.0.1', $port); $true } catch { $false } finally { $client.Dispose() }
}

function Test-HealthScope {
  try {
    $page = Invoke-WebRequest $url -UseBasicParsing -TimeoutSec 15
    $page.Content -match '<title>HealthScope</title>'
  } catch { $false }
}

if ($Install) { Install-Icon; return }

try {
  $Host.UI.RawUI.WindowTitle = 'HealthScope'
  if (-not (Test-Port)) {
    Write-Host 'Starting HealthScope. Your browser will open in a few seconds.'
    New-Item -ItemType Directory -Force "$root\.gev-logs" | Out-Null
    $env:HEALTHSCOPE_LOCAL_PILOT = '1'
    # Trust the certificates Windows trusts, which managed networks rely on.
    $env:NODE_USE_SYSTEM_CA = '1'
    $command = "npm.cmd run dev -- --host 127.0.0.1 --port $port --strictPort"
    $server = Start-Process cmd.exe -WorkingDirectory $root -WindowStyle Hidden -PassThru `
      -ArgumentList "/d /s /c `"$command >> .gev-logs\healthscope-$port.log 2>&1`""
  }

  $deadline = (Get-Date).AddSeconds(90)
  while (-not (Test-HealthScope)) {
    if ($server -and $server.HasExited) { throw 'HealthScope stopped while it was starting.' }
    if ((Get-Date) -gt $deadline) {
      throw "HealthScope did not answer. Another program may be using port $port."
    }
    Start-Sleep -Milliseconds 500
  }
  if (-not $NoBrowser) { Start-Process $url }
} catch {
  Write-Host ''
  Write-Host "HealthScope could not open. $($_.Exception.Message)" -ForegroundColor Yellow
  Write-Host "Details are in $root\.gev-logs\healthscope-$port.log"
  Read-Host 'Press Enter to close this window'
  exit 1
}
