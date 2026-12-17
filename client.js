window.__ModuleLoader__.load({
  id: '@civen-cn/dsh-skydive',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'voice-call-button'
    const ACTIVITY_SLOT = 'conversation.input.activity'
    const RIGHT_SLOT = 'conversation.input.right'
    const VOICE_MODE_ID = 'voice-mode'
    const MIC_SELECTOR = 'button[data-dshvm="mic"]'
    let pendingVoiceAutoStart = 0
    let pendingVoiceSequence = 0
    let launchVoiceSession = null
    let voiceWorkspaceDir = ''

    const messages = {
      en: {
        callStart: 'Call Liang Sheng',
        callStartHint: 'Talk to Liang Sheng through the independent background voice process',
        callPending: 'Starting voice call…',
        callPendingHint: 'Starting the background voice listener',
        callActive: 'Voice call in progress — click to hang up',
        callActiveHint: 'Talk to Liang Sheng; click to hang up',
        callHolding: 'Speaking — click to hang up',
        callSpeaking: 'Reading the reply aloud — click to hang up',
        callEnding: 'Ending the voice call',
        stageTitle: 'Phone mode',
        stageHangup: 'Hang up',
        captionYou: 'You',
        captionReply: 'Reply',
        captionUserHint: 'I’m listening — just speak.',
        captionReplyHint: '…',
        stageStatusPending: 'Connecting…',
        stageStatusListening: 'Listening',
        stageStatusSpeaking: 'Speaking',
        stageStatusEnding: 'Finishing…',
        stageWorking: 'Working…',
        stageWorkingOn: 'Working on',
        stageInterruptHint: 'Speak anytime to add or redirect',
      },
      zh: {
        callStart: '呼叫梁圣',
        callStartHint: '通过独立的后台语音进程和梁圣说话',
        callPending: '正在启动语音对话…',
        callPendingHint: '正在启动后台语音进程',
        callActive: '正在和梁圣通话，点击挂断',
        callActiveHint: '直接和梁圣说话；点击挂断',
        callHolding: '正在说话，点击挂断',
        callSpeaking: '正在朗读回复，点击挂断',
        callEnding: '正在结束语音对话',
        stageTitle: '电话模式',
        stageHangup: '挂断',
        captionYou: '你',
        captionReply: '回复',
        captionUserHint: '我在听，直接说。',
        captionReplyHint: '…',
        stageStatusPending: '正在接通…',
        stageStatusListening: '正在聆听',
        stageStatusSpeaking: '正在回复',
        stageStatusEnding: '正在收尾…',
        stageWorking: '正在处理…',
        stageWorkingOn: '正在处理',
        stageInterruptHint: '随时可以开口补充或改口',
      },
    }

    const styleText = `
      [data-dshvm="mic-group"] { display: none !important; }
      [data-dshvm="caption-overlay"] { display: none !important; }
      [data-dshvm="statusbar"] { display: none !important; }
      .dsvcb-subtitles { display: none !important; }

      .dsvcb-button {
        position: relative;
        flex: none;
        width: 42px;
        height: 42px;
        padding: 0;
        border: 0;
        border-radius: 999px;
        display: inline-grid;
        place-items: center;
        background: transparent;
        color: var(--dsw-alias-label-secondary);
        cursor: pointer;
        -webkit-tap-highlight-color: transparent;
        transition: color .15s ease, background-color .15s ease, box-shadow .15s ease;
      }
      .dsvcb-button:hover {
        color: var(--dsw-alias-label-primary);
        background: color-mix(in srgb, var(--dsw-alias-label-secondary) 14%, transparent);
      }
      .dsvcb-button:focus-visible {
        outline: 2px solid var(--dsw-alias-brand-primary);
        outline-offset: 2px;
      }
      .dsvcb-button svg { display: block; width: 23px; height: 23px; }
      .dsvcb-button[data-dsvcb-state="pending"] {
        color: var(--dsw-alias-brand-primary);
        background: color-mix(in srgb, var(--dsw-alias-brand-primary) 12%, transparent);
      }
      .dsvcb-button[data-dsvcb-state="on"],
      .dsvcb-button[data-dsvcb-state="hold"],
      .dsvcb-button[data-dsvcb-state="holding"],
      .dsvcb-button[data-dsvcb-state="reading"],
      .dsvcb-button[data-dsvcb-state="waiting"],
      .dsvcb-button[data-dsvcb-state="ending"] {
        color: var(--dsw-alias-state-error-primary);
        background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 13%, transparent);
        box-shadow: 0 0 0 3px color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent);
      }
      .dsvcb-button[data-dsvcb-state="pending"]:hover {
        color: var(--dsw-alias-brand-primary);
        background: color-mix(in srgb, var(--dsw-alias-brand-primary) 20%, transparent);
      }
      .dsvcb-button[data-dsvcb-state="on"]:hover,
      .dsvcb-button[data-dsvcb-state="hold"]:hover,
      .dsvcb-button[data-dsvcb-state="holding"]:hover,
      .dsvcb-button[data-dsvcb-state="reading"]:hover,
      .dsvcb-button[data-dsvcb-state="waiting"]:hover,
      .dsvcb-button[data-dsvcb-state="ending"]:hover {
        color: var(--dsw-alias-state-error-primary);
        background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 20%, transparent);
      }
      .dsvcb-button[data-dsvcb-state="pending"]::after {
        content: "";
        position: absolute;
        inset: 2px;
        border: 2px solid transparent;
        border-top-color: var(--dsw-alias-brand-primary);
        border-radius: inherit;
        pointer-events: none;
        animation: dsvcb-spin .9s linear infinite;
      }
      @keyframes dsvcb-spin { to { transform: rotate(360deg); } }
      @media (prefers-reduced-motion: reduce) {
        .dsvcb-button[data-dsvcb-state="pending"]::after { animation: none; }
      }
    `

    const stageStyleText = `
      .dsvcb-stage {
        position: fixed;
        inset: 0;
        z-index: 2147483000;
        box-sizing: border-box;
        display: flex;
        flex-direction: column;
        padding: clamp(18px, 3vw, 40px);
        background: transparent;
        color: var(--dsw-alias-label-primary);
        font-family: system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif;
        pointer-events: none;
      }
      .dsvcb-stage-top {
        flex: none;
        width: 100%;
        max-width: 1100px;
        margin: 0 auto;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 16px;
      }
      .dsvcb-stage-brand {
        display: inline-flex;
        align-items: center;
        gap: 10px;
        padding: 6px 12px;
        border: 1px solid var(--dsw-alias-border-l1);
        border-radius: 999px;
        background: color-mix(in srgb, var(--dsw-alias-bg-layer-1) 92%, transparent);
        backdrop-filter: blur(12px);
        color: var(--dsw-alias-label-secondary);
        font-size: 13px;
        letter-spacing: .04em;
      }
      .dsvcb-stage-dot {
        width: 8px;
        height: 8px;
        flex: none;
        border-radius: 999px;
        background: var(--dsw-alias-state-success-primary);
        box-shadow: 0 0 0 4px color-mix(in srgb, var(--dsw-alias-state-success-primary) 14%, transparent);
      }
      .dsvcb-hangup {
        flex: none;
        pointer-events: auto;
        backdrop-filter: blur(12px);
        display: inline-flex;
        align-items: center;
        gap: 8px;
        padding: 8px 16px;
        border: 1px solid color-mix(in srgb, var(--dsw-alias-state-error-primary) 42%, transparent);
        border-radius: 999px;
        background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent);
        color: var(--dsw-alias-state-error-primary);
        font: inherit;
        font-size: 14px;
        font-weight: 600;
        line-height: 1.2;
        cursor: pointer;
        transition: background-color .15s ease;
      }
      .dsvcb-hangup:hover {
        background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 18%, transparent);
      }
      .dsvcb-hangup:focus-visible {
        outline: 2px solid var(--dsw-alias-state-error-primary);
        outline-offset: 2px;
      }
      .dsvcb-stage-main {
        flex: 1 1 auto;
        min-height: 0;
        width: 100%;
        max-width: 820px;
        margin: 0 auto;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        gap: 14px;
        padding: 14px 0 0;
      }
      .dsvcb-work {
        flex: none;
        align-self: center;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 12px;
        padding: 7px 13px;
        border: 1px solid var(--dsw-alias-border-l1);
        border-radius: 999px;
        background: color-mix(in srgb, var(--dsw-alias-bg-layer-1) 92%, transparent);
        backdrop-filter: blur(12px);
        color: var(--dsw-alias-label-secondary);
        font-size: 14px;
        text-align: center;
      }
      .dsvcb-work-copy {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 4px;
      }
      .dsvcb-work-main {
        line-height: 1.4;
      }
      .dsvcb-work-hint {
        color: var(--dsw-alias-label-secondary);
        font-size: 12px;
        line-height: 1.4;
        opacity: .75;
      }
      .dsvcb-work-dot {
        width: 9px;
        height: 9px;
        flex: none;
        border-radius: 999px;
        background: var(--dsw-alias-state-success-primary);
        box-shadow: 0 0 0 4px color-mix(in srgb, var(--dsw-alias-state-success-primary) 14%, transparent);
      }
      .dsvcb-work[data-busy="true"] .dsvcb-work-dot {
        background: var(--dsw-alias-brand-primary);
        box-shadow: 0 0 0 4px color-mix(in srgb, var(--dsw-alias-brand-primary) 14%, transparent);
        animation: dsvcb-stage-pulse 1.1s ease-in-out infinite;
      }
      .dsvcb-subtitles {
        flex: none;
        box-sizing: border-box;
        width: 100%;
        max-height: 32vh;
        overflow-y: auto;
        display: flex;
        flex-direction: column;
        gap: 6px;
        padding: 10px 16px;
        border: 1px solid var(--dsw-alias-border-l1);
        border-radius: 16px;
        background: color-mix(in srgb, var(--dsw-alias-bg-layer-1) 92%, transparent);
        backdrop-filter: blur(12px);
        box-shadow: 0 16px 48px color-mix(in srgb, var(--dsw-alias-label-primary) 8%, transparent);
      }
      .dsvcb-line {
        display: flex;
        align-items: flex-start;
        gap: 10px;
        min-width: 0;
      }
      .dsvcb-line-label {
        flex: none;
        width: 30px;
        padding-top: 2px;
        color: var(--dsw-alias-label-secondary);
        font-size: 10px;
        letter-spacing: .08em;
      }
      .dsvcb-line-text {
        flex: 1;
        min-width: 0;
        margin: 0;
        white-space: pre-wrap;
        overflow-wrap: anywhere;
        word-break: break-word;
      }
      .dsvcb-line-user .dsvcb-line-text {
        display: -webkit-box;
        overflow: hidden;
        color: var(--dsw-alias-label-secondary);
        font-size: clamp(12px, 1.05vw, 14px);
        font-weight: 400;
        line-height: 1.5;
        -webkit-box-orient: vertical;
        -webkit-line-clamp: 2;
      }
      .dsvcb-line-reply .dsvcb-line-text {
        max-height: 18vh;
        overflow-y: auto;
        color: var(--dsw-alias-label-primary);
        font-size: clamp(16px, 1.45vw, 21px);
        font-weight: 500;
        line-height: 1.42;
      }
      .dsvcb-line-text[data-placeholder="true"] {
        font-weight: 400;
        opacity: .65;
      }
      @keyframes dsvcb-stage-pulse {
        0%, 100% { opacity: .45; transform: scale(.9); }
        50% { opacity: 1; transform: scale(1.15); }
      }
      @media (prefers-reduced-motion: reduce) {
        .dsvcb-work[data-busy="true"] .dsvcb-work-dot { animation: none; }
      }
    `

    function readMic() {
      const all = document.querySelectorAll(MIC_SELECTOR)
      const mic = all.length > 0 ? all[all.length - 1] : null
      return {
        element: mic,
        state: mic ? (mic.getAttribute('data-state') || 'off') : '',
      }
    }

    function PhoneGlyph({ end }) {
      return h('svg', {
        viewBox: '0 0 24 24',
        width: 19,
        height: 19,
        'aria-hidden': 'true',
        focusable: 'false',
      }, h('path', {
        d: 'M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.79 19.79 0 0 1 2.1 4.18 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.72c.12.9.33 1.78.62 2.64a2 2 0 0 1-.45 2.11L8 9.75a16 16 0 0 0 6 6l1.28-1.28a2 2 0 0 1 2.11-.45c.86.29 1.74.5 2.64.62A2 2 0 0 1 22 16.92z',
        transform: end ? 'rotate(135 12 12)' : undefined,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.65,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }))
    }

    function labelsFor(state, t) {
      if (state === 'pending') return [t('callPending'), t('callPendingHint')]
      if (state === 'on' || state === 'hold') return [t('callActive'), t('callActiveHint')]
      if (state === 'holding') return [t('callHolding'), t('callActiveHint')]
      if (state === 'reading') return [t('callSpeaking'), t('callActiveHint')]
      if (state === 'waiting' || state === 'ending') return [t('callEnding'), t('callActiveHint')]
      return [t('callStart'), t('callStartHint')]
    }

    const EMPTY_NODES = []
    const selectChatNodes = snapshot => snapshot && snapshot.legacy ? snapshot.legacy.nodes : EMPTY_NODES
    const selectChatPartial = snapshot => snapshot && snapshot.legacy ? snapshot.legacy.partial : null
    const selectChatRunningCalls = snapshot => snapshot && snapshot.legacy ? snapshot.legacy.runningCalls : EMPTY_NODES
    const selectInputDraft = input => input && typeof input.draft === 'string' ? input.draft : ''
    const selectSessionRunning = session => session ? session.running === true : false

    const TOOL_LABELS_ZH = {
      pwsh: '执行命令',
      bash: '执行命令',
      read: '查看文件',
      glob: '查找文件',
      grep: '搜索内容',
      apply_patch: '修改文件',
      write: '写入文件',
      edit: '修改文件',
      cua_run_code: '操作电脑',
      web_search: '查询资料',
      web_fetch: '读取网页',
      subagent: '交给子代理',
      subagent_fork: '交给子代理',
      workflow: '运行工作流',
      plugin_manager: '调整插件',
      todo_write: '更新计划',
    }
    const TOOL_LABELS_EN = {
      pwsh: 'running a command',
      bash: 'running a command',
      read: 'reading a file',
      glob: 'finding files',
      grep: 'searching content',
      apply_patch: 'editing files',
      write: 'writing a file',
      edit: 'editing a file',
      cua_run_code: 'using the computer',
      web_search: 'searching the web',
      web_fetch: 'reading a page',
      subagent: 'working through a subagent',
      subagent_fork: 'working through a subagent',
      workflow: 'running a workflow',
      plugin_manager: 'updating a plugin',
      todo_write: 'updating the plan',
    }

    function toolLabel(name, t) {
      const map = t('stageTitle') === '电话模式' ? TOOL_LABELS_ZH : TOOL_LABELS_EN
      return map[name] || String(name)
    }

    function blocksText(blocks) {
      if (!Array.isArray(blocks)) return ''
      const parts = []
      for (const block of blocks) {
        if (!block || typeof block.text !== 'string') continue
        if (block.type === 'text' || block.kind === 'text') parts.push(block.text)
      }
      return parts.join('\n').trim()
    }

    function latestExchange(nodes, partial) {
      const list = Array.isArray(nodes) ? nodes : EMPTY_NODES
      let lastUser = null
      for (const node of list) {
        if (node && node.kind === 'user' && (!lastUser || node.seq >= lastUser.seq)) lastUser = node
      }
      if (!lastUser) return { user: '', reply: '' }

      const contributions = []
      for (const node of list) {
        if (!node || node.kind !== 'assistant' || node.seq <= lastUser.seq) continue
        const text = blocksText(node.blocks)
        if (text) contributions.push({ seq: node.seq, text })
      }
      contributions.sort((a, b) => a.seq - b.seq)
      if (partial) {
        const text = blocksText(partial.blocks)
        if (text) contributions.push({ seq: Number.POSITIVE_INFINITY, text })
      }
      return {
        user: blocksText(lastUser.content),
        reply: contributions.map(item => item.text).join('\n\n').trim(),
      }
    }

    function VoiceCallButton({ t }) {
      const [call, setCall] = React.useState({ active: false, sessionId: null })
      const [starting, setStarting] = React.useState(false)

      React.useEffect(() => {
        let alive = true
        const refresh = async () => {
          try {
            const response = await fetch('/voice-call-button/status', { cache: 'no-store' })
            if (!response.ok) return
            const next = await response.json()
            if (!alive) return
            if (typeof next.workspaceDir === 'string' && next.workspaceDir) voiceWorkspaceDir = next.workspaceDir
            setCall(previous => (
              previous.active === Boolean(next.active)
              && previous.sessionId === (next.sessionId ?? null)
                ? previous
                : { active: Boolean(next.active), sessionId: next.sessionId ?? null }
            ))
          } catch (error) {
          }
        }
        void refresh()
        const timer = setInterval(refresh, 1200)
        const onVisible = () => {
          if (!document.hidden) void refresh()
        }
        document.addEventListener('visibilitychange', onVisible)
        window.addEventListener('focus', onVisible)
        return () => {
          alive = false
          clearInterval(timer)
          document.removeEventListener('visibilitychange', onVisible)
          window.removeEventListener('focus', onVisible)
        }
      }, [])

      const micState = starting ? 'pending' : (call.active ? 'on' : 'off')
      const [label, hint] = labelsFor(micState, t)
      const active = micState === 'on'
      const busy = micState === 'pending'
      const end = active
      return h('button', {
        type: 'button',
        className: 'dsvcb-button',
        'data-voice-call-button': '',
        'data-dsvcb-state': micState,
        'aria-label': label,
        'aria-pressed': active,
        'aria-busy': busy,
        title: `${label} — ${hint}`,
        onClick: async (event) => {
          event.preventDefault()
          event.stopPropagation()
          if (starting) return
          if (active) {
            try {
              await fetch('/voice-call-button/stop', { method: 'POST' })
              setCall({ active: false, sessionId: null })
            } catch (error) {
            }
            return
          }
          if (!launchVoiceSession) return
          setStarting(true)
          try {
            const started = await launchVoiceSession()
            if (started) setCall({ active: true, sessionId: started.sessionId ?? null })
          } catch (error) {
            console.warn('voice call start failed:', error)
          } finally {
            setStarting(false)
          }
        },
      }, h(PhoneGlyph, { end }))
    }

    function apply(ctx) {
      launchVoiceSession = async () => {
        if (!voiceWorkspaceDir) {
          try {
            const response = await fetch('/voice-call-button/status', { cache: 'no-store' })
            const payload = await response.json()
            if (typeof payload.workspaceDir === 'string') voiceWorkspaceDir = payload.workspaceDir
          } catch (error) {}
        }
        const VOICE_WORKSPACE_DIR = voiceWorkspaceDir
        const ui = ctx.uiWorkspace
        if (!ui || typeof ui.connectWorkspace !== 'function' || typeof ui.openSession !== 'function') {
          throw new Error('uiWorkspace unavailable')
        }
        const workspaces = ctx.workspaces
        const normalize = value => String(value ?? '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
        const wanted = normalize(VOICE_WORKSPACE_DIR)
        const find = () => {
          const snapshot = workspaces?.list
            ? workspaces.list.getSnapshot()
            : (typeof workspaces?.getSnapshot === 'function' ? workspaces.getSnapshot() : null)
          const items = snapshot && Array.isArray(snapshot.items) ? snapshot.items : []
          // Existing installs may have the voice workspace outside the default
          // home location. Prefer the workspace by its stable display name.
          const named = items.find(item => String(item.title ?? '').trim() === '语音对话')
          if (named) return named.workspaceId
          return items.find(item => normalize(item.path) === wanted)?.workspaceId
        }
        let workspaceId = find()
        if (!workspaceId && VOICE_WORKSPACE_DIR && workspaces && typeof workspaces.create === 'function') {
          try {
            const created = await workspaces.create({ path: VOICE_WORKSPACE_DIR })
            workspaceId = created?.workspaceId ?? created?.value?.workspace?.workspaceId ?? created?.value?.workspaceId
          } catch (error) {
            workspaceId = undefined
          }
        }
        workspaceId = workspaceId || find()
        if (!workspaceId) throw new Error('语音对话工作区不可用')

        const sessionId = await ui.connectWorkspace(workspaceId, { agentPreset: 'voice-call' })
        // startSession performs the workspace navigation (including waiting for
        // the controller to list the new Session) and reuses the blank we just
        // connected, so we can pass its identity to the host worker.
        ui.startSession(workspaceId, { agentPreset: 'voice-call' })
        setTimeout(() => {
          try { ui.openSession(sessionId) } catch (error) {}
        }, 700)
        const response = await fetch('/voice-call-button/start', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId }),
        })
        if (!response.ok) throw new Error(`voice process start failed (${response.status})`)
        const result = await response.json().catch(() => ({}))
        return { active: true, sessionId: result.sessionId ?? sessionId }
      }

      ctx.effect(() => {
        const disposeZh = ctx.locale.register(NS, 'zh', messages.zh)
        const disposeEn = ctx.locale.register(NS, 'en', messages.en)
        return () => {
          disposeZh?.()
          disposeEn?.()
        }
      }, 'voice-call-button: locale dictionaries')

      // Keep dsh-voice-mode as a regular list item in the right toolbar instead
      // of letting its single-slot registration replace the official voice input.
      // The voice-mode client then mounts its fallback MicButton, which is the
      // controller behind the phone button below.
      ctx.effect(() => {
        let stopped = false
        const retired = new WeakSet()
        const retireVoiceModeActivity = () => {
          if (stopped) return
          const core = ctx.slots?._core
          if (!core || typeof core.reportEntryError !== 'function') return
          for (const entry of ctx.slots.entries(ACTIVITY_SLOT)) {
            if (entry.options?.id !== VOICE_MODE_ID || retired.has(entry)) continue
            retired.add(entry)
            core.reportEntryError(
              ACTIVITY_SLOT,
              entry,
              new Error('voice-call-button: reserve the official microphone slot'),
              { abdicate: true },
            )
          }
        }
        const unsubscribe = ctx.slots.subscribe(ACTIVITY_SLOT, retireVoiceModeActivity)
        queueMicrotask(retireVoiceModeActivity)
        return () => {
          stopped = true
          unsubscribe()
        }
      }, 'voice-call-button: keep the official microphone active')

      ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
        name: 'sidebar.footer.action',
        id: 'voice-call-button',
        order: 81,
        locale: NS,
      }, VoiceCallButton))

      ctx.effect(() => {
        const style = document.createElement('style')
        style.setAttribute('data-voice-call-button-style', '')
        style.textContent = styleText
        document.head.appendChild(style)
        return () => {
          style.remove()
        }
      }, 'voice-call-button: styles')
    }

    return {
      inject: ['slots', 'locale', 'uiWorkspace', 'workspaces'],
      apply,
    }
  },
})
