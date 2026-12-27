# Tables de traduction pour toutes les langues du jeu (sans IA), depuis les fichiers de PoE 2.
# Necessite Node.js et le jeu installe via Steam.
# Lancer : powershell -NoProfile -ExecutionPolicy Bypass -File .\toutes-les-langues.ps1
# Journal : langues-log.txt
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Log = Join-Path $Root "langues-log.txt"
$VenvPy = Join-Path $Root "backend\.venv\Scripts\python.exe"
function Log($m) { $m | Out-File $Log -Append -Encoding utf8; Write-Host $m }
"" | Out-File $Log -Encoding utf8

# Dossier du jeu (Steam)
$libs = @()
$steam = (Get-ItemProperty "HKCU:\Software\Valve\Steam" -ErrorAction SilentlyContinue).SteamPath
if ($steam) {
    $libs += $steam
    $vdf = Join-Path $steam "steamapps\libraryfolders.vdf"
    if (Test-Path $vdf) {
        Select-String -Path $vdf -Pattern '"path"\s+"([^"]+)"' | ForEach-Object { $libs += ($_.Matches[0].Groups[1].Value -replace '\\\\', '\') }
    }
}
$PoE = $libs | ForEach-Object { Join-Path $_ "steamapps\common\Path of Exile 2" } | Where-Object { Test-Path (Join-Path $_ "Bundles2") } | Select-Object -First 1
if (-not $PoE) { Log "Path of Exile 2 (Steam) introuvable."; exit 1 }
Log "Jeu : $PoE"

$Langs = @("French", "German", "Spanish", "Portuguese", "Russian", "Thai", "Japanese", "Korean", "Traditional Chinese", "Simplified Chinese", "Turkish")
$utf8 = New-Object System.Text.UTF8Encoding $false
foreach ($L in $Langs) {
    Log "=== $L ==="
    $Export = Join-Path $Root ("_export_textes_jeu\" + ($L -replace ' ', '_'))
    New-Item -ItemType Directory -Path $Export -Force | Out-Null
    $cfg = [ordered]@{
        steam = $PoE
        files = @("data/statdescriptions/stat_descriptions.csd")
        translations = @("English", $L)
        tables = @(
            [ordered]@{ name = "BaseItemTypes"; columns = @("Id", "Name") },
            [ordered]@{ name = "ItemClasses"; columns = @("Id", "Name") },
            [ordered]@{ name = "Words"; columns = @("Text", "Text2") },
            [ordered]@{ name = "ClientStrings"; columns = @("Id", "Text") }
        )
    }
    [System.IO.File]::WriteAllText((Join-Path $Export "config.json"), ($cfg | ConvertTo-Json -Depth 10), $utf8)
    Push-Location $Export
    & npx.cmd --yes pathofexile-dat 2>&1 | Select-Object -Last 3 | Out-File $Log -Append -Encoding utf8
    Pop-Location
    & $VenvPy (Join-Path $Root "backend\scripts\update_item_translations.py") --export-dir $Export --language $L 2>&1 | Out-File $Log -Append -Encoding utf8
}

Log "=== tests ==="
& (Join-Path $Root "stop_app.ps1") | Out-Null
Push-Location (Join-Path $Root "backend")
& .\.venv\Scripts\pytest.exe -q -rfE -p no:cacheprovider 2>&1 | Select-Object -Last 15 | Out-File $Log -Append -Encoding utf8
Pop-Location
Log "Termine. Relance launch_overlay.vbs."
