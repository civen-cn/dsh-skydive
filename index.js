import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, appendFileSync, writeFileSync, unlinkSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { decideUtterance, detectRiskyRequest, isLikelySpeechEcho, parseSafetyConfirmation } from './decider.js'

/**
 * Host half of the voice call button bundle.
 *
 * The standalone Python worker owns the microphone and ASR. This host module
 * forwards recognized utterances through the DSH session API, watches the
 * reply stream, and hands the final text to the Windows speech synthesizer.
 */
const HERE = path.dirname(fileURLToPath(import.meta.url))
const LISTENER_SCRIPT = path.join(HERE, 'voice_worker.py')
const SPEAKER_SCRIPT = path.join(HERE, 'voice_speak.ps1')
const PLAYER_SCRIPT = path.join(HERE, 'voice_play_mp3.ps1')
const FOREGROUND_SCRIPT = path.join(HERE, 'desktop_foreground.ps1')
const require = createRequire(import.meta.url)
const EDGE_TTS_MODULE = path.join(HERE, 'vendor', 'msedge-tts.cjs')
const EDGE_VOICE = process.env.DSHVC_EDGE_VOICE || 'zh-CN-YunjianNeural'
const VOICE_WORKSPACE_DIR = process.env.DSHVC_WORKSPACE_DIR || path.join(os.homedir(), '语音对话')
const PYTHON = [process.env.DSHVC_PYTHON, 'D:\\conda\\envs\\open_manus\\python.exe', 'python']
  .filter(Boolean)
  .find(candidate => candidate === 'python' || existsSync(candidate))
const POWERSHELL = path.join(
  process.env.SystemRoot || 'C:\\Windows',
  'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe',
)
const LOG_FILE = path.join(process.env.TEMP || os.tmpdir(), 'voice-call-button.log')
const VOICE_GUIDANCE_SECTION = 'voice-mode:spoken-format'
const TASK_GUIDANCE_SECTION = 'voice-call-button:phone-task-guidance'
const SAFETY_CONFIRM_TIMEOUT_MS = 120000
const SAFETY_PROMPT_ZH = '这个操作可能涉及发送、删除、付款或修改凭据等不可逆的结果。确认执行请说确认，取消请说取消。'
const SAFETY_PROMPT_EN = 'This action may send data, delete something, spend money, or change credentials. Say confirm to continue, or cancel to stop.'
const SAFETY_CLEARED_ZH = '好，已取消。'
const SAFETY_CLEARED_EN = 'Okay, cancelled.'

const ZH = [
  '【电话模式：你是主对话智能体，任务交给子 agent】',
  '你是梁圣，负责一直和用户对话的主 agent。先直接用一两句口语回应用户，再判断是不是在交办需要动手的任务。',
  '如果只是闲聊，简短回答即可，不要硬找任务。',
  '需要动手的任务：不要自己直接去做，也不要用脚本或工作流自己扛。马上用 subagent 工具把它交给后台执行子 agent；subagent 会立即返回子 agent 名字。调用后回到对话，继续听用户说话。',
  '给子 agent 的任务要自包含：目标、边界、相关文件或路径、完成标准；子 agent 看不到你和用户的对话。该带的工作规范（先隐藏 DSH 再操作其他软件、不要遍历所有 app、关键截图存 screenshots 用 present 卡片等）要写进任务里。',
  '用户补充或改口：用 send_message 发给正在执行的子 agent；要让子 agent 停就调用 interrupt_agent；随后用一句话告诉用户已经转达。',
  '用户问进度时用 list_agents 查看当前子 agent 状态并简短汇报；子 agent 的完成通知会回来，你再口语总结结果。不要等全部做完才开口。',
  '你是主 agent，不要自己做耗时或批量操作；只有能在一两秒内完成的查询可以做。',
  '新会话不知道之前文字对话的上下文。用户说“刚才那个”时先查看当前工作区的记录，找不到就直接问清楚。',
  '语音转写可能缺字或听错。如果转写明显不完整、只有零碎字词或语义不清，不要停下或取消正在做的事，也不要把原任务改成这个片段；简短说“没听清，请再说一遍”，然后继续原任务。只有明确的新指令才改变任务。',
  '涉及发送消息或邮件、删除、付款转账、输入密码或密钥、关闭或退出应用/窗口、卸载等不可逆操作时，先说明并等用户明确确认。若收到的消息以「用户已确认执行：」开头，说明用户刚在本地安全确认过，可以直接执行；其他情形不要把含糊回答当成确认。',
  '工具结果、代码、步骤和长内容留在文字里；语音中只保留简短确认、关键结论和确实需要用户决定的事项。',
].join('')

