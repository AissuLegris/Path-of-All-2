$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$PortFile = Join-Path $RootDir "backend\data\server_port.txt"
$Ports = @(8765..8775)
if (Test-Path $PortFile) {
    $saved = (Get-Content -Path $PortFile -Raw -ErrorAction SilentlyContinue).Trim()
    if ($saved -match '^\d+$') { $Ports = @([int]$saved) + $Ports }
}

# Only stop THIS installation's uvicorn process — never a foreign service sharing port 8765,
# and (LOCAL PATCH 2.0.2) never the server of another copy of the app (dev folder, second install).
$RootId = [IO.Path]::GetFullPath($RootDir).ToLower().TrimEnd('\', '/')
function Test-OwnServer([int]$CheckPort, $Proc) {
    try {
        $r = Invoke-WebRequest -Uri "http://127.0.0.1:$CheckPort/api/health" -UseBasicParsing -TimeoutSec 2
        $json = $r.Content | ConvertFrom-Json
        if ($json.app_root) { return ("$($json.app_root)".ToLower().TrimEnd('\', '/') -eq $RootId) }
    } catch {}
    # No answer (busy or stuck server): fall back on where its Python lives
    $paths = @($Proc.ExecutablePath)
    $parent = Get-CimInstance Win32_Process -Filter "ProcessId = $($Proc.ParentProcessId)" -ErrorAction SilentlyContinue
    if ($parent) { $paths += $parent.ExecutablePath }
    foreach ($p in $paths) {
        if ($p -and $p.ToLower().StartsWith($RootId + '\')) { return $true }
    }
    return $false
}
$Stopped = @{}
foreach ($p in ($Ports | Select-Object -Unique)) {
    $conns = Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue
    foreach ($c in $conns) {
        $procId = $c.OwningProcess
        if (-not $procId -or $Stopped.ContainsKey($procId)) { continue }
        $proc = Get-CimInstance Win32_Process -Filter "ProcessId = $procId" -ErrorAction SilentlyContinue
        if ($proc -and $proc.CommandLine -match 'uvicorn.*app\.main:app' -and (Test-OwnServer $p $proc)) {
            Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue
            $Stopped[$procId] = $true
        }
    }
}
Write-Output "Path of All 2 background server stopped."
