# 积分系统 API 参考

基地址：`$JIFEN_API`（默认 `http://localhost:5178`）
所有路径前缀为 `/api`。线上部署需带 sharecode（脚本通过 `JIFEN_SHARECODE` 环境变量传递）。

## 家庭与成员

| 方法 | 路径 | 参数 | 说明 |
|---|---|---|---|
| GET | `/tenants/:id/members` | — | 成员列表。孩子含 `balance` 与 `level` |
| POST | `/tenants/:id/members` | `role` `name` `avatar` `relation` `birthYear` `groupName` | 新增成员 |
| PATCH | `/members/:id` | 同上字段 | 修改成员 |
| DELETE | `/members/:id` | — | 软删除（置 is_active=0），历史账本保留 |
| POST | `/tenants` | `name` `unitName` | 创建家庭 |
| GET | `/tenants/by-code/:code` | — | 按邀请码查家庭 |

## 任务

| 方法 | 路径 | 参数 | 说明 |
|---|---|---|---|
| GET | `/tenants/:id/tasks` | `status` | 任务列表 |
| POST | `/tenants/:id/tasks` | `title` `points` `type` `cycle` `weekdays[]` `category` `icon` `deductOnFail` `proofRequired` `maxScorePerWeek` | 创建任务 |
| PATCH | `/tasks/:id` | 同上 | 修改任务 |
| DELETE | `/tasks/:id` | — | 归档任务 |
| GET | `/children/:id/tasks` | — | 孩子端任务清单，含 `available` 与 `streaks` |

**cycle**：`daily` / `weekly` / `monthly`
**weekdays**：1=周一 … 7=周日
**type**：`daily`（周期任务）/ `special`（单次特殊任务）

## 提交与审核

| 方法 | 路径 | 参数 | 说明 |
|---|---|---|---|
| POST | `/tasks/:id/submissions` | `childId` `note` `proofImages[]` | 孩子提交。文字图片至少一项 |
| GET | `/tenants/:id/submissions` | `status` `childId` | 提交列表 |
| POST | `/submissions/:id/review` | `approve` `reviewNote` `reviewerId` `deductPoints` | 审核。驳回必须给理由 |

**审核状态**：`pending` / `approved` / `rejected`

## 积分账本

| 方法 | 路径 | 参数 | 说明 |
|---|---|---|---|
| GET | `/children/:id/ledger` | `type` `limit` | 明细。返回 `balance` `cumulative` `totals` `level` |
| POST | `/ledger/adjust` | `childId` `amount` `reason` `type` `operatorId` | 记分。`reason` 必填 |
| POST | `/ledger/:id/reverse` | `reason` `operatorId` | 冲正。原记录保留并标记作废 |
| GET | `/tenants/:id/export.csv` | — | 导出 CSV |

**账本类型**：`task`（任务加分）/ `reward`（家长奖励）/ `penalty`（惩罚扣分）/ `redeem`（商城兑换）/ `gift`（积分赠送）/ `storage`（存储划转）/ `interest`（利息收入）/ `reversal`（冲正）/ `ai_bonus`（AI 采纳）

**权限**：`operatorId` 为孩子时返回 403（孩子不能给自己记分）。跨租户返回 403。

## 惩罚规则与申诉

| 方法 | 路径 | 参数 | 说明 |
|---|---|---|---|
| GET | `/tenants/:id/penalty-rules` | — | 规则库 |
| POST | `/tenants/:id/penalty-rules` | `title` `points` `defaultReason` `category` `freezeMall` `freezeDays` `appealable` `needProof` | 创建规则 |
| PATCH | `/penalty-rules/:id` | 同上 | 修改规则 |
| GET | `/tenants/:id/appeals` | `status` | 申诉列表 |
| POST | `/appeals` | `ledgerId` `childId` `reason` `proofImages[]` | 发起申诉。限 48 小时内、同记录一次 |
| POST | `/appeals/:id/resolve` | `decision` `resolution` `resolutionPoints` `reviewerId` | 处理申诉 |

**decision**：`upheld`（成立，生成冲正）/ `partial`（部分抵扣）/ `rejected`（维持原判）

## 商城

| 方法 | 路径 | 参数 | 说明 |
|---|---|---|---|
| GET | `/tenants/:id/rewards` | — | 奖励列表 |
| POST | `/tenants/:id/rewards` | `title` `points` `type` `image` `stock` `perPersonLimit` `validityDays` | 上架 |
| PATCH | `/rewards/:id` | `points` `title` `stock` `confirm` | 编辑。**调高积分需 `confirm: true`**，否则 422 NEED_CONFIRM |
| POST | `/rewards/:id/redeem` | `childId` `operatorId` `isByProxy` | 兑换 |
| GET | `/tenants/:id/redemptions` | `status` | 订单列表 |
| POST | `/redemptions/:id/fulfill` | `operatorId` `markUsed` | 核销 |

