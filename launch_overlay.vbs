Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
backendDir = scriptDir & "\backend"
pythonwExe = backendDir & "\.venv\Scripts\pythonw.exe"
overlayScript = backendDir & "\overlay_app.py"

' LOCAL PATCH: message clair si l'installation n'a pas ete faite
If Not fso.FileExists(pythonwExe) Then
    MsgBox "Path of All 2 n'est pas installe correctement sur ce PC." & vbCrLf & vbCrLf & _
        "Relance PathOfAll2-Setup.exe (il garde tes reglages)." & vbCrLf & _
        "Details eventuels dans install-log.txt.", vbExclamation, "Path of All 2"
    WScript.Quit 1
End If

shell.CurrentDirectory = backendDir
shell.Run """" & pythonwExe & """ """ & overlayScript & """", 1, False
