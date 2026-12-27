# Diagnostic : resultat detaille des tests + presence de Node.js et Path of Building 2.
# Lancer : powershell -NoProfile -ExecutionPolicy Bypass -File .\diagnostic.ps1
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Out = Join-Path $Root "diagnostic-log.txt"
Set-Location (Join-Path $Root "backend")
"=== pytest ===" | Out-File $Out -Encoding utf8
& .\.venv\Scripts\pytest.exe -q -rfE -p no:cacheprovider 2>&1 | Out-File $Out -Append -Encoding utf8
"=== node ===" | Out-File $Out -Append -Encoding utf8
$node = Get-Command node -ErrorAction SilentlyContinue
if ($node) { (& node --version) | Out-File $Out -Append -Encoding utf8 } else { "node absent" | Out-File $Out -Append -Encoding utf8 }
"=== pob2 ===" | Out-File $Out -Append -Encoding utf8
& .\.venv\Scripts\python.exe -c "from app.pob_engine import find_pob2_install; print(find_pob2_install())" 2>&1 | Out-File $Out -Append -Encoding utf8
Write-Host "Termine : diagnostic-log.txt"
