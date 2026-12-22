# AMO 项目说明（给在这个仓库里工作的 AI 会话）

每个新会话都会先读这份。它只写长期有效的事：项目由什么组成、架构上的约束、怎么干活。进度和历史不写在这里：当前状态看 `studio/HANDOFF.md`，具体计划看 `studio/plans/`。

## 这是什么

AMO 是一组给「有 AI 参与的项目」用的 Windows 桌面工具。代码全在 `studio/` 下，是一个 npm workspace。`master` 就是主线。

| 工具 | 是什么 | 主要的包 |
|---|---|---|
| AMO Studio | 工作台：看板、任务、和模型的会话（Codex / Claude / DeepSeek）、画布 | `app`（Electron 主进程）、`host`（常驻后台，会话都在里面）、`protocol`（共用类型和接口）、`ui`（全部界面） |
| AMO Reviewer | Git Review 和查看器（含 HTML 批注），可以单独用，Studio 里也带着 | `reviewer`（独立程序的入口），界面在 `ui/src/gitreview` 等，后台用 `host` |
| AMO 便签 | 托盘常驻的随手记，可以单独用，Studio 会顺带启动它 | `notes` |

`testkit` 提供模拟模型服务和测试工具。三个程序的更新代码在 `packages/updates`，不单独启动进程。

## 架构约束（2026-12-14）

1. 三个 Windows 工具独立运行。团队看板和 Bot 接单保留猩球办公原有接入。聊天、模型渠道和其他独立服务使用各自授权，不增加统一登录。
2. 程序与数据分开。独立版将设置和数据留在程序目录外。旧版路径仅读取，已有安装不接管、不卸载。用户指定 `AMO_STUDIO_DATA_DIR` 时优先沿用。兼容便携包的已有数据目录约定。
3. 程序直接检查当前 GitHub 仓库的公开发布，校验附件和清单中的文件后才切换版本，保留可回退版本。右下角通知和设置入口的圆点共用更新状态。只在源码版的「设置 → 环境与维护」提供发布。
4. Studio 自带 Reviewer 和便签，随 Studio 一起更新。独立版的安装和数据选择不影响源码工作区。
5. 每个工具有自己的 `package.json` 版本号和 `CHANGELOG.md`。公开说明由发布人核对，避免把内部记录写进 GitHub Release。
6. **重启要由人点**。尤其是 Studio：重启 Host 会打断正在跑的会话。任何更新或修改都不能在有会话运行时自己重启 Host。
7. 不把登录凭据交给启动的 agent，不写到明文配置和日志。历史远程副本只读，不连接旧团队服务。手机端设计参考 `studio/plans/later/mobile-client.md`。

## 怎么干活

- **改一个功能前先查导航索引**（在 `studio/` 下）：`node scripts/nav.mjs --query 关键词`（无参数列目录，`--id 主题` 看全文）。它给出功能在哪、常见改动要改哪几处、代码锚点、下一步读哪份文档；查到后至少读一份它指的代码或文档再动手，不要停在索引这一层。查不到不等于没有这个功能：去搜代码（`git grep`），确认是索引的缺口就在 `studio/docs/nav/` 补一个主题。锚点失效（`scripts/nav.test.mjs` 会报）就改指到现在的代码或删掉。分层的做法见 `studio/plans/doc-architecture.md`。
- 用中文和用户交流。界面文字也是中文，用户看得到的写法要具体、直白。
- 界面中每处展示具体机器人时，名字旁都要显示头像，复用 `BotAvatar`，缺图时显示默认头像。每处展示具体模型时，都要同时显示模型图标和思考等级。沿用实际配置，默认值或不支持的情况要明确标出，不猜等级。选择列表、预览、确认和回执也遵守这条规则。
- **用户要求才提交、推送**，提交信息照最近几条的风格写。不要自己合并或删除别人的分支和 worktree。
  - 旧问题页值守与自动分发已下线。既有的维护迭代例外只适用于用户指定的维护迭代任务。
    - **维护迭代**（当天维护任务里的会话，模板「维护迭代」）：在主工作区改，只 add 自己改的文件，验证通过就自己提交到 master，写 CHANGELOG「下一版」；不打包、不发布。
- 代码风格跟周围保持一致；注释写「为什么」，可以带日期和用户的决定。仓库里是长行，**不要跑 prettier**（没有配置，它会把文件改成 80 列）。
- 跑重的任务（vitest、e2e、打包）用低优先级：`BelowNormal`，加 `--maxWorkers=6`。普通优先级会让用户的桌面卡。
- 常用命令（在 `studio/` 下）：
  - `npm run verify`：类型检查、单测、构建；
  - `npm run e2e` 分成 `studio`、`notes`、`reviewer` 三个 Playwright 项目。
  - `npm run package:portable` 生成便携包，`npm run package:standalone` 构建独立版目录。
  - 发布统一用 `npm run release`。GitHub 只从目标分支已推送的提交构建，校验 origin、权限、分支和标签，详情见 `studio/plans/release.md`。
- **不要擅自重启用户正在用的 Studio**（`host:stop` 会杀掉进行中的会话）。要重启先问，而且只在没有会话运行时做。
- 改了界面就截图看一遍。e2e 的截图放在 `studio/screenshots/<程序>/`。
- 计划和方案写在 `studio/plans/<主题>.md`：开头写状态，正文写用户定的事（带日期）、做法和原因，不写进度流水；做完了在开头标「做完」，挪进 `plans/done/`（`git grep` 把指向它的路径都改掉）。谈过但现在不做、或做到一半停下的，放进 `plans/later/`（开头标「以后推进」，写清停在哪，更新它的 `README.md` 清单；2026-11-06 用户定），重新开工再挪回 `plans/`。做完一段：改动说明写进各包 `CHANGELOG.md` 的「## 下一版」，怎么做的、怎么验证的写在提交信息里；`studio/HANDOFF.md` 只改「当前状态 / 还开着的事」里受影响的行（事做完了删掉那一行，新开的加一行），**不再一条条记改动**（2026-11-06 用户定：它和提交信息、CHANGELOG 重复，rebase 时反复出现重复条目）。
- 在 Windows 上用 shell 改含中文的文件容易出乱码，用编辑工具改。

## 文档在哪

| 位置 | 内容 |
|---|---|
| `studio/HANDOFF.md` | 当前状态和还开着的事，新会话先读 |
| `studio/docs/nav/` | 导航索引（`node scripts/nav.mjs` 查）：功能在哪、要改哪几处、代码锚点、下一步读什么 |
| `studio/plans/` | 各个主题的方案，分发见 `release.md`，独立更新见 `done/standalone-tools.md` |
| `studio/docs/history/`、`studio/docs/archive/` | 11-06 之前 HANDOFF「最近的改动」的原文；/loop 时期的 STATUS、ROADMAP 等（只查历史时看） |
| `studio/README.md`、根目录 `README.md` | 给用户看的介绍 |
| `studio/design/` | 早期架构文档（2026-10-13，部分已过时） |
