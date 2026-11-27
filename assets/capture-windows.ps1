# dsh-quick-screenshot - Windows capture worker.
#
# Captures one window (or the whole desktop) into a PNG and prints one line of
# JSON describing the result. It is pure ASCII on purpose: Windows PowerShell
# 5.1 reads a .ps1 file as ANSI unless it carries a UTF-8 BOM, so the file stays
# ASCII-only and the JSON it prints carries any non-ASCII window title escaped
# by ConvertTo-Json.
#
#   powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass \
#     -File capture-windows.ps1 -Out <png> -Mode window -TitlePattern "DeepSeek Harness"
#
# Modes:
#   window  an explicit -Hwnd, or the largest visible window whose title matches
#           -TitlePattern, or the foreground window when nothing matches
#   active  the current foreground window
#   screen  the whole virtual desktop (every monitor)
#
# Extra actions:
#   -ListWindows  print { ok, windows: [...] } and exit without capturing
#   -HideDsh      minimize the DSH window while capturing another target or the
#                 desktop, then restore it before printing the result
#
# v2 actions (each prints one JSON line and exits; the first one on the command
# line wins). Every coordinate is a physical pixel relative to the virtual
# screen origin, i.e. pixel (0,0) of the "screen" capture:
#   -Bounds                  { ok, virtualScreen:{x,y,width,height}, scaleFactor,
#                            windows:[{hwnd,title,process,pid,x,y,width,height,
#                            minimized,dsh}] }
#   -OcrPath <png>           Windows.Media.Ocr -> { ok, lines:[{text, words:
#                            [{text,x,y,width,height}]}], text, language, width,
#                            height }
#   -RecordPath <file> -RecordRect x,y,w,h [-RecordFps n]
#   -RecordDurationMs n      start ffmpeg gdigrab detached -> { ok, pid, path,
#                            format }; writes <file>.pid, <file>.start,
#                            <file>.log and records into <file>.rec.mp4
#   -RecordFinalizePath <f>  stop the recorder, remux -> { ok, path, bytes,
#                            format, durationMs }
#   -RecordCancelPath <f>    stop the recorder and delete every output
#   -PinPath <png> [-PinX n] [-PinY n] [-PinScale d]
#                            start lib\pin-window.ps1 -> { ok, pinId }
#   -UnpinId <n>             close pin window n (0 = all) -> { ok }
#   -SavePath <png> [-SaveTarget <path>]
#                            copy (or re-encode to JPG) -> { ok, path, bytes };
#                            without a target a SaveFileDialog is shown and
#                            cancelling prints { ok:false, code:"CANCELLED" }
#   -CopyPath <png>          put the image on the system clipboard -> { ok }
#
# Exit codes: 0 success, 2 no target window / file not found,
# 3 unusable window geometry, 4 capture failed, 5 the PNG was not written,
# 1 any v2 action failed.

param(
  [string]$Out = '',
  [ValidateSet('window', 'active', 'screen')][string]$Mode = 'window',
  [string]$TitlePattern = '',
  [int]$MaxDimension = 0,
  [int]$DelayMs = 140,
  [long]$Hwnd = 0,
  [switch]$ListWindows,
  [switch]$HideDsh,
  [string]$DshTitle = 'DeepSeek Harness',
  [int]$HideDelayMs = 360,
  [switch]$Bounds,
  [string]$OcrPath = '',
  [string]$RecordPath = '',
  [string]$RecordRect = '',
  [int]$RecordFps = 10,
  [int]$RecordDurationMs = 0,
  [string]$RecordFinalizePath = '',
  [string]$RecordCancelPath = '',
  [string]$PinPath = '',
  [int]$PinX = -1,
  [int]$PinY = -1,
  [double]$PinScale = 1,
  [long]$UnpinId = 0,
  [string]$SavePath = '',
  [string]$SaveTarget = '',
  [string]$CopyPath = ''
)

$script:hasAction = $Bounds -or $OcrPath -ne '' -or $RecordPath -ne '' -or $RecordFinalizePath -ne '' -or
  $RecordCancelPath -ne '' -or $PinPath -ne '' -or $PSBoundParameters.ContainsKey('UnpinId') -or
  $SavePath -ne '' -or $CopyPath -ne ''

if (-not $ListWindows -and -not $script:hasAction -and [string]::IsNullOrWhiteSpace($Out)) {
  Write-Output '{"ok":false,"error":"-Out is required unless -ListWindows or an action switch is used"}'
  exit 1
}

$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = $utf8
$OutputEncoding = $utf8

Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms

