---
name: jifen-family-points
display_name: "家庭积分任务管理"
display_name_en: "Family Points Task Manager"
description: "管理家庭积分激励系统的日常操作：给孩子的完成任务记分或扣分、创建日常与单次任务、审核孩子提交的任务记录、管理积分商城奖励（上架、改价）、设置兑换时段与商城冻结、管理惩罚规则库与申诉、查询各类积分排行榜、生成家庭 AI 周报与任务建议、查看孩子成长等级与成就。当用户提到记分、加分、扣分、奖励积分、扣积分、完成任务、任务、商城、兑换、冻结、惩罚规则、申诉、排行榜、榜单、周报、积分、存钱罐、等级、成就、家庭积分时使用。"
description_zh: "家庭积分激励系统的管理技能：记分扣分、任务管理、商城兑换、惩罚规则、排行榜、周报生成、成长体系。"
description_en: "Manage family points incentive system: scoring, tasks, reward shop, penalties, leaderboards, weekly reports, growth system."
category: productivity
version: 1.0.0
author: moketony
license: MIT
visibility: public
agent_created: true
---

# 家庭积分任务管理

面向家庭的积分激励与行为养成系统。核心循环：**任务 → 积分 → 商城 → 荣誉**，配合公开可查的惩罚账本与 AI 辅助的育儿决策。

## 何时使用

用户提出以下任一需求时使用本技能：

- **记分**：给孩子加分、扣分、记一次奖励、任务完成了给多少分
- **任务**：创建日常任务（每日/每周/每月）、单次特殊任务、改任务分值
- **审核**：孩子提交了任务待审核、通过/驳回
- **商城**：上架奖励、改兑换积分、兑换、待核销处理、兑换时段设置、商城冻结
- **惩罚**：执行惩罚规则、手动扣分、查看申诉并处理
- **查询**：积分排行榜、周榜/月榜/分类榜、孩子余额、等级、成就、连续打卡、存钱罐
- **周报**：生成家庭周报、AI 任务建议、分析孩子行为趋势
- **导出**：导出积分账本 CSV

## 环境准备

本技能通过 HTTP API 操作积分服务。首次使用前先确认服务在线：

```bash
python scripts/jifen_api.py health
```

若未启动，在项目目录执行 `npm run dev`（后端 5178 / 前端 5173），或指向线上地址：

```bash
export JIFEN_API="https://family-points-manager-41985.app.workbuddy.host"
```

所有脚本都支持 `JIFEN_API` 环境变量覆盖默认地址 `http://localhost:5178`。

## 核心工作流

### 记分与扣分

```bash
# 加分（必须给原因，这是账本可信度的根基）
python scripts/jifen_api.py score --child 小明 --points 10 --reason "主动做家务"

# 扣分
python scripts/jifen_api.py score --child 小明 --points -5 --reason "作业未按时完成"

# 列出所有孩子（先拿到 child id）
python scripts/jifen_api.py children
```

**不可省略的原因**：积分账本只增不改不删，任何错误只能冲正（生成反向记录，原记录保留）。没有原因就无法解释，孩子会失去对账本的信任。

### 任务管理

```bash
# 创建每日任务
python scripts/jifen_api.py add-task --title "20 分钟阅读" --points 10 --cycle daily --category reading

# 创建每周任务（指定星期，1=周一）
python scripts/jifen_api.py add-task --title "练琴 30 分钟" --points 15 --cycle weekly --weekdays 3,5,7

# 创建单次特殊任务
python scripts/jifen_api.py add-task --title "整理房间大扫除" --points 30 --type special
```

### 审核孩子提交

```bash
python scripts/jifen_api.py pending          # 查看待审核列表
python scripts/jifen_api.py review <提交id> --approve
python scripts/jifen_api.py review <提交id> --reject --note "还没读完"
```

**驳回必须给理由**，孩子端可见原因。这是"扣分有据可查"的关键。

### 商城与履约

```bash
python scripts/jifen_api.py shop                       # 列出奖励
python scripts/jifen_api.py add-reward --title "乐高套装" --points 500 --type physical
python scripts/jifen_api.py edit-reward <奖励id> --points 600 --confirm   # 调价需 --confirm
python scripts/jifen_api.py redeem --reward <id> --child 小明
python scripts/jifen_api.py fulfill <订单id>          # 实物型标记已交付
```

**三类奖励**：实物型（需家长核销）、特权型（自动生成凭证）、即时型（下单即完成）。

