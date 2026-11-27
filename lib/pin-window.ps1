#requires -Version 5.1
<#
.SYNOPSIS
  DSH pin window: shows an image in a borderless always-on-top WinForms window.
.DESCRIPTION
  Left-drag moves the window. Mouse wheel zooms (0.2x - 8x) around the pointer.
  '+' / '-' zoom in / out. Double-click copies the image to the clipboard and closes.
  Esc or Ctrl+W closes. Ctrl+C copies. Right-click opens the context menu
  (copy, save as, copy file path, opacity 25/50/75/100%, close).
.PARAMETER Path
  Image file to display. Missing file -> exit code 2.
.PARAMETER X
  Initial window X. Default: current mouse position.
.PARAMETER Y
  Initial window Y. Default: current mouse position.
.PARAMETER Scale
  Initial zoom factor. Default 1. Clamped to 0.2 - 8; the window never exceeds 80% of the screen.
#>
[CmdletBinding()]
param(
    [string]$Path,
    [int]$X = [int]::MinValue,
    [int]$Y = [int]::MinValue,
    [double]$Scale = 1.0
)

$ErrorActionPreference = 'Stop'
$script:SelfPath = $PSCommandPath
$inv = [System.Globalization.CultureInfo]::InvariantCulture

# ----- argument checks -------------------------------------------------------
if ([string]::IsNullOrEmpty($Path) -or -not (Test-Path -LiteralPath $Path -PathType Leaf)) {
    [Console]::Error.WriteLine('PIN_PATH_NOT_FOUND')
    exit 2
}
$script:ImagePath = (Resolve-Path -LiteralPath $Path).ProviderPath

# ----- re-enter under STA when needed ----------------------------------------
if ([System.Threading.Thread]::CurrentThread.GetApartmentState() -ne [System.Threading.ApartmentState]::STA) {
    $relaunch = @('-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden',
        '-File', ('"{0}"' -f $script:SelfPath), '-Path', ('"{0}"' -f $script:ImagePath))
    if ($PSBoundParameters.ContainsKey('X')) { $relaunch += @('-X', $X.ToString($inv)) }
    if ($PSBoundParameters.ContainsKey('Y')) { $relaunch += @('-Y', $Y.ToString($inv)) }
    if ($PSBoundParameters.ContainsKey('Scale')) { $relaunch += @('-Scale', $Scale.ToString($inv)) }
    $child = Start-Process -FilePath 'powershell.exe' -ArgumentList $relaunch -Wait -PassThru
    if ($child -and $null -ne $child.ExitCode -and $child.ExitCode -ne 0) { exit $child.ExitCode }
    exit 0
}

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

# DPI aware so that form sizes are physical pixels (1 image pixel = 1 screen pixel at scale 1).
Add-Type -TypeDefinition @"
using System;
using System.Windows.Forms;
using System.Runtime.InteropServices;
namespace DshPin {
    public static class Native {
        [DllImport("user32.dll")]
        public static extern bool SetProcessDPIAware();
    }
    public class PinForm : Form {
        public PinForm() {
            SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer
                | ControlStyles.ResizeRedraw | ControlStyles.Selectable, true);
            UpdateStyles();
        }
    }
}
"@ -ReferencedAssemblies 'System.Windows.Forms', 'System.Drawing'
[void][DshPin.Native]::SetProcessDPIAware()

# ----- shared state ----------------------------------------------------------
$script:MIN_SCALE = 0.2
$script:MAX_SCALE = 8.0
$script:MIN_PIXELS = 20
$script:OpacityItems = @()
$script:dragging = $false
$script:dragOrigin = [System.Drawing.Point]::Empty

function Get-ClampedScale([double]$value) {
    if ([double]::IsNaN($value) -or [double]::IsInfinity($value)) { return 1.0 }
    if ($value -lt $script:MIN_SCALE) { return $script:MIN_SCALE }
    if ($value -gt $script:MAX_SCALE) { return $script:MAX_SCALE }
    return $value
}

# Resizes the form so that the point at fraction (fx, fy) of the form stays fixed on screen.
function Set-Zoom([double]$newScale, [double]$fx, [double]$fy) {
    $newScale = Get-ClampedScale $newScale
    if ([math]::Abs($newScale - $script:scale) -lt 0.00001) { return }
    $f = $script:form
    if ($fx -lt 0) { $fx = 0 }; if ($fx -gt 1) { $fx = 1 }
    if ($fy -lt 0) { $fy = 0 }; if ($fy -gt 1) { $fy = 1 }
    $ax = $f.Left + $fx * $f.Width
    $ay = $f.Top + $fy * $f.Height
    $newW = [math]::Max($script:MIN_PIXELS, [int][math]::Round($script:image.Width * $newScale))
    $newH = [math]::Max($script:MIN_PIXELS, [int][math]::Round($script:image.Height * $newScale))
    $script:scale = $newScale
    $f.Size = New-Object System.Drawing.Size($newW, $newH)
    $f.Location = New-Object System.Drawing.Point(([int][math]::Round($ax - $fx * $newW)), ([int][math]::Round($ay - $fy * $newH)))
}

