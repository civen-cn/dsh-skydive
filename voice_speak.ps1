$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech

$text = $env:DSHVC_SPEAK_TEXT
if ([string]::IsNullOrWhiteSpace($text)) { exit 0 }

$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
    $synth.SelectVoice('Microsoft Huihui Desktop')
} catch {
}
$synth.Rate = 0
$synth.Volume = 100
try {
    $synth.Speak($text)
} finally {
    $synth.Dispose()
}