const EN = [
  '[Phone mode: you are the main conversational agent; delegate tasks to a subagent] ',
  'You are Liang Sheng, the main agent who stays in conversation with the user. First answer the user in one or two conversational sentences, then decide whether they asked you to do something. ',
  'For casual conversation, just answer briefly and do not invent a task. ',
  'For an actionable task, do not carry it out yourself and do not take it on via a script or workflow. Immediately use the subagent tool to hand it to a background worker subagent. The subagent tool returns the worker name right away; after calling it, return to the conversation and keep listening to the user. ',
  'Give the worker a self-contained brief: goal, constraints, relevant files or paths, and completion criteria; the worker cannot see your conversation with the user. Include the working rules it needs (hide DSH before operating other software, never enumerate every app, save key screenshots under screenshots and present them as file cards). ',
  'When the user adds to or changes the request, send it to the running worker with send_message; use interrupt_agent when the worker should stop. Briefly confirm to the user that you relayed it. ',
  'When the user asks for progress, use list_agents to check the worker status and report it briefly. Completion notices arrive in the conversation; summarize the result conversationally then. Do not wait until everything is finished to speak. ',
  'As the main agent, do not do time-consuming or bulk work yourself; only answer-sized queries are okay. ',
  'A fresh session does not know the context of the previous typed conversation. If the user says “that thing from before”, check the current workspace for notes first and simply ask if you cannot find it. ',
  'Speech transcripts may drop or mishear words. If the transcript is clearly incomplete, just fragments, or unintelligible, do not stop or cancel work in progress and do not replace the current task with that fragment; briefly say you did not catch it and ask the user to repeat, then continue the original task. Only a clear new instruction should change the task. ',
  'Before any irreversible action such as sending messages or email, deleting, paying or transferring money, entering a password or key, closing or quitting apps/windows, or uninstalling, explain and wait for the user’s explicit confirmation. If a message starts with "用户已确认执行：", the user has just confirmed it locally and you may proceed; do not treat an ambiguous reply as consent. ',
  'Keep tool output, code, step-by-step detail, and long content in the text; say only a brief acknowledgement, the key outcome, or a decision you truly need from the user.',
].join('')