### 时段与冻结

```bash
python scripts/jifen_api.py add-window --start 19:00 --end 21:00 --days 1,2,3,4,5
python scripts/jifen_api.py freeze --reason "本周表现不错，暂停兑换" --days 3
python scripts/jifen_api.py unfreeze
```

时段外商城仍可浏览，只禁用兑换按钮。冻结只约束"花"，不约束"挣"——孩子仍可赚分，待核销订单照常履约。

### 惩罚规则与申诉

```bash
python scripts/jifen_api.py rules                      # 规则库
python scripts/jifen_api.py apply-rule <规则id> --child 小明
python scripts/jifen_api.py appeals                    # 待处理申诉
python scripts/jifen_api.py resolve-appeal <申诉id> --upheld --note "情有可原"
```

规则可配置附带动作：仅扣分 / 扣分并冻结商城。**说谎、屡次违约这类信任问题优先用冻结而非纯扣分**——扣分惩罚已有资产易引发对抗，冻结是"钱还在但暂时不给你花"。

### 查询与周报

```bash
python scripts/jifen_api.py leaderboard --period week
python scripts/jifen_api.py growth --child 小明
python scripts/jifen_api.py weekly-report             # 生成 AI 周报与任务建议
python scripts/jifen_api.py export-ledger             # 导出 CSV
```

### 存储（活期/定期）

```bash
python scripts/jifen_api.py deposit --child 小明 --principal 600 --months 6 --rate 14
python scripts/jifen_api.py withdraw-deposit <存款id>   # 提前支取，利息作废
```

利息由家长设定，到期自动发放并写入账本（类型 `interest`），提前支取则利息作废。利率上限 100%，防止积分通胀。

## 关键业务规则

操作前必须理解这 11 条，它们是系统的设计约束，不可绕过：

| # | 规则 | 实际影响 |
|---|---|---|
| 1 | 积分永久有效 | 无过期字段，不需处理清理 |
| 2 | 允许负分透支 | 扣到负数正常，下期赚分自动补平 |
| 3 | 账本不可删除，只能冲正 | 修正错误用 `reverse` 而非删除 |
| 4 | 奖惩全局公开 | 扣分计入所有榜单，不做"内部处理" |
| 5 | 全部人工审核 | 孩子提交后须家长审核才入账 |
| 6 | 提交必有举证 | 文字与图片至少填一项 |
| 7 | 账本完全可导出 | CSV 交付家庭，数据归家庭所有 |
| 8 | 记录携带操作人 | 家长代录会标记，孩子知情 |
| 9 | 兑换受时段与冻结双重约束 | 服务端强制，代兑不可绕过 |
| 10 | 存储与利息独立记账 | 利息是唯一凭空增资产的类型，需留依据 |
| 11 | 已上架商品改价不追溯 | 已有订单按下单快照执行 |

### 余额与累计量的不对称处理

这两者处理方式相反，改错一边会导致等级虚高：

- **余额**必须包含已冲正记录（要与反向记录相抵）
- **累计获得量**必须排除已冲正记录（不应计入等级评定）

## 沟通要点

与用户讨论积分方案时，优先确认这些决策，而非直接改数值：

- **分值档位**：习惯类 5–10 分，需要努力的单次任务 20–30 分，里程碑型 100 分以上
- **扣分力度**：轻量行为 3–5 分，原则问题 10–20 分。扣分过重会让孩子放弃努力
- **冻结时长**：低龄 ≤7 天，高龄 ≤3 天
- **利率设置**：短期 2–6%，长期 14–30%，且需向孩子说明是虚拟利息

## 参考资料

- `references/api_reference.md` — 完整 API 端点与参数
- `references/business_rules.md` — 业务规则详解与设计原理
- `references/task_templates.md` — 常见任务与规则库模板

## 常见问题排查

| 现象 | 原因 | 处理 |
|---|---|---|
| 兑换返回 `OUT_OF_WINDOW` | 不在允许时段 | 查 `status` 接口确认时段配置 |
| 兑换返回 `FROZEN` | 商城已冻结 | 查冻结记录，用 `unfreeze` 解冻 |
| 提交返回"今天已经提交过" | 周期任务每日限一次 | 属正常限制 |
| 记分返回 403 | 孩子给自己记分 | 必须由家长身份操作 |
| 接口连接失败 | 服务未启动 | `npm run dev` 或设置 `JIFEN_API` |
