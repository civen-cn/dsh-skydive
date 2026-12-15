# 发布到 GitHub 与进入插件市场

以下外部规则在 **2026-12-16** 根据公开页面核对。各站会更新规则，提交前以链接页面为准。这些第三方目录不是 DeepSeek 官方市场。

## 1. 这个仓库已经准备好的东西

- 单包名 `dsh-skydive`，版本 `0.1.0`，包含 `dsh.bundle.patch` 和 `dsh.client`。
- 自包含的按钮插件 + 两个 Agent 预设（`cordis.patch.yml` 里三组 insert）。
- `README.md` 带安装说明；`LICENSE` 是 SPDX 可识别的 MIT；`locale/en.json` 与 `locale/zh.json` 有标题和描述；`icon.svg` 是原创图标。
- `package.json` 有 `dsh-plugin` 关键词、`engines.dsh: "^0.3.0-rc.2"`，`files` 包含语音 worker、PowerShell 脚本和 `vendor/`；`private` 已移除，可发布 npm。
- 公开仓库名请用 `dsh-skydive`，与包名一致。

## 2. 推到 GitHub

```powershell
cd D:\dsh\dsh-skydive
git init -b main
git add .
git commit -m "feat: initial dsh-skydive voice phone release"
git remote add origin https://github.com/<你的用户名>/dsh-skydive.git
git push -u origin main
git tag v0.1.0
git push origin v0.1.0
```

然后在 GitHub 仓库页面：

- **About → Topics** 加 `dsh-plugin`（最重要，多个目录靠它发现）和 `deepseek-harness`；写一句英文简介。
- 建一个 Release `v0.1.0`（把上面 tag 的说明填上、附上测试环境即可）。
- 如果仓库名或 owner 和上面不一致，先改 `package.json` 的仓库元数据；索引生成脚本可以用 `--repository` 覆盖。

本地已初始化成 git 仓库；没有替你设置 remote，也没有替你 push。

## 3. 自己做一个可以“添加索引源”的插件源

DSH 自带的「插件 → 发现」默认**没有索引源**。插件市场就是一个 JSON 文件；可以把它放到 GitHub 上，让用户把它添加进 DSH。

格式 1 的必需结构来自 DSH 的 `dsh-plugin-market-index`：

```json
{
  "format": 1,
  "title": { "en": "My index" },
  "plugins": [{
    "name": "dsh-skydive",
    "versions": [{
      "version": "0.1.0",
      "publishTimestamp": 1765814400,
      "source": { "type": "git", "url": "https://github.com/owner/dsh-skydive", "commit": "<40位小写SHA>" },
      "engines": { "dsh": "^0.3.0-rc.2" }
    }]
  }]
}
```

完整字段（可选的标题、图标、描述、作者、仓库、关键词、分类等）见[官方索引格式说明](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/plugin-market.zh.md)和本机的 `dsh-plugin-market-index/src/types.ts`。

推荐用仓库里的脚本生成，避免手写错提交号：

```powershell
# 先 push，并确保有一个 origin。
node scripts/build-market-index.mjs
# 或显式指定仓库地址/输出：
node scripts/build-market-index.mjs --repository https://github.com/<owner>/dsh-skydive --out market/index.json
git add market/index.json
git commit -m "chore: publish plugin index"
git push
```

生成后的索引地址可以用：

```text
https://raw.githubusercontent.com/<owner>/dsh-skydive/main/market/index.json
```

在 DSH：设置里启用实验性的「自定义插件索引」组合包 → 插件 → 发现 → 添加索引源 → 粘贴上面的地址。**里面只有 `dsh-skydive` 一个条目**；用户点击安装时，DSH 会按 `source` 的 commit 安装 git 包。修改代码后重跑脚本、commit 推送，用户刷新索引即可看到新版本。可以用 `git commit --amend` 前先确保 `commit` 就是最终那次提交（脚本需要已提交的 HEAD）。

## 4. 第三方插件市场 / 目录

