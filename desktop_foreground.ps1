$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class SkForegroundWindow {
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int maxCount);
    public static string ReadTitle(IntPtr hWnd) {
        var buffer = new StringBuilder(2048);
        GetWindowText(hWnd, buffer, buffer.Capacity);
        return buffer.ToString();
    }
}
'@

$handle = [SkForegroundWindow]::GetForegroundWindow()
if ($handle -eq [IntPtr]::Zero) { Write-Output '{}'; exit 0 }
[uint32]$processId = 0
[void][SkForegroundWindow]::GetWindowThreadProcessId($handle, [ref]$processId)
$title = [SkForegroundWindow]::ReadTitle($handle)
$process = Get-Process -Id $processId -ErrorAction SilentlyContinue
$exe = ''
$processName = ''
if ($process) {
    $processName = $process.ProcessName
    try { $exe = $process.Path } catch { $exe = '' }
}
[ordered]@{
    hwnd = $handle.ToInt64()
    pid = [int]$processId
    title = $title
    processName = $processName
    exe = $exe
} | ConvertTo-Json -Compress
