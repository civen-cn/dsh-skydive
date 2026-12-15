# Architecture

## Processes and owners

1. **DSH Host plugin (`index.js`)** — owns the call state, the Python listener process, HTTP routes, session prompts, streaming reply capture, and speech playback.
2. **`voice_worker.py`** — a standalone Python process. It captures the default microphone, does energy-based endpointing, runs SenseVoice locally and writes one JSON object per line to stdout. It keeps running when DSH is hidden.
3. **梁圣 main agent (`voice-call` preset)** — the conversational agent. It should not execute long tasks itself. It receives voice-transcript prompts, short text instructions, and subagent notices.
4. **梁圣执行员 (`voice-worker` preset)** — a subagent spawned by the main agent through the `subagent` tool. It receives a self-contained brief and does the actual file, shell, web or computer-use work.

## Call flow

```text
phone button (client.js)
  │ POST /voice-call-button/start {sessionId}
  ▼
host startCall → spawn python voice_worker.py → ready/calibrated
  │
voice_worker.py speech {text}
  ▼
host forwardPrompt:
  interrupt old speech → state -> prompt(mode queue|steer)
  ▼
main agent turn
  ├── text deltas from llm/stream
  ├── tool call subagent -> returns child name immediately
  ├── tool calls list_agents / send_message / interrupt_agent
  └── completion notice -> another main-agent turn
  │
stream completed → cleanForSpeech(text) → queue
  ▼
Edge TTS mp3 → PowerShell MediaPlayer → speak
```

`subagent` is the background seam: the DSH subagent service returns the child's name immediately and delivers a completion notice as a new inbox message. The main agent does not wait inside the tool. A worker uses the `voice-worker` preset via `agentPreset: voice-worker` in the `tool-subagent` config. `interrupt: true` on the control tool makes `interrupt_agent` available.

## Interruption

Each started call has a `speechEpoch` counter.

- A new voice transcript calls `forwardPrompt`, which calls `interruptSpeech` before prompting.
- A new chat-box instruction reaches the main session's inbox; `agent/inbox/inserted` with `message.source.kind === 'user'` triggers the same `interruptSpeech`.
- `interruptSpeech` increments the epoch, clears the queued sentences, and kills the current MediaPlayer PowerShell child if there is one.
- The `llm/stream` capture remembers the epoch at which it began. If a newer instruction arrives while the old reply is still streaming, its result is discarded instead of being spoken.
- An interrupted `playSpeech` resolves its pending promise, resets `speaking`, and the audio worker restarts (or the next reply's speech is pumped).

The mic listener is stopped while a reply is being spoken (`pauseListener` in `enqueueSpeech`) to avoid recognising the TTS output. It restarts after the queue is drained. This is why voice barge-in is not yet supported while text instructions work.

## State and settings

- Call state lives only in the Host plugin's `activeCall` closure and disappears on plugin reload; the phone button polls `/voice-call-button/status`.
- The listening model is local SenseVoice from `sherpa-onnx`; `voice_worker.py` checks `DSHVC_MODEL_DIR` first, then `%LOCALAPPDATA%\\dsh-skydive\\models\\…`, then the legacy `%LOCALAPPDATA%\\dsh-voice-mode\\models\\csukuangfj\\…` path.
- Speaker uses the vendored `msedge-tts.cjs` (`zh-CN-YunjianNeural` by default) and falls back to Windows SAPI Huihui if Edge synthesis fails.
- The voice workspace is selected by title `语音对话`, otherwise created at `DSHVC_WORKSPACE_DIR` (default `%USERPROFILE%\\语音对话`).
- Both voice presets set `danger-full-access`. The main voice session additionally uses Low reasoning; worker sessions inherit the main session setting.

## Routes

| Method | Path | Purpose |
|---|---|---|
| GET | `/voice-call-button/status` | `{active, sessionId, listening, speaking, workspaceDir}` |
| POST | `/voice-call-button/start` | `{sessionId}` must name a `voice-call` preset session |
| POST | `/voice-call-button/stop` | stop listener, speaker and timers |

## Deliberate limits

- Half duplex during speech; text can interrupt.
- Windows-only playback. The bundled Python packages are built for CPython 3.12 x64; other Python versions should reinstall dependencies into `vendor/` from `requirements.txt`.
- Edge TTS is an online Microsoft service. Only the reply text is sent; microphone audio stays local.
