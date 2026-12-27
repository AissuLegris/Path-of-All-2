# Path of Assistant - installation securisee (version corrigee, sans agent IA)
# Lancer depuis ce dossier :
#   powershell -NoProfile -ExecutionPolicy Bypass -File .\installer-securise.ps1
#
# Ce script :
#   1. cree l'environnement Python (backend\.venv) et installe les dependances depuis PyPI
#   2. cree backend\.env avec CLI_PROVIDER=none (aucun agent IA n'est jamais lance)
#   3. lance les tests (dont les tests du correctif)
#   4. fige les versions installees dans backend\requirements.lock.txt
#   5. ajoute le serveur MCP "poe2-oracle" a Claude Desktop (sauvegarde de l'ancien fichier avant)
# Tout est journalise dans install-log.txt.

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Backend = Join-Path $Root "backend"
$VenvPy = Join-Path $Backend ".venv\Scripts\python.exe"
$McpScript = Join-Path $Backend "mcp_server.py"
Start-Transcript -Path (Join-Path $Root "install-log.txt") -Force | Out-Null

function Step($msg) { Write-Host ""; Write-Host "==> $msg" -ForegroundColor Cyan }

try {
    # 1. Python 3.11+
    Step "Recherche de Python 3.11+"
    $Python = $null
    $cmd = Get-Command python -ErrorAction SilentlyContinue
    if ($cmd -and $cmd.Source -notlike "*WindowsApps*") { $Python = @($cmd.Source) }
    elseif (Get-Command py -ErrorAction SilentlyContinue) { $Python = @("py", "-3") }
    if (-not $Python) { throw "Python introuvable. Installe Python 3.11+ depuis python.org (case 'Add to PATH')." }
    $exe = $Python[0]; $pyArgs = @($Python | Select-Object -Skip 1)
    $ok = & $exe @pyArgs -c "import sys; print(sys.version_info >= (3, 11))"
    if ($ok -ne "True") { throw "Python 3.11 ou plus est requis." }
    & $exe @pyArgs --version

    # 2. venv + dependances
    if (-not (Test-Path $VenvPy)) {
        Step "Creation de backend\.venv"
        & $exe @pyArgs -m venv (Join-Path $Backend ".venv")
        if ($LASTEXITCODE -ne 0) { throw "Echec de la creation du venv." }
    }
    Step "Installation des dependances Python"
    & $VenvPy -m pip install --upgrade pip
    & $VenvPy -m pip install -r (Join-Path $Backend "requirements.txt")
    if ($LASTEXITCODE -ne 0) { throw "Echec de pip install." }

    # 3. .env verrouille sur CLI_PROVIDER=none
    Step "Configuration backend\.env (CLI_PROVIDER=none)"
    $envFile = Join-Path $Backend ".env"
    if (-not (Test-Path $envFile)) { Copy-Item (Join-Path $Backend ".env.example") $envFile }
    $lines = Get-Content $envFile | ForEach-Object {
        if ($_ -match '^\s*CLI_PROVIDER\s*=') { "CLI_PROVIDER=none" }
        elseif ($_ -match '^\s*CLI_FALLBACK_PROVIDER\s*=') { "CLI_FALLBACK_PROVIDER=" }
        else { $_ }
    }
    if (-not ($lines -match '^CLI_PROVIDER=none$')) { $lines = @("CLI_PROVIDER=none") + $lines }
    Set-Content -Path $envFile -Value $lines -Encoding ASCII

    # 4. Tests
    Step "Tests (pytest)"
    Push-Location $Backend
    & (Join-Path $Backend ".venv\Scripts\pytest.exe") -q
    $testCode = $LASTEXITCODE
    Pop-Location
    if ($testCode -ne 0) { Write-Warning "Certains tests ont echoue (code $testCode) : voir install-log.txt." }

    # 5. Versions figees
    Step "Versions figees dans backend\requirements.lock.txt"
    & $VenvPy -m pip freeze | Set-Content -Path (Join-Path $Backend "requirements.lock.txt") -Encoding ASCII

    # 6. Enregistrement MCP dans Claude Desktop
    Step "Enregistrement du serveur MCP poe2-oracle dans Claude Desktop"
    $cfgDirs = @()
    $roaming = Join-Path $env:APPDATA "Claude"
    if (Test-Path $roaming) { $cfgDirs += $roaming }
    $pkgRoot = Join-Path $env:LOCALAPPDATA "Packages"
    if (Test-Path $pkgRoot) {
        Get-ChildItem $pkgRoot -Directory -Filter "*Claude*" -ErrorAction SilentlyContinue | ForEach-Object {
            $d = Join-Path $_.FullName "LocalCache\Roaming\Claude"
            if (Test-Path $d) { $cfgDirs += $d }
        }
    }
    if (-not $cfgDirs) { Write-Host "Claude Desktop non detecte : etape MCP ignoree (l'overlay marche sans)." }

    $entry = [pscustomobject]@{ command = $VenvPy; args = @($McpScript) }
    $utf8 = New-Object System.Text.UTF8Encoding $false
    foreach ($dir in $cfgDirs) {
        $cfg = Join-Path $dir "claude_desktop_config.json"
        $json = $null
        if (Test-Path $cfg) {
            $stamp = Get-Date -Format "yyyyMMdd-HHmmss"
            Copy-Item $cfg "$cfg.sauvegarde-$stamp"
            Write-Host "Sauvegarde : $cfg.sauvegarde-$stamp"
            $raw = [System.IO.File]::ReadAllText($cfg)
            if ($raw.Trim()) { $json = $raw | ConvertFrom-Json }
        }
        if (-not $json) { $json = [pscustomobject]@{} }
        if (-not ($json.PSObject.Properties.Name -contains "mcpServers")) {
            $json | Add-Member -NotePropertyName mcpServers -NotePropertyValue ([pscustomobject]@{})
        }
        $json.mcpServers | Add-Member -NotePropertyName "poe2-oracle" -NotePropertyValue $entry -Force
        [System.IO.File]::WriteAllText($cfg, ($json | ConvertTo-Json -Depth 50), $utf8)
        Write-Host "MCP ajoute dans : $cfg"
    }

    Step "Termine. Quitte Claude Desktop (icone de la barre des taches > Quitter) puis relance-le."
}
catch {
    Write-Host ""
    Write-Host "ERREUR : $($_.Exception.Message)" -ForegroundColor Red
}
finally {
    Stop-Transcript | Out-Null
}
