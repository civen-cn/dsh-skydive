$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationCore

$file = $env:DSHVC_SPEAK_FILE
if ([string]::IsNullOrWhiteSpace($file) -or -not (Test-Path -LiteralPath $file)) { exit 2 }

$player = New-Object System.Windows.Media.MediaPlayer
try {
    $player.Open([Uri]$file)
    $player.Play()

    $deadline = (Get-Date).AddSeconds(30)
    $known = $false
    while ((Get-Date) -lt $deadline) {
        Start-Sleep -Milliseconds 100
        if ($player.NaturalDuration.HasTimeSpan) {
            $known = $true
            $duration = $player.NaturalDuration.TimeSpan
            if ($player.Position -ge ($duration - [TimeSpan]::FromMilliseconds(80))) { break }
        }
    }
    if (-not $known) {
        # Give media without duration metadata a short finite playback window.
        Start-Sleep -Seconds 4
    }
    $player.Stop()
    $player.Close()
} finally {
    try { $player.Close() } catch {}
}
