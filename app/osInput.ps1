# 12-15 진짜 마우스·키보드 입력(시연 영상 "내 화면" 방식). 표준입력으로 한 줄씩 명령을 받는다: M x y / D / U / T 글자코드 / G / Q
Add-Type -TypeDefinition @"
using System; using System.Runtime.InteropServices;
public class OI {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out PT p);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, UIntPtr e);
  [DllImport("user32.dll", SetLastError=true)] public static extern uint SendInput(uint n, INP[] i, int size);
  public struct PT { public int X; public int Y; }
  [StructLayout(LayoutKind.Sequential)] public struct MI { public int dx; public int dy; public uint data; public uint flags; public uint time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] public struct KI { public ushort vk; public ushort scan; public uint flags; public uint time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] public struct IU { [FieldOffset(0)] public MI mi; [FieldOffset(0)] public KI ki; }
  [StructLayout(LayoutKind.Sequential)] public struct INP { public uint type; public IU u; }
  public static uint Key(ushort ch) {
    INP[] a = new INP[2];
    a[0].type = 1; a[0].u.ki.scan = ch; a[0].u.ki.flags = 4;
    a[1].type = 1; a[1].u.ki.scan = ch; a[1].u.ki.flags = 4 | 2;
    return SendInput(2, a, Marshal.SizeOf(typeof(INP)));
  }
}
"@
[OI]::SetProcessDPIAware() | Out-Null
[Console]::Out.WriteLine('ready'); [Console]::Out.Flush()
while ($true) {
  $l = [Console]::In.ReadLine(); if ($l -eq $null) { break }
  $p = $l.Split(' ')
  switch ($p[0]) {
    'M' { [OI]::SetCursorPos([int]$p[1], [int]$p[2]) | Out-Null }
    'D' { [OI]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero) }
    'U' { [OI]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero) }
    'T' { [void][OI]::Key([uint16]$p[1]) }
    'G' { $pt = New-Object OI+PT; [OI]::GetCursorPos([ref]$pt) | Out-Null; [Console]::Out.WriteLine("$($pt.X) $($pt.Y)"); [Console]::Out.Flush() }
    'Q' { exit }
  }
}
