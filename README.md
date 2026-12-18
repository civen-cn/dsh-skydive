# dsh-skydive · 梁圣电话语音

给 DeepSeek Harness 装一部能“边聊边办事”的电话：**梁圣**留在线上负责听你说话、回应、调度和汇报；真正耗时的任务交给后台的**子 agent** 去做。收音在独立的 Python 进程里，不依赖 DSH 窗口是否聚焦。

> Status: **0.1.2** · npm 包名 **`@civen-cn/dsh-skydive`** · Windows · DSH Desktop `0.3.0-rc.2` / `0.3.0-rc.3` / Python `3.12` 上验证
>
> [English summary](#english-summary) · [安装](#安装) · [使用](#使用) · [发布与收录](docs/PUBLISHING.md)

<p align="center"><img src="icon.svg" width="88" alt="dsh-skydive icon"></p>

## 使用截图

在 DeepSeek Harness 里点左下角的电话按钮，就会在「语音对话」工作区呼叫梁圣；也可以像普通对话一样直接打字。

![DeepSeek Harness 中与梁圣的语音/文字会话截图](docs/assets/voice-chat.png)

<p align="center"><img src="docs/assets/call-button.png" width="560" alt="左侧栏底部的电话触发按钮：空闲时是电话图标，点它呼叫梁圣"><br><sub>触发按钮在左侧栏最下方：空闲时是电话图标，点一下呼叫梁圣；通话中会变红，再点一下挂断</sub></p>

### 操作演示

<p align="center"><img src="docs/assets/voice-phone-demo.zh.svg" width="680" alt="操作演示：点电话呼叫梁圣，说出请求，梁圣继续通话并把任务交给后台执行员，执行员完成后回来汇报。流程示意动画，非真实录屏。"></p>

上面的操作演示是流程示意动画（非真实录屏），展示的是我们的核心分工：**梁圣一直留在线上，后台执行员把事办完再回来汇报**。

## 它能做什么

- **独立后台收音**：点击左侧边栏「呼叫梁圣」后，`voice_worker.py` 用 `sounddevice` 打开麦克风，SenseVoice（`sherpa-onnx`）在本地识别。切到浏览器、最小化 DSH 都不会停麦。
- **主 agent 不被任务占住**：梁圣是主对话 agent，只负责交流与调度；遇到任务，用 `subagent` 派给后台的「梁圣执行员」（`voice-worker` 预设）。`subagent` 马上返回，梁圣继续在线。
- **中途跟进**：主 agent 用 `list_agents` 查进度，用 `send_message` 转达你的补充/改口，用 `interrupt_agent` 叫停正在干活的子 agent；子 agent 完成时的通知也会回到对话里。
- **新指令打断旧播报**：你在聊天框发出新指令、或语音转写进入主会话时，正在播放的回复立刻停止，没播的队列、还在合成的旧回复一起作废。
- **本地规则决策层**：最终语音转写先经过 `decider.js`，不调用模型：过滤纯标点/语气词，识别中文和英文的「挂断」「停」「重说一遍」。没命中确定指令的句子才交给梁圣。
- **电脑指令直通 CUA**：说「向下滚动」「复制」「保存」「刷新」「下一个标签页」「按 Ctrl+C」「输入xxx」这类明确指令时，宿主读取当前前台窗口，直接调用该通话 Agent 的 `cua_run_code` 工具执行——不经过梁圣，不发对话消息，也不产生 DSH 对话轮次。需要该应用已在 CUA 里授权；DSH 自己在前台时不会盲按键。
- **高风险操作先确认**：听到删除、发送/发布、付款转账、修改密码/密钥、关闭应用或窗口、卸载等请求时，先在本地用语音问「确认 / 取消」，确认后才交给梁圣；含糊回答不会当确认。这是语音层的规则闸门，不是操作系统沙箱。
- **安装体检**：`npm run doctor` 检查 Python、`sounddevice`、`sherpa_onnx`、SenseVoice 模型、默认麦克风以及 DSH 版本。
- **像电话一样的音色**：回复用 Edge 在线 TTS 的男声「云健」（`zh-CN-YunjianNeural`）；合成失败时自动退回 Windows 本机的 Huihui 中文语音。
- **独立角色**：会话预设叫「梁圣」，有自己的性格与说话方式；语音会话和普通文字对话的上下文分开存档。

## 架构

```text
麦克风（系统默认输入）
      │  16 kHz PCM
      ▼
voice_worker.py ── SenseVoice 本地识别 ── JSON 行 ──► DSH 插件宿主 index.js
                                                        │
                                       sessionController.prompt
                                                        ▼
                                            梁圣（voice-call 预设，主 agent）
                                             │  subagent（立即返回）
                                             ├──────────────► 梁圣执行员（voice-worker）
                                             │                  └─ 读写文件 / 终端 / CUA / 调研…
                                             │
                                             └─ llm/stream ──► Edge TTS（云健）──► 扬声器
```

- 主会话和子会话都自动使用 `danger-full-access`，输入由主 agent 调度；主会话推理等级自动设为 Low。
- 用户发新指令时，宿主会终止当前朗读进程、清空未播队列并让旧流式回复失效；因此不会追着念已经过时的内容。
- **说话时也继续收音**：先比对识别文字和当前播报文字，判定成自己的回声或过短杂音就丢弃；真正的插话会立刻停掉旧播报并交给梁圣。说「停」或「stop」同样能打断。

更多实现细节见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 安装

### 1. 准备

- Windows 10/11；DeepSeek Harness Desktop `0.3.0-rc.2` 或兼容的 `0.3.x`。
- Python 3.12 x64（本仓库 `vendor/` 随包带了该版本的 Windows 依赖）。Python 需要在 `PATH` 中；也可以用环境变量 `DSHVC_PYTHON` 指定 python.exe。
- 联网用于 Edge TTS。`dsh-voice-mode` **不需要启用或运行**。

### 2. 安装插件

在 DSH 的 **插件 → 添加插件** 里填入本仓库地址或 npm 包名：

```text
https://github.com/civen-cn/dsh-skydive
@civen-cn/dsh-skydive
```

本地目录安装（开发 / 离线）：选择本目录，例如 `D:\dsh\dsh-skydive`。

安装后刷新页面，左下角应出现「呼叫梁圣」按钮；Agent 预设里应出现「梁圣」和「梁圣执行员」。在开发环境里也可以用命令行安装本地目录（profile 名按自己的来）：

```powershell
dsh plugin --profile desktop add D:\dsh\dsh-skydive
```

> 本仓库是一个**自包含的单 bundle**：电话按钮、主/子 agent 预设都在 `cordis.patch.yml` 里。无需再安装以前的 `@local/voice-agent-preset` 或 `@local/voice-call-button`。

### 3. 准备识别模型

语音识别模型不随仓库提交，需要下面任意一种方式：

**A. 如果本机以前下载过 `dsh-voice-mode` 的 SenseVoice 模型**，插件会自动使用：

```text
%LOCALAPPDATA%\dsh-voice-mode\models\csukuangfj\sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17
```

**B. 用脚本下载到默认目录**（PowerShell）：

```powershell
.\scripts\install-model.ps1
```

脚本会从 Hugging Face 下载 `model.int8.onnx` 和 `tokens.txt` 到
`%LOCALAPPDATA%\dsh-skydive\models\sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17`。如果访问 huggingface 困难，可以设置环境变量 `DSHVC_MODEL_MIRROR=https://hf-mirror.com/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main` 再运行。

也可以把已有模型放到任意目录，并设置 `DSHVC_MODEL_DIR` 指向它。

### 4. 运行

点击左下角 **呼叫梁圣**。插件会在名为「语音对话」的工作区里打开（或新建）会话，自动开始通话：

- 说一句「梁圣，帮我看看……」；需要动手的事，梁圣会先回应，然后派给后台执行员。
- 问「进度怎么样了」：梁圣查 `list_agents` 后口语汇报。
- 要改要求：直接说；要打断朗读：说「停」；要停掉正在执行的子 agent，让梁圣用 `interrupt_agent` 中断它。
- 说「挂断」或点红色电话按钮可以结束收听；不说话时不会自动结束。

第一次启动时如果默认麦克风不对，可以用环境变量 `DSHVC_INPUT_DEVICE` 填 `sounddevice` 的设备编号；默认用系统默认输入。

### 5. 安全确认

如果一句语音请求含高风险动作词（发送/发布/提交/转发、删除/清空/格式化、付款/转账/购买、密码/验证码/密钥、关闭或退出应用/窗口、卸载/关机），宿主会在交给梁圣之前停下来，用本地 TTS 说：

> 这个操作可能涉及发送、删除、付款或修改凭据等不可逆的结果。确认执行请说确认，取消请说取消。

只有听到 **确认 / 确定 / 是的 / 可以 / confirm / yes** 等明确答复才会把原请求交给梁圣，并带上「用户已确认执行：」标记；说 **取消 / 算了 / 不要了 / cancel** 会丢弃它。等待超过 2 分钟、或者你说了另一句新指令，也会自动取消原请求。这是语音层面的规则闸门，不是系统级沙箱；主 agent 的提示词也要求模型自己遇到不可逆操作时先确认。

### 6. 体检

在插件目录运行：

```powershell
npm run doctor
# 机器可读输出：
node scripts/doctor.mjs --json
```

它只做离线检查，不会开麦也不会调用模型。没有阻塞问题时退出码为 0。CUA 应用授权仍是 DSH 的首次使用授权，Edge TTS 的网络也不在离线检查范围里。

## 配置（环境变量）

| 变量 | 用途 |
|---|---|
| `DSHVC_PYTHON` | 指定 python.exe（默认用 `PATH` 上的 `python`） |
| `DSHVC_MODEL_DIR` | SenseVoice 模型目录（含 `model.int8.onnx`、`tokens.txt`） |
| `DSHVC_INPUT_DEVICE` | 输入设备编号 |
| `DSHVC_EDGE_VOICE` | Edge TTS 音色，默认 `zh-CN-YunjianNeural`（云健，男声） |
| `DSHVC_WORKSPACE_DIR` | 电话工作区路径，默认 `%USERPROFILE%\语音对话` |

这些变量需要设置在启动 DSH 的环境中。没有做设置界面；改配置后重开 DSH 生效。

## 已知限制

- **Windows only**：朗读播放使用 PowerShell + .NET WPF MediaPlayer；TTS 回退使用 Windows SAPI。
- 回声过滤是规则启发式，不是声学回声消除；外放音量特别大时仍可能把自己的一两句话收进来。
- 电脑直通指令只覆盖固定短指令。像「点击发送」「打开微信」「把这个删掉」需要先看屏幕找目标，仍然交给梁圣调用 computer-use，不能凭词表直接点。
- 在线 Edge TTS 的文本会发送给微软；语音识别在本地完成。
- 模型需要单独下载；仓库没有包含语音模型。
- 电话主会话和子 agent 都有完全权限；这是为了让后台任务不必反复弹审批，使用前请知悉。安全确认是语音层的启发式闸门，不能替代系统沙箱；不要让它操作你不在意的敏感账号或数据。
- 自动测试还很少。合并前以实际 DSH 会话测试为准。

## 开发

```powershell
node --check index.js
node --check client.js
node --test tests/decider.test.mjs
python -m py_compile voice_worker.py
# 识别器离线自测（任意 16k/单声道 WAV；非严格格式也能转）：
python voice_worker.py --wav D:\path\sample.wav
```

目录：

```text
client.js                     侧边栏按钮与工作区/会话启动
index.js                      宿主：worker、会话 prompt、流式回复、TTS、HTTP 路由
decider.js                    中英文、零模型调用的小指令/回声/噪声决策
desktop_foreground.ps1        读取当前前台窗口的 exe/title，供直通 CUA 用
scripts/doctor.mjs            离线体检：Python、模型、麦克风、DSH 版本
voice_worker.py               独立麦克风 + SenseVoice 进程
voice_play_mp3.ps1            Edge TTS MP3 播放
voice_speak.ps1               Windows SAPI 回退
cordis.patch.yml              按钮插件 + 两个 Agent 预设
locale/                       插件市场展示文案
vendor/                       随包 Python 依赖 + msedge-tts.cjs
scripts/                      模型下载、doctor 体检、市场索引生成
docs/                         架构与发布收录说明
tests/                        decider 规则单测（Node 内置 test runner）
requirements.txt              Python 依赖清单（用于重建 vendor）
```

## 安全与数据

- 音频 → SenseVoice 本机识别；模型与推理都在本机。
- 回复文本 → 微软 Edge TTS（在线）用于朗读。文本会离开本机。
- 主/子 agent 使用 `danger-full-access`，能执行命令、改文件、操作电脑；梁圣会按照你的语音指令直接行动。
- 没有遥测或额外上传逻辑。

## English summary

**dsh-skydive** is a Windows voice-phone plugin for DeepSeek Harness. Click the sidebar phone button to start an independent Python microphone listener. The conversational main agent (梁圣) delegates actionable work to background worker subagents, reports their progress, relays follow-ups and can interrupt them. Spoken replies use Edge TTS (Yunjian male voice) with a local Windows TTS fallback. New instructions cancel the old speech immediately; the mic stays listening during playback with a rule-based echo guard. High-risk requests (send/publish, delete, pay, credentials, close/uninstall) are held for a local spoken confirmation. Run `npm run doctor` to check Python, dependencies, the SenseVoice model, microphone and DSH version.

## 更新记录

- **0.1.2** — README 增加操作演示动画；发布到 npm 后包内文档与仓库一致。
- **0.1.1** — 高风险操作的本地语音确认闸门；`npm run doctor`；DSH `0.3.0-rc.3` 验证。
- **0.1.0** — 首次公开版本：梁圣电话语音、本地决策层、后台执行员与 CUA 直通。

## License

[MIT](LICENSE)
