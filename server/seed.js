/**
 * 种子数据：按 PRD 第 13 章样例写入
 * 用法：npm run seed [-- --reset]
 *
 * 同时导出 seedDemoData()，供服务启动时自动初始化（全新环境无数据时调用）
 */
import { db } from './db.js';
import { createTenant, nowLocal, todayStr, dayOffset } from './core.js';

const RESET = process.argv.includes('--reset');

/** 清空所有数据（--reset 模式） */
function resetAll() {
  console.log('[seed] 清空历史数据…');
  // 必须先删触发器，否则「账本不可删除」的约束会拦住清空操作
  db.exec('DROP TRIGGER IF EXISTS trg_ledger_no_delete;');
  db.exec(`DELETE FROM point_ledger; DELETE FROM task_submission; DELETE FROM redemption;
           DELETE FROM deposit; DELETE FROM savings_goal; DELETE FROM achievement;
           DELETE FROM streak; DELETE FROM notification; DELETE FROM mall_freeze;
           DELETE FROM appeal; DELETE FROM task; DELETE FROM reward; DELETE FROM penalty_rule;
           DELETE FROM redeem_window; DELETE FROM member; DELETE FROM level;
           DELETE FROM screen_message; DELETE FROM ai_report; DELETE FROM audit_log; DELETE FROM tenant;`);
  // 重建触发器，保证「账本不可删除」的约束继续生效
  db.exec(`
CREATE TRIGGER IF NOT EXISTS trg_ledger_no_delete
BEFORE DELETE ON point_ledger
BEGIN
  SELECT RAISE(ABORT, '积分账本不可删除，如需修正请使用冲正');
END;`);
}

/**
 * 写入演示数据（可被服务启动时调用）
 * @param {boolean} silent 不打印日志（用于自动初始化场景）
 */
export function seedDemoData(silent = false) {
  const log = silent ? () => {} : console.log;
  return seedInternal(log);
}

