Set WshShell = CreateObject("WScript.Shell")
Set Fso = CreateObject("Scripting.FileSystemObject")
ScriptPath = Fso.BuildPath(Fso.GetParentFolderName(WScript.ScriptFullName), "start_bridge.ps1")
WshShell.Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -File """ & ScriptPath & """", 0, True
