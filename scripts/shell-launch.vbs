' Shell replacement entry (phase 2, §5.1): starts the TV OS supervisor hidden
' instead of Explorer. Installed by setup-media-pc.ps1 -ShellReplacement.
Set fso = CreateObject("Scripting.FileSystemObject")
root = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = root
sh.Run "node """ & root & "\packages\watchdog\dist\supervisor.js""", 0, False