if (-not ('DshCapture' -as [type])) {
  Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class DshCapture {
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] public struct WINDOWPLACEMENT {
    public int length;
    public int flags;
    public int showCmd;
    public POINT ptMinPosition;
    public POINT ptMaxPosition;
    public RECT rcNormalPosition;
  }

  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr lParam);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] public static extern bool GetWindowPlacement(IntPtr hWnd, ref WINDOWPLACEMENT placement);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int cmd);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr hWnd, int index);
  [DllImport("user32.dll")] public static extern bool SetWindowPlacement(IntPtr hWnd, ref WINDOWPLACEMENT placement);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int width, int height, uint flags);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int max);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdc, uint flags);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] public static extern IntPtr GetWindowDpiAwarenessContext(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern int GetAwarenessFromDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] public static extern uint GetDpiForSystem();
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hWnd, int attr, out RECT value, int size);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hWnd, int attr, out int value, int size);

  /** One capturable top-level window shown by -ListWindows. */
  public class WindowInfo {
    public long Handle { get; set; }
    public string Title { get; set; }
    public string Process { get; set; }
    public int Pid { get; set; }
    public int Width { get; set; }
    public int Height { get; set; }
    public int X { get; set; }
    public int Y { get; set; }
    public bool Minimized { get; set; }
    public bool Dsh { get; set; }
    public int Order { get; set; }
  }

  /** Whether a window is cloaked by the shell (a hidden UWP surface). */
  public static bool IsCloaked(IntPtr hWnd) {
    int cloaked = 0;
    try {
      if (DwmGetWindowAttribute(hWnd, 14, out cloaked, 4) == 0 && cloaked != 0) return true;
    } catch { }
    return false;
  }

  /** Visible top-level windows with a title and a usable rectangle, smallest noise filtered. */
  public static WindowInfo[] ListWindows() {
    List<WindowInfo> result = new List<WindowInfo>();
    EnumWindows(delegate(IntPtr hWnd, IntPtr lParam) {
      if (!IsWindowVisible(hWnd) || IsCloaked(hWnd)) return true;
      string title = Title(hWnd).Trim();
      if (title.Length == 0) return true;
      if (title == "Program Manager" || title == "Windows Input Experience") return true;
      // Tool windows, palettes and no-activate overlays clutter the picker and
      // are rarely what someone means by "a window". Explicit APPWINDOW wins.
      int exStyle = GetWindowLong(hWnd, -20);
      if ((exStyle & 0x00000080) != 0 && (exStyle & 0x00040000) == 0) return true;
      if ((exStyle & 0x08000000) != 0) return true;
      bool minimized = IsIconic(hWnd);
      RECT rect;
      if (minimized) {
        WINDOWPLACEMENT placement = new WINDOWPLACEMENT();
        placement.length = Marshal.SizeOf(typeof(WINDOWPLACEMENT));
        if (!GetWindowPlacement(hWnd, ref placement)) return true;
        rect = placement.rcNormalPosition;
      } else if (!GetWindowRect(hWnd, out rect)) {
        return true;
      }
      int width = rect.Right - rect.Left;
      int height = rect.Bottom - rect.Top;
      if (width < 120 || height < 80) return true;
      uint pid;
      GetWindowThreadProcessId(hWnd, out pid);
      string process = "";
      try { process = System.Diagnostics.Process.GetProcessById((int)pid).ProcessName; } catch { }
      result.Add(new WindowInfo {
        Handle = hWnd.ToInt64(),
        Title = title,
        Process = process,
        Pid = (int)pid,
        Width = width,
        Height = height,
        X = rect.Left,
        Y = rect.Top,
        Minimized = minimized,
        Dsh = title.IndexOf("DeepSeek Harness", StringComparison.OrdinalIgnoreCase) >= 0,
        Order = result.Count
      });
      return true;
    }, IntPtr.Zero);
    // DSH first, then the other windows in the order Windows returned them
    // (top of the z-order first), with minimized windows last. Alphabetical
    // order hid the window the reader had just been using.
    result.Sort(delegate(WindowInfo left, WindowInfo right) {
      if (left.Minimized != right.Minimized) return left.Minimized ? 1 : -1;
      if (left.Dsh != right.Dsh) return left.Dsh ? -1 : 1;
      return left.Order.CompareTo(right.Order);
    });
    return result.ToArray();
  }

  /** The DSH window, whether or not it is minimized; first title match wins. */
  public static IntPtr FindDshWindow(string pattern) {
    IntPtr found = IntPtr.Zero;
    EnumWindows(delegate(IntPtr hWnd, IntPtr lParam) {
      if (!IsWindowVisible(hWnd)) return true;
      string title = Title(hWnd);
      if (title.Length == 0) return true;
      if (pattern.Length > 0 && title.IndexOf(pattern, StringComparison.OrdinalIgnoreCase) < 0) return true;
      found = hWnd;
      return false;
    }, IntPtr.Zero);
    return found;
  }

  /**
   * Visible top-level windows whose title starts with the prefix. Pin windows
   * are owned by a hidden PowerShell host, so Process.MainWindowHandle stays
   * zero and only an enum can reach them.
   */
  public static IntPtr[] FindWindowsByTitlePrefix(string prefix) {
    List<IntPtr> found = new List<IntPtr>();
    EnumWindows(delegate(IntPtr hWnd, IntPtr lParam) {
      if (!IsWindowVisible(hWnd)) return true;
      string title = Title(hWnd);
      if (title.Length == 0) return true;
      if (!title.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) return true;
      found.Add(hWnd);
      return true;
    }, IntPtr.Zero);
    return found.ToArray();
  }

  /** Per-monitor-v2 DPI awareness when the OS supports it, system awareness otherwise. */
  public static void MakeDpiAware() {
    try { if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return; } catch { }
    try { SetProcessDPIAware(); } catch { }
  }

  /**
   * PrintWindow paints DPI-unaware windows at 96-DPI logical coordinates even
   * when the bitmap is sized in physical pixels. Return the factor that makes
   * the bitmap match those coordinates; DPI-aware windows need no adjustment.
   */
  public static double PrintScale(IntPtr hWnd) {
    try {
      IntPtr context = GetWindowDpiAwarenessContext(hWnd);
      if (context == IntPtr.Zero) return 1.0;
      int awareness = GetAwarenessFromDpiAwarenessContext(context);
      if (awareness == 0) {
        uint dpi = GetDpiForSystem();
        if (dpi > 96) return 96.0 / (double)dpi;
      }
    } catch { }
    return 1.0;
  }

  public static string Title(IntPtr hWnd) {
    int len = GetWindowTextLength(hWnd);
    if (len <= 0) return "";
    StringBuilder sb = new StringBuilder(len + 2);
    GetWindowText(hWnd, sb, sb.Capacity);
    return sb.ToString();
  }

  /** DWMWA_EXTENDED_FRAME_BOUNDS (9) excludes the invisible resize border. */
  public static bool FrameBounds(IntPtr hWnd, out RECT rect) {
    rect = new RECT();
    try {
      if (DwmGetWindowAttribute(hWnd, 9, out rect, Marshal.SizeOf(typeof(RECT))) == 0) return true;
    } catch { }
    return GetWindowRect(hWnd, out rect);
  }

  /** Raise a window before a screen-rect fallback reads pixels from its rectangle. */
  public static void Activate(IntPtr hWnd) {
    try { BringWindowToTop(hWnd); } catch { }
    try { SetForegroundWindow(hWnd); } catch { }
  }

  /** Largest visible, non-minimized top-level window whose title matches, or IntPtr.Zero. */
  public static IntPtr FindWindow(string pattern) {
    IntPtr best = IntPtr.Zero;
    long bestArea = 0;
    EnumWindows(delegate(IntPtr hWnd, IntPtr lParam) {
      if (bestArea < 0) return true;
      if (!IsWindowVisible(hWnd) || IsIconic(hWnd)) return true;
      string title = Title(hWnd);
      if (title.Length == 0) return true;
      if (pattern.Length > 0 && title.IndexOf(pattern, StringComparison.OrdinalIgnoreCase) < 0) return true;
      RECT rect;
      if (!GetWindowRect(hWnd, out rect)) return true;
      long w = rect.Right - rect.Left, h = rect.Bottom - rect.Top;
      if (w < 160 || h < 120) return true;
      long area = w * h;
      if (area > bestArea) { bestArea = area; best = hWnd; }
      return true;
    }, IntPtr.Zero);
    return best;
  }
}
'@
}

