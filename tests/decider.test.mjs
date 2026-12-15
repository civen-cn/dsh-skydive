import test from 'node:test'
import assert from 'node:assert/strict'
import { decideUtterance, isLikelySpeechEcho, isMeaningfulUtterance } from '../decider.js'

const words = {
  zhHangup: ['挂断', '请挂断', '挂了吧', '结束通话', '不聊了', '把电话挂了吧', '梁圣，请挂断。'],
  enHangup: ['hang up', 'hang up please', 'please hang up', 'end the call', 'can you end the call?', 'Liang Sheng, hang up now.'],
  zhStopStrong: ['别说了', '不要说了', '停止播报', '闭嘴', '请安静', '好了别说了'],
  enStopStrong: ['stop talking', 'stop speaking please', 'be quiet', 'shut up', 'that is enough', "that's enough"],
  zhStopSoft: ['停', '停一下', '等一下', 'pause', '等等'],
}

test('Chinese hang-up phrases are recognized', () => {
  for (const text of words.zhHangup) assert.equal(decideUtterance(text).kind, 'hangup', text)
})

test('English hang-up phrases are recognized', () => {
  for (const text of words.enHangup) assert.equal(decideUtterance(text).kind, 'hangup', text)
})

test('explicit stop-speaking works in both languages regardless of speaking state', () => {
  for (const text of [...words.zhStopStrong, ...words.enStopStrong]) {
    assert.equal(decideUtterance(text, { speaking: false }).kind, 'stop-speaking', text)
  }
})

test('soft stop commands stop speech only while speech is active; otherwise they reach the main agent', () => {
  for (const text of words.zhStopSoft) {
    assert.equal(decideUtterance(text, { speaking: true }).kind, 'stop-speaking', text)
    assert.equal(decideUtterance(text, { speaking: false }).kind, 'message', text)
  }
  assert.equal(decideUtterance('stop', { speaking: true }).kind, 'stop-speaking')
  assert.equal(decideUtterance('stop', { speaking: false }).kind, 'message')
  assert.equal(decideUtterance('wait a moment', { speaking: true }).kind, 'stop-speaking')
})

test('repeat requests are local only when there is a previous spoken reply', () => {
  for (const text of ['再说一遍', '你刚才说什么？', '没听清', '重说一次']) {
    assert.equal(decideUtterance(text, { hasLastSpeech: true }).kind, 'repeat', text)
    assert.equal(decideUtterance(text, { hasLastSpeech: false }).kind, 'message', text)
  }
  for (const text of ['repeat that', 'say that again', 'what did you say?', "I didn't catch that", 'pardon']) {
    assert.equal(decideUtterance(text, { hasLastSpeech: true }).kind, 'repeat', text)
    assert.equal(decideUtterance(text, { hasLastSpeech: false }).kind, 'message', text)
  }
})

test('punctuation-only and filler fragments are ignored locally', () => {
  for (const text of ['。', '？！', '……', '...', '嗯', '呃。', 'um', 'hmm', 'uh']) {
    assert.equal(decideUtterance(text).kind, 'ignore', text)
    assert.equal(isMeaningfulUtterance(text), false, text)
  }
})

test('ordinary instructions, questions, negations and unfinished phrases pass through', () => {
  for (const text of [
    '帮我看看五子棋',
    '现在进度怎么样了',
    '不要挂断',
    '别挂电话，我还没说完',
    '停靠在路边的车是什么颜色',
    'please stop the timer and tell me',
    'what is the weather in Shanghai',
    'end call quality testing doc',
    '好的', '行', '可以', 'ok', 'yes',
  ]) {
    assert.equal(decideUtterance(text, { speaking: false, hasLastSpeech: true }).kind, 'message', text)
  }
})

test('normalization handles full-width text, case and punctuation', () => {
  assert.equal(decideUtterance('ＨＡＮＧ　ＵＰ！').kind, 'hangup')
  assert.equal(decideUtterance('Please, Hang Up.').kind, 'hangup')
  assert.equal(decideUtterance('梁圣：先停一下！', { speaking: true }).kind, 'stop-speaking')
})

test('a transcript that is the current TTS echo is ignored, while a real interruption passes', () => {
  const spoken = '好的，我现在派一个子 agent 在后台执行，完成之后告诉你。'
  assert.equal(isLikelySpeechEcho('我现在派一个子 agent 在后台执行', spoken), true)
  assert.equal(isLikelySpeechEcho('帮我看看五子棋', spoken), false)
  assert.equal(decideUtterance('派一个子 agent', { speaking: true, speakingText: spoken }).kind, 'ignore')
  assert.equal(decideUtterance('你先等等，我换个题目', { speaking: true, speakingText: spoken }).kind, 'message')
})

test('short blips during speech are ignored, but stop commands still win', () => {
  assert.equal(decideUtterance('好', { speaking: true, speakingText: '这是一个正在朗读的回复' }).kind, 'ignore')
  assert.equal(decideUtterance('OK', { speaking: true, speakingText: 'a long spoken reply here' }).kind, 'ignore')
  assert.equal(decideUtterance('停', { speaking: true, speakingText: '这是一个正在朗读的回复' }).kind, 'stop-speaking')
  assert.equal(decideUtterance('stop', { speaking: true, speakingText: 'a long spoken reply here' }).kind, 'stop-speaking')
})
