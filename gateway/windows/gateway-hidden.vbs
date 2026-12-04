Option Explicit

Dim launcher, fs, root, quote, command, log, logPath, ignored
Set launcher = CreateObject("WScript.Shell")
Set fs = CreateObject("Scripting.FileSystemObject")
root = fs.GetParentFolderName(fs.GetParentFolderName(WScript.ScriptFullName))
quote = Chr(34)
logPath = fs.BuildPath(root, "gateway.log")
launcher.CurrentDirectory = root

command = quote & launcher.ExpandEnvironmentStrings("%ComSpec%") & quote & _
  " /d /s /c " & quote & quote & "node.exe" & quote & " " & quote & _
  fs.BuildPath(root, "src\cli.mjs") & quote & " start >> " & quote & logPath & quote & " 2>&1" & quote

On Error Resume Next
ignored = launcher.Run(command, 0, False)
If Err.Number <> 0 Then
  Err.Clear
  Set log = fs.OpenTextFile(logPath, 8, True)
  log.WriteLine "Gateway startup failed to launch cmd.exe."
  log.Close
  WScript.Quit 1
End If