[DshCapture]::MakeDpiAware() | Out-Null

function Write-Result($data) {
  $data | ConvertTo-Json -Compress -Depth 4
}

# --- OCR (Windows.Media.Ocr) -------------------------------------------------
# WinRT calls are IAsyncOperation<T>; PowerShell 5.1 awaits them through
# System.WindowsRuntimeSystemExtensions.AsTask. One generic helper keeps the
# WinRT plumbing out of the action code below.
$script:asTaskGeneric = $null
function Get-AsTaskGeneric {
  if ($null -ne $script:asTaskGeneric) { return $script:asTaskGeneric }
  Add-Type -AssemblyName System.Runtime.WindowsRuntime | Out-Null
  $method = $null
  foreach ($candidate in [System.WindowsRuntimeSystemExtensions].GetMethods()) {
    if ($candidate.Name -ne 'AsTask') { continue }
    $parameters = $candidate.GetParameters()
    if ($parameters.Count -ne 1) { continue }
    if ($parameters[0].ParameterType.Name -ne 'IAsyncOperation`1') { continue }
    $method = $candidate
    break
  }
  if ($null -eq $method) { throw 'AsTask(IAsyncOperation<T>) not found' }
  $script:asTaskGeneric = $method
  return $method
}

function Await-Operation($operation, [Type]$resultType) {
  $asTask = (Get-AsTaskGeneric).MakeGenericMethod($resultType)
  $task = $asTask.Invoke($null, @($operation))
  $task.Wait(-1) | Out-Null
  return $task.Result
}

function Invoke-Ocr([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path)) { throw "no such image: $Path" }
  [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime] | Out-Null
  [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime] | Out-Null
  [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null
  [Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime] | Out-Null

  $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
  $language = ''
  if ($null -eq $engine) {
    foreach ($tag in @('zh-CN', 'en-US')) {
      try {
        $candidate = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage((New-Object Windows.Globalization.Language $tag))
      } catch { $candidate = $null }
      if ($null -ne $candidate) { $engine = $candidate; break }
    }
  }
  if ($null -eq $engine) { throw 'no OCR language pack is installed' }
  $language = $engine.RecognizerLanguage.LanguageTag

  $file = Await-Operation ([Windows.Storage.StorageFile]::GetFileFromPathAsync($Path)) ([Windows.Storage.StorageFile])
  $stream = Await-Operation ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  try {
    $decoder = Await-Operation ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $bitmap = Await-Operation ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    try {
      $result = Await-Operation ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
      $width = 0
      $height = 0
      try { $width = [int]$bitmap.PixelWidth; $height = [int]$bitmap.PixelHeight } catch { }
    } finally { $bitmap.Dispose() }
  } finally { $stream.Dispose() }

  $lines = @()
  $all = New-Object System.Collections.Generic.List[string]
  foreach ($line in $result.Lines) {
    $words = @()
    foreach ($word in $line.Words) {
      $rect = $word.BoundingRect
      $words += [ordered]@{
        text = $word.Text
        x = [int][Math]::Round($rect.X)
        y = [int][Math]::Round($rect.Y)
        width = [int][Math]::Round($rect.Width)
        height = [int][Math]::Round($rect.Height)
      }
    }
    $lines += [ordered]@{ text = $line.Text; words = $words }
    $all.Add($line.Text)
  }
  return [ordered]@{
    ok = $true
    lines = $lines
    text = ($all -join "`n")
    language = $language
    width = $width
    height = $height
  }
}

if ($OcrPath -ne '') {
  try {
    Write-Result (Invoke-Ocr $OcrPath)
    exit 0
  } catch {
    Write-Result ([ordered]@{ ok = $false; error = $_.Exception.Message; lines = @(); text = ''; language = ''; width = 0; height = 0 })
    exit 4
  }
}

