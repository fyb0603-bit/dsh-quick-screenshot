<#
    hotkey-helper.ps1 - resident global hotkey helper for dsh-quick-screenshot.

    Registers a system wide hotkey (Win32 RegisterHotKey on a hidden message-only
    window) and, every time it fires, POSTs {"action":"hotkeyFired"} to
    http://127.0.0.1:<Port>/api/quick-screenshot/hotkey.
    That route is the plugin's only unauthenticated endpoint (loopback Host only): the helper runs
    outside the browser and has no session cookie, so the authenticated Fetch route would reject it.

    Parameters:
      -Port    <int>             HTTP port of the DSH host (default 56942)
      -Hotkey  "<Mods+Key>"      e.g. "Shift+Alt+A" (default "Shift+Alt+A")
                                 Mods: Ctrl/Control, Shift, Alt, Win
                                 Key : A-Z, 0-9, F1-F24, Space, Tab, Enter, Pause,
                                       Insert, Home, End, PageUp/PgUp, PageDown/PgDn,
                                       Left/Up/Right/Down, ` - = , . / ; ' [ ] \
      -ThrottleMs <int>          Minimum interval between two POSTs (default 300)

    Control files (in %TEMP%\dsh-screenshot):
      hotkey-helper.pid   created at start, holds this process id, deleted on exit
      hotkey-helper.stop  create it to ask the helper to exit (deleted on exit)

    Exit codes:
      0  normal exit (stop file)
      2  hotkey string or port invalid (stderr: HOTKEY_PARSE_ERROR: ...)
      3  RegisterHotKey failed (stderr: HOTKEY_TAKEN)
      1  unexpected error (stderr: HOTKEY_ERROR: ...)
#>
param(
    [int]$Port = 56942,
    [string]$Hotkey = "Shift+Alt+A",
    [int]$ThrottleMs = 300
)

Set-StrictMode -Version 2
$ErrorActionPreference = 'Stop'

$workDir = Join-Path $env:TEMP 'dsh-screenshot'
$pidPath = Join-Path $workDir 'hotkey-helper.pid'
$stopPath = Join-Path $workDir 'hotkey-helper.stop'

# ---------------------------------------------------------------- key tables
$namedKeys = @{
    'space' = 0x20; 'spacebar' = 0x20; 'tab' = 0x09; 'enter' = 0x0D; 'return' = 0x0D
    'pause' = 0x13; 'insert' = 0x2D; 'ins' = 0x2D; 'home' = 0x24; 'end' = 0x23
    'pageup' = 0x21; 'pgup' = 0x21; 'pagedown' = 0x22; 'pgdn' = 0x22; 'pgdown' = 0x22
    'left' = 0x25; 'up' = 0x26; 'right' = 0x27; 'down' = 0x28
}
$symbolKeys = @{
    '`' = 0xC0; '-' = 0xBD; '=' = 0xBB; ',' = 0xBC; '.' = 0xBE; '/' = 0xBF
    ';' = 0xBA; "'" = 0xDE; '[' = 0xDB; ']' = 0xDD; '\' = 0xDC
}
$modifierMasks = @{
    'ctrl' = 0x0002; 'control' = 0x0002; 'shift' = 0x0004; 'alt' = 0x0001; 'win' = 0x0008
}

function ConvertTo-VirtualKey([string]$Name) {
    $n = $Name.ToLowerInvariant()
    if ($n.Length -eq 1) {
        $code = [int][char]$n[0]
        if ($code -ge 97 -and $code -le 122) { return 0x41 + ($code - 97) }   # a-z
        if ($code -ge 48 -and $code -le 57) { return 0x30 + ($code - 48) }   # 0-9
    }
    if ($n -match '^f(\d{1,2})$') {
        $i = [int]$Matches[1]
        if ($i -ge 1 -and $i -le 24) { return 0x70 + ($i - 1) }               # F1-F24
    }
    if ($namedKeys.ContainsKey($n)) { return [int]$namedKeys[$n] }
    if ($symbolKeys.ContainsKey($n)) { return [int]$symbolKeys[$n] }
    if ($n -match '^0x([0-9a-f]{2})$') { return [Convert]::ToInt32($Matches[1], 16) }
    return -1
}

function Parse-HotKey([string]$Text) {
    $parts = @($Text -split '\+' | ForEach-Object { $_.Trim().ToLowerInvariant() } | Where-Object { $_ -ne '' })
    if ($parts.Count -eq 0) { throw "empty hotkey string" }
    $mods = 0
    for ($i = 0; $i -lt ($parts.Count - 1); $i++) {
        $m = $parts[$i]
        if (-not $modifierMasks.ContainsKey($m)) { throw ("unknown modifier '" + $parts[$i] + "'") }
        $mods = $mods -bor [int]$modifierMasks[$m]
    }
    $keyName = $parts[$parts.Count - 1]
    $vk = ConvertTo-VirtualKey $keyName
    if ($vk -lt 0) { throw ("unknown key '" + $keyName + "'") }
    return @{ Mods = [int]$mods; Vk = [int]$vk }
}

