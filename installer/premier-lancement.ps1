# Path of All 2 - fin d'installation (lancé par le Setup.exe, une seule fois).
# Crée l'environnement Python de l'appli à partir du Python et des paquets fournis : aucun
# téléchargement, aucun droit administrateur. Journal : install-log.txt
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$Log = Join-Path $Root "install-log.txt"
$Py = Join-Path $Root "python\python.exe"
$Venv = Join-Path $Root "backend\.venv"
$VenvPy = Join-Path $Venv "Scripts\python.exe"
function Log($m) { "$(Get-Date -Format 'HH:mm:ss') $m" | Out-File $Log -Append -Encoding utf8 }

try {
    "Installation de Path of All 2 du $(Get-Date -Format 'dd/MM/yyyy HH:mm')" | Out-File $Log -Encoding utf8
    if (-not (Test-Path $Py)) { throw "Python fourni introuvable ($Py)." }
    if (Test-Path $Venv) {
        Log "Ancien environnement trouvé : remplacé."
        Remove-Item -Recurse -Force $Venv
    }
    Log "Création de l'environnement Python..."
    & $Py -m venv $Venv 2>&1 | Out-File $Log -Append -Encoding utf8
    if (-not (Test-Path $VenvPy)) { throw "La création de l'environnement Python a échoué." }
    Log "Installation des paquets (hors ligne)..."
    & $VenvPy -m pip install --no-index --find-links (Join-Path $Root "wheels") `
        -r (Join-Path $Root "backend\requirements.txt") 2>&1 | Out-File $Log -Append -Encoding utf8
    if ($LASTEXITCODE -ne 0) { throw "L'installation des paquets Python a échoué." }
    Log "Terminé."
} catch {
    Log "ERREUR : $_"
    Add-Type -AssemblyName PresentationFramework
    [System.Windows.MessageBox]::Show(
        "L'installation de Path of All 2 n'a pas pu se terminer :`n$_`n`nDétails : $Log",
        "Path of All 2", "OK", "Error") | Out-Null
    exit 1
}
