#!/usr/bin/env node
// Build a DSH plugin-market index (format 1) for this repository.
//
// Run after pushing a commit:
//   node scripts/build-market-index.mjs
//   node scripts/build-market-index.mjs --repository https://github.com/owner/dsh-skydive
//
// The script uses git's current HEAD and commit timestamp so the version is
// pinned to an immutable commit, as DSH market indexes require.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)

function option(name, fallback) {
  const i = args.indexOf(`--${name}`)
  if (i >= 0 && i + 1 < args.length) return args[i + 1]
  return fallback
}

function git(...gitArgs) {
  return execFileSync('git', gitArgs, { cwd: root, encoding: 'utf8' }).trim()
}

function normalizeRepository(value) {
  let repo = value.trim().replace(/^git\+/, '').replace(/\.git$/, '').replace(/\/+$/, '')
  if (repo.startsWith('git@github.com:')) repo = `https://github.com/${repo.slice('git@github.com:'.length)}`
  if (repo.startsWith('ssh://git@github.com/')) repo = `https://github.com/${repo.slice('ssh://git@github.com/'.length)}`
  if (repo.startsWith('github:')) repo = `https://github.com/${repo.slice('github:'.length)}`
  if (repo.startsWith('github.com/')) repo = `https://${repo}`
  if (!/^https:\/\/github\.com\/[^/]+\/[^/]+$/i.test(repo)) {
    throw new Error(`expected a GitHub repository URL, got: ${value}`)
  }
  return repo
}

let repository = option('repository', '')
if (!repository) {
  try { repository = git('remote', 'get-url', 'origin') } catch (error) {
    console.error('No --repository given and git remote "origin" is not configured.')
    console.error('Usage: node scripts/build-market-index.mjs --repository https://github.com/<owner>/dsh-skydive')
    process.exit(1)
  }
}
repository = normalizeRepository(repository)

let commit = option('commit', '')
if (!commit) {
  try { commit = git('rev-parse', 'HEAD') } catch (error) {
    console.error('Cannot read HEAD. Commit and push the repository first.')
    process.exit(1)
  }
}
if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error('commit must be a 40-character lowercase SHA')

let publishTimestamp = Number(option('timestamp', '0'))
if (!publishTimestamp) {
  publishTimestamp = Number(git('log', '-1', '--format=%ct', 'HEAD'))
}
if (!Number.isInteger(publishTimestamp) || publishTimestamp < 0) throw new Error('invalid timestamp')

const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
const icon = readFileSync(path.join(root, 'icon.svg')).toString('base64')
const outArg = option('out', 'market/index.json')
const output = path.isAbsolute(outArg) ? outArg : path.join(root, outArg)

const index = {
  format: 1,
  title: { en: 'dsh-skydive projects', zh: 'dsh-skydive 插件索引' },
  description: {
    en: 'Official self-hosted index for the dsh-skydive plugin.',
    zh: 'dsh-skydive 插件作者维护的索引源。',
  },
  metadata: {
    categories: {
      voice: { title: { en: 'Voice', zh: '语音' } },
    },
    labels: {
      windows: { title: { en: 'Windows', zh: 'Windows' } },
    },
  },
  plugins: [{
    name: pkg.name,
    title: { en: 'dsh-skydive - 梁圣 phone voice', zh: 'dsh-skydive · 梁圣电话语音' },
    description: {
      en: pkg.description,
      zh: 'DeepSeek Harness 的独立后台电话语音：梁圣负责对话与调度，后台子 agent 执行任务。',
    },
    icon: `data:image/svg+xml;base64,${icon}`,
    author: typeof pkg.author === 'string' ? pkg.author : 'dsh-skydive contributors',
    homepage: repository,
    repository: { url: repository },
    metadata: {
      category: 'voice',
      labels: ['windows'],
      keywords: pkg.keywords || [],
    },
    versions: [{
      version: pkg.version,
      publishTimestamp,
      source: { type: 'git', url: repository, commit },
      engines: pkg.engines?.dsh ? { dsh: pkg.engines.dsh } : {},
    }],
  }],
}

mkdirSync(path.dirname(output), { recursive: true })
writeFileSync(output, `${JSON.stringify(index, null, 2)}\n`)
console.log(`wrote ${path.relative(root, output)} for ${pkg.name}@${pkg.version} (${commit})`)