# ------------------------------------------------------------ parse + validate
if ($Port -lt 1 -or $Port -gt 65535) {
    [Console]::Error.WriteLine("HOTKEY_PARSE_ERROR: invalid port " + $Port)
    exit 2
}
$parsed = $null
try {
    $parsed = Parse-HotKey $Hotkey
} catch {
    [Console]::Error.WriteLine("HOTKEY_PARSE_ERROR: " + $_.Exception.Message + " (hotkey='" + $Hotkey + "')")
    exit 2
}

try {
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -AssemblyName System.Drawing

    $source = @'
using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Threading;
using System.Windows.Forms;

namespace DshQuickScreenshot
{
    public class HotkeyHelper : NativeWindow, IMessageFilter
    {
        const int WM_HOTKEY = 0x0312;
        [System.Runtime.InteropServices.DllImport("user32.dll", SetLastError = true)]
        static extern bool RegisterHotKey(IntPtr hWnd, int id, uint fsModifiers, uint vk);
        [System.Runtime.InteropServices.DllImport("user32.dll")]
        static extern bool UnregisterHotKey(IntPtr hWnd, int id);

        readonly string _url;
        readonly int _throttleMs;
        readonly Stopwatch _sw = Stopwatch.StartNew();

        public HotkeyHelper(string url, int throttleMs) { _url = url; _throttleMs = throttleMs; }

        // Hidden message-only window (HWND_MESSAGE parent): receives WM_HOTKEY, never shown.
        public void CreateMessageWindow()
        {
            CreateParams cp = new CreateParams();
            cp.Caption = "DSH-HOTKEY-HELPER";
            cp.Style = 0;
            cp.ExStyle = 0;
            cp.Parent = new IntPtr(-3);
            CreateHandle(cp);
        }

        public bool Register(int id, uint mods, uint vk) { return RegisterHotKey(Handle, id, mods, vk); }
        public void Unregister(int id) { UnregisterHotKey(Handle, id); }

        void Fire()
        {
            if (_sw.ElapsedMilliseconds < _throttleMs) return;
            _sw.Restart();
            string url = _url;
            ThreadPool.QueueUserWorkItem(delegate(object state)
            {
                try
                {
                    HttpWebRequest req = (HttpWebRequest)WebRequest.Create(url);
                    req.Method = "POST";
                    req.ContentType = "application/json";
                    req.Proxy = null;
                    req.KeepAlive = false;
                    req.Timeout = 2000;
                    req.ReadWriteTimeout = 2000;
                    byte[] body = System.Text.Encoding.UTF8.GetBytes("{\"action\":\"hotkeyFired\"}");
                    req.ContentLength = body.Length;
                    using (Stream st = req.GetRequestStream()) { st.Write(body, 0, body.Length); }
                    using (WebResponse resp = req.GetResponse()) { resp.Close(); }
                }
                catch (Exception) { /* host not up: ignore */ }
            });
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == WM_HOTKEY) { Fire(); return; }
            base.WndProc(ref m);
        }

        public bool PreFilterMessage(ref Message m)
        {
            if (m.Msg == WM_HOTKEY) { Fire(); return true; }
            return false;
        }
    }

    public static class HotkeyProgram
    {
        public static int Run(int port, uint mods, uint vk, int throttleMs, string stopPath)
        {
            HotkeyHelper helper = new HotkeyHelper("http://127.0.0.1:" + port + "/api/quick-screenshot/hotkey", throttleMs);
            helper.CreateMessageWindow();
            if (!helper.Register(1, mods, vk)) { helper.DestroyHandle(); return 3; }

            Application.AddMessageFilter(helper);
            System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer();
            timer.Interval = 1000;
            timer.Tick += delegate
            {
                if (File.Exists(stopPath)) { timer.Stop(); Application.Exit(); }
            };
            timer.Start();
            try
            {
                Application.Run();
            }
            finally
            {
                timer.Dispose();
                Application.RemoveMessageFilter(helper);
                helper.Unregister(1);
                helper.DestroyHandle();
            }
            return 0;
        }
    }
}
'@
    Add-Type -TypeDefinition $source -ReferencedAssemblies System.Windows.Forms, System.Drawing

    # ------------------------------------------------------------ control files
    [void][System.IO.Directory]::CreateDirectory($workDir)
    [System.IO.File]::WriteAllText($pidPath, [string]$PID)
    if ([System.IO.File]::Exists($stopPath)) { [System.IO.File]::Delete($stopPath) }

    $rc = [DshQuickScreenshot.HotkeyProgram]::Run($Port, [uint32]$parsed.Mods, [uint32]$parsed.Vk, $ThrottleMs, $stopPath)

    if ($rc -eq 3) {
        [Console]::Error.WriteLine("HOTKEY_TAKEN")
    }
    exit $rc
} catch {
    [Console]::Error.WriteLine("HOTKEY_ERROR: " + $_.Exception.Message)
    exit 1
} finally {
    foreach ($f in @($stopPath, $pidPath)) {
        try { if ([System.IO.File]::Exists($f)) { [System.IO.File]::Delete($f) } } catch { }
    }
}