function Copy-ImageToClipboard {
    try {
        $copy = $script:image.Clone()
        [System.Windows.Forms.Clipboard]::SetDataObject($copy, $true)
    } catch {
        [Console]::Error.WriteLine('PIN_CLIPBOARD_FAILED')
    }
}

function Save-ImageAs {
    $dlg = New-Object System.Windows.Forms.SaveFileDialog
    try {
        $dlg.Filter = 'PNG|*.png|JPEG|*.jpg|Bitmap|*.bmp'
        $dlg.DefaultExt = 'png'
        $dlg.AddExtension = $true
        $dlg.FileName = 'DSH-Pin-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.png'
        $dlg.Title = 'Save pinned image'
        $result = $dlg.ShowDialog($script:form)
        if ($result -eq [System.Windows.Forms.DialogResult]::OK) {
            $ext = [System.IO.Path]::GetExtension($dlg.FileName).ToLowerInvariant()
            $jpeg = ($ext -eq '.jpg' -or $ext -eq '.jpeg')
            $format = [System.Drawing.Imaging.ImageFormat]::Png
            if ($jpeg) { $format = [System.Drawing.Imaging.ImageFormat]::Jpeg }
            elseif ($ext -eq '.bmp') { $format = [System.Drawing.Imaging.ImageFormat]::Bmp }
            try {
                if ($jpeg) {
                    # GDI+ cannot encode 32bpp ARGB as JPEG; draw onto a 24bpp copy first.
                    $rgb = New-Object System.Drawing.Bitmap($script:image.Width, $script:image.Height, ([System.Drawing.Imaging.PixelFormat]::Format24bppRgb))
                    $g = [System.Drawing.Graphics]::FromImage($rgb)
                    try { $g.DrawImage($script:image, 0, 0, $rgb.Width, $rgb.Height) } finally { $g.Dispose() }
                    try { $rgb.Save($dlg.FileName, $format) } finally { $rgb.Dispose() }
                } else {
                    $script:image.Save($dlg.FileName, $format)
                }
            } catch {
                [Console]::Error.WriteLine('PIN_SAVE_FAILED')
            }
        }
    } finally {
        $dlg.Dispose()
    }
}

function Set-PinOpacity([double]$value) {
    $script:form.Opacity = $value
    foreach ($it in $script:OpacityItems) {
        $it.Checked = ([math]::Abs([double]$it.Tag - $value) -lt 0.001)
    }
}

function Close-PinWindow {
    $script:form.Close()
}

# ----- load image ------------------------------------------------------------
# Read the file bytes into a standalone bitmap so the source file is not kept locked.
$bytes = [System.IO.File]::ReadAllBytes($script:ImagePath)
$stream = New-Object System.IO.MemoryStream(,$bytes)
try {
    $loaded = [System.Drawing.Image]::FromStream($stream)
    try {
        $script:image = (New-Object System.Drawing.Bitmap($loaded.Width, $loaded.Height, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)))
        $g = [System.Drawing.Graphics]::FromImage($script:image)
        try {
            $g.CompositingMode = [System.Drawing.Drawing2D.CompositingMode]::SourceCopy
            $g.DrawImage($loaded, 0, 0, $loaded.Width, $loaded.Height)
        } finally { $g.Dispose() }
    } finally { $loaded.Dispose() }
} finally { $stream.Dispose() }

# ----- initial size / position ----------------------------------------------
$script:scale = Get-ClampedScale $Scale
if ($X -eq [int]::MinValue -or $Y -eq [int]::MinValue) {
    $cursorPos = [System.Windows.Forms.Cursor]::Position
    if ($X -eq [int]::MinValue) { $X = $cursorPos.X }
    if ($Y -eq [int]::MinValue) { $Y = $cursorPos.Y }
}
$screen = [System.Windows.Forms.Screen]::FromPoint((New-Object System.Drawing.Point($X, $Y)))
$area = $screen.WorkingArea
$fitW = (0.8 * $area.Width) / [double]$script:image.Width
$fitH = (0.8 * $area.Height) / [double]$script:image.Height
$fit = [math]::Min($fitW, $fitH)
if ($fit -gt 0 -and $script:scale -gt $fit) { $script:scale = $fit }

# ----- form ------------------------------------------------------------------
$script:form = New-Object DshPin.PinForm
$form = $script:form
$form.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::None
$form.TopMost = $true
$form.ShowInTaskbar = $false
$form.KeyPreview = $true
$form.Text = 'DSH-PIN-' + $PID
$script:scale = Get-ClampedScale $script:scale
$w = [math]::Max($script:MIN_PIXELS, [int][math]::Round($script:image.Width * $script:scale))
$h = [math]::Max($script:MIN_PIXELS, [int][math]::Round($script:image.Height * $script:scale))
$form.StartPosition = [System.Windows.Forms.FormStartPosition]::Manual
$form.Size = New-Object System.Drawing.Size($w, $h)
$form.Location = New-Object System.Drawing.Point($X, $Y)
$form.AutoScaleMode = [System.Windows.Forms.AutoScaleMode]::None

