/**
 * Bilingual, model-free triage for a final voice transcript.
 *
 * It only answers bounded questions with explicit rules. Anything that is not
 * an unambiguous local command is returned as `message` and still goes to the
 * main agent (where a model can handle ambiguity).
 */

const PUNCTUATION_OR_SYMBOL = /[\p{P}\p{S}]+/gu

const FILLERS = new Set([
  // Chinese hesitation / acknowledgement fragments with no instruction.
  '嗯', '嗯嗯', '嗯哼', '啊', '啊啊', '呃', '额', '哦', '噢', '唉', '哎', '诶', '唔',
  // English hesitation fragments. "ok"/"yes" are intentionally not here:
  // those can be meaningful answers to a question.
  'um', 'umm', 'ummm', 'uh', 'uhh', 'er', 'erm', 'hmm', 'hm', 'mm', 'mmm', 'mhm', 'eh', 'ah', 'oh',
])

const ZH_PREFIX = /^(?:梁圣|喂|嗯+|哎|诶|那个|好的|好了|好|行吧|行了|行|现在|那就|那|请|麻烦你?|请你?|帮我|给我|把|将|你先?|先|我|就|快|可以|能不能|能否)+/u
const ZH_SUFFIX = /(?:吧|啊|呀|啦|哈|哦|嘛|呗|好吗|行吗|可以吗|吗)+$/u
const EN_PREFIX = /^(?:(?:hey|hi|ok|okay|alright|so|now)[\s,]+)*(?:(?:please|kindly)[\s,]+)?(?:(?:liang\s+sheng)[\s,]+)?(?:(?:can|could|would|will)\s+you(?:\s+please)?[\s,]+)?(?:please[\s,]+)?/i
const EN_SUFFIX = /(?:[\s,]+(?:please|now|right\s+now|for\s+me))+$/i

const ZH_HANGUP = /^(?:挂断|挂掉|挂了|挂电话|挂断电话|挂掉电话|电话挂了|电话挂断|电话挂掉|结束通话|结束电话|结束语音|退出语音|退出通话|关闭语音|关闭电话|关闭通话|不聊了|到此为止|就到这里)$/u

const ZH_STOP_STRONG = /^(?:别说了|不要说了|不要再说了|不用说了|别讲了|不要讲了|别再讲了|别念了|不要念了|别再念了|停止播报|停止朗读|停止说话|不要说话|别播了|不要播了|别再播了|安静|安静点|安静一点|闭嘴|把嘴闭上|住口|打住|够了|少说两句)$/u
const ZH_STOP_SOFT = /^(?:停|停下|停一下|停一停|停一会|停一会儿|暂停|等一下|等一等|等等|先等一下|稍等|稍等一下|等会|等会儿)$/u

const ZH_REPEAT = /^(?:再说(?:一遍|一次|一下)|再讲(?:一遍|一次|一下)|重说(?:一遍|一次|一下)?|重复(?:一遍|一次|一下)?|再重复(?:一遍|一次|一下)?|再来一遍|没听清(?:楚)?|没听见|没听到|听不清(?:楚)?|刚才说什么|刚才说了什么|刚才说啥|说什么|说了什么|说什么来着|什么|啥)$/u

const EN_HANGUP = /^(?:hang\s*up|end\s+(?:the\s+)?(?:call|phone\s+call|voice\s+call|voice\s+chat|chat)|disconnect|close\s+(?:the\s+)?call|drop\s+the\s+call)$/i

const EN_STOP_STRONG = /^(?:stop\s+(?:talking|speaking|reading)|be\s+(?:quiet|silent)|shut\s+up|silence|that(?:\s+is|s)?\s+enough|enough(?:\s+already)?|stop\s+it)$/i
const EN_STOP_SOFT = /^(?:stop|pause|hold\s+on|hang\s+on|wait(?:\s+(?:a|one)\s+(?:second|sec|moment|minute))?|give\s+me\s+(?:a|one)\s+(?:second|moment)|one\s+moment)$/i

