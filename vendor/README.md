# Vendored dependencies

This directory makes the plugin work on a fresh Windows machine without a
separate `pip install` step. It is not hand-written code.

- `sherpa_onnx/`, `cffi/`, `pycparser/`, `sounddevice*`, `_sounddevice_data/`
  and `sherpa_onnx*.dist-info/` are installed from the pins in
  [`requirements.txt`](../requirements.txt) with:

  ```powershell
  python -m pip install --target vendor -r requirements.txt
  ```

  They are built for CPython 3.12 x64 on Windows. For another Python version,
  run `scripts/install-vendor.ps1 -Python <python.exe>` or the pip command
  above. The duplicate console-script DLL copies (`vendor/Scripts`) and
  `__pycache__` directories are intentionally not committed.
- `msedge-tts.cjs` is the MIT-licensed `msedge-tts` client library bundled with
  dsh-voice-mode 0.7.55. The host uses it only to synthesize the spoken reply
  through Microsoft Edge's online speech service. Upstream package:
  <https://www.npmjs.com/package/msedge-tts>.
- `numpy` is expected from the system Python environment (it is a binary
  package tied tightly to the interpreter); `requirements.txt` records the
  tested version.

The speech model itself is **not** in this directory. See "准备识别模型" in
the root README.
