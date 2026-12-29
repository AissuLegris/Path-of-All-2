; Path of All 2 - installateur Windows tout-en-un (Inno Setup 6)
; Python, paquets Python, interface et Path of Building 2 inclus : rien d'autre à installer.
; Construit par .github/workflows/release.yml avec /DMyAppVersion=... /DSourceDir=...

#ifndef MyAppVersion
  #define MyAppVersion "2.0.4"
#endif
#ifndef SourceDir
  #define SourceDir "..\dist\stage\PathOfAll2"
#endif
#ifndef OutputDir
  #define OutputDir "..\dist"
#endif

[Setup]
AppId={{5B7E3F2A-9C41-4E8D-B6A0-2D19C7F4E8A3}
AppName=Path of All 2
AppVersion={#MyAppVersion}
AppVerName=Path of All 2 {#MyAppVersion}
AppPublisher=AissuLegris
AppPublisherURL=https://github.com/AissuLegris/Path-of-All-2
AppSupportURL=https://github.com/AissuLegris/Path-of-All-2/issues
AppUpdatesURL=https://github.com/AissuLegris/Path-of-All-2/releases
DefaultDirName={localappdata}\PathOfAll2
DefaultGroupName=Path of All 2
PrivilegesRequired=lowest
DisableProgramGroupPage=yes
OutputDir={#OutputDir}
OutputBaseFilename=PathOfAll2-Setup
SetupIconFile=..\assets\poe2-oracle.ico
UninstallDisplayIcon={app}\assets\poe2-oracle.ico
UninstallDisplayName=Path of All 2
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
LicenseFile=..\LICENSE

[Languages]
Name: "french"; MessagesFile: "compiler:Languages\French.isl"

[Tasks]
Name: "desktopicon"; Description: "Créer des raccourcis sur le Bureau"; GroupDescription: "Raccourcis :"

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\Path of All 2\Path of All 2 (overlay en jeu)"; Filename: "wscript.exe"; Parameters: """{app}\launch_overlay.vbs"""; WorkingDir: "{app}"; IconFilename: "{app}\assets\poe2-oracle.ico"
Name: "{autoprograms}\Path of All 2\Path of All 2 (appli : builds, arbre, craft)"; Filename: "wscript.exe"; Parameters: """{app}\launch_app.vbs"""; WorkingDir: "{app}"; IconFilename: "{app}\assets\poe2-oracle.ico"
Name: "{autoprograms}\Path of All 2\Path of Building 2 (fourni)"; Filename: "{app}\pob2\Path of Building-PoE2.exe"; WorkingDir: "{app}\pob2"
Name: "{autoprograms}\Path of All 2\Arrêter Path of All 2 (libère la mémoire)"; Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""{app}\stop_app.ps1"""; WorkingDir: "{app}"; IconFilename: "{app}\assets\poe2-oracle.ico"
Name: "{autoprograms}\Path of All 2\Désinstaller Path of All 2"; Filename: "{uninstallexe}"
Name: "{autodesktop}\Path of All 2 (overlay)"; Filename: "wscript.exe"; Parameters: """{app}\launch_overlay.vbs"""; WorkingDir: "{app}"; IconFilename: "{app}\assets\poe2-oracle.ico"; Tasks: desktopicon
Name: "{autodesktop}\Path of All 2 (appli)"; Filename: "wscript.exe"; Parameters: """{app}\launch_app.vbs"""; WorkingDir: "{app}"; IconFilename: "{app}\assets\poe2-oracle.ico"; Tasks: desktopicon

[Run]
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""{app}\installer\premier-lancement.ps1"""; StatusMsg: "Préparation de Python (1 à 2 minutes)..."; Flags: runhidden waituntilterminated
Filename: "wscript.exe"; Parameters: """{app}\launch_overlay.vbs"""; Description: "Lancer l'overlay maintenant"; Flags: postinstall nowait skipifsilent

[UninstallRun]
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""{app}\stop_app.ps1"""; Flags: runhidden; RunOnceId: "StopPathOfAll2"

[UninstallDelete]
Type: filesandordirs; Name: "{app}\backend\.venv"
Type: filesandordirs; Name: "{app}\frontend\out"

[Code]
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  StopScript: String;
  ResultCode: Integer;
begin
  Result := '';
  StopScript := ExpandConstant('{app}\stop_app.ps1');
  if FileExists(StopScript) then
    Exec('powershell.exe', '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + StopScript + '"',
      '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
end;