/* ═══════════ 家庭 ═══════════ */
function seedInternal(log) {
const tenant = createTenant({ name: '我们家', unitName: '分' });
log(`[seed] 家庭已创建 #${tenant.id}  邀请码 ${tenant.invite_code}`);

// 默认利率档位（PRD 13.5）
const depositRates = [
  { months: 0, rate: 0, label: '活期' },
  { months: 1, rate: 2, label: '1 个月' },
  { months: 3, rate: 6, label: '3 个月' },
  { months: 6, rate: 14, label: '6 个月' },
  { months: 12, rate: 30, label: '12 个月' },
];
db.prepare('UPDATE tenant SET settings=? WHERE id=?')
  .run(JSON.stringify({ depositRates }), tenant.id);

/* ═══════════ 成员 ═══════════ */
const admin = db.prepare(
  `INSERT INTO member (tenant_id, role, name, avatar, relation, motto, sort_order)
   VALUES (?,'admin','爸爸','👨','爸爸','说到做到', 1)`
).run(tenant.id).lastInsertRowid;

const mom = db.prepare(
  `INSERT INTO member (tenant_id, role, name, avatar, relation, motto, sort_order)
   VALUES (?,'parent','妈妈','👩','妈妈','每天进步一点点', 2)`
).run(tenant.id).lastInsertRowid;

const grandma = db.prepare(
  `INSERT INTO member (tenant_id, role, name, avatar, relation, sort_order)
   VALUES (?,'parent','奶奶','👵','奶奶', 3)`
).run(tenant.id).lastInsertRowid;

// 孩子：出生年份决定儿童端分档（PRD 5.11）
const year = new Date().getFullYear();
const ming = db.prepare(
  `INSERT INTO member (tenant_id, role, name, avatar, birth_year, group_name, sort_order)
   VALUES (?,'child','小明','🧒',?, '小学生组', 1)`
).run(tenant.id, year - 7).lastInsertRowid;   // 7岁 → 极简语音版

const hong = db.prepare(
  `INSERT INTO member (tenant_id, role, name, avatar, birth_year, group_name, sort_order)
   VALUES (?,'child','小红','👧',?, '初中组', 2)`
).run(tenant.id, year - 14).lastInsertRowid; // 14岁 → 隐私自主版

log(`[seed] 成员：3 位家长 + 2 个孩子`);

/* ═══════════ 初始积分 ═══════════ */
db.prepare(
  `INSERT INTO point_ledger (tenant_id, child_id, type, amount, balance_after, reason, source_type, occurred_at)
   VALUES (?,?,?,?,?,?, 'init', ?)`
).run(tenant.id, ming, 'reward', 120, 120, '开户初始积分', nowLocal());
db.prepare(
  `INSERT INTO point_ledger (tenant_id, child_id, type, amount, balance_after, reason, source_type, occurred_at)
   VALUES (?,?,?,?,?,?, 'init', ?)`
).run(tenant.id, hong, 'reward', 80, 80, '开户初始积分', nowLocal());

/* ═══════════ 日常任务（PRD 13.1）═══════════ */
const dailyTasks = [
  { title: '20 分钟阅读', category: 'reading', icon: '📖', points: 10, cycle: 'daily', deduct_on_fail: 5, fail_streak: 2, proof_required: 1, evidence_policy: 'image_required' },
  { title: '整理书包与书桌', category: 'habit', icon: '🎒', points: 5, cycle: 'daily', deduct_on_fail: 0, proof_required: 0, evidence_policy: 'text' },
  { title: '练琴 30 分钟', category: 'skill', icon: '🎹', points: 15, cycle: 'weekly', weekdays: [3, 5, 7], deduct_on_fail: 5, proof_required: 1 },
  { title: '帮妈妈做一次家务', category: 'chore', icon: '🧹', points: 20, cycle: 'weekly', deduct_on_fail: 0, proof_required: 1, evidence_policy: 'image_required' },
  { title: '户外运动 1 小时', category: 'sport', icon: '⚽', points: 10, cycle: 'daily', deduct_on_fail: 0, proof_required: 0, evidence_policy: 'text' },
  { title: '按时睡觉（22:00 前）', category: 'habit', icon: '😴', points: 8, cycle: 'daily', deduct_on_fail: 3, fail_streak: 2, proof_required: 0, evidence_policy: 'none' },
];

const taskIds = {};
for (const t of dailyTasks) {
  const id = db.prepare(
    `INSERT INTO task (tenant_id, type, category, title, icon, points, cycle, weekdays,
      deduct_on_fail, fail_streak, evidence_policy, proof_required, created_by)
     VALUES (?,'daily',?,?,?,?,?,?,?,?,?,?,?)`
  ).run(tenant.id, t.category, t.title, t.icon, t.points, t.cycle,
    JSON.stringify(t.weekdays || []), t.deduct_on_fail || 0, t.fail_streak || 1,
    t.evidence_policy || 'text', t.proof_required || 0, admin).lastInsertRowid;
  taskIds[t.title] = id;
}

// 单次特殊任务（PRD 13.2）
const specialTasks = [
  { title: '主动帮助同学', category: 'manners', icon: '🤝', points: 15, type: 'special' },
  { title: '整理自己的房间大扫除', category: 'chore', icon: '🧽', points: 30, type: 'special', deadline: dayOffset(todayStr(), 5) },
  { title: '期末考试进步 10 名', category: 'study', icon: '📈', points: 100, type: 'special' },
];
for (const t of specialTasks) {
  const id = db.prepare(
    `INSERT INTO task (tenant_id, type, category, title, icon, points, deadline, proof_required, evidence_policy, created_by)
     VALUES (?,?,?,?,?,?,?,?,?,?)`
  ).run(tenant.id, t.type, t.category, t.title, t.icon, t.points, t.deadline || null,
    t.type === 'special' ? 1 : 0, 'image_required', admin).lastInsertRowid;
  taskIds[t.title] = id;
}
log(`[seed] 任务：${dailyTasks.length} 个日常 + ${specialTasks.length} 个特殊`);

/* ═══════════ 惩罚规则库（PRD 13.3）═══════════ */
const rules = [
  { title: '作业未按时完成', points: 5, category: 'study', reason: '作业未按时完成', freeze: 0 },
  { title: '拖拉不按时出门', points: 3, category: 'habit', reason: '拖拉不按时出门', freeze: 0 },
  { title: '说谎', points: 20, category: 'honesty', reason: '说谎', freeze: 7, appealable: 0 },
  { title: '对家人不礼貌', points: 10, category: 'manners', reason: '对家人不礼貌', needProof: 1, freeze: 0 },
  { title: '发脾气摔东西', points: 15, category: 'emotion', reason: '发脾气摔东西', needProof: 1, freeze: 3 },
  { title: '连续三天未完成每日任务', points: 10, category: 'habit', reason: '连续三天未完成每日任务', freeze: 0 },
];
for (const r0 of rules) {
  db.prepare(
    `INSERT INTO penalty_rule (tenant_id, title, points, category, default_reason, need_proof, freeze_mall, freeze_days, appealable)
     VALUES (?,?,?,?,?,?,?,?,?)`
  ).run(tenant.id, r0.title, r0.points, r0.category, r0.reason,
    r0.needProof || 0, r0.freeze || 0, r0.freeze || 0,
    r0.appealable === 0 ? 0 : 1);
}
log(`[seed] 惩罚规则：${rules.length} 条（含 2 条附带冻结商城）`);

/* ═══════════ 商城（PRD 13.4）═══════════ */
const rewards = [
  { title: '周末电影夜（选片权）', type: 'privilege', image: '🎬', points: 120, validity: 30, limit: 1 },
  { title: '游戏时长 30 分钟', type: 'privilege', image: '🎮', points: 80, validity: 7, limit: 2 },
  { title: '乐高小套装', type: 'physical', image: '🧱', points: 500, stock: 1, limit: 1 },
  { title: '免除一次惩罚', type: 'instant', image: '🛡️', points: 200, limit: 1 },
  { title: '决定周末去哪玩', type: 'instant', image: '🎡', points: 150 },
  { title: '一次额外的绘本', type: 'physical', image: '📚', points: 300, stock: 3 },
];
for (const w of rewards) {
  db.prepare(
    `INSERT INTO reward (tenant_id, type, title, image, points, origin_points, stock, per_person_limit, validity_days, status)
     VALUES (?,?,?,?,?,?,?,?,?, 'online')`
  ).run(tenant.id, w.type, w.title, w.image, w.points, w.points,
    w.stock ?? null, w.limit ?? null, w.validity ?? null);
}
log(`[seed] 商城：${rewards.length} 个奖励（实物/特权/即时三类）`);

/* ═══════════ 兑换时段（PRD 13.6）═══════════ */
db.prepare(
  `INSERT INTO redeem_window (tenant_id, name, mode, weekdays, start_time, end_time, enabled)
   VALUES (?,'工作日晚间','weekly',?,'19:00','21:00',1)`
).run(tenant.id, JSON.stringify([1, 2, 3, 4, 5]));

db.prepare(
  `INSERT INTO redeem_window (tenant_id, name, mode, weekdays, start_time, end_time, enabled)
   VALUES (?,'周末全天','weekly',?,'09:00','20:00',1)`
).run(tenant.id, JSON.stringify([6, 7]));

/* ═══════════ 储蓄目标（PRD 13.5）═══════════ */
const goals = [
  { title: '乐高城市系列', image: '🏙️', points: 1200, months: 12 },
  { title: '自行车头盔', image: '⛑️', points: 600, months: 6 },
  { title: '一次海洋馆之旅', image: '🐬', points: 300, months: 3 },
];
for (const g of goals) {
  db.prepare(
    `INSERT INTO savings_goal (tenant_id, child_id, title, image, target_points, term_months) VALUES (?,?,?,?,?,?)`
  ).run(tenant.id, ming, g.title, g.image, g.points, g.months);
}
log(`[seed] 储蓄目标：${goals.length} 个`);

/* ═══════════ 历史数据（让榜单/趋势/AI 报告有内容）═══════════ */
// 以正向得分为主，扣分只占少数，保证演示数据下余额为正
const kinds = [
  { type: 'task', reason: '完成任务：20 分钟阅读', weight: 7, pts: 10 },
  { type: 'task', reason: '完成任务：整理书包与书桌', weight: 6, pts: 5 },
  { type: 'task', reason: '完成任务：户外运动 1 小时', weight: 5, pts: 10 },
  { type: 'task', reason: '完成任务：练琴 30 分钟', weight: 4, pts: 15 },
  { type: 'task', reason: '完成任务：帮妈妈做一次家务', weight: 2, pts: 20 },
  { type: 'penalty', reason: '作业未按时完成', weight: 1, pts: -5 },
];

// 按权重构建池，保证加分远多于扣分
const pool = [];
for (const k of kinds) for (let i = 0; i < k.weight; i++) pool.push(k);

let ledgerCount = 0;
for (const kid of [ming, hong]) {
  const scale = kid === ming ? 1 : 0.65; // 小红积分少于小明，制造榜单对比
  let running = 0;
  for (let d = 27; d >= 0; d--) {
    const dateStr = dayOffset(todayStr(), -d);
    const n = Math.floor(Math.random() * 4) + (d < 7 ? 1 : 0); // 近一周更活跃
    for (let i = 0; i < n; i++) {
      const k = pool[Math.floor(Math.random() * pool.length)];
      const amt = Math.max(1, Math.round(k.pts * scale));
      running += amt;
      db.prepare(
        `INSERT INTO point_ledger (tenant_id, child_id, type, amount, balance_after, reason, source_type, operator_id, occurred_at)
         VALUES (?,?,?,?,?,?,'seed',?,?)`
      ).run(tenant.id, kid, k.type, amt, running, k.reason,
        Math.random() > 0.5 ? mom : admin,
        `${dateStr} ${String(10 + Math.floor(Math.random() * 12)).padStart(2, '0')}:00:00`);
      ledgerCount++;
    }
  }
}

// 连续打卡记录
for (const [kid, task, days] of [[ming, '20 分钟阅读', 6], [ming, '练琴 30 分钟', 11], [hong, '20 分钟阅读', 3]]) {
  const taskId = taskIds[task];
  if (taskId) {
    db.prepare(
      `INSERT INTO streak (tenant_id, child_id, task_id, current, best, last_date) VALUES (?,?,?,?,?,?)`
    ).run(tenant.id, kid, taskId, days, days, todayStr());
  }
}
log(`[seed] 历史账本：${ledgerCount} 条（近 4 周）`);

// 一条待审核的提交
const pendingTaskId = taskIds['整理书包与书桌'];
db.prepare(
  `INSERT INTO task_submission (tenant_id, task_id, child_id, note, proof_images, submitted_at, review_status, task_date)
   VALUES (?,?,?,?,?,'now','pending',?)`
).run(tenant.id, pendingTaskId, ming, '书包整理好了，桌子也擦干净了！', JSON.stringify([]), todayStr());

// 一条申诉
const penaltyLedger = db.prepare(
  `SELECT id FROM point_ledger WHERE tenant_id=? AND type='penalty' AND child_id=? LIMIT 1`
).get(tenant.id, ming);
if (penaltyLedger) {
  db.prepare(
    `INSERT INTO appeal (tenant_id, ledger_id, child_id, reason, created_at) VALUES (?,?,?,?,?)`
  ).run(tenant.id, penaltyLedger.id, ming, '那道题我后来在课间补上了，能不能不算扣分？', nowLocal());
}

// 大屏留言
db.prepare('INSERT INTO screen_message (tenant_id, content, operator_id) VALUES (?,?,?)')
  .run(tenant.id, '这周大家都很棒，继续加油！', mom);

log('\n✅ 种子数据写入完成\n');
log(`   家庭邀请码：${tenant.invite_code}`);
log(`   家庭 ID    ：${tenant.id}`);
log(`   孩子账号  ：小明(#${ming}, 7岁) / 小红(#${hong}, 14岁)`);
log(`\n   启动服务：npm run dev   然后打开 http://localhost:5173\n`);

  return { tenantId: tenant.id, inviteCode: tenant.invite_code };
}

/* ═══════════ CLI 入口 ═══════════ */
// 直接执行本文件时作为脚本运行；被 import 时不执行
if (import.meta.url === `file://${process.argv[1]}`) {
  if (RESET) resetAll();

  const existing = db.prepare('SELECT COUNT(*) c FROM tenant').get().c;
  if (existing > 0 && !RESET) {
    console.log(`[seed] 已存在 ${existing} 个家庭，跳过。使用 npm run seed -- --reset 强制重置。`);
    process.exit(0);
  }
  seedDemoData();
}