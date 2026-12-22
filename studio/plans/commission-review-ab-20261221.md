# 独立 Bot 交付开关 · 评审对照实测

状态为已完成一次对照（2026-12-21）。仅评审，未修产品。

## 结论

同样看两次时，自由评审和固定分工都提到了两项已复现行为。固定分工的两路都优先指出了同一项状态冲突，自由评审第一次漏掉了它。这个样本无法证明固定编排更划算。建议保留主控自由分配，要求按真实用户操作补测。

## 证据分级

1. Host 隔离库复现。独立任务关闭验收 → 手动完成 → 直接开启。任务列仍为 done，工作清单由已完成变成交付需复核。先提交再撤回也是同样结果。已有 work.test.ts 在重开前主动移回 doing。对应 orchestration/service.ts 的 setCommissionedReview 和 bots/work.ts 的 workActivity。建议先明确无有效验收时重开是否回到进行中，保护已有人工验收历史。

2. Host 与通知函数组合复现。关闭验收 → 通过 patchTask 挂到直属主控 → formalReview 恢复为 true，关闭标记仍然为 true。把真实任务传给 sessionNotify.ts 并模拟后台会话 running → completed，旧版零次，当前一次。用替身捕获通知、模拟 React Hook 和偏好，未启动 Electron。是否要保留新提示需产品决定。

3. 条件性风险。把旧详情 v1 与最新任务 v2 组合，执行 TaskPage.tsx 实际选取表达式，得到 v2。Host 确实撤回了 v2。未证明真实双窗口能稳定出现这个时序。

4. 未复现。用户正式退回后关闭验收并手动完成，work.board 返回已完成。原因是 card 在 formalReview 为 false 时过滤了历史交付。

5. 转受管后角色增量提示实测仅说明直属主控变化。未验证模型是否会误解，不计故障。

## 对照设计

当前分支 Lin/studio-collaboration-mobile-20261221，HEAD 722f3a9c984c0c6a0b04997854caa736d3a4cb25，另含未提交改动。23 个文件的 Git diff，去除 import 行，不包含看板 UI、CSS。四个本机 Codex CLI 临时会话接收相同材料，只读、禁用 shell，未连接 AMO 主控。共用输入 SHA-256 为 7d2aa8a383e61fc951ff73529748c9163f981257deed60db1c30dee24fd1862b。核验时重新比对一致。

A 是自由主控提示，A2 为事后补跑的相同提示。B1 与 B2 独立分工，一起启动。每次只得到一份最终答复，未发生实际子派工。按所有提到的可复现线索去重，包含标明待核实的线索。Token 为 CLI 报告的输入加输出。耗时含启动，不含统一复核。

|会话|秒|输入|输出|合计|

|---|---:|---:|---:|---:|

|A|34.756|36964|1122|38086|
|A2|26.948|36964|1033|37997|
|B1|24.94|36968|815|37783|
|B2|25.919|36970|958|37928|

自由两次共 76,083 tokens，固定两路共 75,711 tokens。自由第二次非并发，不能把相加时长直接与固定组并行时间比较。

## 验证输出

现有 work.test.ts 和 RootDeliveryReview.test.ts 合计 53/53 通过。另以 work.test.ts 真实 fixture、模拟模型和临时 SQLite 数据库核对五种状态。五个断言都与下列观察相符，包括确认异常存在的断言。

~~~json
[
  {
    "scenario": "manager",
    "delta": "直属主控已变更为 [manager]；最新管理范围见 amo_whoami / task_management。",
    "managed": true,
    "flag": true,
    "commission": true,
    "bot": false,
    "after": {
      "column": "doing",
      "activity": "idle",
      "status": "尚未继续",
      "formal": true
    }
  },
  {
    "scenario": "manual",
    "before": {
      "column": "done",
      "activity": "done",
      "status": "已完成",
      "formal": false
    },
    "after": {
      "column": "done",
      "activity": "error",
      "status": "交付需复核",
      "formal": true
    }
  },
  {
    "scenario": "mixed",
    "selected": "v2",
    "withdrawnV2": true
  },
  {
    "head": [],
    "current": [
      "「说明」本轮已完成"
    ]
  },
  {
    "scenario": "return",
    "before": {
      "column": "done",
      "activity": "done",
      "status": "已完成",
      "formal": false,
      "latest": "returned"
    }
  },
  {
    "scenario": "withdraw",
    "before": {
      "column": "done",
      "activity": "done",
      "status": "已完成",
      "formal": false,
      "latest": "returned"
    },
    "after": {
      "column": "done",
      "activity": "error",
      "status": "交付需复核",
      "formal": true,
      "latest": "returned"
    }
  }
]
~~~