if ($Bounds) {
  try {
    $screen = [System.Windows.Forms.SystemInformation]::VirtualScreen
    $scaleFactor = 1.0
    try { $scaleFactor = [Math]::Round(([DshCapture]::GetDpiForSystem() / 96.0), 4) } catch { }
    if ($scaleFactor -le 0) { $scaleFactor = 1.0 }
    $windows = @()
    foreach ($info in [DshCapture]::ListWindows()) {
      $windows += [ordered]@{
        hwnd = $info.Handle
        title = $info.Title
        process = $info.Process
        pid = $info.Pid
        x = $info.X
        y = $info.Y
        width = $info.Width
        height = $info.Height
        minimized = $info.Minimized
        dsh = $info.Dsh
      }
    }
    Write-Result ([ordered]@{
      ok = $true
      virtualScreen = [ordered]@{ x = $screen.X; y = $screen.Y; width = $screen.Width; height = $screen.Height }
      scaleFactor = $scaleFactor
      windows = $windows
    })
    exit 0
  } catch {
    Write-Result ([ordered]@{ ok = $false; error = $_.Exception.Message; virtualScreen = [ordered]@{ x = 0; y = 0; width = 0; height = 0 }; scaleFactor = 1; windows = @() })
    exit 4
  }
}

if ($ListWindows) {
  try {
    $windows = @()
    foreach ($info in [DshCapture]::ListWindows()) {
      $windows += [ordered]@{
        hwnd = $info.Handle
        title = $info.Title
        process = $info.Process
        pid = $info.Pid
        width = $info.Width
        height = $info.Height
        minimized = $info.Minimized
        dsh = $info.Dsh
      }
    }
    Write-Result ([ordered]@{ ok = $true; windows = $windows })
    exit 0
  } catch {
    Write-Result ([ordered]@{ ok = $false; error = $_.Exception.Message; windows = @() })
    exit 4
  }
}

# --- Recording (ffmpeg + gdigrab) --------------------------------------------
# A recording is a three-step contract: start launches ffmpeg against a raw
# fragmented MP4, finalize stops it and remuxes/transcodes to the real target,
# cancel stops it and deletes everything. The pid and start-time sidecars let a
# later process finish a recording it did not start.

function Get-FfmpegPath {
  $command = Get-Command ffmpeg.exe -ErrorAction SilentlyContinue
  if ($null -ne $command) { return $command.Source }
  $command = Get-Command ffmpeg -ErrorAction SilentlyContinue
  if ($null -ne $command) { return $command.Source }
  throw 'ffmpeg was not found on PATH'
}

function Get-RecordRawPath([string]$Path) { return "$Path.rec.mp4" }

function Stop-RecordPid([string]$Path) {
  $pidFile = "$Path.pid"
  $ffmpegPid = 0
  if (Test-Path -LiteralPath $pidFile) {
    try { $ffmpegPid = [int](Get-Content -LiteralPath $pidFile -Raw).Trim() } catch { $ffmpegPid = 0 }
  }
  if ($ffmpegPid -gt 0) {
    $process = Get-Process -Id $ffmpegPid -ErrorAction SilentlyContinue
    if ($null -ne $process) {
      try { Stop-Process -Id $ffmpegPid -Force -ErrorAction Stop } catch { }
      $deadline = (Get-Date).AddSeconds(15)
      while ((Get-Date) -lt $deadline) {
        if ($null -eq (Get-Process -Id $ffmpegPid -ErrorAction SilentlyContinue)) { break }
        Start-Sleep -Milliseconds 150
      }
    }
  }
  return $ffmpegPid
}

if ($RecordPath -ne '') {
  try {
    $ffmpeg = Get-FfmpegPath
    $parts = $RecordRect -split ','
    if ($parts.Count -ne 4) { throw "RecordRect must be x,y,w,h (got '$RecordRect')" }
    $rx = [int]$parts[0]
    $ry = [int]$parts[1]
    $rw = [int]$parts[2]
    $rh = [int]$parts[3]
    if ($rw -lt 2 -or $rh -lt 2) { throw 'RecordRect is too small' }
    # gdigrab needs even dimensions for yuv420p.
    if ($rw % 2 -ne 0) { $rw -= 1 }
    if ($rh % 2 -ne 0) { $rh -= 1 }
    $fps = $RecordFps
    if ($fps -lt 1) { $fps = 1 }
    if ($fps -gt 60) { $fps = 60 }
    $seconds = 300
    if ($RecordDurationMs -gt 0) { $seconds = [Math]::Max(1, [int][Math]::Ceiling($RecordDurationMs / 1000.0)) }
    $extension = [System.IO.Path]::GetExtension($RecordPath).ToLowerInvariant()
    $format = 'mp4'
    if ($extension -eq '.gif') { $format = 'gif' }
    $raw = Get-RecordRawPath $RecordPath
    foreach ($stale in @($raw, "$RecordPath.pid", "$RecordPath.start", "$RecordPath.out.log", "$RecordPath.err.log")) {
      if (Test-Path -LiteralPath $stale) { Remove-Item -LiteralPath $stale -Force -ErrorAction SilentlyContinue }
    }
    $arguments = @(
      '-y', '-hide_banner', '-nostats', '-loglevel', 'quiet',
      '-f', 'gdigrab', '-framerate', "$fps",
      '-offset_x', "$rx", '-offset_y', "$ry",
      '-video_size', "${rw}x${rh}",
      '-draw_mouse', '1',
      '-i', 'desktop',
      '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      '-g', "$fps",
      '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
      '-flush_packets', '1',
      '-t', "$seconds",
      $raw
    )
    # `-nostats` matters: with progress stats enabled ffmpeg writes to the
    # inherited console and gdigrab stops flushing fragments, so a killed
    # recording leaves an empty file. Keep the launch free of redirected
    # handles too, or Start-Process can block until ffmpeg exits.
    $process = Start-Process -FilePath $ffmpeg -ArgumentList $arguments -WindowStyle Hidden -PassThru
    Set-Content -LiteralPath "$RecordPath.pid" -Value "$($process.Id)" -Encoding ASCII
    Set-Content -LiteralPath "$RecordPath.start" -Value (Get-Date -Format 'o') -Encoding ASCII
    Write-Result ([ordered]@{ ok = $true; pid = $process.Id; path = $RecordPath; format = $format; rect = "$rx,$ry,$rw,$rh"; fps = $fps })
    exit 0
  } catch {
    Write-Result ([ordered]@{ ok = $false; error = $_.Exception.Message; pid = 0; path = $RecordPath })
    exit 4
  }
}

