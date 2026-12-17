#!/usr/bin/env node
/**
 * Offline health check for a fresh dsh-skydive install. It never starts a call,
 * never reads or writes microphone audio, and never touches DSH's profile.
 *
 *   npm run doctor
 *   npm run doctor -- --json
 */
import { existsSync, readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const JSON_OUTPUT = process.argv.includes('--json')
const MODEL_FOLDER = 'sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17'
const rows = []

function add(level, title, detail = '') {
  rows.push({ level, title, detail })
  if (!JSON_OUTPUT) console.log(`[${level.toUpperCase()}] ${title}${detail ? ` - ${detail}` : ''}`)
}

function readJson(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')) } catch (error) { return null }
}

function pythonCandidates() {
  return [...new Set([
    process.env.DSHVC_PYTHON,
    'D:\\conda\\envs\\open_manus\\python.exe',
    'python',
  ].filter(Boolean))]
}

function findPython() {
  for (const candidate of pythonCandidates()) {
    if (candidate !== 'python' && !existsSync(candidate)) continue
    const result = spawnSync(candidate, ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 10000 })
    if (result.status === 0) return { choice: candidate, version: String(result.stdout || result.stderr).trim() }
  }
  return null
}

function defaultModelCandidates() {
  const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local')
  return [
    process.env.DSHVC_MODEL_DIR,
    path.join(local, 'dsh-skydive', 'models', MODEL_FOLDER),
    path.join(local, 'dsh-voice-mode', 'models', 'csukuangfj', MODEL_FOLDER),
  ].filter(Boolean)
}

function modelState(base) {
  return existsSync(path.join(base, 'model.int8.onnx')) && existsSync(path.join(base, 'tokens.txt'))
}

function readDshVersion() {
  const installDir = process.env.DSH_INSTALL_DIR
  if (!installDir) return null
  const exe = process.env.DSH_NODE_EXECUTABLE
  if (exe && existsSync(exe)) {
    const script = "const fs=require('fs'),path=require('path'); console.log(JSON.parse(fs.readFileSync(path.join(process.argv[1],'package.json'),'utf8')).version)"
    const result = spawnSync(exe, ['-e', script, installDir], {
      encoding: 'utf8', windowsHide: true, timeout: 10000,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    })
    if (result.status === 0 && String(result.stdout).trim()) return String(result.stdout).trim()
  }
  const manifest = readJson(path.join(installDir, 'package.json'))
  return manifest?.version ?? null
}

const pkg = readJson(path.join(ROOT, 'package.json'))
if (!pkg) {
  add('fail', 'package.json', `cannot read ${path.join(ROOT, 'package.json')}`)
} else {
  add('info', '插件', `${pkg.name}@${pkg.version}`)
  add('info', 'engines.dsh', String(pkg.engines?.dsh || '(not declared)'))
}

if (process.platform === 'win32') add('pass', '操作系统', `Windows ${os.release()}`)
else add('fail', '操作系统', '需要 Windows 10/11；这个插件使用 Windows 的 PowerShell 播放和窗口 API。')

const dshVersion = readDshVersion()
if (dshVersion) add('info', 'DSH', `${dshVersion}（由运行环境检测）`)
else add('warn', 'DSH', '没检测到运行版本；请在 DSH 启动的环境中运行 `npm run doctor`。')

add('info', 'Node', process.version)

for (const name of ['index.js', 'decider.js', 'client.js', 'cordis.patch.yml', 'voice_worker.py', 'voice_speak.ps1', 'voice_play_mp3.ps1', 'desktop_foreground.ps1', 'vendor/msedge-tts.cjs']) {
  if (existsSync(path.join(ROOT, name))) add('pass', '文件', name)
  else add('fail', '文件缺失', name)
}

const python = findPython()
let pythonProbe = null
if (!python) {
  add('fail', 'Python', '找不到 Python。请安装 Python 3.12，或设置 DSHVC_PYTHON 指向 python.exe。')
} else {
  add('pass', 'Python', `${python.version} (${python.choice})`)
  const probe = [
    'import sys,json',
    'sys.path.insert(0, sys.argv[1])',
    'out={"modules":{}}',
    'for name in ("numpy","sounddevice","sherpa_onnx"):',
    '    try:',
    '        __import__(name); out["modules"][name]=True',
    '    except Exception as exc: out["modules"][name]=str(exc)',
    'try:',
    '    import sounddevice as sd',
    '    d=sd.query_devices(kind="input")',
    '    out["input"]={"name":d.get("name"),"channels":d.get("max_input_channels"),"rate":d.get("default_samplerate")}',
    'except Exception as exc: out["input_error"]=str(exc)',
    'print(json.dumps(out,ensure_ascii=False))',
  ].join('\n')
  const result = spawnSync(python.choice, ['-c', probe, path.join(ROOT, 'vendor')], {
    encoding: 'utf8', windowsHide: true, timeout: 12000,
    env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
  })
  if (result.status !== 0) {
    add('fail', 'Python 依赖', String(result.stderr || result.stdout || 'Python probe failed').trim().slice(0, 300))
  } else {
    try { pythonProbe = JSON.parse(String(result.stdout).trim().split(/\r?\n/).pop()) } catch (error) { pythonProbe = null }
    if (!pythonProbe) {
      add('fail', 'Python 依赖', 'Python 探测没有返回 JSON。')
    } else {
      for (const [name, value] of Object.entries(pythonProbe.modules || {})) {
        if (value === true) add('pass', `Python 模块`, name)
        else add('fail', `Python 模块`, `${name}: ${String(value).slice(0, 180)}`)
      }
      if (pythonProbe.input) add('pass', '默认输入设备', `${pythonProbe.input.name || '(unknown)'} · ${pythonProbe.input.channels} ch · ${pythonProbe.input.rate} Hz`)
      else add('warn', '默认输入设备', `${pythonProbe.input_error || 'sounddevice 没有返回默认输入设备'}`)
    }
  }
}

const candidates = defaultModelCandidates()
const foundModel = candidates.find(modelState)
if (foundModel) add('pass', 'SenseVoice 模型', foundModel)
else add('fail', 'SenseVoice 模型', `没找到 model.int8.onnx + tokens.txt。运行 scripts/install-model.ps1，或设置 DSHVC_MODEL_DIR。已查：${candidates.join(' | ')}`)

const logFile = path.join(process.env.TEMP || os.tmpdir(), 'voice-call-button.log')
if (existsSync(logFile)) add('info', '电话日志', logFile)
else add('info', '电话日志', '还没有（打第一通电话后才会出现）。')

add('info', 'CUA 应用授权', '由 DSH 在手机端/电脑端首次操作某个 app 时询问；doctor 不绕过该授权。')
add('info', 'Edge TTS', '合成时需要网络；失败会退回本机 PowerShell SAPI。doctor 不发起合成请求。')

const failures = rows.filter(row => row.level === 'fail')
const warnings = rows.filter(row => row.level === 'warn')
if (JSON_OUTPUT) {
  console.log(JSON.stringify({ ok: failures.length === 0, failures: failures.length, warnings: warnings.length, rows }, null, 2))
} else if (failures.length === 0) {
  console.log(`\nOK: 未发现阻塞问题${warnings.length ? `（${warnings.length} 个警告）` : ''}。`)
} else {
  console.log(`\nFAIL: ${failures.length} 个问题需要处理${warnings.length ? `，${warnings.length} 个警告` : ''}。`)
}
process.exitCode = failures.length === 0 ? 0 : 1
