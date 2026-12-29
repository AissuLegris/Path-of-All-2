param([switch]$NoBrowser)
$ErrorActionPreference = "SilentlyContinue"
$DefaultPort = 8765
$MaxPort = 8775
$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$BackendDir = Join-Path $RootDir "backend"
$DataDir = Join-Path $BackendDir "data"
$PortFile = Join-Path $DataDir "server_port.txt"
$PythonExe = Join-Path $BackendDir ".venv\Scripts\python.exe"
$RootId = [IO.Path]::GetFullPath($RootDir).ToLower().TrimEnd('\', '/')

# Refresh PATH from the registry so tools installed by winget (e.g. agy) are found
# immediately without signing out of Windows.
$UserPath = [Environment]::GetEnvironmentVariable("Path", "User")
$MachinePath = [Environment]::GetEnvironmentVariable("Path", "Machine")
$ExtraPaths = @(
    (Join-Path $env:LOCALAPPDATA "Microsoft\WinGet\Links")
)
$WinGetPackages = Join-Path $env:LOCALAPPDATA "Microsoft\WinGet\Packages"
if (Test-Path $WinGetPackages) {
    $AgyPkgDirs = Get-ChildItem -Path $WinGetPackages -Directory -Filter "Google.AntigravityCLI*" -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending |
        Select-Object -ExpandProperty FullName
    if ($AgyPkgDirs) { $ExtraPaths += $AgyPkgDirs }
}
$CombinedPaths = @($UserPath, $MachinePath) + $ExtraPaths + @($env:PATH) |
    Where-Object { $_ } |
    ForEach-Object { $_ -split ';' } |
    Where-Object { $_ -and (Test-Path $_) } |
    Select-Object -Unique
if ($CombinedPaths) {
    $env:PATH = ($CombinedPaths -join ';')
}

function Test-ServerReady {
    param([int]$CheckPort)
    try {
        $r = Invoke-WebRequest -Uri "http://127.0.0.1:$CheckPort/api/health" -UseBasicParsing -TimeoutSec 2
        if ($r.StatusCode -ne 200) { return $false }
        $json = $r.Content | ConvertFrom-Json
        # LOCAL PATCH 2.0.2: only a server of THIS installation counts (not the dev copy or a
        # second install that happens to use the same ports)
        if ($json.status -ne "ok" -or -not $json.app_root) { return $false }
        return ("$($json.app_root)".ToLower().TrimEnd('\', '/') -eq $RootId)
    } catch {
        return $false
    }
}

function Test-PortFree {
    param([int]$CheckPort)
    $listener = $null
    try {
        $listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $CheckPort)
        $listener.Start()
        return $true
    } catch {
        return $false
    } finally {
        if ($listener) { $listener.Stop() }
    }
}

function Find-RunningPort {
    $candidates = @()
    if (Test-Path $PortFile) {
        $saved = (Get-Content -Path $PortFile -Raw -ErrorAction SilentlyContinue).Trim()
        if ($saved -match '^\d+$') { $candidates += [int]$saved }
    }
    $candidates += ($DefaultPort..$MaxPort)
    foreach ($p in ($candidates | Select-Object -Unique)) {
        $listening = Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue
        if ($listening -and (Test-ServerReady -CheckPort $p)) { return $p }
    }
    return $null
}

function Find-FreePort {
    # LOCAL PATCH 2.0.3: the last port first, so an open window finds the server again
    if (Test-Path $PortFile) {
        $saved = (Get-Content -Path $PortFile -Raw -ErrorAction SilentlyContinue).Trim()
        if ($saved -match '^\d+$' -and (Test-PortFree -CheckPort ([int]$saved))) { return [int]$saved }
    }
    foreach ($p in ($DefaultPort..$MaxPort)) {
        if (Test-PortFree -CheckPort $p) { return $p }
    }
    return $DefaultPort
}

# Give the server a moment to finish sending the restart response before stopping it.
if ($NoBrowser) { Start-Sleep -Milliseconds 800 }

$RunningPort = Find-RunningPort

# An in-app update leaves this file: the running server still has the old code, so stop it first.
# "pip" means the Python packages changed too; they can only be replaced while the server is stopped.
$UpdateFlag = Join-Path $DataDir "update_pending.txt"
if (Test-Path $UpdateFlag) {
    # LOCAL PATCH 2.0.3: always stop this installation's server, even one too old to say which
    # installation it belongs to (stop_app.ps1 then recognises it by where its Python lives),
    # and wait for its port, so the new server comes back on the same address as the open page.
    & (Join-Path $RootDir "stop_app.ps1") | Out-Null
    $OldPort = $RunningPort
    if (-not $OldPort -and (Test-Path $PortFile)) {
        $saved = (Get-Content -Path $PortFile -Raw -ErrorAction SilentlyContinue).Trim()
        if ($saved -match '^\d+$') { $OldPort = [int]$saved }
    }
    if ($OldPort) {
        for ($i = 0; ($i -lt 50) -and -not (Test-PortFree -CheckPort $OldPort); $i++) { Start-Sleep -Milliseconds 200 }
    }
    $RunningPort = $null
    if ((Get-Content -Path $UpdateFlag -Raw).Trim() -eq "pip") {
        & $PythonExe -m pip install -r (Join-Path $BackendDir "requirements.txt") | Out-Null
        if ($LASTEXITCODE -eq 0) { Remove-Item -Path $UpdateFlag -Force }
    } else {
        Remove-Item -Path $UpdateFlag -Force
    }
}

if ($RunningPort) {
    $Port = $RunningPort
} else {
    $Port = Find-FreePort
    if (-not (Test-Path $DataDir)) { New-Item -ItemType Directory -Path $DataDir -Force | Out-Null }
    Set-Content -Path $PortFile -Value "$Port" -NoNewline

    # LOCAL PATCH 2.0.2: the server's messages go to backend\data\server.log (overwritten at each start)
    Start-Process -FilePath $PythonExe `
        -ArgumentList "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "$Port" `
        -WorkingDirectory $BackendDir `
        -WindowStyle Hidden `
        -RedirectStandardError (Join-Path $DataDir "server.log") `
        -RedirectStandardOutput (Join-Path $DataDir "server-out.log")

    for ($i = 0; $i -lt 30; $i++) {
        Start-Sleep -Milliseconds 400
        if (Test-ServerReady -CheckPort $Port) { break }
    }
}

$Url = "http://127.0.0.1:$Port"

if (-not $NoBrowser) {
    # Respect the "Open in standalone window" choice from backend/data/app_settings.json (default on)
    $OpenInAppWindow = $true
    $AppSettingsPath = Join-Path $BackendDir "data\app_settings.json"
    if (Test-Path $AppSettingsPath) {
        try {
            $AppSettings = Get-Content -Path $AppSettingsPath -Raw | ConvertFrom-Json
            if ($AppSettings.open_in_app_window -eq $false) {
                $OpenInAppWindow = $false
            }
        } catch {}
    }

    if ($OpenInAppWindow) {
        # Launch in standalone desktop app mode (no address bar, no tabs)
        $BrowserPaths = @(
            "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
            "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
            "$env:LocalAppData\Google\Chrome\Application\chrome.exe",
            "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
            "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
        )
        $Browser = $BrowserPaths | Where-Object { Test-Path $_ } | Select-Object -First 1
    } else {
        $Browser = $null
    }

    if ($Browser) {
        Start-Process -FilePath $Browser -ArgumentList "--app=$Url", "--window-size=1180,820"
    } else {
        Start-Process $Url
    }
}