| 目录 | 入口 | 怎么收录 | 要点 |
|---|---|---|---|
| **dshfind** | [github.com/hikariming/dshfind](https://github.com/hikariming/dshfind) · dshfind.com | **自动**：给公开仓库加 GitHub topic `dsh-plugin` | 每天约 02:17 / 14:17 UTC 两次同步；等待下一次同步即可，两次后仍未出现再开 issue |
| **dsh.so** | [dsh.so/zh/submit](https://www.dsh.so/zh/submit/) | 粘贴 GitHub 仓库地址（或 npm 包名）提交，自动校验、安全扫描后审核 | 要求 README 安装说明、SPDX 许可证、仓库名符合 `^[a-z0-9]+(-[a-z0-9]+)*$`、DSH 兼容信号、可扫描源码；录入默认是 Declared，实测后才可能 Verified。也可以先加 `dsh-plugin` topic 让它自动索引 |
| **awesome-dsh-plugin / dsh-market 社区目录** | [awesome-dsh-plugin/awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) | 发 PR，新增一个 YAML 文件 | 文件：`data/plugins/<owner>__dsh-skydive.yml`，分类用 `voice`；`description.en` 必填，`zh` 可选；不要手改 README；仓库需要有真实代码和 `dsh-plugin` topic |
| **Harness AI 目录** | [harnessai.io/en/docs](https://harnessai.io/en/docs) | **发布到 npm** 后自动同步 | 必须发布到公共 npm，并在 package.json 的 `keywords` 包含 `dsh-plugin`；下一次定时同步收录。它从 npm registry 读取，不直接收 GitHub 仓库 |
| **dshmarket（DSH 里的市场插件）** | npm `dshmarket` | 一般通过上面的 community catalog 收集 | 它是读取社区索引的前端插件，不是另一个需要重复投稿的数据库；是否展示取决于它读到的目录 |

### awesome-dsh-plugin 的投稿 YAML 模板

```yaml
url: https://github.com/<owner>/dsh-skydive
name: <owner>/dsh-skydive
category: voice
description:
  en: A Windows voice phone for DeepSeek Harness with an interruptible main agent and background worker subagents.
  zh: DeepSeek Harness 的 Windows 电话语音插件：可随时打断的主对话 agent 调度后台子 agent 做事。
```

（`voice` 是该目录的合法分类之一；提交前再对照仓库里的分类表。一个 PR 只改这一个新增文件。）

## 5. 发布 npm

`dsh-skydive` 这个名字在本机用 `npm view dsh-skydive` 查询时还是 404，没有被占用。发布前：

```powershell
npm login
npm pack --dry-run   # 确认包含 client.js、index.js、voice_worker.py、vendor/、locale/、README 等
npm publish --access public
```

发布后 Harness AI 的定时同步会读取带 `dsh-plugin` 关键词的包。npm 包名就是 `dsh-skydive`，无 scope。

## 6. 推荐顺序

1. 创建公开 GitHub 仓库并 push → 加 `dsh-plugin` topic + Release。
2. （可选但推荐）发布 npm → 自动进入 Harness AI。
3. 把仓库地址提交到 dsh.so。
4. 给 awesome-dsh-plugin 发一个只加 `data/plugins/<owner>__dsh-skydive.yml` 的 PR。
5. 跑索引脚本并 commit `market/index.json`，给自己的索引源用。

## 7. 提交前自查

- [ ] 仓库公开，默认分支有 `package.json`、`cordis.patch.yml`、`README.md`、`LICENSE`、`locale/en.json`、`locale/zh.json`。
- [ ] `package.json` 的 `name` = `dsh-skydive`、`version` = 0.1.0、`license` = MIT、`engines.dsh` 范围正确。
- [ ] 没有 `.env`、token、密钥、个人路径或本机日志提交进仓库。
- [ ] GitHub topic = `dsh-plugin`。
- [ ] 在干净的 DSH 环境里用 README 安装过一次，并确认「呼叫梁圣」按钮和两个预设都出现。
- [ ] README 写了 Windows + Python 3.12 的限制、模型下载步骤、Edge TTS 的联网要求。

## 参考页面

- DSH 官方索引指南：<https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/plugin-market.zh.md>
- dshfind 的收录说明：<https://github.com/hikariming/dshfind>
- dsh.so 提交页：<https://www.dsh.so/zh/submit/>
- Harness AI 发布说明：<https://harnessai.io/en/docs>
- awesome-dsh-plugin 贡献说明：<https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/blob/4bb5f9a4ea5c591ef6de2db3ea9a74ab8b691e89/contributing.md>
