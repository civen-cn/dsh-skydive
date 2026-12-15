param(
    [string]$Destination = (Join-Path $env:LOCALAPPDATA 'dsh-skydive\models\sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17'),
    [string]$MirrorBase = ''
)
$ErrorActionPreference = 'Stop'
$repo = 'csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17'
$base = if ($MirrorBase) { $MirrorBase.TrimEnd('/') } elseif ($env:DSHVC_MODEL_MIRROR) { $env:DSHVC_MODEL_MIRROR.TrimEnd('/') } else { "https://huggingface.co/$repo/resolve/main" }
New-Item -ItemType Directory -Force -Path $Destination | Out-Null
foreach ($name in @('model.int8.onnx', 'tokens.txt')) {
    $target = Join-Path $Destination $name
    if (Test-Path -LiteralPath $target) {
        Write-Host "already exists: $target"
        continue
    }
    $part = "$target.part"
    Write-Host "downloading $name ..."
    Invoke-WebRequest -Uri "$base/$name" -OutFile $part -UseBasicParsing
    Move-Item -LiteralPath $part -Destination $target -Force
}
Write-Host "model ready: $Destination"
