// Brings a freshly started game's window to the front. The companion runs in the
// background, and Windows doesn't always let a background program's child take the
// foreground, so a game could open behind a browser on the laptop and the TV would show
// the browser. A one-off PowerShell (with a bit of C#) waits up to 90 s for a visible
// window of the game's process, then raises it.

import { spawn } from 'node:child_process';

const SCRIPT = String.raw`
$names = @($env:TVOS_FOCUS -split '\|' | Where-Object { $_ } | ForEach-Object { $_.ToLower() -replace '\.exe$', '' })
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class TvosFocus {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  public static IntPtr Find(uint[] pids) {
    IntPtr hit = IntPtr.Zero;
    EnumWindows(delegate (IntPtr h, IntPtr l) {
      uint pid; GetWindowThreadProcessId(h, out pid);
      if (Array.IndexOf(pids, pid) < 0 || !IsWindowVisible(h)) return true;
      RECT r; GetWindowRect(h, out r);
      if (r.R - r.L < 320 || r.B - r.T < 200) return true;
      hit = h; return false;
    }, IntPtr.Zero);
    return hit;
  }
  public static bool Raise(IntPtr h) {
    if (GetForegroundWindow() == h) return true;
    if (IsIconic(h)) ShowWindow(h, 9);
    // F24, not the usual Alt: Alt opens menu bars in the window in front (no app uses F24).
    keybd_event(0x87, 0, 0, UIntPtr.Zero); keybd_event(0x87, 0, 2, UIntPtr.Zero);
    SetForegroundWindow(h);
    return GetForegroundWindow() == h;
  }
}
"@
$until = (Get-Date).AddSeconds(90)
while ((Get-Date) -lt $until) {
  $pids = [uint32[]]@(Get-Process -ErrorAction SilentlyContinue | Where-Object { $names -contains $_.ProcessName.ToLower() } | ForEach-Object { [uint32]$_.Id })
  if ($pids.Count) {
    $h = [TvosFocus]::Find($pids)
    if ($h -ne [IntPtr]::Zero) {
      if ([TvosFocus]::Raise($h)) { Start-Sleep -Seconds 3; if ([TvosFocus]::GetForegroundWindow() -eq $h) { exit 0 } }
    }
  }
  Start-Sleep -Milliseconds 700
}
`;

export function focusWhenOpen(processNames: string[]): void {
  if (!processNames.length) return;
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-Command', SCRIPT], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env: { ...process.env, TVOS_FOCUS: processNames.join('|') },
  });
  child.on('error', () => undefined);
  child.unref();
}
