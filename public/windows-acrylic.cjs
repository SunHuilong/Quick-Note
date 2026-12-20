const { execFile } = require('node:child_process')
const { createHash } = require('node:crypto')
const { statSync } = require('node:fs')
const { release, tmpdir } = require('node:os')
const { join } = require('node:path')

const csharpSource = String.raw`
using System;
using System.Runtime.InteropServices;

namespace QuickNote {
  public static class Acrylic {
    [StructLayout(LayoutKind.Sequential)]
    public struct Margins {
      public int Left, Right, Top, Bottom;
    }
    [StructLayout(LayoutKind.Sequential)]
    public struct AccentPolicy {
      public int State, Flags;
      public uint Color;
      public int Animation;
    }
    [StructLayout(LayoutKind.Sequential)]
    public struct CompositionAttribute {
      public int Attribute;
      public IntPtr Data;
      public UIntPtr Size;
    }
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern IntPtr FindWindow(string className, string title);
    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
    [DllImport("user32.dll")]
    public static extern bool SetWindowCompositionAttribute(IntPtr window, ref CompositionAttribute attribute);
    [DllImport("dwmapi.dll")]
    public static extern int DwmExtendFrameIntoClientArea(IntPtr window, ref Margins margins);
    [DllImport("dwmapi.dll")]
    public static extern int DwmSetWindowAttribute(IntPtr window, int attribute, ref int value, int size);

    public static bool Enable(string title, uint owner) {
      IntPtr window = FindWindow("Chrome_WidgetWin_1", title);
      uint processId;
      if (window == IntPtr.Zero || GetWindowThreadProcessId(window, out processId) == 0 || processId != owner)
        return false;

      const int AcrylicBlurBehind = 4;
      const int AccentPolicyAttribute = 19;
      const int WindowCornerPreference = 33;
      const int RoundCorners = 2;
      const int SystemBackdropType = 38;
      // Reset Electron's {-1,-1,-1,-1} DWM margins before setting DWMSBT_NONE; otherwise
      // Win11 26H2 paints an opaque white sheet over SWCA. Explicitly set DWMWCP_ROUND so
      // native Win11 rounded corners and shadow are preserved with zeroed margins.
      // Use Flags = 0 (avoiding Win11's opaque luminosity wash on bright tints) with ABGR
      // alpha >= 0x01 so unfocused acrylic blur stays crystal-clear in light and dark modes.
      Margins margins = new Margins { Left = 0, Right = 0, Top = 0, Bottom = 0 };
      int noBackdrop = 1;
      int roundCorners = RoundCorners;
      AccentPolicy policy = new AccentPolicy { State = AcrylicBlurBehind, Flags = 0, Color = 0x01fef9f8 };
      int size = Marshal.SizeOf(policy);
      IntPtr data = Marshal.AllocHGlobal(size);
      try {
        Marshal.StructureToPtr(policy, data, false);
        CompositionAttribute accent = new CompositionAttribute { Attribute = AccentPolicyAttribute, Data = data, Size = (UIntPtr)size };
        // The caller restores Electron's Acrylic if the accent cannot be applied.
        return DwmExtendFrameIntoClientArea(window, ref margins) == 0
          && DwmSetWindowAttribute(window, SystemBackdropType, ref noBackdrop, sizeof(int)) == 0
          && DwmSetWindowAttribute(window, WindowCornerPreference, ref roundCorners, sizeof(int)) == 0
          && SetWindowCompositionAttribute(window, ref accent);
      } finally {
        Marshal.FreeHGlobal(data);
      }
    }
  }
}
`.trim()

const sourceHash = createHash('sha256').update(csharpSource).digest('hex').slice(0, 16)
const cacheAssemblyPath = join(tmpdir(), `quick-note-acrylic-${sourceHash}.dll`)

const script = [
  "$ErrorActionPreference = 'Stop'",
  "$source = @'",
  csharpSource,
  "'@",
  "$cache = $env:QUICK_NOTE_ACRYLIC_CACHE",
  "$line = [Console]::ReadLine()",
  "function Compile-Cache([string]$path) {",
  "  if ([string]::IsNullOrWhiteSpace($path)) { return $false }",
  "  $tmp = \"$path.$PID.tmp.dll\"",
  "  try {",
  "    Add-Type -TypeDefinition $source -OutputAssembly $tmp -OutputType Library",
  "    try {",
  "      [System.IO.File]::Move($tmp, $path)",
  "    } catch {",
  "      Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue",
  "      if (-not [System.IO.File]::Exists($path)) { return $false }",
  "    }",
  "    return $true",
  "  } catch {",
  "    Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue",
  "    return $false",
  "  }",
  "}",
  "if ($line -eq 'warm') {",
  "  if (-not [string]::IsNullOrWhiteSpace($cache) -and [System.IO.File]::Exists($cache) -and (Get-Item -LiteralPath $cache).Length -gt 0) { exit 0 }",
  "  if (Compile-Cache $cache) { exit 0 }",
  "  exit 1",
  "}",
  "if ([string]::IsNullOrWhiteSpace($line)) { exit 1 }",
  "$parts = $line.Split(' ')",
  "if ($parts.Length -ne 2) { exit 1 }",
  "$title, $owner = $parts",
  "if (-not [string]::IsNullOrWhiteSpace($cache)) {",
  "  if ([System.IO.File]::Exists($cache)) {",
  "    try { Add-Type -LiteralPath $cache } catch { Remove-Item -LiteralPath $cache -Force -ErrorAction SilentlyContinue }",
  "  }",
  "  if (-not ('QuickNote.Acrylic' -as [type])) {",
  "    if (Compile-Cache $cache) {",
  "      try { Add-Type -LiteralPath $cache } catch {}",
  "    }",
  "  }",
  "}",
  "if (-not ('QuickNote.Acrylic' -as [type])) {",
  "  Add-Type -TypeDefinition $source",
  "}",
  "if ([QuickNote.Acrylic]::Enable($title, [uint32]$owner)) { exit 0 }",
  "exit 1",
].join('\n')

const encodedScript = Buffer.from(script, 'utf16le').toString('base64')
let warming = null

function hasCachedAssembly() {
  try {
    return statSync(cacheAssemblyPath).size > 0
  } catch {
    return false
  }
}

function runPowerShell(input, timeout) {
  const windows = process.env.SystemRoot
  if (process.platform !== 'win32' || !windows) return Promise.resolve(false)

  return new Promise(resolve => {
    const powershell = join(windows, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const child = execFile(powershell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodedScript], {
      windowsHide: true,
      timeout,
      env: { ...process.env, QUICK_NOTE_ACRYLIC_CACHE: cacheAssemblyPath },
    }, error => resolve(!error))
    child.stdin?.on('error', () => {})
    child.stdin?.end(input)
  })
}

function warmWindowsAcrylic() {
  const windows = process.env.SystemRoot
  if (process.platform !== 'win32' || !windows || Number(release().split('.')[2]) < 22621) return Promise.resolve(false)
  if (hasCachedAssembly()) return Promise.resolve(true)
  if (warming) return warming
  warming = runPowerShell('warm\n', 8000).finally(() => { warming = null })
  return warming
}

function applyWindowsAcrylic(title) {
  const windows = process.env.SystemRoot
  const owner = process.ppid
  if (process.platform !== 'win32' || !windows || owner <= 0 || typeof title !== 'string' || !/^quick-note-[0-9a-f]{32}$/.test(title)) return Promise.resolve(false)
  return runPowerShell(`${title} ${owner}\n`, 3000)
}

module.exports = { applyWindowsAcrylic, warmWindowsAcrylic }