if ($RecordFinalizePath -ne '') {
  $finalTarget = $RecordFinalizePath
  try {
    $ffmpeg = Get-FfmpegPath
    $raw = Get-RecordRawPath $finalTarget
    $startedAt = $null
    if (Test-Path -LiteralPath "$finalTarget.start") {
      try { $startedAt = [datetime]::Parse((Get-Content -LiteralPath "$finalTarget.start" -Raw).Trim()) } catch { }
    }
    [void](Stop-RecordPid $finalTarget)
    if (-not (Test-Path -LiteralPath $raw)) { throw "the recording produced no data: $raw" }
    $extension = [System.IO.Path]::GetExtension($finalTarget).ToLowerInvariant()
    $format = 'mp4'
    if ($extension -eq '.gif') { $format = 'gif' }
    $bytesBefore = (Get-Item -LiteralPath $raw).Length
    if ($bytesBefore -lt 1024) { throw 'the recording is empty' }
    if ($format -eq 'gif') {
      & $ffmpeg -y -hide_banner -loglevel error -i $raw -vf 'fps=10,scale=trunc(iw/2)*2:trunc(ih/2)*2' -loop 0 $finalTarget 2>&1 | Out-Null
    } else {
      & $ffmpeg -y -hide_banner -loglevel error -i $raw -c copy -movflags +faststart $finalTarget 2>&1 | Out-Null
    }
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $finalTarget)) { throw "ffmpeg failed to write $finalTarget" }
    Remove-Item -LiteralPath $raw -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath "$finalTarget.pid" -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath "$finalTarget.start" -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath "$finalTarget.out.log" -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath "$finalTarget.err.log" -Force -ErrorAction SilentlyContinue
    $durationMs = 0
    if ($null -ne $startedAt) { $durationMs = [int][Math]::Max(0, ((Get-Date) - $startedAt).TotalMilliseconds) }
    Write-Result ([ordered]@{ ok = $true; path = $finalTarget; bytes = (Get-Item -LiteralPath $finalTarget).Length; format = $format; durationMs = $durationMs })
    exit 0
  } catch {
    Write-Result ([ordered]@{ ok = $false; error = $_.Exception.Message; path = $finalTarget; bytes = 0 })
    exit 4
  }
}

if ($RecordCancelPath -ne '') {
  try {
    $raw = Get-RecordRawPath $RecordCancelPath
    [void](Stop-RecordPid $RecordCancelPath)
    foreach ($target in @($raw, $RecordCancelPath, "$RecordCancelPath.pid", "$RecordCancelPath.start", "$RecordCancelPath.out.log", "$RecordCancelPath.err.log")) {
      if (Test-Path -LiteralPath $target) { Remove-Item -LiteralPath $target -Force -ErrorAction SilentlyContinue }
    }
    Write-Result ([ordered]@{ ok = $true })
    exit 0
  } catch {
    Write-Result ([ordered]@{ ok = $false; error = $_.Exception.Message })
    exit 4
  }
}

# --- Pin / unpin -------------------------------------------------------------
# A pin is its own STA process (lib/pin-window.ps1) so it survives this worker
# exiting. The worker only starts it and reports its pid.

function Get-PinScript {
  return (Join-Path (Split-Path -Parent $PSScriptRoot) 'lib\pin-window.ps1')
}

if ($PinPath -ne '') {
  try {
    if (-not (Test-Path -LiteralPath $PinPath)) { throw "no such image: $PinPath" }
    $pinScript = Get-PinScript
    if (-not (Test-Path -LiteralPath $pinScript)) { throw "pin window script is missing: $pinScript" }
    $arguments = @('-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', $pinScript, '-Path', $PinPath)
    if ($PinX -ge 0) { $arguments += @('-X', "$PinX") }
    if ($PinY -ge 0) { $arguments += @('-Y', "$PinY") }
    $arguments += @('-Scale', ([string]::Format([System.Globalization.CultureInfo]::InvariantCulture, '{0}', $PinScale)))
    $process = Start-Process -FilePath 'powershell.exe' -ArgumentList $arguments -PassThru
    Write-Result ([ordered]@{ ok = $true; pinId = $process.Id; path = $PinPath })
    exit 0
  } catch {
    Write-Result ([ordered]@{ ok = $false; error = $_.Exception.Message; pinId = 0 })
    exit 4
  }
}

