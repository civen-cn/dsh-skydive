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

const EN_STOP_STRONG = /^(?:stop\s+(?:talking|speaking|reading)|be\s+(?:quiet|silent)|shut\s+up|silence|that(?:\s+is|'s)?\s+enough|enough(?:\s+already)?|stop\s+it)$/i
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

  if (context.speaking === true && context.speakingText && isLikelySpeechEcho(text, context.speakingText)) {
    return { kind: 'ignore', reason: 'echo' }
  }
  // A one/two-character blip while our own TTS is running is almost always
  // the speaker picked up by the microphone, not a new instruction.
  if (context.speaking === true && compact.length <= 2) return { kind: 'ignore', reason: 'too-short-during-speech' }

  return { kind: 'message' }
}
