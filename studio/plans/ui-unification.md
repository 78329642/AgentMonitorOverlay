# 全站界面统一翻新方案（Carbon & Indigo）

状态：进行中（2026-12-15）

## 背景与用户决定

- 2026-12-15 用户确认：喜欢最近翻新过的几个界面（看板总主控叠卡与指挥舱、Bot 工单验收双栏工作台、猩球机器人与团队任务设置页）的现代克制质感，希望把全站其余老界面统一拉齐到同一套风格。
- 2026-12-15 用户补充要求：**每次正式修改代码前，先做交互式 HTML 原型给用户看（含深浅主题与方案对比），用户确认满意后再动手改源码**。
- 推进方式：不让用户自己逐页排查，由 AI 按使用频率分三批推进；每批先出原型确认，落代码后再做构建验证和截图复核。

## 统一视觉标尺（结合 ui-ux-pro-max 核查）

1. **色彩与表面层级（沿用 `workbench.css` 的 Carbon & Indigo）**
   - 底层画布 `--bg` → 主面板/卡片 `--panel` → 抬升面 `--panel-raised` → 槽位/轻底 `--chip` → 选中态 `--selected`
   - 强调色克制使用 `--primary`（靛蓝），状态语义严格区分：运行 `--running`、待处理/审阅 `--attention`、错误/阻断 `--error`、完成 `--completed-text`
   - 浅色与深色模式正文对比度 ≥ 4.5:1，边框在双主题下均清晰可见但不发黑刺眼
2. **圆角与边框尺度**
   - 小徽章/标签 `--r-s: 4px`，按钮/输入框/内嵌项 `--r-m: 7px` / `--r-btn: 7px`，卡片/分组容器 `--r-l: 10px`，列轨道/大弹窗 `12px`，状态胶囊 `999px`
   - 默认边框统一用柔和的 `1px solid var(--border)`，悬浮或聚焦再提亮至 `--border-strong` 或主色混色；取消老界面整卡糊蓝底（`--tint`）和 2px 粗硬底线
3. **公共样式底座（`styles/controls.css`）**
   - 所有交互按钮、输入框、菜单、弹窗统一 `150ms ease` 颜色/边框/阴影过渡（不产生位移抖动），提供清晰的 `:focus-visible` 键盘焦点环，尊重 `prefers-reduced-motion`
   - 沉淀共用原子类 `.ui-section` / `.ui-section-head` / `.ui-card` / `.ui-row` / `.ui-seg` / `.ui-pill`，供后续批次直接复用
4. **图标与排版**
   - 全站使用一致的 SVG 图标（不使用 emoji 充当 UI 图标），数字/计数使用 `font-variant-numeric: tabular-nums`

## 分批推进清单

- **第 0 步（已完成底座）**：统一 `controls.css` 控件过渡与质感 + 沉淀 `.ui-*` 公共样式原子类 + 修正 `workbench.css` 公共规则
- **第一批（进行中）**：
  1. 工作台外壳（顶栏 `shell.css`、左侧栏 `board/nav.css`）+ 看板（`board/board.css`）
  2. 任务详情 & 对话页（`task/`、`chat/`）
- **第二批（待开始）**：
  3. 新建任务页（`newtask/`）+ 高频弹窗（子会话、分支/工作树、`@` 引用）
  4. 画布（`canvas/`）
  5. 机器人页（`bots/`）& Focus 浮窗（`focus/`）
- **第三批（待开始）**：
  6. 设置里其余老页面（`settings/`，统一向猩球设置页看齐）
  7. Git Reviewer（`gitreview/`）& 便签（`notes/`）