if ($PSBoundParameters.ContainsKey('UnpinId')) {
  try {
    $closed = 0
    if ($UnpinId -gt 0) {
      # Pins are child windows of a hidden PowerShell host, so
      # Process.MainWindowHandle is zero; enumerate by title instead.
      $handles = @()
      try { $handles = [DshCapture]::FindWindowsByTitlePrefix("DSH-PIN-$UnpinId") } catch { $handles = @() }
      if ($handles.Count -eq 0) {
        $handles = @()
        try { $handles = [DshCapture]::FindWindowsByTitlePrefix('DSH-PIN-') } catch { $handles = @() }
      }
      foreach ($handle in $handles) {
        [void][DshCapture]::PostMessage($handle, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)
        $closed += 1
      }
      if ($closed -eq 0) {
        $process = Get-Process -Id $UnpinId -ErrorAction SilentlyContinue
        if ($null -ne $process) {
          Stop-Process -Id $UnpinId -Force -ErrorAction SilentlyContinue
          $closed = 1
        }
      }
    } else {
      $handles = @()
      try { $handles = [DshCapture]::FindWindowsByTitlePrefix('DSH-PIN-') } catch { $handles = @() }
      foreach ($handle in $handles) {
        [void][DshCapture]::PostMessage($handle, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)
        $closed += 1
      }
    }
    Write-Result ([ordered]@{ ok = $true; closed = $closed })
    exit 0
  } catch {
    Write-Result ([ordered]@{ ok = $false; error = $_.Exception.Message; closed = 0 })
    exit 4
  }
}

# --- Save / copy -------------------------------------------------------------

if ($CopyPath -ne '') {
  try {
    if (-not (Test-Path -LiteralPath $CopyPath)) { throw "no such image: $CopyPath" }
    Add-Type -AssemblyName System.Windows.Forms | Out-Null
    $image = [System.Drawing.Image]::FromFile($CopyPath)
    try { [System.Windows.Forms.Clipboard]::SetImage($image) } finally { $image.Dispose() }
    Write-Result ([ordered]@{ ok = $true; path = $CopyPath })
    exit 0
  } catch {
    Write-Result ([ordered]@{ ok = $false; error = $_.Exception.Message; path = $CopyPath })
    exit 4
  }
}

if ($SavePath -ne '') {
  try {
    if (-not (Test-Path -LiteralPath $SavePath)) { throw "no such image: $SavePath" }
    $target = $SaveTarget
    if ($target -eq '') {
      Add-Type -AssemblyName System.Windows.Forms | Out-Null
      $dialog = New-Object System.Windows.Forms.SaveFileDialog
      try {
        $dialog.Filter = 'PNG image (*.png)|*.png|JPEG image (*.jpg)|*.jpg'
        $dialog.DefaultExt = 'png'
        $dialog.FileName = [System.IO.Path]::GetFileName($SavePath)
        $dialog.Title = 'Save screenshot'
        if ($dialog.ShowDialog() -ne [System.Windows.Forms.DialogResult]::OK) {
          Write-Result ([ordered]@{ ok = $false; code = 'CANCELLED'; error = 'cancelled' })
          exit 0
        }
        $target = $dialog.FileName
      } finally { $dialog.Dispose() }
    }
    $directory = [System.IO.Path]::GetDirectoryName($target)
    if ($directory -ne '' -and -not (Test-Path -LiteralPath $directory)) {
      New-Item -ItemType Directory -Path $directory -Force | Out-Null
    }
    $stem = [System.IO.Path]::GetFileNameWithoutExtension($target)
    $extension = [System.IO.Path]::GetExtension($target)
    if ($extension -eq '') { $extension = '.png'; $target = "$target.png" }
    $candidate = $target
    $counter = 2
    while (Test-Path -LiteralPath $candidate) {
      $candidate = Join-Path ([System.IO.Path]::GetDirectoryName($target)) ("{0}-{1}{2}" -f $stem, $counter, $extension)
      $counter += 1
      if ($counter -gt 999) { throw 'too many files with that name' }
    }
    if ($extension -eq '.jpg' -or $extension -eq '.jpeg') {
      $image = [System.Drawing.Image]::FromFile($SavePath)
      try {
        $image.Save($candidate, [System.Drawing.Imaging.ImageFormat]::Jpeg)
      } finally { $image.Dispose() }
    } else {
      Copy-Item -LiteralPath $SavePath -Destination $candidate -Force
    }
    Write-Result ([ordered]@{ ok = $true; path = $candidate; bytes = (Get-Item -LiteralPath $candidate).Length })
    exit 0
  } catch {
    Write-Result ([ordered]@{ ok = $false; error = $_.Exception.Message; path = $SavePath })
    exit 4
  }
}

$script:dshHandle = [IntPtr]::Zero
$script:dshHidden = $false
$script:dshWasMinimized = $false
$script:dshShowCmd = 1
$script:dshPlacement = $null
$script:dshRect = $null
$script:targetHandle = [IntPtr]::Zero
$script:targetWasMinimized = $false
$script:targetRestored = $false

# Wait until a restored window has actually left the minimized state.
function Wait-UntilVisible([IntPtr]$Handle) {
  for ($i = 0; $i -lt 20; $i++) {
    if (-not [DshCapture]::IsIconic($Handle)) { return $true }
    Start-Sleep -Milliseconds 100
  }
  return $false
}

