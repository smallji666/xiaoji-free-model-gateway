' XiaoJi Free Model - double-click entry for the portable package.
'
' Why this file exists: the portable folder ships its own node\node.exe, so the only thing
' between "unzip" and "it works" is a launcher. A .bat flashes a console and needs the user
' to read a URL; this script starts the gateway with no window at all, waits until the port
' actually answers, then opens the dashboard in the default browser.
'
' Pure ASCII, CRLF, no BOM on purpose (same rule as start.bat): this file travels inside a
' zip that anyone can unpack on any Windows, any locale. Chinese text here would garble.
Option Explicit

Dim fso, sh, dir, node, port, server, url, Q
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
Q = Chr(34)

dir = fso.GetParentFolderName(WScript.ScriptFullName)
server = dir & "\server.mjs"

If Not fso.FileExists(server) Then
  MsgBox "server.mjs not found next to this script:" & vbCrLf & server, 16, "XiaoJi Free Model"
  WScript.Quit 1
End If

' -- 1. Find a Node runtime ----------------------------------------------------
' Order matters: the bundled one first. If node\node.exe is present this folder is
' self-contained and must not silently depend on whatever is installed on the machine.
node = ""
If fso.FileExists(dir & "\node\node.exe") Then node = dir & "\node\node.exe"

If node = "" Then
  Dim base
  base = sh.ExpandEnvironmentStrings("%USERPROFILE%") & "\.workbuddy-ai\binaries\node\versions"
  If fso.FileExists(base & "\current") Then
    Dim ts, cur
    cur = ""
    On Error Resume Next
    Set ts = fso.OpenTextFile(base & "\current", 1)
    cur = Trim(ts.ReadLine())
    ts.Close
    On Error GoTo 0
    If cur <> "" Then
      If fso.FileExists(base & "\" & cur & "\node.exe") Then node = base & "\" & cur & "\node.exe"
    End If
  End If
  If node = "" And fso.FolderExists(base) Then
    Dim f
    For Each f In fso.GetFolder(base).SubFolders
      If node = "" Then
        If fso.FileExists(f.Path & "\node.exe") Then node = f.Path & "\node.exe"
      End If
    Next
  End If
End If

If node = "" Then
  MsgBox "No Node.js runtime found." & vbCrLf & vbCrLf & _
         "This folder should contain node\node.exe. If it is missing, download the" & vbCrLf & _
         "portable package again (do not move files out of the folder).", 16, "XiaoJi Free Model"
  WScript.Quit 1
End If

' -- 2. Port: read it from config.json so a user who changed it still gets the right URL --
' Default 8787 = the gateway's own default (server.mjs DEFAULT_CONFIG). A missing config.json
' is normal on first run: the gateway creates it on boot.
port = 8787
If fso.FileExists(dir & "\config.json") Then
  Dim re, txt, m
  Set re = New RegExp
  re.Pattern = """port""\s*:\s*([0-9]+)"
  re.IgnoreCase = True
  txt = ""
  On Error Resume Next
  txt = fso.OpenTextFile(dir & "\config.json", 1).ReadAll
  On Error GoTo 0
  If re.Test(txt) Then
    Set m = re.Execute(txt)
    port = CLng(m(0).SubMatches(0))
  End If
End If
url = "http://127.0.0.1:" & port & "/"

' -- 3. Already running? Then just open it. --
If Alive(url) Then
  sh.Run url, 1, False
  WScript.Quit 0
End If

' -- 4. Start hidden ----------------------------------------------------------
' Same double-quote wrapping as xiaoji-launcher.vbs: cmd /c needs an outer pair when the
' command itself starts with a quoted path. Window style 0 + no wait = no console at all.
sh.Run sh.ExpandEnvironmentStrings("%ComSpec%") & " /c " & Q & Q & node & Q & " " & Q & server & Q & Q, 0, False

' -- 5. Wait for the port, then open. A cold first start (antivirus scanning a 400KB
'       server.mjs) can take ~10s, so allow 40s before giving up. --
Dim i
For i = 1 To 80
  WScript.Sleep 500
  If Alive(url) Then
    sh.Run url, 1, False
    WScript.Quit 0
  End If
Next

MsgBox "The gateway did not answer on port " & port & " within 40 seconds." & vbCrLf & vbCrLf & _
       "Check the log: " & dir & "\logs\xiaoji.log" & vbCrLf & _
       "Or run start.bat and choose [5] to view it.", 48, "XiaoJi Free Model"
WScript.Quit 1

' -- helper: does the gateway answer /healthz? --
Function Alive(u)
  Dim http
  Alive = False
  On Error Resume Next
  Set http = CreateObject("MSXML2.XMLHTTP.3.0")
  http.Open "GET", u & "healthz", False
  http.Send
  If Err.Number = 0 Then
    If http.Status >= 200 And http.Status < 300 Then Alive = True
  End If
  Err.Clear
  On Error GoTo 0
End Function
