' Double-clic : met a jour Path of Assistant (tests, interface, relance de l'overlay).
Set fso = CreateObject("Scripting.FileSystemObject")
scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
CreateObject("WScript.Shell").Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -File """ & scriptDir & "\mise-a-jour.ps1""", 1, False