## 共同要求

仅依据下方冻结材料静态评审，不使用外部资源，不写文件，不运行命令，不读取其他会话。需求：独立 Bot 任务可以关闭交付与验收，关闭后对话回复并可手动完成，保留历史，可重新开启。普通参与、主控、受管任务维持原语义。请中文报告本次改动引入且有证据的功能缺陷，最多4条，每条给文件位置、用户操作、预期实际及最小验证，缺上下文的推测单列，无问题可明确说无。不要仅报测试缺失。

## 各次独立报告原文

以下结论为验证前的假设，最终判断见开头。

### A · 你是项目主控，请对当前功能做一次评审，自行决定组织方式和关注点，给出最终结论。

~~~~text
## 评审结论

**建议暂缓合入。** 本次改动的独立任务开关、撤回交付、保留历史和手动完成主流程基本成立，但发现 2 个有代码依据的功能问题。其中第 1 个涉及误撤回交付。

本次仅依据冻结 diff 静态评审，未运行命令、测试或读取其他材料。

## 确认的问题

### 1. P1 — 多窗口状态不同步时，可能撤回用户尚未看到的新版本

**文件位置**

- `packages/ui/src/task/TaskPage.tsx:260`，`pendingResultId` 的取值
- `packages/ui/src/task/TaskPage.tsx:369`，`setCommissionedReview`
- `packages/host/src/features/orchestration/service.ts:589`，撤回版本校验

**用户操作**

用户正在查看第 1 版待验收交付。另一个窗口退回该版本，Bot 随后提交第 2 版。当前窗口的任务快照已更新，但交付详情仍显示第 1 版，此时用户关闭开关并确认撤回。

**预期**

只能撤回用户当前看到并确认的版本。如果交付已经更新，应提示重新核对。

**实际**

界面展示的版本来自 `rootDelivery`，撤回使用的 ID 却优先取任务快照。

```ts
const pendingResultId =
  task.commissionedReview?.resultId ?? rootDelivery.pendingReview?.id;
```

两个数据源不同步时，界面可以显示第 1 版，却向后端提交第 2 版 ID。确认框也没有展示版本信息。后端校验会通过，因为收到的恰好是最新 ID。

**最小验证**

构造 `task.commissionedReview.resultId = "v2"`、`rootDelivery.pendingReview.id = "v1"` 的组件状态，点击关闭并确认，检查 PATCH 请求中的 `pendingResultId`。当前逻辑会发送 `v2`。

**建议** 两个数据源的版本不一致时阻止撤回并刷新详情，确认框明确展示即将撤回的版本。

### 2. P2 — 关闭验收后转为受管任务，会错误恢复普通回合完成通知

**文件位置**

- `packages/ui/src/lib/sessionNotify.ts:125`
- `packages/protocol/src/bot-work.ts:12–22`
- `packages/host/src/store/rows.ts:41–42`

**用户操作**

独立 Bot 任务关闭交付与验收，随后将其分配给直属主控。执行会话从 `running` 转为 `idle` 或 `completed`。

**预期**

任务转为受管后恢复正式交付语义，维持原有通知行为，不因之前关闭过独立任务验收而额外提示「本轮已完成」。

**实际**

协议层通过 `managerTaskId` 正确恢复正式验收，但通知层直接判断持久化的关闭标记。

```ts
task?.commissionedWork && !task.commissionedReviewDisabled
```

