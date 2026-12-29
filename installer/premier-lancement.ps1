# Path of All 2 - fin d'installation (lancé par le Setup.exe, une seule fois).
# Crée l'environnement Python de l'appli à partir du Python et des paquets fournis : aucun
# téléchargement, aucun droit administrateur. Journal : install-log.txt
$ErrorActionPreference = "Stop"
# LOCAL PATCH 2.0.1 : Windows PowerShell 5 transforme chaque ligne que Python ou pip
# ecrit sur stderr en erreur, ce qui arretait l'installation au premier avertissement.
# Les programmes externes sont donc lances par Run, et seul leur code de sortie compte.
function Run([string]$Exe, [string[]]$ArgList) {
    $old = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try { & $Exe @ArgList 2>&1 | ForEach-Object { "$_" } | Out-File $Log -Append -Encoding utf8 }
    finally { $ErrorActionPreference = $old }
    return $LASTEXITCODE
}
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
    $code = Run $Py @("-m", "venv", $Venv)
    if ($code -ne 0 -or -not (Test-Path $VenvPy)) { throw "La création de l'environnement Python a échoué." }
    Log "Installation des paquets (hors ligne)..."
    $code = Run $VenvPy @("-m", "pip", "install", "--no-index", "--disable-pip-version-check",
        "--find-links", (Join-Path $Root "wheels"), "-r", (Join-Path $Root "backend\requirements.txt"))
    if ($code -ne 0) { throw "L'installation des paquets Python a échoué." }
    Log "Terminé."
} catch {
    Log "ERREUR : $_"
    Add-Type -AssemblyName PresentationFramework
    [System.Windows.MessageBox]::Show(
        "L'installation de Path of All 2 n'a pas pu se terminer :`n$_`n`nDétails : $Log",
        "Path of All 2", "OK", "Error") | Out-Null
    exit 1
}
