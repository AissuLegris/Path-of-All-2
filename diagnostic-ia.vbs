' Double-clic : mesure le temps de reponse de l'IA gratuite (Gemini / IA locale).
Set fso = CreateObject("Scripting.FileSystemObject")
scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
CreateObject("WScript.Shell").Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -File """ & scriptDir & "\diagnostic-ia.ps1""", 1, False
