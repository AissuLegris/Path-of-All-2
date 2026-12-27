# Mise a jour de Path of Assistant en un clic (double-clic sur mise-a-jour.vbs) :
# arret du serveur, tests, reconstruction de l'interface si son code a change, relance de l'overlay.
# Option : -ForcerInterface pour reconstruire l'interface meme sans changement.
# Journal : mise-a-jour-log.txt
param([switch]$ForcerInterface)
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Log = Join-Path $Root "mise-a-jour-log.txt"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$env:PYTHONIOENCODING = "utf-8"
function Log($m) { $m | Out-File $Log -Append -Encoding utf8; Write-Host $m }
"Mise a jour du $(Get-Date -Format 'dd/MM/yyyy HH:mm')" | Out-File $Log -Encoding utf8
$bilan = @()

Log "=== 1/4 Arret du serveur ==="
& (Join-Path $Root "stop_app.ps1") | Out-File $Log -Append -Encoding utf8

Log "=== 2/4 Tests ==="
$pytest = Join-Path $Root "backend\.venv\Scripts\pytest.exe"
$venvPy = Join-Path $Root "backend\.venv\Scripts\python.exe"
if (Test-Path $venvPy) {
    # Paquets Python ajoutés par une mise à jour (ex. cryptography pour les mises à jour signées)
    & $venvPy -m pip install -q -r (Join-Path $Root "backend\requirements.txt") 2>&1 | Select-Object -Last 3 | Out-File $Log -Append -Encoding utf8
}
if (Test-Path $pytest) {
    Push-Location (Join-Path $Root "backend")
    $out = & $pytest -q -rfE -p no:cacheprovider 2>&1 | Select-Object -Last 15
    $code = $LASTEXITCODE
    Pop-Location
    $out | Out-File $Log -Append -Encoding utf8
    $resume = ($out | Select-Object -Last 1)
    if ($code -eq 0) { $bilan += "Tests : OK ($resume)" } else { $bilan += "Tests : ECHEC ($resume) - voir mise-a-jour-log.txt" }
} else {
    $bilan += "Tests : impossibles, installation manquante (lance installer-securise.ps1)"
}

Log "=== 3/4 Interface ==="
$front = Join-Path $Root "frontend"
$index = Join-Path $front "out\index.html"
$src = Get-ChildItem (Join-Path $front "src") -Recurse -File | Sort-Object LastWriteTime -Descending | Select-Object -First 1
$aJour = (Test-Path $index) -and ($src.LastWriteTime -le (Get-Item $index).LastWriteTime)
if ($aJour -and -not $ForcerInterface) {
    $bilan += "Interface : deja a jour"
} elseif (-not (Get-Command npm.cmd -ErrorAction SilentlyContinue)) {
    $bilan += "Interface : Node.js absent, reconstruction impossible"
} else {
    Push-Location $front
    Remove-Item Env:NEXT_PUBLIC_API_URL -ErrorAction SilentlyContinue
    & npm.cmd run build 2>&1 | Select-Object -Last 25 | Out-File $Log -Append -Encoding utf8
    $code = $LASTEXITCODE
    Pop-Location
    if ($code -eq 0) { $bilan += "Interface : reconstruite" } else { $bilan += "Interface : ECHEC de la reconstruction - voir mise-a-jour-log.txt" }
}

Log "=== 4/4 Relance de l'overlay ==="
Start-Process -FilePath "wscript.exe" -ArgumentList "`"$(Join-Path $Root 'launch_overlay.vbs')`""
$bilan += "Overlay : relance"

$bilan | ForEach-Object { Log $_ }
Add-Type -AssemblyName System.Windows.Forms
$icone = if ($bilan -match "ECHEC|impossible") { "Warning" } else { "Information" }
[System.Windows.Forms.MessageBox]::Show(($bilan -join "`r`n"), "Path of Assistant - mise a jour", "OK", $icone) | Out-Null
