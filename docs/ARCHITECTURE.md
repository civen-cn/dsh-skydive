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

## Local decision layer (`decider.js`)

Every final voice transcript is normalized with Unicode NFKC + lowercase and checked against deterministic Chinese and English rules before any model is called.

| Result | Examples | Action |
|---|---|---|
| `ignore` | `。`, `嗯`, `um`, a short echo blip while speaking | no prompt, no model call |
| `hangup` | `挂了吧`, `结束通话`, `hang up`, `end the call` | stop the call immediately |
| `stop-speaking` | `别说了`, `停一下`, `stop talking`, `stop` | kill current TTS; soft stop words only act while speech is playing, otherwise they go to the model |
| `repeat` | `再说一遍`, `没听清`, `repeat that`, `say it again` | re-enqueue the last spoken reply when one exists |
| `message` | anything ambiguous | the normal `sessionController.prompt` path |

The rules do not use fuzzy matching: negations such as `不要挂断` and phrases such as `停靠在路边的车` fall through to the main agent. Optional wake words (`梁圣` / `Liang Sheng`), polite prefixes and trailing Chinese particles are accepted. The module has no dependencies and runs with `node --test tests/decider.test.mjs`.

The same file provides a conservative echo guard. While `call.speaking` is true, a transcript contained in (or sharing most character bigrams with) `call.speakingText` is treated as our own TTS, and very short non-command blips are ignored. Any other transcript during speech is a real interruption and goes through `forwardPrompt`, whose first action is `interruptSpeech`.

## Interruption

Each started call has a `speechEpoch` counter.

- A new voice transcript first goes through the local decider. A `message` calls `forwardPrompt`, which calls `interruptSpeech` before prompting; `stop-speaking` calls `interruptSpeech` directly.
- A new chat-box instruction reaches the main session's inbox; `agent/inbox/inserted` with `message.source.kind === 'user'` triggers the same `interruptSpeech`.
- `interruptSpeech` increments the epoch, clears the queued sentences, and kills the current MediaPlayer PowerShell child if there is one.
- The `llm/stream` capture remembers the epoch at which it began. If a newer instruction arrives while the old reply is still streaming, its result is discarded instead of being spoken.
- An interrupted `playSpeech` resolves its pending promise and resets `speaking`; the next reply's speech is pumped. If the listener is missing, the scheduler starts it after 350 ms.

The microphone listener stays alive while a reply is being spoken. Echo suppression is rule-based (`isLikelySpeechEcho`), not acoustic echo cancellation: a very loud speaker can still fool it. In the Windows test the normal microphone array and 0.005 RMS threshold did not self-trigger. `pauseListener` is now only used by `stopCall`.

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