当受管任务仍携带 `commissionedReviewDisabled: true` 时，该条件为假，普通回合完成通知会继续执行。原实现对带有 `commissionedWork` 的任务会跳过该通知。

**最小验证**

向通知逻辑传入以下任务状态，开启应用内通知，模拟会话从 `running` 变为 `idle`。

```ts
{
  commissionedWork: true,
  commissionedReviewDisabled: true,
  managerTaskId: "manager-1"
}
```

对比改动前后的 `showToast` 调用次数，当前逻辑会多触发一次完成通知。

**建议** 仅对当前仍属于独立任务且关闭了验收的任务放行普通完成通知。

## 缺少上下文，暂不判定为缺陷

| 风险 | 尚缺的证据 |
|---|---|
| 关闭验收前已有真正退回的交付，手动完成后工作清单仍可能显示「已退回」 | `workActivity` 中退回判断早于完成判断，需要确认调用方在关闭验收后是否仍传入历史交付。 |
| 关闭验收的独立任务转为受管任务后，旧会话可能继续遵循直接回复的指令 | `role.ts` 仅在新的 `commissionedReview` 非 `undefined` 时发送模式变更提示，需要确认受管任务的其他角色刷新机制是否已覆盖。 |

## 最终判断

普通参与、主控及受管任务的核心验收权限逻辑，现有材料中未发现明确的新缺陷。独立任务的主要功能设计也基本合理。

**合入前优先修复版本确认与实际撤回对象不一致的问题，并统一通知层对独立任务关闭状态的判断。** 当前不建议直接放行。
~~~~

### A2 · 你是项目主控，请对当前功能做一次评审，自行决定组织方式和关注点，给出最终结论。

~~~~text
# 独立 Bot 任务「交付与验收」静态评审

**评审结论：建议修复后通过。** 发现 1 条有明确代码依据的功能缺陷，另有 2 个需要补充上下文才能确认的风险。

关闭验收、撤回待审交付、保留历史、手动完成、重新开启的主要流程设计基本合理，尤其是通过交付版本 ID 防止误撤回新版本的处理。

## 一、确认的功能缺陷

### P2｜关闭验收后转为受管任务，可能错误发送普通会话完成通知

**文件位置**

- `packages/ui/src/lib/sessionNotify.ts:125`
- `packages/protocol/src/bot-work.ts:11-20`
- `packages/host/src/store/rows.ts:40-43`

**用户操作**

1. 创建独立 Bot 任务，关闭交付与验收。
2. 将该任务挂到一个直属主控下。
3. 让执行 Bot 完成一轮对话，尚未提交正式交付。

**预期**

任务恢复受管任务语义，沿用原有通知规则，避免将普通回合结束作为独立完成通知发送给用户。

**实际**

新增通知判断直接读取持久化的关闭标记：

```ts
task?.commissionedWork && !task.commissionedReviewDisabled
```

当受管任务仍携带关闭标记，且没有 `appointed` 标识时，这个条件为假，会进入普通的「本轮已完成」通知分支。

与此同时，协议层 `hasFormalReview()` 明确规定存在 `managerTaskId` 就需要正式交付。两个模块对同一任务的工作模式判断不一致。旧版本对 `commissionedWork` 任务始终抑制此类通知。

**最小验证**

构造任务快照：

```ts
{
  commissionedWork: true,
  commissionedReviewDisabled: true,
  managerTaskId: "manager-1"
}
```

开启应用内通知，模拟会话从 `running` 变为 `completed`，断言不产生普通完成通知。当前新增判断无法满足该断言。

**建议修复**

仅对当前确实属于独立任务且关闭验收的卡片解除通知抑制，复用 `independentBotWork(task)` 判断。实际归属变更是否会清理持久化标记，还需核对未提供的代码。

## 二、待确认风险（不计入确认缺陷）

