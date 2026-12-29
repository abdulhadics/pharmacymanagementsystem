; Builds PharmacySetup.exe with Inno Setup 6. Run installer/build.mjs first.
#ifndef AppVersion
  #define AppVersion "1.0.0"
#endif

[Setup]
AppId={{7C1B6B0E-2F5D-4E0B-9C57-1E7B7A4D9A31}
AppName=Pharmacy Management System
AppVersion={#AppVersion}
AppPublisher=Pharmacy Management System
DefaultDirName={autopf}\PharmacyPMS
DisableDirPage=yes
DisableProgramGroupPage=yes
DefaultGroupName=Pharmacy
PrivilegesRequired=admin
MinVersion=10.0.17763
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=out
OutputBaseFilename=PharmacySetup
SetupIconFile=pharmacy.ico
UninstallDisplayIcon={app}\pharmacy.ico
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
CloseApplications=no

[Files]
Source: "open.cmd"; DestDir: "{app}"; Flags: ignoreversion
Source: "pharmacy.ico"; DestDir: "{app}"; Flags: ignoreversion
Source: "service.ps1"; DestDir: "{app}"; Flags: ignoreversion; Check: IsMain
Source: "vc_redist.x64.exe"; DestDir: "{tmp}"; Flags: deleteafterinstall; Check: IsMain
Source: "stage\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs; Check: IsMain

[InstallDelete]
Type: filesandordirs; Name: "{app}\server"; Check: IsMain

[Icons]
Name: "{autodesktop}\Pharmacy"; Filename: "{app}\open.cmd"; Parameters: """{code:Url}"""; IconFilename: "{app}\pharmacy.ico"; Flags: runminimized
Name: "{group}\Pharmacy"; Filename: "{app}\open.cmd"; Parameters: """{code:Url}"""; IconFilename: "{app}\pharmacy.ico"; Flags: runminimized

[Run]
Filename: "{app}\open.cmd"; Parameters: """{code:Url}"""; Description: "Open the pharmacy system now"; Flags: postinstall nowait skipifsilent runminimized runasoriginaluser

[UninstallRun]
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\service.ps1"" remove"; Flags: runhidden; RunOnceId: "RemovePms"; Check: IsMain

[UninstallDelete]
Type: filesandordirs; Name: "{app}\server"

[Code]
var
  RolePage: TInputOptionWizardPage;
  PassPage, HostPage: TInputQueryWizardPage;

function ServiceExists: Boolean;
begin
  Result := FileExists(ExpandConstant('{app}\service.ps1'));
end;

function HasData: Boolean;
begin
  Result := FileExists(ExpandConstant('{commonappdata}\PharmacyPMS\db\PG_VERSION'));
end;

function IsMain: Boolean;
begin
  Result := RolePage.SelectedValueIndex = 0;
end;

function Url(Param: String): String;
begin
  if IsMain then Result := 'http://localhost:3000'
  else Result := 'http://' + Trim(HostPage.Values[0]) + ':3000';
end;

procedure InitializeWizard;
begin
  RolePage := CreateInputOptionPage(wpWelcome, 'Which computer is this?', '',
    'Install the main computer first. It keeps all the data and must stay on while the shop is open.', True, False);
  RolePage.Add('Main computer');
  RolePage.Add('Second counter (connects to the main computer)');
  if GetPreviousData('Role', '0') = '1' then RolePage.SelectedValueIndex := 1 else RolePage.SelectedValueIndex := 0;
  if ExpandConstant('{param:HOST}') <> '' then RolePage.SelectedValueIndex := 1;

  PassPage := CreateInputQueryPage(RolePage.ID, 'Choose the admin password', 'The owner signs in with the username  admin  and this password.',
    'Use at least 8 characters. Write it down.');
  PassPage.Add('Password:', True);
  PassPage.Add('Same password again:', True);
  PassPage.Values[0] := ExpandConstant('{param:ADMINPASS}');
  PassPage.Values[1] := PassPage.Values[0];

  HostPage := CreateInputQueryPage(PassPage.ID, 'Main computer', 'Both computers must be on the same shop network.',
    'Type the main computer''s name. It is in the file "Pharmacy - PRINT AND KEEP SAFE" on the main computer''s desktop.');
  HostPage.Add('Main computer name:', False);
  HostPage.Values[0] := ExpandConstant('{param:HOST|' + GetPreviousData('Host', '') + '}');
end;

procedure RegisterPreviousData(PreviousDataKey: Integer);
begin
  SetPreviousData(PreviousDataKey, 'Role', IntToStr(RolePage.SelectedValueIndex));
  SetPreviousData(PreviousDataKey, 'Host', Trim(HostPage.Values[0]));
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := False;
  if PageID = PassPage.ID then Result := (not IsMain) or HasData;
  if PageID = HostPage.ID then Result := IsMain;
end;

function ValidHost(S: String): Boolean;
var
  I: Integer;
begin
  Result := Length(S) > 0;
  for I := 1 to Length(S) do
    if Pos(Lowercase(S[I]), 'abcdefghijklmnopqrstuvwxyz0123456789-._') = 0 then Result := False;
end;

function PasswordProblem: String;
begin
  Result := '';
  if Length(PassPage.Values[0]) < 8 then Result := 'The password needs at least 8 characters.'
  else if PassPage.Values[0] <> PassPage.Values[1] then Result := 'The two passwords are not the same.';
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  Problem: String;
begin
  Problem := '';
  if CurPageID = PassPage.ID then Problem := PasswordProblem;
  if (CurPageID = HostPage.ID) and not ValidHost(Trim(HostPage.Values[0])) then
    Problem := 'Type only the computer name or its IP address, for example SHOP-PC.';
  Result := Problem = '';
  if not Result then MsgBox(Problem, mbError, MB_OK);
end;

function Service(What: String): Boolean;
var
  Code: Integer;
begin
  Result := Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
    '-NoProfile -ExecutionPolicy Bypass -File "' + ExpandConstant('{app}\service.ps1') + '" ' + What, '', SW_HIDE, ewWaitUntilTerminated, Code) and (Code = 0);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  if IsMain and (not HasData) then Result := PasswordProblem;
  if (Result = '') and ServiceExists then Service('stop');
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  Dir: String;
  Code: Integer;
begin
  if (CurStep = ssPostInstall) and IsMain then begin
    Dir := ExpandConstant('{commonappdata}\PharmacyPMS');
    ForceDirectories(Dir);
    if not HasData then SaveStringToFile(Dir + '\first-run.txt', Utf8Encode(PassPage.Values[0]), False);
    WizardForm.StatusLabel.Caption := 'Installing Windows components...';
    Exec(ExpandConstant('{tmp}\vc_redist.x64.exe'), '/install /quiet /norestart', '', SW_HIDE, ewWaitUntilTerminated, Code);
    WizardForm.StatusLabel.Caption := 'Setting up the database. This can take a few minutes...';
    if not Service('install') then begin
      SuppressibleMsgBox('The files are installed, but the system did not start.' + #13#10 + 'Please send this file to support:' + #13#10 + Dir + '\install.log', mbError, MB_OK, IDOK);
    end;
  end;
end;
