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

## Direct desktop commands (no model)

`decider.js` also parses a small zh/en command grammar into a structured desktop action:

| Action | Chinese examples | English examples |
|---|---|---|
| scroll | 向下滚动、向上滚三下、往下滚一点 | scroll down 3, scroll up a bit |
| shortcut | 复制、粘贴、撤销、全选、保存、刷新、放大、缩小、下一个标签页、关闭标签页、后退 | copy, paste, undo, select all, save, reload, zoom in, next tab, close tab, go back |
| press | 按 Ctrl+C、按回车 | press enter, press ctrl+shift+t |
| type | 输入你好 | type "hello world" |

On a hit, `runDesktopCommand` does the following **without a model prompt or a Session message**:

1. `desktop_foreground.ps1` obtains the real foreground window's executable path, process name and title.
2. If the foreground executable is DSH itself, the command is refused (so a spoken "copy" cannot fire a shortcut into the chat UI).
3. `buildDesktopCuaCode` builds a small `cua_run_code` program: find the app in `cua.listApps()`, get the matching window, then call window-scoped `pressKey` / `scroll` / `typeText`.
4. The host submits that program through `ctx.tools.execute({ calls: [...], agent: voiceAgent })` without `log`. It is a real CUA tool execution under the voice Agent's app consent and scope, but not an Agent turn.
5. CUA's `record` / operation events still exist locally; there is no user/assistant message written to the chat transcript.

Limits: `<cua>.listApps()` does not expose a foreground window, which is why the foreground lookup is a separate small OS query; the application must already be in the session's CUA consent list (first use may show the normal app permission prompt). Commands that need to understand a target ("click Send", "open WeChat", "delete this") are deliberately not parsed as direct actions and still go to 梁圣 / `cua_run_code` for planning.

## Safety confirmation gate

Before a `message` is forwarded, the Host runs `detectRiskyRequest` (in `decider.js`) over the transcript. It looks for explicit asks that could send/publish, delete, pay/transfer, change credentials, or close/uninstall/quit an application. Negated requests and question-form text are allowed through to the normal model path.

On a hit, no Session prompt is sent yet. `call.pendingRisk` stores the original transcript (for at most 120 seconds), the speaker asks a short confirm/cancel question, and nothing else happens until the next transcript:

- `parseSafetyConfirmation` returns `confirm` for 确认 / 好的 / confirm / yes and similar: the original request is forwarded with the prefix `用户已确认执行：`, so 梁圣 knows it was confirmed locally and does not need to ask twice.
- `cancel` / 算了 / never mind / etc. discards the request and the speaker says it was cancelled.
- Any other utterance, a desktop shortcut, a stop command, a typed chat message, or timeout clears the pending request. It cannot be executed by a later accidental "yes".

The gate lives in the Host process (local TTS + local rules) and is independent of the main model. Both voice prompts also tell 梁圣 and the worker to confirm irreversible actions themselves when the request did not come through this gate (for example when a long task discovers a risky step midway). This is a heuristic voice-layer guard, not an OS sandbox: the agents still have `danger-full-access`, so only use it in accounts and files you are willing to expose to it.

## Interruption

Each started call has a `speechEpoch` counter.

- A new voice transcript first goes through the local decider. A `message` calls `forwardPrompt`, which calls `interruptSpeech` before prompting; `stop-speaking` calls `interruptSpeech` directly.
- A new chat-box instruction reaches the main session's inbox; `agent/inbox/inserted` with `message.source.kind === 'user'` triggers the same `interruptSpeech`.
- `interruptSpeech` increments the epoch, clears the queued sentences, and kills the current MediaPlayer PowerShell child if there is one.
- The `llm/stream` capture remembers the epoch at which it began. If a newer instruction arrives while the old reply is still streaming, its result is discarded instead of being spoken.
- An interrupted `playSpeech` resolves its pending promise and resets `speaking`; the next reply's speech is pumped. If the listener is missing, the scheduler starts it after 350 ms.
- A pending safety confirmation is part of the call state and is cleared by the same new-instruction paths; it is never persisted across calls.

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
| GET | `/voice-call-button/status` | `{active, sessionId, listening, speaking, pendingConfirmation, workspaceDir}` |
| POST | `/voice-call-button/start` | `{sessionId}` must name a `voice-call` preset session |
| POST | `/voice-call-button/stop` | stop listener, speaker and timers |

## Deliberate limits

- Full duplex during speech (rule-based echo guard); text or voice can interrupt.
- Windows-only playback. The bundled Python packages are built for CPython 3.12 x64; other Python versions should reinstall dependencies into `vendor/` from `requirements.txt`.
- Edge TTS is an online Microsoft service. Only the reply text is sent; microphone audio stays local.
- `npm run doctor` (scripts/doctor.mjs) checks Python, bundled/vendored modules, SenseVoice model files, the default input device, required files and the running DSH version offline. CUA app consent and Edge TTS network reachability are not tested by it.