# Minimize DSH only when it is not the capture target and was not already minimized.
function Hide-Dsh([IntPtr]$Target) {
  $dsh = [DshCapture]::FindDshWindow($DshTitle)
  if ($dsh -eq [IntPtr]::Zero -or $Target -eq $dsh) { return }
  $script:dshHandle = $dsh
  $script:dshWasMinimized = [DshCapture]::IsIconic($dsh)
  if ($script:dshWasMinimized) { return }
  $placement = New-Object DshCapture+WINDOWPLACEMENT
  $placement.length = [System.Runtime.InteropServices.Marshal]::SizeOf($placement)
  if ([DshCapture]::GetWindowPlacement($dsh, [ref]$placement)) {
    $script:dshPlacement = $placement
    $script:dshShowCmd = $placement.showCmd
  }
  $rect = New-Object DshCapture+RECT
  if ([DshCapture]::GetWindowRect($dsh, [ref]$rect)) { $script:dshRect = $rect }
  [DshCapture]::ShowWindow($dsh, 6) | Out-Null
  $script:dshHidden = $true
  Start-Sleep -Milliseconds ([Math]::Max(120, $HideDelayMs))
}

# Restore DSH once per capture, whether the capture succeeded or failed.
function Restore-Dsh() {
  if (-not $script:dshHidden -or $script:dshHandle -eq [IntPtr]::Zero) { return }
  $restoreCommand = if ($script:dshShowCmd -eq 3) { 3 } else { 9 }
  [DshCapture]::ShowWindow($script:dshHandle, $restoreCommand) | Out-Null
  # SetWindowPlacement restores a maximized window and the pre-minimize state;
  # SetWindowPos then restores the exact frame of a normal or snapped window.
  if ($null -ne $script:dshPlacement) {
    $placement = $script:dshPlacement
    [DshCapture]::SetWindowPlacement($script:dshHandle, [ref]$placement) | Out-Null
  }
  if ($script:dshShowCmd -ne 3 -and $null -ne $script:dshRect) {
    $rect = $script:dshRect
    $width = $rect.Right - $rect.Left
    $height = $rect.Bottom - $rect.Top
    if ($width -gt 0 -and $height -gt 0) {
      # SWP_NOZORDER | SWP_NOACTIVATE
      [DshCapture]::SetWindowPos($script:dshHandle, [IntPtr]::Zero, $rect.Left, $rect.Top, $width, $height, 0x0014) | Out-Null
    }
  }
  [DshCapture]::SetForegroundWindow($script:dshHandle) | Out-Null
  $script:dshHidden = $false
}

# Remember whether an explicit target was minimized, so the picker can put it back.
function Remember-Target([IntPtr]$Handle) {
  $script:targetHandle = $Handle
  $script:targetWasMinimized = [DshCapture]::IsIconic($Handle)
  $script:targetRestored = $false
}

# Put an explicitly chosen minimized window back the way it was after the shot.
function Restore-Target() {
  if (-not $script:targetWasMinimized -or $script:targetRestored) { return }
  if ($script:targetHandle -eq [IntPtr]::Zero) { return }
  if (-not [DshCapture]::IsWindow($script:targetHandle)) { return }
  [DshCapture]::ShowWindow($script:targetHandle, 6) | Out-Null
  $script:targetRestored = $true
}

function Save-Shot([System.Drawing.Bitmap]$bitmap) {
  $directory = Split-Path -Parent $Out
  if ($directory -and -not (Test-Path -LiteralPath $directory)) {
    New-Item -ItemType Directory -Force -Path $directory | Out-Null
  }
  $bitmap.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
}

# Fraction of sampled pixels equal to the first sample: near 1 means the capture
# came back as one flat colour (a blank PrintWindow result).
function Get-FlatRatio([System.Drawing.Bitmap]$bitmap) {
  $first = $null
  $same = 0
  $total = 0
  $stepX = [Math]::Max(1, [int]($bitmap.Width / 28))
  $stepY = [Math]::Max(1, [int]($bitmap.Height / 28))
  for ($y = 0; $y -lt $bitmap.Height; $y += $stepY) {
    for ($x = 0; $x -lt $bitmap.Width; $x += $stepX) {
      $pixel = $bitmap.GetPixel($x, $y).ToArgb()
      if ($null -eq $first) { $first = $pixel } elseif ($pixel -eq $first) { $same++ }
      $total++
    }
  }
  if ($total -le 1) { return 1.0 }
  return $same / ($total - 1)
}

$capture = [ordered]@{
  ok = $false
  mode = $Mode
  method = ''
  path = $Out
  width = 0
  height = 0
  window = ''
  windowHandle = 0
  flat = 0
  printScale = 1.0
  error = ''
  code = 'CAPTURE_FAILED'
}