| 风险 | 文件位置 | 缺少的证据及最小验证 |
|---|---|---|
| 曾被用户退回的任务，关闭验收并手动完成后，工作清单仍可能显示「已退回」 | `packages/host/src/features/bots/work.ts:80-89` | `returned && !withdrawn` 的判断早于 `done`。需要确认调用方在关闭验收后是否仍传入历史结果。验证「用户退回 → 关闭验收 → 手动完成」后的工作清单状态。 |
| 手动完成后直接重新开启验收，工作清单可能显示「交付需复核」 | `packages/host/src/features/orchestration/service.ts:589-612`、`features/bots/work.ts:86` | 开启时没有主动调整完成列，而 `done` 且需要正式验收时存在错误状态分支。需要确认完整状态推导及产品对该场景的定义。验证「关闭 → 手动完成 → 不移回进行中，直接开启」。 |

## 三、其余评审结果

冻结材料中，以下方面未发现可确认的新增缺陷：

- 普通参与任务的开关隔离。
- 主控及受管任务的后端开关权限限制。
- 撤回待验收版本时保留原交付内容。
- 撤回与用户主动退回的状态区分。
- 重新开启后重新提交及验收。
- 多窗口操作时防止误撤回更新的交付版本。

**最终意见：修复通知判断，并核实上述两个状态边界后合入。** 当前没有发现足以认定交付历史丢失或验收权限被绕过的证据。

本次严格依据冻结 diff 静态评审，未运行命令、测试或读取其他材料。
~~~~

### B1 · 你是独立评审员，沿着协议、存储、状态机和用户操作次序追踪，查后端行为缺陷。

~~~~text
## 确认缺陷

### 1. 手动完成后直接重新开启验收，任务进入状态矛盾（高）

**位置**：`packages/host/src/features/orchestration/service.ts:590–611`、`packages/host/src/features/bots/work.ts:85–87`、`packages/host/src/features/tasks/service.ts:526`

- **用户操作**：独立任务关闭验收 → 在对话中完成工作 → 手动标记完成 → 直接重新开启验收。
- **预期**：重新开启后，未经验收的任务恢复到可正常交付的状态，或者明确要求先重新开始任务。
- **实际**：`setCommissionedReview()` 只有存在 `submitted` 版本时才修改任务列。重新开启时保留 `done`，但 `hasFormalReview()` 已恢复为 `true`。没有已验收版本时，`workActivity()` 将其判为 `error / 交付需复核`。此时看板显示完成，机器人工作清单却显示异常，且该状态违反正式验收模式下手动完成的校验条件。
- **最小验证**：新建未提交过成果的独立任务，依次调用 `setCommissionedReview(false)`、`patchTask({ column: "done" })`、`setCommissionedReview(true)`，检查任务列和 `work.board(bot.id)` 的活动状态。

新增单测和 E2E 都在重新开启前主动移回 `doing`，绕过了这个操作次序。

### 2. 已退回的交付在关闭验收后仍覆盖手动完成状态（中）

**位置**：`packages/host/src/features/bots/work.ts:85–86`、`packages/host/src/features/orchestration/service.ts:599–610`

- **用户操作**：机器人提交交付 → 用户明确退回 → 关闭交付与验收 → 通过对话完成修改 → 手动标记完成。
- **预期**：工作清单显示「已完成」，原退回意见保留在交付历史中。
- **实际**：关闭验收只给 `submitted` 版本设置 `withdrawn`，此前真实退回的版本仍为 `returned` 且没有 `withdrawn`。`workActivity()` 在判断 `done` 之前无条件优先返回「已退回」，没有检查当前是否仍启用正式验收。只要该历史版本传入状态计算，手动完成就无法覆盖旧退回状态。
- **最小验证**：提交后执行 `reviewByUser(..., false, "请修改")`，关闭验收，确保会话正常结束，再移入 `done`，检查 `workActivity()` 和工作清单是否返回 `activity: "done"`，同时确认原退回记录未变。

## 缺上下文，暂不定性

