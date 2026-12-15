#!/usr/bin/env python3
"""Standalone microphone listener for the voice-call button.

This process owns microphone capture and speech recognition. It does not depend
on the DSH page being visible or focused. Recognized utterances are emitted as
one JSON object per line on stdout.
"""

import argparse
import json
import os
import queue
import sys
import time
from collections import deque

HERE = os.path.dirname(os.path.abspath(__file__))
VENDOR = os.path.join(HERE, "vendor")
if VENDOR not in sys.path:
    sys.path.insert(0, VENDOR)
try:
    sys.stdout.reconfigure(encoding="utf-8")
except Exception:
    pass

import numpy as np
import sounddevice as sd
import sherpa_onnx

SAMPLE_RATE = 16000
BLOCK_SECONDS = 0.1
BLOCK = int(SAMPLE_RATE * BLOCK_SECONDS)
CAPTURE_SECONDS = float(os.environ.get("DSHVC_CAPTURE_SECONDS", "0") or 0)

MODEL_FOLDER = "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17"


def default_model_dir():
    local_app_data = os.environ.get("LOCALAPPDATA") or os.path.join(
        os.path.expanduser("~"), "AppData", "Local"
    )
    candidates = [
        os.path.join(local_app_data, "dsh-skydive", "models", MODEL_FOLDER),
        os.path.join(local_app_data, "dsh-voice-mode", "models", "csukuangfj", MODEL_FOLDER),
    ]
    for candidate in candidates:
        if os.path.exists(os.path.join(candidate, "model.int8.onnx")):
            return candidate
    return candidates[0]


DEFAULT_MODEL_DIR = default_model_dir()


def emit(obj):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def make_recognizer(model_dir=None):
    base = model_dir or os.environ.get("DSHVC_MODEL_DIR") or DEFAULT_MODEL_DIR
    return sherpa_onnx.OfflineRecognizer.from_sense_voice(
        model=os.path.join(base, "model.int8.onnx"),
        tokens=os.path.join(base, "tokens.txt"),
        num_threads=2,
        language="zh",
        use_itn=True,
        debug=False,
    )


def transcribe(recognizer, samples, sample_rate=SAMPLE_RATE):
    stream = recognizer.create_stream()
    stream.accept_waveform(sample_rate, np.asarray(samples, dtype=np.float32))
    recognizer.decode_stream(stream)
    return (stream.result.text or "").strip()


def choose_input_device():
    override = os.environ.get("DSHVC_INPUT_DEVICE", "").strip()
    if override:
        return int(override)
    fallback = sd.default.device
    if hasattr(fallback, "input"):
        fallback = fallback.input
    elif not isinstance(fallback, (int, str)):
        fallback = fallback[0] if fallback else None
    if fallback is None:
        raise RuntimeError("没有可用的麦克风")
    return int(fallback)


def rms(block):
    block = np.asarray(block, dtype=np.float32)
    return float(np.sqrt(np.mean(block * block)))


def run_wav(recognizer, path):
    import wave

    with wave.open(path, "rb") as handle:
        rate = handle.getframerate()
        frames = handle.readframes(handle.getnframes())
        channels = handle.getnchannels()
    dtype = np.int16
    samples = np.frombuffer(frames, dtype=dtype).astype(np.float32) / 32768.0
    if channels > 1:
        samples = samples.reshape(-1, channels).mean(axis=1)
    text = transcribe(recognizer, samples, rate)
    emit({"type": "speech", "text": text, "source": "wav"})


def run_microphone(recognizer):
    device_index = choose_input_device()
    device_info = sd.query_devices(device_index)
    emit({
        "type": "ready",
        "device": device_index,
        "deviceName": str(device_info["name"]),
        "sampleRate": SAMPLE_RATE,
    })

    audio_queue = queue.Queue(maxsize=400)
    dropped = 0

    def callback(indata, frames, time_info, status):
        nonlocal dropped
        try:
            audio_queue.put_nowait(indata[:, 0].copy())
        except queue.Full:
            dropped += 1

    with sd.InputStream(
        device=device_index,
        samplerate=SAMPLE_RATE,
        channels=1,
        dtype="float32",
        blocksize=BLOCK,
        callback=callback,
    ):
        # Short ambient calibration. The microphone array can be quiet enough
        # that a fixed threshold would never fire, so derive it from the room.
        calibration = []
        for _ in range(10):
            calibration.append(rms(audio_queue.get()))
        noise = max(0.0008, float(np.percentile(calibration, 50)))
        threshold = max(0.005, noise * 1.8)
        emit({"type": "calibrated", "noise": round(noise, 5), "threshold": round(threshold, 5)})

        history = deque(maxlen=7)
        recording = []
        speech_blocks = 0
        quiet_blocks = 0
        above_blocks = 0
        in_speech = False
        started_at = time.time()

        try:
            while True:
                block = audio_queue.get()
                level = rms(block)
                history.append(block)

                if not in_speech:
                    if level >= threshold:
                        above_blocks += 1
                    else:
                        above_blocks = 0
                    if above_blocks >= 2:
                        in_speech = True
                        quiet_blocks = 0
                        recording = list(history)
                        speech_blocks = len(recording)
                        above_blocks = 0
                    continue

                recording.append(block)
                speech_blocks += 1
                if level < threshold * 0.8:
                    quiet_blocks += 1
                else:
                    quiet_blocks = 0

                final = quiet_blocks >= 12 or speech_blocks * BLOCK_SECONDS >= 20
                if not final:
                    continue

                audio = np.concatenate(recording).astype(np.float32)
                was_time = time.time() - started_at
                in_speech = False
                quiet_blocks = 0
                above_blocks = 0
                speech_blocks = 0
                history.clear()
                recording = []

                if len(audio) / SAMPLE_RATE < 0.45:
                    continue
                try:
                    text = transcribe(recognizer, audio)
                except Exception as exc:  # keep listening even if one decode fails
                    emit({"type": "error", "where": "decode", "message": str(exc)})
                    continue
                if text:
                    emit({
                        "type": "speech",
                        "text": text,
                        "seconds": round(len(audio) / SAMPLE_RATE, 2),
                        "droppedAudioBlocks": dropped,
                    })
                started_at = time.time()
        except KeyboardInterrupt:
            return


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--wav", help="decode one wave file instead of opening the microphone")
    args = parser.parse_args()
    try:
        recognizer = make_recognizer()
        if args.wav:
            run_wav(recognizer, args.wav)
        else:
            run_microphone(recognizer)
    except Exception as exc:
        emit({"type": "error", "where": "startup", "message": str(exc)})
        raise


if __name__ == "__main__":
    main()