const EN_REPEAT = /^(?:repeat(?:\s+(?:that|it))?|say\s+(?:that|it)\s+again|say\s+again|come\s+again|pardon(?:\s+me)?|what(?:\s+did\s+you\s+say|\s+was\s+that)?|i\s+(?:didn'?t|couldn'?t|can'?t)\s+(?:catch|hear)\s+(?:that|you)(?:\s+again)?)$/i

/** Normalize width/case/punctuation for rule matching. */
export function normalizeUtterance(text) {
  const normalized = String(text ?? '').normalize('NFKC').toLowerCase().replace(/['’`]/g, '')
  const spaced = normalized.replace(PUNCTUATION_OR_SYMBOL, ' ').replace(/\s+/g, ' ').trim()
  const compact = spaced.replace(/\s+/g, '')
  return { normalized, spaced, compact }
}

function zhCore(compact) {
  let core = ''
  let previous = compact
  do {
    core = previous
    previous = previous.replace(ZH_PREFIX, '')
  } while (previous !== core && previous.length > 0)
  return previous.replace(ZH_SUFFIX, '')
}

function enCore(spaced) {
  return spaced.replace(EN_PREFIX, '').replace(EN_SUFFIX, '').trim()
}

const SHORTCUTS = [
  { action: 'copy', key: 'c', modifiers: ['ctrl'], zh: /^(?:复制|拷贝)(?:一下|一遍|下来)?$/, en: /^(?:copy)(?:\s+(?:that|this|it|selected))?$/ },
  { action: 'paste', key: 'v', modifiers: ['ctrl'], zh: /^粘贴(?:一下|一遍)?$/, en: /^paste(?:\s+(?:that|this|it))?$/ },
  { action: 'cut', key: 'x', modifiers: ['ctrl'], zh: /^剪切(?:一下)?$/, en: /^cut(?:\s+(?:that|this|it|selected))?$/ },
  { action: 'undo', key: 'z', modifiers: ['ctrl'], zh: /^撤销(?:一下|一步)?$/, en: /^undo(?:\s+that)?$/ },
  { action: 'redo', key: 'y', modifiers: ['ctrl'], zh: /^重做(?:一下|一步)?$/, en: /^redo(?:\s+that)?$/ },
  { action: 'select-all', key: 'a', modifiers: ['ctrl'], zh: /^全选(?:一下|全部)?$/, en: /^select\s+all$/ },
  { action: 'save', key: 's', modifiers: ['ctrl'], zh: /^保存(?:一下|文件)?$/, en: /^save(?:\s+(?:it|this|that|the\s+file))?$/ },
  { action: 'refresh', key: 'r', modifiers: ['ctrl'], zh: /^刷新(?:一下|页面)?$/, en: /^(?:refresh|reload)(?:\s+(?:the\s+page|this\s+page))?$/ },
  { action: 'zoom-in', key: '=', modifiers: ['ctrl'], zh: /^放大(?:一点|一下|页面)?$/, en: /^zoom\s+in$/ },
  { action: 'zoom-out', key: '-', modifiers: ['ctrl'], zh: /^缩小(?:一点|一下|页面)?$/, en: /^zoom\s+out$/ },
  { action: 'zoom-reset', key: '0', modifiers: ['ctrl'], zh: /^(?:重置缩放|恢复缩放|原始大小)$/, en: /^(?:reset|restore)\s+zoom$/ },
  { action: 'next-tab', key: 'Tab', modifiers: ['ctrl'], zh: /^(?:下一个|下一|后一个)(?:标签页|标签|页面)$/, en: /^(?:next|go\s+to\s+next)\s+tab$/ },
  { action: 'previous-tab', key: 'Tab', modifiers: ['ctrl', 'shift'], zh: /^(?:上一个|上一|前一个)(?:标签页|标签|页面)$/, en: /^(?:previous|prev|last)\s+tab$/ },
  { action: 'new-tab', key: 't', modifiers: ['ctrl'], zh: /^(?:新建|新开|打开新)(?:一个)?(?:标签页|标签)$/, en: /^(?:new|open\s+(?:a\s+)?new)\s+tab$/ },
  { action: 'close-tab', key: 'w', modifiers: ['ctrl'], zh: /^关闭(?:当前)?(?:标签页|标签)$/, en: /^close\s+(?:the\s+|this\s+)?tab$/ },
  { action: 'find', key: 'f', modifiers: ['ctrl'], zh: /^(?:查找|页内查找|在页面中查找)$/, en: /^find(?:\s+in\s+(?:this\s+)?page)?$/ },
  { action: 'back', key: 'Left', modifiers: ['alt'], zh: /^(?:后退|返回上一页|返回)$/, en: /^(?:go\s+)?back$/ },
  { action: 'forward', key: 'Right', modifiers: ['alt'], zh: /^(?:前进|进入下一页)$/, en: /^(?:go\s+)?forward$/ },
]

const KEY_ALIASES = new Map([
  ['return', 'Enter'], ['enter', 'Enter'], ['回车', 'Enter'], ['回车键', 'Enter'],
  ['space', 'Space'], ['空格', 'Space'], ['空格键', 'Space'],
  ['backspace', 'Backspace'], ['退格', 'Backspace'], ['退格键', 'Backspace'],
  ['delete', 'Delete'], ['del', 'Delete'], ['删除键', 'Delete'],
  ['escape', 'Escape'], ['esc', 'Escape'], ['退出键', 'Escape'],
  ['tab', 'Tab'], ['制表键', 'Tab'],
  ['pageup', 'PageUp'], ['上页', 'PageUp'], ['page down', 'PageDown'], ['pagedown', 'PageDown'], ['下页', 'PageDown'],
  ['home', 'Home'], ['end', 'End'], ['home 键', 'Home'], ['end 键', 'End'],
  ['up', 'Up'], ['down', 'Down'], ['left', 'Left'], ['right', 'Right'],
  ['上箭头', 'Up'], ['下箭头', 'Down'], ['左箭头', 'Left'], ['右箭头', 'Right'],
])

function parseCount(value) {
  if (!value) return null
  if (/^\d+$/.test(value)) return Number(value)
  const digits = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }
  if (value === '十') return 10
  if (value.length === 1 && Object.hasOwn(digits, value)) return digits[value]
  if (value === '二十') return 20
  if (value.length === 2 && value[0] === '十' && Object.hasOwn(digits, value[1])) return 10 + digits[value[1]]
  if (value.length === 2 && value[1] === '十' && Object.hasOwn(digits, value[0])) return digits[value[0]] * 10
  if (value.length === 3 && value[1] === '十' && Object.hasOwn(digits, value[0]) && Object.hasOwn(digits, value[2])) {
    return digits[value[0]] * 10 + digits[value[2]]
  }
  return null
}

function scrollIntent(direction, word, rest) {
  const normalizedRest = String(rest || '').replace(/(?:一点|一些|一下|一点|点|些许|下|格|次|行|步|吧)+/gu, ' ').trim()
  let count = 3
  if (/a\s+little|a\s+bit|稍微|一点|少量/u.test(rest || '')) count = 1
  if (/a\s+lot|很多|一大段|十下/iu.test(rest || '')) count = 8
  const matched = normalizedRest.match(/\d+|[零一二两三四五六七八九十]+/)
  if (matched) count = parseCount(matched[0]) ?? count
  return { kind: 'desktop', action: 'scroll', direction, count: Math.max(1, Math.min(10, count)), language: word }
}

/**
 * Turn an explicit, context-light desktop instruction into a structured
 * command. It does not decide which window to use; the host resolves the
 * foreground window and sends the command to CUA directly.
 */
export function parseDesktopCommand(text) {
  const { compact, spaced } = normalizeUtterance(text)
  const zh = zhCore(compact)
  const en = enCore(spaced)

  let m = /^(?:往|向)?(上|下)(?:滚(?:动)?|滑(?:动)?)(.*)$/u.exec(zh)
  if (m) return scrollIntent(m[1] === '下' ? 'down' : 'up', 'zh', m[2])
  m = /^滚(下|上)(?:去|来)?(.*)$/u.exec(zh)
  if (m) return scrollIntent(m[1] === '下' ? 'down' : 'up', 'zh', m[2])

  m = /^scroll\s+(up|down)(?:\s+(.*))?$/i.exec(en)
  if (m) return scrollIntent(m[1].toLowerCase(), 'en', m[2] || '')

  for (const shortcut of SHORTCUTS) {
    if (shortcut.zh.test(zh)) {
      return {
        kind: 'desktop', action: 'shortcut', command: shortcut.action,
        key: shortcut.key, modifiers: shortcut.modifiers, language: 'zh',
      }
    }
    if (shortcut.en.test(en)) {
      return {
        kind: 'desktop', action: 'shortcut', command: shortcut.action,
        key: shortcut.key, modifiers: shortcut.modifiers, language: 'en',
      }
    }
  }

  m = /^(?:按下|按一下|按)\s*(.+)$/u.exec(spaced)
  if (!m) m = /^press\s+(.+)$/i.exec(en)
  if (m) {
    const parts = m[1].split(/[+\s]+/u).filter(Boolean)
    const modifiers = []
    let key = ''
    for (const part of parts) {
      const lower = part.toLowerCase()
      if (lower === 'ctrl' || lower === 'control') modifiers.push('ctrl')
      else if (lower === 'shift') modifiers.push('shift')
      else if (lower === 'alt' || lower === 'option') modifiers.push('alt')
      else if (lower === 'win' || lower === 'windows' || lower === 'meta') modifiers.push('win')
      else key = KEY_ALIASES.get(lower) ?? KEY_ALIASES.get(part) ?? (/^(?:f(?:[1-9]|1[0-2])|[a-z0-9])$/i.test(part) ? part.toUpperCase() : '')
    }
    if (key) return { kind: 'desktop', action: 'press', key, modifiers, language: /^[a-z\d\s+]/i.test(spaced) ? 'en' : 'zh' }
  }

  m = /^type\s+(?:"([^"]+)"|'([^']+)'|(.+))$/i.exec(text.trim())
  if (m && (m[1] || m[2] || m[3])) {
    return { kind: 'desktop', action: 'type', text: m[1] || m[2] || m[3], language: 'en' }
  }
  m = /^(?:输入|键入)(.+)$/u.exec(zh)
  if (m && m[1]) return { kind: 'desktop', action: 'type', text: m[1], language: 'zh' }

  return null
}

/** Is this only punctuation, filler noise, or actual words? */
export function isMeaningfulUtterance(text) {
  const { spaced, compact } = normalizeUtterance(text)
  if (!spaced || !/[\p{L}\p{N}]/u.test(compact)) return false
  if (FILLERS.has(compact)) return false
  return true
}

function bigrams(text) {
  const out = new Set()
  for (let i = 0; i + 1 < text.length; i++) out.add(text.slice(i, i + 2))
  return out
}

/** Could `heard` simply be the microphone picking up our own current speech? */
export function isLikelySpeechEcho(heard, spoken) {
  const h = normalizeUtterance(heard).compact
  const s = normalizeUtterance(spoken).compact
  if (h.length < 2 || s.length < 2) return false
  if (s.includes(h)) return true
  if (h.length >= 6 && h.includes(s)) return true
  const hb = bigrams(h)
  const sb = bigrams(s)
  if (hb.size < 2 || sb.size === 0) return false
  let shared = 0
  for (const gram of hb) if (sb.has(gram)) shared++
  return (2 * shared) / (hb.size + sb.size) >= 0.6
}

/**
 * Classify a final voice transcript without calling any model.
 *
 * @param {string} text
 * @param {{ speaking?: boolean, hasLastSpeech?: boolean, speakingText?: string }} [context]
 * @returns {{kind: 'ignore'|'hangup'|'stop-speaking'|'repeat'|'message', reason?: string, language?: 'zh'|'en', command?: string}}
 */
export function decideUtterance(text, context = {}) {
  const { compact, spaced } = normalizeUtterance(text)
  if (!spaced || !/[\p{L}\p{N}]/u.test(compact)) return { kind: 'ignore', reason: 'empty' }
  if (FILLERS.has(compact)) return { kind: 'ignore', reason: 'filler' }

  const zh = zhCore(compact)
  const en = enCore(spaced)

  if (ZH_HANGUP.test(zh)) return { kind: 'hangup', language: 'zh', command: 'hangup' }
  if (EN_HANGUP.test(en)) return { kind: 'hangup', language: 'en', command: 'hangup' }

  if (ZH_STOP_STRONG.test(zh)) return { kind: 'stop-speaking', language: 'zh', command: 'stop-speaking' }
  if (EN_STOP_STRONG.test(en)) return { kind: 'stop-speaking', language: 'en', command: 'stop-speaking' }
  if ((ZH_STOP_SOFT.test(zh) || EN_STOP_SOFT.test(en)) && context.speaking === true) {
    return { kind: 'stop-speaking', language: ZH_STOP_SOFT.test(zh) ? 'zh' : 'en', command: 'stop-speaking' }
  }

  if ((ZH_REPEAT.test(zh) || EN_REPEAT.test(en)) && context.hasLastSpeech === true) {
    return { kind: 'repeat', language: ZH_REPEAT.test(zh) ? 'zh' : 'en', command: 'repeat' }
  }

  const desktop = parseDesktopCommand(text)
  if (desktop) return desktop

  if (context.speaking === true && context.speakingText && isLikelySpeechEcho(text, context.speakingText)) {
    return { kind: 'ignore', reason: 'echo' }
  }
  // A one/two-character blip while our own TTS is running is almost always
  // the speaker picked up by the microphone, not a new instruction.
  if (context.speaking === true && compact.length <= 2) return { kind: 'ignore', reason: 'too-short-during-speech' }

  return { kind: 'message' }
}

const SAFETY_CONFIRM_ZH = /^(?:请)?(?:确认|确定|确认执行|确认操作|是的确认|是的|是|对|可以|好的|好|行|行吧|执行吧|执行|继续|继续执行|没问题|没错)$/u
const SAFETY_CANCEL_ZH = /^(?:取消|取消操作|取消执行|算了|不要了|不用了|不做了|不要|不用|别做了|别执行|放弃|不执行|不|否)$/u
const SAFETY_CONFIRM_EN = /^(?:confirm|confirmed|yes|yeah|yep|go ahead|do it|proceed|ok|okay|sure)$/i
const SAFETY_CANCEL_EN = /^(?:cancel|never mind|nevermind|no|nope|dont|do not|abort|discard)$/i

/** Answer to our own pending "confirm this risky action?" question. */
export function parseSafetyConfirmation(text) {
  const { compact, spaced } = normalizeUtterance(text)
  if (SAFETY_CONFIRM_ZH.test(compact) || SAFETY_CONFIRM_EN.test(spaced)) return 'confirm'
  if (SAFETY_CANCEL_ZH.test(compact) || SAFETY_CANCEL_EN.test(spaced)) return 'cancel'
  return null
}

const RISK_RULES = [
  {
    id: 'send',
    zh: /(?:发送|发给|发消息|发邮件|发出去|转发|寄出|提交|提交申请|发布|回复(?:邮件|消息|他|她)?)/u,
    en: /\b(?:send|submit|publish|post|forward|reply)\b/i,
  },
  {
    id: 'delete',
    zh: /(?:删除|删掉|删了|删一下|移除|清空|清掉|抹掉|格式化)/u,
    en: /\b(?:delete|erase|wipe|format|remove)\b/i,
  },
  {
    id: 'payment',
    zh: /(?:付款|支付|转账|汇款|打钱|购买|下单|充值|缴费)/u,
    en: /\b(?:pay|purchase|buy|transfer|checkout|refund)\b/i,
  },
  {
    id: 'credential',
    zh: /(?:密码|验证码|密钥|私钥|凭证)/u,
    en: /\b(?:password|passcode|passkey|credential|api\s+key|private\s+key|seed\s+phrase)\b/i,
  },
  {
    id: 'destructive',
    zh: /(?:关闭.{0,4}(?:窗口|应用|程序|软件)|退出.{0,4}(?:应用|程序|软件)|卸载|关机|重启)/u,
    en: /\b(?:uninstall|shutdown|restart|quit\s+(?:(?:this|the|current)\s+)?(?:app|application)|close\s+(?:(?:this|the|current)\s+)?(?:window|app|application))\b/i,
  },
]

/**
 * Detect an explicit request that could send data, delete something, spend
 * money, change credentials, or close/uninstall something. This is a small
 * deterministic gate before a transcript is handed to the model.
 */
export function detectRiskyRequest(text) {
  const { normalized, compact, spaced } = normalizeUtterance(text)
  if (/[?？]|怎么|如何|为什么|是否/u.test(normalized)) return null
  if (/^(?:不要|别|不用|别再|千万别|不可以|无需|不)/u.test(zhCore(compact))) return null
  if (/^(?:do not|dont|never|no need)\b/i.test(spaced)) return null
  const categories = RISK_RULES
    .filter(rule => rule.zh.test(compact) || rule.en.test(spaced))
    .map(rule => rule.id)
  if (categories.length === 0) return null
  return {
    kind: 'confirm-required',
    categories,
    language: /[\u3400-\u9fff]/u.test(text) ? 'zh' : 'en',
  }
}