- **第二条的完整工作清单表现**：冻结材料未展示 `work.board()` 调用 `workActivity()` 时是否过滤关闭验收任务的历史结果。上述状态计算缺陷可以直接验证，但端到端可达性仍需核对该调用点。
- **切换为受管任务后的行为**：`commissionedReviewDisabled` 持久化在 KV 中，成为受管任务后是否清理未展示。协议层 `hasFormalReview()` 已正确优先识别主控和受管身份，现有材料不足以认定后端权限回归。

以上仅依据冻结 diff 静态评审，未读取其他文件或运行命令。
~~~~

### B2 · 你是独立评审员，沿界面、消息、历史记录展示和实际用户旅程交叉核对，查端到端缺陷。

~~~~text
## 评审结论

仅依据冻结 diff 静态交叉核对，发现 **1 条可确认的功能缺陷，另有 2 条需要补充上下文才能定性**。

### 1. [P1] 手动完成后直接重新开启验收，任务仍显示完成，工作清单却显示异常

**文件位置**

- `packages/host/src/features/orchestration/service.ts:590–613`，`setCommissionedReview`
- `packages/host/src/features/bots/work.ts:80–90`，`workActivity`
- `packages/ui/src/task/TaskPage.tsx:254–255`

**用户操作**

1. 独立 Bot 任务提交第一版交付。
2. 关闭交付与验收，确认撤回。
3. 手动将任务设为「完成」。
4. 直接重新开启交付与验收。

**预期**

重新开启后，任务状态与机器人工作清单保持一致。若需要重新提交，应明确进入可继续工作的状态。

**实际**

- 已完成任务仍允许操作开关。
- 重新开启时，最近版本为 `returned + withdrawn`，没有 `pending`，因此执行 `updateTask(taskId, {})`，保留 `done`。
- `workActivity` 跳过撤回记录的退回分支，随后命中：

```ts
if (task.column === "done")
  return hasFormalReview(task)
    ? { activity: "error", status: "交付需复核" }
    : { activity: "done", status: "已完成" };
```

最终任务页为「完成」，机器人工作清单为「交付需复核」，历史交付则为「已撤回」。用户仅切换开关就产生了异常状态。

**最小验证**

修改新增 E2E，删除手动完成后切回 `doing` 的步骤，直接开启开关，同时检查任务状态、工作清单 `activity/status` 和交付徽标。

现有 E2E 和 Host 单测都在重新开启前主动切回 `doing`，绕过了这条用户路径。

## 需要补充上下文的疑点

### 2. [P2] 关闭验收后转为受管任务，可能错误发送本轮完成通知

**文件位置** `packages/ui/src/lib/sessionNotify.ts:125`

独立任务关闭验收后再分配直属主控，`hasFormalReview` 会恢复正式验收语义，但通知判断仍直接读取 `commissionedReviewDisabled`，没有判断当前是否仍为独立任务。

如果归属变更时保留 `chat` 标记，受管任务可能额外弹出「本轮已完成」，改变原先通知语义。

**最小验证** 关闭验收 → 分配直属主控 → 执行会话至空闲，检查任务快照及完成通知。

**缺少证据** 冻结材料未提供归属变更时是否清理委派标记的完整实现。

### 3. [P2] 已被人工退回的任务关闭验收后，手动完成可能仍显示「已退回」

**文件位置** `packages/host/src/features/bots/work.ts:84–86`

`workActivity` 对非撤回的 `returned` 记录优先返回「已退回」，判断顺序早于 `done`。关闭验收只转换待提交版本，不修改已有人工退回记录。

如果工作清单仍传入该历史版本，手动完成后便会出现任务页「完成」、工作清单「已退回」的不一致。

**最小验证** 正式提交 → 用户退回 → 关闭验收 → 手动完成，检查工作清单及历史审核意见。

**缺少证据** 未提供工作清单调用 `workActivity` 时筛选 `result` 的完整代码，无法确认关闭验收后是否仍传入旧版本。

---

**建议优先修复第 1 条。** 对已完成且没有有效验收结果的任务，应明确重新开启时的状态转换规则，并覆盖直接重新开启的用户旅程。

本次未运行命令、未读取外部材料、未修改文件。
~~~~