try {
  if ($Mode -eq 'screen') {
    if ($HideDsh) { Hide-Dsh ([IntPtr]::Zero) }
    $screenBounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
    $bitmap = New-Object System.Drawing.Bitmap($screenBounds.Width, $screenBounds.Height, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    try { $graphics.CopyFromScreen($screenBounds.Left, $screenBounds.Top, 0, 0, $bitmap.Size) } finally { $graphics.Dispose() }
    $capture.method = 'screen'
    $capture.window = 'virtual-screen'
  } else {
    $handle = [IntPtr]::Zero
    # An explicit handle is a promise about which window to capture. If it has
    # closed, fail instead of silently falling back to the foreground window.
    if ($Hwnd -gt 0) {
      $explicit = [IntPtr]$Hwnd
      if (-not [DshCapture]::IsWindow($explicit)) {
        $capture.error = 'the selected window is no longer available'
        $capture.code = 'WINDOW_GONE'
        Write-Result $capture
        exit 2
      }
      $handle = $explicit
    }
    if ($handle -eq [IntPtr]::Zero -and $Mode -eq 'window' -and $TitlePattern.Length -gt 0) {
      $handle = [DshCapture]::FindWindow($TitlePattern)
    }
    if ($handle -eq [IntPtr]::Zero) { $handle = [DshCapture]::GetForegroundWindow() }

    if ($handle -eq [IntPtr]::Zero) {
      $capture.error = 'no visible target window'
      $capture.code = 'WINDOW_NOT_FOUND'
      Restore-Dsh
      Write-Result $capture
      exit 2
    }
    Remember-Target $handle
    if ($script:targetWasMinimized) {
      [DshCapture]::ShowWindow($handle, 9) | Out-Null
      if (-not (Wait-UntilVisible $handle)) {
        $capture.error = 'the selected window could not be restored'
        $capture.code = 'WINDOW_RESTORE_FAILED'
        Restore-Target
        Restore-Dsh
        Write-Result $capture
        exit 3
      }
      Start-Sleep -Milliseconds 160
    }
    if ($HideDsh) {
      Hide-Dsh $handle
      [DshCapture]::Activate($handle) | Out-Null
      Start-Sleep -Milliseconds ([Math]::Max(80, $DelayMs))
    }
    if ($capture.window -eq '') { $capture.window = [DshCapture]::Title($handle) }
    $capture.windowHandle = [int64]$handle

    $rect = New-Object DshCapture+RECT
    [DshCapture]::FrameBounds($handle, [ref]$rect) | Out-Null
    $width = $rect.Right - $rect.Left
    $height = $rect.Bottom - $rect.Top
    if ($width -lt 160 -or $height -lt 120) {
      [DshCapture]::GetWindowRect($handle, [ref]$rect) | Out-Null
      $width = $rect.Right - $rect.Left
      $height = $rect.Bottom - $rect.Top
    }
    if ($width -lt 80 -or $height -lt 80) {
      $capture.error = "unusable window geometry ${width}x${height}"
      $capture.code = 'WINDOW_GEOMETRY'
      Restore-Target
      Restore-Dsh
      Write-Result $capture
      exit 3
    }

    $printScale = [DshCapture]::PrintScale($handle)
    $printWidth = [Math]::Max(1, [int][Math]::Round($width * $printScale))
    $printHeight = [Math]::Max(1, [int][Math]::Round($height * $printScale))
    $capture.printScale = [Math]::Round($printScale, 4)
    $bitmap = New-Object System.Drawing.Bitmap($printWidth, $printHeight, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    $hdc = $graphics.GetHdc()
    $printed = $false
    try { $printed = [DshCapture]::PrintWindow($handle, $hdc, 2) } finally { $graphics.ReleaseHdc($hdc) }
    $graphics.Dispose()
    $capture.method = 'printwindow'
    $flat = 1.0
    if ($printed) {
      $flat = Get-FlatRatio $bitmap
      $capture.flat = [Math]::Round($flat, 4)
    }
    # A window that never painted (or a compositor that refuses PrintWindow)
    # falls back to reading the same rectangle off the screen, which requires the
    # window to be on top - acceptable, because the request came from that window.
    if (-not $printed -or $flat -gt 0.985) {
      $bitmap.Dispose()
      [DshCapture]::Activate($handle) | Out-Null
      Start-Sleep -Milliseconds ([Math]::Max(60, $DelayMs))
      $bitmap = New-Object System.Drawing.Bitmap($width, $height, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
      $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
      try { $graphics.CopyFromScreen($rect.Left, $rect.Top, 0, 0, $bitmap.Size) } finally { $graphics.Dispose() }
      $capture.method = 'screen-rect'
    } elseif ($printWidth -ne $width -or $printHeight -ne $height) {
      # PrintWindow produced a logical-size image for a DPI-unaware window;
      # scale it back to the physical frame the picker reported.
      $scaled = New-Object System.Drawing.Bitmap($width, $height, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
      $graphics = [System.Drawing.Graphics]::FromImage($scaled)
      try {
        $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
        $graphics.DrawImage($bitmap, 0, 0, $width, $height)
      } finally { $graphics.Dispose() }
      $bitmap.Dispose()
      $bitmap = $scaled
      $capture.method = 'printwindow-dpi'
    }
  }

  if ($MaxDimension -gt 0 -and ($bitmap.Width -gt $MaxDimension -or $bitmap.Height -gt $MaxDimension)) {
    $scale = [Math]::Min($MaxDimension / $bitmap.Width, $MaxDimension / $bitmap.Height)
    $targetWidth = [Math]::Max(1, [int][Math]::Round($bitmap.Width * $scale))
    $targetHeight = [Math]::Max(1, [int][Math]::Round($bitmap.Height * $scale))
    $scaled = New-Object System.Drawing.Bitmap($targetWidth, $targetHeight, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $graphics = [System.Drawing.Graphics]::FromImage($scaled)
    try {
      $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
      $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
      $graphics.DrawImage($bitmap, 0, 0, $targetWidth, $targetHeight)
    } finally { $graphics.Dispose() }
    $bitmap.Dispose()
    $bitmap = $scaled
  }

  Save-Shot $bitmap
  $capture.ok = $true
  $capture.width = $bitmap.Width
  $capture.height = $bitmap.Height
  $bitmap.Dispose()

  if (-not (Test-Path -LiteralPath $Out)) {
    $capture.ok = $false
    $capture.error = 'capture produced no file'
    Restore-Target
    Restore-Dsh
    Write-Result $capture
    exit 5
  }
  $capture.code = ''
  Restore-Target
  Restore-Dsh
  Write-Result $capture
  exit 0
} catch {
  $capture.ok = $false
  $capture.error = $_.Exception.Message
  Restore-Target
  Restore-Dsh
  Write-Result $capture
  exit 4
}
