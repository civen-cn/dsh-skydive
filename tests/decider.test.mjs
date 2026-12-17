import test from 'node:test'
import assert from 'node:assert/strict'
import {
  decideUtterance, detectRiskyRequest, isLikelySpeechEcho, isMeaningfulUtterance,
  parseDesktopCommand, parseSafetyConfirmation,
} from '../decider.js'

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

test('desktop scrolling parses in Chinese and English', () => {
  assert.deepEqual(parseDesktopCommand('向下滚动'), { kind: 'desktop', action: 'scroll', direction: 'down', count: 3, language: 'zh' })
  assert.deepEqual(parseDesktopCommand('向上滚三下'), { kind: 'desktop', action: 'scroll', direction: 'up', count: 3, language: 'zh' })
  assert.deepEqual(parseDesktopCommand('往下滚一点'), { kind: 'desktop', action: 'scroll', direction: 'down', count: 1, language: 'zh' })
  assert.equal(parseDesktopCommand('向下滚动5下').count, 5)
  assert.deepEqual(parseDesktopCommand('scroll down 3'), { kind: 'desktop', action: 'scroll', direction: 'down', count: 3, language: 'en' })
  assert.deepEqual(parseDesktopCommand('scroll up a bit'), { kind: 'desktop', action: 'scroll', direction: 'up', count: 1, language: 'en' })
})

test('common copy/edit/navigation shortcuts parse without a model in both languages', () => {
  const cases = [
    ['复制', 'c', ['ctrl']], ['copy', 'c', ['ctrl']],
    ['粘贴', 'v', ['ctrl']], ['paste', 'v', ['ctrl']],
    ['撤销', 'z', ['ctrl']], ['undo', 'z', ['ctrl']],
    ['全选', 'a', ['ctrl']], ['select all', 'a', ['ctrl']],
    ['保存', 's', ['ctrl']], ['save', 's', ['ctrl']],
    ['刷新', 'r', ['ctrl']], ['reload', 'r', ['ctrl']],
    ['放大', '=', ['ctrl']], ['zoom out', '-', ['ctrl']],
    ['下一个标签页', 'Tab', ['ctrl']], ['next tab', 'Tab', ['ctrl']],
    ['上一个标签页', 'Tab', ['ctrl', 'shift']], ['previous tab', 'Tab', ['ctrl', 'shift']],
    ['新建标签页', 't', ['ctrl']], ['new tab', 't', ['ctrl']],
    ['关闭标签页', 'w', ['ctrl']], ['close tab', 'w', ['ctrl']],
    ['后退', 'Left', ['alt']], ['go back', 'Left', ['alt']],
  ]
  for (const [text, key, modifiers] of cases) {
    const parsed = parseDesktopCommand(text)
    assert.equal(parsed?.action, 'shortcut', text)
    assert.equal(parsed.key, key, text)
    assert.deepEqual(parsed.modifiers, modifiers, text)
  }
})

test('explicit key presses and typing parse in both languages', () => {
  assert.deepEqual(parseDesktopCommand('按 Ctrl+C'), { kind: 'desktop', action: 'press', key: 'C', modifiers: ['ctrl'], language: 'zh' })
  assert.deepEqual(parseDesktopCommand('press enter'), { kind: 'desktop', action: 'press', key: 'Enter', modifiers: [], language: 'en' })
  assert.deepEqual(parseDesktopCommand('press ctrl+shift+t'), { kind: 'desktop', action: 'press', key: 'T', modifiers: ['ctrl', 'shift'], language: 'en' })
  assert.deepEqual(parseDesktopCommand('输入你好世界'), { kind: 'desktop', action: 'type', text: '你好世界', language: 'zh' })
  assert.deepEqual(parseDesktopCommand('type "hello world"'), { kind: 'desktop', action: 'type', text: 'hello world', language: 'en' })
})

test('ambiguous computer commands still go through the model instead of guessing a target', () => {
  assert.equal(parseDesktopCommand('打开微信'), null)
  assert.equal(parseDesktopCommand('点击发送'), null)
  assert.equal(parseDesktopCommand('复制这段文字发给他'), null)
  assert.equal(parseDesktopCommand('scroll'), null)
})

test('final utterance triage routes explicit desktop actions to the direct-CUA kind', () => {
  assert.equal(decideUtterance('向下滚动').kind, 'desktop')
  assert.equal(decideUtterance('copy').kind, 'desktop')
  assert.equal(decideUtterance('复制这段文字发给他').kind, 'message')
})

test('safety replies accept confirm/cancel in both languages and nothing else', () => {
  for (const text of ['确认', '确定', '确认执行', '好的', '可以', 'confirm', 'yes', 'go ahead', 'do it']) {
    assert.equal(parseSafetyConfirmation(text), 'confirm', text)
  }
  for (const text of ['取消', '取消执行', '算了', '不要了', '不用了', 'cancel', 'never mind', 'abort']) {
    assert.equal(parseSafetyConfirmation(text), 'cancel', text)
  }
  for (const text of ['复制', '帮我看看五子棋', '今天天气怎么样']) {
    assert.equal(parseSafetyConfirmation(text), null, text)
  }
})

test('risky requests are stopped before the model for a local confirmation', () => {
  const cases = [
    ['帮我删除这个文件', 'delete'], ['把那个文件删了', 'delete'],
    ['把邮件发给张三', 'send'], ['发布这个包', 'send'],
    ['给张三转账一百元', 'payment'], ['帮我下单购买', 'payment'],
    ['把登录密码改一下', 'credential'], ['记录一下我的验证码', 'credential'],
    ['关闭这个窗口', 'destructive'], ['退出这个应用', 'destructive'], ['卸载微信', 'destructive'],
    ['delete that file', 'delete'], ['send this email to Tom', 'send'],
    ['pay the invoice', 'payment'], ['change the password', 'credential'],
    ['close this window', 'destructive'], ['quit the app', 'destructive'],
  ]
  for (const [text, category] of cases) {
    const risk = detectRiskyRequest(text)
    assert.equal(risk?.kind, 'confirm-required', text)
    assert.ok(risk.categories.includes(category), `${text}: ${risk.categories}`)
  }
})

test('negated requests and questions do not trigger the local confirmation gate', () => {
  for (const text of [
    '不要删除这个文件', '别发出去', '先不付款',
    '怎么删除这个文件？', 'do not delete this file', 'how do I change the password?',
    '讲个故事', '帮我看看五子棋', '复制',
  ]) {
    assert.equal(detectRiskyRequest(text), null, text)
  }
})
