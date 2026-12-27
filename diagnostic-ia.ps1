# Diagnostic de l'IA gratuite (Gemini / IA locale) : temps de reponse de chaque type de requete.
# Double-clic sur diagnostic-ia.vbs. Resultat : diagnostic-ia-log.txt (la cle API n'y apparait pas).
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Log = Join-Path $Root "diagnostic-ia-log.txt"
$env:PYTHONIOENCODING = "utf-8"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$py = Join-Path $Root "backend\.venv\Scripts\python.exe"
Write-Host "Diagnostic de l'IA en cours (jusqu'a 10 minutes si Gemini est lent)..."
Push-Location (Join-Path $Root "backend")
"Diagnostic IA du $(Get-Date -Format 'dd/MM/yyyy HH:mm')" | Out-File $Log -Encoding utf8
& $py scripts\diagnostic_ia.py 2>&1 | ForEach-Object { "$_" | Out-File $Log -Append -Encoding utf8; Write-Host $_ }
Pop-Location
Start-Process notepad.exe $Log