# ----- context menu ----------------------------------------------------------
$opacityClick = {
    param($sender, $e)
    Set-PinOpacity ([double]$sender.Tag)
}
$menu = New-Object System.Windows.Forms.ContextMenuStrip
$miCopy = $menu.Items.Add('Copy')
$miSave = $menu.Items.Add('Save as...')
$miPath = $menu.Items.Add('Copy file path')
$miOpacity = $menu.Items.Add('Opacity')
$opacityMenu = New-Object System.Windows.Forms.ToolStripMenuItem
$miOpacity.DropDown = $opacityMenu.DropDown
$miOpacity.DropDownItems.Clear()
foreach ($pct in @(25, 50, 75, 100)) {
    $it = New-Object System.Windows.Forms.ToolStripMenuItem
    $it.Text = ('{0}%' -f $pct)
    $it.Tag = ($pct / 100.0)
    $it.Checked = ($pct -eq 100)
    $it.Add_Click($opacityClick)
    [void]$miOpacity.DropDownItems.Add($it)
    $script:OpacityItems += $it
}
$miClose = $menu.Items.Add('Close')
$form.ContextMenuStrip = $menu

$miCopy.Add_Click({ Copy-ImageToClipboard })
$miSave.Add_Click({ Save-ImageAs })
$miPath.Add_Click({
    try { [System.Windows.Forms.Clipboard]::SetText($script:ImagePath) } catch { [Console]::Error.WriteLine('PIN_CLIPBOARD_FAILED') }
})
$miClose.Add_Click({ Close-PinWindow })

# ----- painting --------------------------------------------------------------
$form.Add_Paint({
    param($sender, $e)
    if ($null -eq $script:image) { return }
    $g = $e.Graphics
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::NearestNeighbor
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::Half
    if ($script:scale -lt 1) { $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic }
    $g.DrawImage($script:image, $sender.ClientRectangle)
})

# ----- mouse -----------------------------------------------------------------
$form.Add_MouseDown({
    param($sender, $e)
    if ($e.Button -eq [System.Windows.Forms.MouseButtons]::Left) {
        $script:dragging = $true
        $script:dragOrigin = $e.Location
    }
})
$form.Add_MouseMove({
    param($sender, $e)
    if ($script:dragging) {
        $delta = New-Object System.Drawing.Point(($e.X - $script:dragOrigin.X), ($e.Y - $script:dragOrigin.Y))
        $sender.Location = New-Object System.Drawing.Point(($sender.Left + $delta.X), ($sender.Top + $delta.Y))
    }
})
$form.Add_MouseUp({
    param($sender, $e)
    if ($e.Button -eq [System.Windows.Forms.MouseButtons]::Left) { $script:dragging = $false }
})
$form.Add_MouseDoubleClick({
    param($sender, $e)
    if ($e.Button -eq [System.Windows.Forms.MouseButtons]::Left) {
        $script:dragging = $false
        Copy-ImageToClipboard
        Close-PinWindow
    }
})
$form.Add_MouseWheel({
    param($sender, $e)
    $f = $script:form
    $fx = 0.5; $fy = 0.5
    if ($f.Width -gt 0) { $fx = ($e.X - 0) / [double]$f.Width }
    if ($f.Height -gt 0) { $fy = ($e.Y - 0) / [double]$f.Height }
    $steps = $e.Delta / 120.0
    $factor = [math]::Pow(1.1, $steps)
    Set-Zoom ($script:scale * $factor) $fx $fy
})

# ----- keyboard --------------------------------------------------------------
$form.Add_KeyDown({
    param($sender, $e)
    $ctrl = (($e.Modifiers -band [System.Windows.Forms.Keys]::Control) -ne 0)
    $key = $e.KeyCode
    if ($key -eq [System.Windows.Forms.Keys]::Escape) { $e.Handled = $true; Close-PinWindow; return }
    if ($ctrl -and $key -eq [System.Windows.Forms.Keys]::W) { $e.Handled = $true; Close-PinWindow; return }
    if ($ctrl -and $key -eq [System.Windows.Forms.Keys]::C) { $e.Handled = $true; Copy-ImageToClipboard; return }
    if ($ctrl) { return }
    if ($key -eq [System.Windows.Forms.Keys]::Add -or $key -eq [System.Windows.Forms.Keys]::Oemplus) {
        $e.Handled = $true; Set-Zoom ($script:scale * 1.25) 0.5 0.5; return
    }
    if ($key -eq [System.Windows.Forms.Keys]::Subtract -or $key -eq [System.Windows.Forms.Keys]::OemMinus) {
        $e.Handled = $true; Set-Zoom ($script:scale / 1.25) 0.5 0.5; return
    }
})

# ----- cleanup ---------------------------------------------------------------
$form.Add_FormClosed({
    param($sender, $e)
    try { $script:form.ContextMenuStrip = $null } catch { }
    if ($script:image) { $script:image.Dispose(); $script:image = $null }
    if ($menu) { $menu.Dispose() }
})

[void][System.Windows.Forms.Application]::Run($form)
exit 0