**奖励类型**：`physical`（实物，需核销）/ `privilege`（特权，生成凭证）/ `instant`（即时，下单即完成）
**订单状态**：`pending_fulfill` / `fulfilled` / `used`

**兑换拦截错误码**：
- `OUT_OF_WINDOW` — 不在允许时段
- `FROZEN` — 商城已冻结

## 兑换时段

| 方法 | 路径 | 参数 | 说明 |
|---|---|---|---|
| GET | `/tenants/:id/redeem-windows` | — | 时段列表 |
| POST | `/tenants/:id/redeem-windows` | `name` `mode` `startTime` `endTime` `weekdays[]` | 新增时段 |
| PATCH | `/redeem-windows/:id` | 同上 | 修改 |
| DELETE | `/redeem-windows/:id` | — | 删除 |
| GET | `/tenants/:id/redeem-status` | `childId` | 当前兑换状态 |

**mode**：`daily`（每日）/ `weekly`（按星期）/ `custom`（日期区间）
**跨天时段**：如 `23:00`–`01:00` 受支持，跨到次日的时段会归属到起始日。

## 商城冻结

| 方法 | 路径 | 参数 | 说明 |
|---|---|---|---|
| GET | `/tenants/:id/freezes` | — | 冻结记录 |
| POST | `/tenants/:id/freezes` | `scope` `targetChildIds[]` `reason` `days` `operatorId` | 冻结 |
| POST | `/freezes/:id/release` | `operatorId` | 解冻 |

**scope**：`family`（全家庭）/ `single_child`（指定孩子）
**冻结期行为**：商城只读可浏览，兑换禁用；孩子仍可赚分；待核销订单照常履约；已过期的冻结自动失效。

## 存储（活期/定期）

| 方法 | 路径 | 参数 | 说明 |
|---|---|---|---|
| GET | `/tenants/:id/deposit-rates` | — | 利率档位 |
| PUT | `/tenants/:id/deposit-rates` | `rates[]` | 设置利率。上限 100% |
| GET | `/children/:id/deposits` | — | 存款与储蓄目标 |
| POST | `/children/:id/deposits` | `principal` `termMonths` `rate` `autoRenew` `goalId` | 存定期 |
| POST | `/deposits/:id/withdraw` | — | 提前支取，利息作废 |
| POST | `/deposits/:id/mature` | — | 手动结算到期 |
| POST | `/children/:id/goals` | `title` `targetPoints` `termMonths` | 创建储蓄目标 |

**利息公式**：`本金 × 利率 × 存期 ÷ 12`，向下取整。负余额不可存定期。

## 排行榜与成长

| 方法 | 路径 | 参数 | 说明 |
|---|---|---|---|
| GET | `/tenants/:id/leaderboard` | `period` `taskId` `category` | 榜单 |
| GET | `/tenants/:id/growth/:childId` | — | 等级、成就、连续打卡、趋势 |
| GET | `/tenants/:id/notifications` | `role` `childId` | 通知列表 |
| POST | `/notifications/read` | `tenantId` `ids[]` | 标记已读 |

**period**：`total`（按余额）/ `week` / `month`（按净增）/ `task`（按任务）/ `category`（按分类）

## AI 周报

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/tenants/:id/reports/generate` | 生成周报，返回 `insights` 与最多 3 条 `suggestions` |
| GET | `/tenants/:id/reports` | 历史周报 |
| GET | `/reports/:id` | 单份报告 |
| POST | `/reports/:id/adopt` | 采纳建议，需传 `edited`（未编辑会被拒绝） |
| GET | `/tenants/:id/reports/context` | 统计上下文，供外部 LLM 增强 |

## 大屏

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/screen/pair` | `code` 配对；或 `tenantId` 生成新配对码 |
| GET | `/screen/:tenantId` | 大屏数据（只读，免登录） |
| POST | `/tenants/:id/messages` | 大屏留言 |
| DELETE | `/tenants/:id/messages/:mid` | 删除留言 |

## 错误码

| 状态 | 含义 |
|---|---|
| 400 | 参数错误或业务规则拒绝（缺原因、时段不符、库存不足等） |
| 403 | 权限不足（孩子给自己记分、跨租户操作） |
| 404 | 资源不存在 |
| 422 | 需二次确认（调高商品积分） |
| `NEED_CONFIRM` | 调价需 `confirm: true` |
| `OUT_OF_WINDOW` | 不在兑换时段 |
| `FROZEN` | 商城已冻结 |