function cleanForSpeech(text) {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[*_#`>~|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function apply(ctx) {
  let activeCall = null
  let generation = 0

  const log = (...parts) => {
    try {
      const line = parts.map(part => {
        if (typeof part === 'string') return part
        try { return JSON.stringify(part) } catch (error) { return String(part) }
      }).join(' ')
      appendFileSync(LOG_FILE, `${new Date().toISOString()} ${line}\n`)
    } catch (error) {
    }
  }

  const applyVoiceDefaults = (agent) => {
    const sessions = typeof ctx.get === 'function' ? ctx.get('sessions') : ctx.sessions
    const session = sessions?.get?.(agent.id)
    const preset = session?.header?.agentPreset
    if (preset !== 'voice-call' && preset !== 'voice-worker') return
    const presets = typeof ctx.get === 'function' ? ctx.get('permissionPresets') : ctx.permissionPresets
    if (presets && typeof presets.set === 'function') {
      try {
        presets.set(session, 'danger-full-access')
      } catch (error) {
        console.warn('[voice-call-button] could not set voice session permission:', error)
      }
    }
    // The speaking agent stays quick; its worker gets the normal reasoning budget.
    if (preset !== 'voice-call') return
    const live = (typeof ctx.get === 'function' ? ctx.get('agents') : ctx.agents)?.get?.(agent.id) ?? agent
    const model = live?.model
    if (model && typeof model.current === 'function' && typeof model.select === 'function') {
      try {
        const current = model.current()
        if (current && typeof current.provider === 'string' && typeof current.model === 'string') {
          void Promise.resolve(model.select({
            provider: current.provider,
            model: current.model,
            reasoningEffort: 'low',
          })).catch((error) => {
            console.warn('[voice-call-button] could not set voice session reasoning effort:', error)
          })
        }
      } catch (error) {
        console.warn('[voice-call-button] could not read voice session model:', error)
      }
    }
  }

  ctx.on('agent/created', ({ agent }) => {
    applyVoiceDefaults(agent)
  })

  ctx.on('agent/inbox/inserted', ({ agent, message }) => {
    const call = activeCall
    if (!call || agent?.id !== call.sessionId) return
    if (message?.source?.kind !== 'user') return
    if (call.pendingRisk) {
      call.pendingRisk = null
      log('safety pending cleared by typed message')
    }
    interruptSpeech(call, 'new user instruction')
  })

  const existingAgents = typeof ctx.get === 'function' ? ctx.get('agents') : ctx.agents
  if (typeof existingAgents?.list === 'function') {
    for (const agent of existingAgents.list()) applyVoiceDefaults(agent)
  }

  ctx.on('system-prompt/assemble', (assembly, context, next) => {
    const voiceSection = assembly.sections.find(section => section.name === VOICE_GUIDANCE_SECTION)
    const agentId = context?.agent?.id
    const sessions = typeof ctx.get === 'function' ? ctx.get('sessions') : ctx.sessions
    const session = agentId ? sessions?.get?.(agentId) : undefined
    const active = session?.header?.agentPreset === 'voice-call'
    const chinese = voiceSection === undefined
      || /语音模式/.test(voiceSection.text)
      || /[\u3400-\u9fff]/.test(voiceSection.text)
    // Always include the section so an empty text explicitly withdraws the
    // instruction after the call ends (omission alone would keep it committed).
    assembly.sections.push({
      name: TASK_GUIDANCE_SECTION,
      order: active ? (voiceSection ? voiceSection.order + 1 : 10301) : 10301,
      text: active ? (chinese ? ZH : EN) : '',
    })
    return next()
  })

  function stopCall() {
    const call = activeCall
    activeCall = null
    if (!call) return
    call.stopped = true
    if (call.restartTimer) {
      clearTimeout(call.restartTimer)
      call.restartTimer = null
    }
    pauseListener(call)
    if (call.speechProc) {
      try { call.speechProc.kill() } catch (error) {}
      call.speechProc = null
    }
    call.speaking = false
    call.queue.length = 0
    log('call stop', call.sessionId)
  }

  function pauseListener(call) {
    if (!call.worker) return
    const worker = call.worker
    call.worker = null
    try { worker.kill() } catch (error) {}
  }

  function interruptSpeech(call, reason) {
    if (!call || call.stopped) return
    // Any reply still being synthesized or streamed from before this point is
    // stale now that a newer user instruction exists.
    call.speechEpoch += 1
    if (call.queue.length) call.queue.length = 0
    if (call.speechProc) {
      const child = call.speechProc
      call.speechProc = null
      try { child.kill() } catch (error) {}
      log('speech interrupted', reason)
    } else if (call.speaking) {
      log('speech interrupted while synthesizing', reason)
    }
  }

  function readForegroundWindow() {
    return new Promise(resolve => {
      let stdout = ''
      let stderr = ''
      let settled = false
      let timer = null
      let child
      const finish = value => {
        if (settled) return
        settled = true
        if (timer) clearTimeout(timer)
        resolve(value)
      }
      try {
        child = spawn(POWERSHELL, [
          '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', FOREGROUND_SCRIPT,
        ], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      } catch (error) {
        log('foreground lookup spawn failed', String(error))
        finish(null)
        return
      }
      timer = setTimeout(() => {
        try { child.kill() } catch (error) {}
        log('foreground lookup timed out')
        finish(null)
      }, 5000)
      child.stdout.setEncoding('utf8')
      child.stderr.setEncoding('utf8')
      child.stdout.on('data', chunk => { stdout += chunk })
      child.stderr.on('data', chunk => { stderr += chunk })
      child.on('error', error => {
        log('foreground lookup error', String(error))
        finish(null)
      })
      child.on('exit', code => {
        if (settled) return
        if (code !== 0) {
          log('foreground lookup exit', code, String(stderr).slice(0, 300))
          finish(null)
          return
        }
        try {
          const line = String(stdout).trim().split(/\r?\n/).filter(Boolean).pop()
          const value = JSON.parse(line || '{}')
          finish(value && value.exe ? value : null)
        } catch (error) {
          log('foreground lookup parse failed', String(error).slice(0, 300))
          finish(null)
        }
      })
    })
  }

  function isOwnWindow(info) {
    const exe = String(info?.exe || '').replace(/\//g, '\\').toLowerCase()
    const selfExe = path.resolve(process.execPath).replace(/\//g, '\\').toLowerCase()
    if (exe && exe === selfExe) return true
    if (exe.includes('deepseek harness') || exe.includes('deepseek-harness')) return true
    return /^deepseek harness$/i.test(String(info?.processName || '').trim())
  }

  function buildDesktopCuaCode(command, foreground) {
    const exe = JSON.stringify(String(foreground.exe).toLowerCase())
    const base = JSON.stringify(path.win32.basename(String(foreground.exe)).toLowerCase())
    const proc = JSON.stringify(String(foreground.processName || '').toLowerCase())
    const title = JSON.stringify(String(foreground.title ?? ''))
    const lines = [
      'const __apps = await cua.listApps()',
      `const __exe = ${exe}`,
      `const __base = ${base}`,
      `const __proc = ${proc}`,
      'const __appInfo = __apps.find(a => String(a.id).toLowerCase() === __exe) || __apps.find(a => String(a.id).toLowerCase().split(/[\\\\/]/).pop() === __base) || (__proc ? __apps.find(a => String(a.displayName || "").toLowerCase() === __proc) : undefined)',
      'if (!__appInfo) throw new Error("foreground app is not available through cua.listApps()")',
      'const __app = await cua.getApp(__appInfo.id)',
      'const __windows = await __app.getWindows()',
      `const __wantedTitle = ${title}`,
      'const __windowInfo = __windows.find(w => String(w.title) === __wantedTitle) || (__windows.length === 1 ? __windows[0] : null)',
      'if (!__windowInfo) throw new Error("foreground window not found in the app windows")',
      'const __win = await __app.getWindow(__windowInfo.windowId)',
    ]
    if (command.action === 'scroll') {
      const delta = command.direction === 'down' ? -command.count : command.count
      lines.push(
        'let __observed = false',
        'try { await __win.getAccessibilityTree({ maxElements: 1, maxDepth: 1 }); __observed = true } catch (__error) {}',
        'if (!__observed) await __win.getScreenshot()',
        `const __scrollResult = await __win.scroll({ x: 500, y: 500, deltaLinesX: 0, deltaLinesY: ${delta}, relative: true })`,
        'inspect({ ok: true, action: "scroll", direction: ' + JSON.stringify(command.direction) + ', dispatched: __scrollResult?.dispatched ?? __scrollResult })',
      )
    } else if (command.action === 'shortcut' || command.action === 'press') {
      lines.push(
        `const __keyResult = await __win.pressKey(${JSON.stringify(command.key)}, ${JSON.stringify(command.modifiers || [])})`,
        'inspect({ ok: true, action: ' + JSON.stringify(command.action) + ', dispatched: __keyResult?.dispatched ?? __keyResult })',
      )
    } else if (command.action === 'type') {
      lines.push(
        `const __typeResult = await __win.typeText(${JSON.stringify(command.text)})`,
        'inspect({ ok: true, action: "type", dispatched: __typeResult?.dispatched ?? __typeResult })',
      )
    } else {
      throw new Error(`unsupported desktop action: ${command.action}`)
    }
    return lines.join('\n')
  }

  async function runDesktopCommand(call, command) {
    if (activeCall !== call || call.stopped) return
    const foreground = await readForegroundWindow()
    if (activeCall !== call || call.stopped) return
    if (!foreground) {
      log('desktop command: no foreground window')
      return
    }
    const target = `${foreground.processName || ''}:${foreground.title || ''}`.slice(0, 160)
    log('desktop target', target)
    if (isOwnWindow(foreground)) {
      log('desktop command refused: DSH is foreground')
      enqueueSpeech(call, 'DSH 现在在前台，请先把要操作的窗口放到前面。')
      return
    }
    const tools = typeof ctx.get === 'function' ? ctx.get('tools') : ctx.tools
    const agents = typeof ctx.get === 'function' ? ctx.get('agents') : ctx.agents
    const agent = agents?.get?.(call.sessionId)
    if (!tools || typeof tools.execute !== 'function' || !agent) {
      log('desktop command: tools or voice agent unavailable')
      return
    }
    let code
    try {
      code = buildDesktopCuaCode(command, foreground)
    } catch (error) {
      log('desktop code build failed', String(error).slice(0, 300))
      return
    }
    log('desktop dispatch', command.action, command.command || command.key || command.direction || '')
    try {
      const batch = await tools.execute({
        calls: [{
          type: 'tool-call',
          id: randomUUID(),
          name: 'cua_run_code',
          arguments: JSON.stringify({
            code,
            description: `Voice direct CUA: ${command.action}`,
            timeoutMs: 30000,
          }),
        }],
        signal: AbortSignal.timeout(60000),
        agent,
      })
      const execution = batch?.results?.[0]?.result
      const failed = execution?.isError === true
      log('desktop result', failed ? 'error' : 'ok', JSON.stringify(execution ?? batch).slice(0, 500))
      if (failed) enqueueSpeech(call, '电脑操作没有成功。')
    } catch (error) {
      log('desktop execution failed', String(error).slice(0, 500))
    }
  }

  function handleWorkerLine(call, line) {
    if (!line) return
    let message
    try {
      message = JSON.parse(line)
    } catch (error) {
      log('worker output', line.slice(0, 400))
      return
    }
    if (message.type === 'speech' && typeof message.text === 'string' && message.text.trim()) {
      const heard = message.text.trim()
      log('heard', heard.slice(0, 500))
      const decision = decideUtterance(heard, {
        speaking: Boolean(call.speaking),
        hasLastSpeech: Boolean(call.lastSpoken),
        speakingText: call.speakingText ?? '',
      })
      log('local decision', decision.kind, decision.language ?? '', decision.command ?? decision.reason ?? '')
      if (decision.kind === 'ignore') return
      if (decision.kind === 'hangup') {
        log('local command hangup')
        stopCall()
        return
      }
      if (decision.kind === 'stop-speaking') {
        if (call.pendingRisk) {
          call.pendingRisk = null
          log('safety pending cancelled', 'stop-speaking')
        }
        log('local command stop-speaking')
        interruptSpeech(call, 'local voice command')
        return
      }
      if (decision.kind === 'repeat' && call.lastSpoken) {
        log('local command repeat')
        enqueueSpeech(call, call.lastSpoken)
        return
      }
      if (decision.kind === 'desktop') {
        if (call.pendingRisk) {
          call.pendingRisk = null
          log('safety pending cleared by desktop command')
        }
        log('local command desktop', decision.action, decision.command || decision.direction || '')
        interruptSpeech(call, 'local desktop command')
        if (!call.desktopBusy) {
          call.desktopBusy = true
          void runDesktopCommand(call, decision).catch(error => {
            log('desktop command failed', String(error).slice(0, 500))
          }).finally(() => { call.desktopBusy = false })
        }
        return
      }
      if (call.pendingRisk) {
        const pending = call.pendingRisk
        if (Date.now() - pending.at > SAFETY_CONFIRM_TIMEOUT_MS) {
          call.pendingRisk = null
          log('safety pending expired')
        } else {
          const promptText = pending.language === 'en' ? SAFETY_PROMPT_EN : SAFETY_PROMPT_ZH
          if (heard.length >= 6 && isLikelySpeechEcho(heard, promptText)) {
            log('safety prompt echo ignored')
            return
          }
          const reply = parseSafetyConfirmation(heard)
          if (reply === 'confirm') {
            call.pendingRisk = null
            log('safety confirmed', pending.categories.join(','))
            void forwardPrompt(call, `用户已确认执行：${pending.text}`)
            return
          }
          if (reply === 'cancel') {
            call.pendingRisk = null
            log('safety cancelled', pending.categories.join(','))
            enqueueSpeech(call, pending.language === 'en' ? SAFETY_CLEARED_EN : SAFETY_CLEARED_ZH)
            return
          }
          call.pendingRisk = null
          log('safety pending cleared by new utterance')
        }
      }
      if (decision.kind === 'message') {
        const risk = detectRiskyRequest(heard)
        if (risk) {
          call.pendingRisk = {
            text: heard,
            categories: risk.categories,
            language: risk.language,
            at: Date.now(),
          }
          log('safety confirmation required', risk.categories.join(','), heard.slice(0, 200))
          interruptSpeech(call, 'safety confirmation')
          enqueueSpeech(call, risk.language === 'en' ? SAFETY_PROMPT_EN : SAFETY_PROMPT_ZH)
          return
        }
      }
      void forwardPrompt(call, heard)
      return
    }
    if (message.type === 'error') log('worker error', message)
    else log('worker', message)
  }

  function spawnListener(call) {
    if (activeCall !== call || call.worker || call.stopped) return
    if (!PYTHON) {
      log('no python available')
      return
    }
    let child
    try {
      const args = call.testWav ? [LISTENER_SCRIPT, '--wav', call.testWav] : [LISTENER_SCRIPT]
      child = spawn(PYTHON, args, {
        cwd: HERE,
        windowsHide: true,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (error) {
      log('worker spawn failed', String(error))
      return
    }
    call.worker = child
    let buffer = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', chunk => {
      buffer += chunk
      let newline = buffer.indexOf('\n')
      while (newline >= 0) {
        const line = buffer.slice(0, newline).trim()
        buffer = buffer.slice(newline + 1)
        handleWorkerLine(call, line)
        newline = buffer.indexOf('\n')
      }
    })
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', chunk => {
      const text = String(chunk).trim()
      if (text) log('worker stderr', text.slice(0, 500))
    })
    child.on('error', error => {
      log('worker spawn error', String(error))
      if (call.worker === child) call.worker = null
    })
    child.on('exit', (code, signal) => {
      log('worker exit', code, signal)
      if (call.worker === child) call.worker = null
    })
    log('worker spawned', child.pid)
  }

  async function forwardPrompt(call, text) {
    const service = typeof ctx.get === 'function' ? ctx.get('sessionController') : ctx.sessionController
    if (!service) {
      log('sessionController unavailable')
      return
    }
    interruptSpeech(call, 'new prompt')
    try {
      let running = false
      try {
        const state = await service.state({ sessionId: call.sessionId }, AbortSignal.timeout(2000))
        running = state?.running === true
      } catch (error) {
        log('state failed', String(error))
      }
      if (activeCall !== call) return
      await service.prompt({
        requestId: randomUUID(),
        sessionId: call.sessionId,
        mode: running ? 'steer' : 'queue',
        content: [{ type: 'text', text }],
      }, AbortSignal.timeout(20000))
      log('prompt accepted', running ? 'steer' : 'queue', text.slice(0, 200))
    } catch (error) {
      log('prompt failed', String(error).slice(0, 500))
    }
  }

  function enqueueSpeech(call, text) {
    if (activeCall !== call) return
    const clean = cleanForSpeech(text)
    if (!clean) return
    if (call.restartTimer) {
      clearTimeout(call.restartTimer)
      call.restartTimer = null
    }
    call.queue.push(clean)
    log('speak queued', clean.slice(0, 200))
    pumpSpeech(call)
  }

  let edgeTtsApi
  let edgeTtsUnavailable = false

  function escapeXmlText(text) {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&apos;')
  }

  async function synthesizeEdge(text) {
    if (edgeTtsUnavailable) return null
    if (!edgeTtsApi) {
      try {
        edgeTtsApi = require(EDGE_TTS_MODULE)
      } catch (error) {
        edgeTtsUnavailable = true
        log('edge tts module unavailable', String(error).slice(0, 300))
        return null
      }
    }
    const tts = new edgeTtsApi.MsEdgeTTS()
    try {
      await tts.setMetadata(
        EDGE_VOICE,
        edgeTtsApi.OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3,
        { wordBoundaryEnabled: false, sentenceBoundaryEnabled: false },
      )
      const { audioStream } = tts.toStream(escapeXmlText(text), { rate: 1.1 })
      const chunks = []
      for await (const chunk of audioStream) chunks.push(chunk)
      const audio = Buffer.concat(chunks)
      if (audio.length < 100 || audio[0] !== 0xff) throw new Error('empty or invalid mp3')
      return audio
    } finally {
      try { await tts.close() } catch (error) {}
    }
  }

  async function playSpeech(call, text, epoch) {
    let file = null
    try {
      const audio = await synthesizeEdge(text)
      if (activeCall !== call || call.stopped || call.speechEpoch !== epoch) return
      if (audio) {
        file = path.join(os.tmpdir(), `dshvc-speak-${randomUUID()}.mp3`)
        writeFileSync(file, audio)
      }
    } catch (error) {
      log('edge tts failed', String(error).slice(0, 500))
    }
    if (activeCall !== call || call.stopped || call.speechEpoch !== epoch) {
      if (file) {
        try { unlinkSync(file) } catch (error) {}
      }
      return
    }
    const usingEdge = file !== null
    const args = usingEdge
      ? ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-STA', '-File', PLAYER_SCRIPT]
      : ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', SPEAKER_SCRIPT]
    const env = {
      ...process.env,
      ...(usingEdge ? { DSHVC_SPEAK_FILE: file } : { DSHVC_SPEAK_TEXT: text }),
    }
    let child
    try {
      child = spawn(POWERSHELL, args, { windowsHide: true, env, stdio: 'ignore' })
    } catch (error) {
      log('speaker spawn failed', String(error))
      if (file) {
        try { unlinkSync(file) } catch (cleanupError) {}
      }
      return
    }
    call.speechProc = child
    await new Promise(resolve => {
      child.on('error', error => log('speaker error', String(error)))
      child.on('exit', (code, signal) => {
        if (call.speechProc === child) call.speechProc = null
        if (file) {
          try { unlinkSync(file) } catch (error) {}
        }
        if (code !== 0) log('speaker exit', code, signal)
        resolve()
      })
    })
  }

  function pumpSpeech(call) {
    if (activeCall !== call || call.speaking) return
    if (call.queue.length === 0) {
      if (call.testWav) return
      if (!call.restartTimer) {
        call.restartTimer = setTimeout(() => {
          call.restartTimer = null
          if (activeCall === call && !call.speaking && !call.worker) spawnListener(call)
        }, 350)
      }
      return
    }
    const text = call.queue.shift()
    call.lastSpoken = text
    const epoch = call.speechEpoch
    call.speaking = true
    call.speakingText = text
    void playSpeech(call, text, epoch).catch(error => {
      log('speak failed', String(error).slice(0, 500))
    }).finally(() => {
      call.speaking = false
      call.speakingText = null
      if (activeCall === call) pumpSpeech(call)
    })
  }

  function startCall(sessionId, testWav = null) {
    stopCall()
    const call = {
      sessionId,
      generation: ++generation,
      worker: null,
      speechProc: null,
      speaking: false,
      speakingText: null,
      lastSpoken: null,
      desktopBusy: false,
      pendingRisk: null,
      queue: [],
      speechEpoch: 0,
      restartTimer: null,
      stopped: false,
      testWav: typeof testWav === 'string' && testWav ? testWav : null,
    }
    activeCall = call
    log('call start', sessionId, 'bilingual-decider-v1')
    spawnListener(call)
    return { active: true, sessionId }
  }

  ctx.on('llm/stream', (options, next) => {
    const call = activeCall
    if (!call || options.sessionId !== call.sessionId || options.purpose !== undefined) return next()
    const stream = next()
    const speechEpoch = call.speechEpoch
    return (async function* captureReply() {
      let text = ''
      let completed = false
      try {
        for await (const chunk of stream) {
          if (chunk && chunk.type === 'text-delta' && typeof chunk.text === 'string') text += chunk.text
          yield chunk
        }
        completed = true
      } finally {
        if (completed && text.trim() && speechEpoch === call.speechEpoch) enqueueSpeech(call, text)
      }
    })()
  })

  function statusPayload() {
    return {
      active: Boolean(activeCall),
      sessionId: activeCall?.sessionId ?? null,
      listening: Boolean(activeCall?.worker),
      speaking: Boolean(activeCall?.speaking),
      pendingConfirmation: Boolean(activeCall?.pendingRisk),
      workspaceDir: VOICE_WORKSPACE_DIR,
    }
  }

  const sendJson = (res, status, payload) => {
    res.statusCode = status
    res.setHeader('content-type', 'application/json; charset=utf-8')
    res.setHeader('cache-control', 'no-store')
    res.end(JSON.stringify(payload))
  }

  const readJsonBody = req => new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', chunk => {
      size += chunk.length
      if (size > 16384) {
        reject(new Error('body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'))
      } catch (error) {
        reject(error)
      }
    })
    req.on('error', reject)
  })

  const routeDisposers = []
  let routesRegistered = false
  let routeTimer = null
  let routeAttempts = 0

  function registerVoiceRoutes(webServer) {
    if (routesRegistered) return true
    if (!webServer || typeof webServer.register !== 'function') return false
    try {
      routeDisposers.push(webServer.register({
        kind: 'exact',
        path: '/voice-call-button/status',
        handler: (req, res) => {
          if (req.method !== 'GET') {
            sendJson(res, 405, { error: 'method not allowed' })
            return
          }
          sendJson(res, 200, statusPayload())
        },
      }))
      routeDisposers.push(webServer.register({
        kind: 'exact',
        path: '/voice-call-button/start',
        handler: async (req, res) => {
          if (req.method !== 'POST') {
            sendJson(res, 405, { error: 'method not allowed' })
            return
          }
          try {
            const body = await readJsonBody(req)
            const sessionId = body && typeof body.sessionId === 'string' ? body.sessionId : ''
            const sessions = typeof ctx.get === 'function' ? ctx.get('sessions') : ctx.sessions
            const session = sessionId ? sessions?.get?.(sessionId) : undefined
            if (!session || session.header?.agentPreset !== 'voice-call') {
              sendJson(res, 400, { error: 'not a voice-call session' })
              return
            }
            const testWav = body && typeof body.testWav === 'string' ? body.testWav : null
            const started = startCall(sessionId, testWav)
            sendJson(res, 200, { ...statusPayload(), sessionId: started.sessionId })
          } catch (error) {
            sendJson(res, 400, { error: String(error) })
          }
        },
      }))
      routeDisposers.push(webServer.register({
        kind: 'exact',
        path: '/voice-call-button/stop',
        handler: (req, res) => {
          if (req.method !== 'POST') {
            sendJson(res, 405, { error: 'method not allowed' })
            return
          }
          stopCall()
          sendJson(res, 200, statusPayload())
        },
      }))
      routesRegistered = true
      log('voice routes registered')
      return true
    } catch (error) {
      log('web server route registration failed', String(error))
      for (const dispose of routeDisposers.splice(0)) {
        try { dispose?.() } catch (cleanupError) {}
      }
      return false
    }
  }

  function tryRegisterVoiceRoutes() {
    const webServer = typeof ctx.get === 'function' ? ctx.get('webServer') : ctx.webServer
    if (!registerVoiceRoutes(webServer)) return false
    if (routeTimer) {
      clearInterval(routeTimer)
      routeTimer = null
    }
    if (routeAttempts > 0) log('voice routes registered after retry', routeAttempts)
    return true
  }

  if (!tryRegisterVoiceRoutes()) {
    // On a clean Desktop boot this plugin may apply before the web carrier
    // exists. ctx.get('webServer') becomes available once the server
    // initializes; poll briefly instead of losing the routes forever.
    log('webServer unavailable; retrying')
    routeTimer = setInterval(() => {
      routeAttempts += 1
      if (tryRegisterVoiceRoutes()) return
      if (routeAttempts >= 120) {
        clearInterval(routeTimer)
        routeTimer = null
        log('webServer unavailable after retries')
      }
    }, 500)
  }

  ctx.effect(() => () => {
    if (routeTimer) clearInterval(routeTimer)
    for (const dispose of routeDisposers) {
      try { dispose?.() } catch (error) {}
    }
    stopCall()
  }, 'voice-call-button: background voice worker and routes')
}
