/**
 * 深度测试：边界条件、权限、幂等性、异常路径
 * 覆盖 server/test.js 未涉及的盲区
 * 用法：node server/test-deep.js
 */
import { db } from './db.js';
import {
  weekRange,
  calcBalance, calcInterest, isRedeemWindowOpen, matureDeposit,
  placeFixedDeposit, calcCumulative, writeLedger, reverseLedger,
} from './core.js';

let pass = 0, fail = 0;
const lines = [];
const section = (t) => lines.push(`\n【${t}】`);
const check = (name, cond, detail = '') => {
  if (cond) { pass++; lines.push(`  ✓ ${name}`); }
  else { fail++; lines.push(`  ✗ ${name}${detail ? ' → ' + detail : ''}`); }
};

/* ───────── 隔离测试环境 ───────── */
// 清理历次运行遗留的测试家庭，保证可重复执行
const PREFIX = '深度测试家庭';
(function cleanup() {
  const olds = db.prepare("SELECT id FROM tenant WHERE name IN (?,?)").all(PREFIX, '他人家');
  if (!olds.length) return;
  db.exec('DROP TRIGGER IF EXISTS trg_ledger_no_delete;');
  // 按外键依赖顺序删除：先子表后父表
  const tables = ['redemption', 'deposit', 'savings_goal', 'appeal', 'task_submission',
    'achievement', 'streak', 'notification', 'mall_freeze', 'penalty_rule',
    'redeem_window', 'screen_message', 'ai_report', 'audit_log',
    'point_ledger', 'task', 'reward', 'member', 'level'];
  for (const o of olds) {
    for (const tb of tables) db.prepare(`DELETE FROM ${tb} WHERE tenant_id=?`).run(o.id);
    db.prepare('DELETE FROM tenant WHERE id=?').run(o.id);
  }
  db.exec(`
CREATE TRIGGER IF NOT EXISTS trg_ledger_no_delete
BEFORE DELETE ON point_ledger
BEGIN
  SELECT RAISE(ABORT, '积分账本不可删除，如需修正请使用冲正');
END;`);
})();

const tag = 'TT' + Math.random().toString(36).slice(2, 6).toUpperCase();
const t = db.prepare('INSERT INTO tenant (name, invite_code, unit_name) VALUES (?,?,?)')
  .run(PREFIX, tag, '分').lastInsertRowid;
const dad = db.prepare("INSERT INTO member (tenant_id,role,name,avatar) VALUES (?,'admin','测试爸爸','👨')").run(t).lastInsertRowid;
const kid = db.prepare("INSERT INTO member (tenant_id,role,name,birth_year) VALUES (?,'child','测试小明',2018)").run(t).lastInsertRowid;
const kid2 = db.prepare("INSERT INTO member (tenant_id,role,name,birth_year) VALUES (?,'child','测试小红',2011)").run(t).lastInsertRowid;

// 另一个租户，用于越权测试
const t2 = db.prepare('INSERT INTO tenant (name, invite_code, unit_name) VALUES (?,?,?)')
  .run('他人家', tag + 'X', '分').lastInsertRowid;
const otherKid = db.prepare("INSERT INTO member (tenant_id,role,name,birth_year) VALUES (?,'child','外人',2015)").run(t2).lastInsertRowid;

const at = (h, m) => { const d = new Date(); d.setHours(h, m, 0, 0); return d; };

/* ═══════ 1. 跨天时段 ═══════ */
section('兑换时段 · 跨天场景（23:00–01:00）');
db.prepare("INSERT INTO redeem_window (tenant_id,name,mode,weekdays,start_time,end_time,enabled) VALUES (?,?,?,?,?,?,1)")
  .run(t, '睡前时段', 'daily', '[]', '23:00', '01:00');
const crossCases = [
  ['23:00 起点', at(23, 0), true], ['23:30 时段内', at(23, 30), true],
  ['00:30 跨日仍在时段内', at(0, 30), true], ['01:00 终点', at(1, 0), true],
  ['01:30 已过时段', at(1, 30), false], ['22:30 未到时段', at(22, 30), false],
  ['12:00 白天', at(12, 0), false],
];
for (const [label, when, expected] of crossCases) {
  const got = isRedeemWindowOpen(t, when).open;
  check(`跨天时段 ${label}`, got === expected, `实际=${got}`);
}
db.prepare('DELETE FROM redeem_window WHERE tenant_id=?').run(t);

/* ═══════ 2. 跨天时段 + 按星期限制 ═══════ */
section('兑换时段 · 跨天 + 按星期（仅周三 23:00–01:00）');
const wed = new Date();
while (wed.getDay() !== 3) wed.setDate(wed.getDate() + 1); // 下一个周三
db.prepare("INSERT INTO redeem_window (tenant_id,name,mode,weekdays,start_time,end_time,enabled) VALUES (?,?,?,?,?,?,1)")
  .run(t, '周三深夜', 'weekly', JSON.stringify([3]), '23:00', '01:00');
// 周三 23:30 应开放
const wedLate = new Date(wed); wedLate.setHours(23, 30, 0, 0);
check('周三 23:30 开放', isRedeemWindowOpen(t, wedLate).open === true);
// 周四 00:30 属于周三时段延续，应开放
const thuEarly = new Date(wed); thuEarly.setDate(thuEarly.getDate() + 1); thuEarly.setHours(0, 30, 0, 0);
check('周四 00:30 作为周三延续仍开放', isRedeemWindowOpen(t, thuEarly).open === true);
// 周五 00:30 不应开放（不是周三的延续）
const friEarly = new Date(wed); friEarly.setDate(friEarly.getDate() + 2); friEarly.setHours(0, 30, 0, 0);
check('周五 00:30 非周三延续，关闭', isRedeemWindowOpen(t, friEarly).open === false);
db.prepare('DELETE FROM redeem_window WHERE tenant_id=?').run(t);

/* ═══════ 3. 时段语义 ═══════ */
section('兑换时段 · 配置语义');
check('未配置时段 = 不限制', isRedeemWindowOpen(t, at(12, 0)).open === true);
db.prepare("INSERT INTO redeem_window (tenant_id,mode,start_time,end_time,enabled) VALUES (?,?,?,?,0)").run(t, 'daily', '19:00', '21:00');
const allOff = isRedeemWindowOpen(t, at(20, 0));
check('配置了但全部停用 = 暂停兑换（而非不限制）', allOff.open === false, `open=${allOff.open}`);
check('全部停用时给出明确原因', allOff.reason && allOff.reason.includes('暂停'), allOff.reason);
db.prepare('DELETE FROM redeem_window WHERE tenant_id=?').run(t);

/* ═══════ 4. 利息计算精度 ═══════ */
section('利息计算 · 精度与守恒');
const interestCases = [
  [600, 14, 6, 42], [500, 30, 12, 150], [1000, 2, 1, 1],
  [300, 6, 3, 4], [100, 0, 6, 0], [1000, 100, 12, 1000],
];
for (const [p, r, m, expected] of interestCases) {
  const got = calcInterest(p, r, m);
  check(`${p}分 @${r}% ${m}月 → ${expected}`, got === expected, `实得 ${got}`);
}
check('利息永不为负', calcInterest(0, 50, 12) === 0);
check('高额本金不产生浮点误差', calcInterest(99999, 30, 12) === 29999 || calcInterest(99999, 30, 12) === 29999.7 | 0);

/* ═══════ 5. 定期结算幂等性（资金安全） */
section('定期结算 · 幂等性（防本金重复扣/利息重复发）');
writeLedger({ tenantId: t, childId: kid, type: 'reward', amount: 2000, reason: '测试充值' });
const totalBefore = calcBalance(kid).total;
placeFixedDeposit({ tenantId: t, childId: kid, principal: 1000, termMonths: 1, rate: 24 });
check('存入定期后总资产守恒', calcBalance(kid).total === totalBefore, `${totalBefore} → ${calcBalance(kid).total}`);
check('定期本金计入固定资产', calcBalance(kid).fixed === 1000);

const dep = db.prepare("SELECT * FROM deposit WHERE child_id=? AND type='fixed' AND status='active'").get(kid);
db.prepare("UPDATE deposit SET mature_at='2000-01-01 00:00:00' WHERE id=?").run(dep.id);

const totalBeforeMature = calcBalance(kid).total;
const r1 = matureDeposit(t, dep.id);
check('首次结算发放正确利息', r1.interest === 20, `实得 ${r1.interest}`);
const totalAfterMature = calcBalance(kid).total;
check('总资产增加额 = 利息', totalAfterMature === totalBeforeMature + 20,
  `${totalBeforeMature} → ${totalAfterMature}`);

const r2 = matureDeposit(t, dep.id);
const r3 = matureDeposit(t, dep.id);
check('重复结算返回 null（幂等）', r2 === null && r3 === null, `${JSON.stringify(r2)} / ${JSON.stringify(r3)}`);
check('重复结算不改变总资产', calcBalance(kid).total === totalAfterMature,
  `${totalAfterMature} → ${calcBalance(kid).total}`);

const intCount = db.prepare("SELECT COUNT(*) c FROM point_ledger WHERE child_id=? AND type='interest' AND source_id=?").get(kid, dep.id).c;
check('利息只入账一次', intCount === 1, `实际 ${intCount} 笔`);

/* ═══════ 6. 自动续存 ═══════ */
section('定期结算 · 自动续存');
writeLedger({ tenantId: t, childId: kid2, type: 'reward', amount: 2000, reason: '充值' });
placeFixedDeposit({ tenantId: t, childId: kid2, principal: 900, termMonths: 1, rate: 12, autoRenew: 1 });
const dep2 = db.prepare("SELECT * FROM deposit WHERE child_id=? AND type='fixed' AND status='active'").get(kid2);
const total2Before = calcBalance(kid2).total;
db.prepare("UPDATE deposit SET mature_at='2000-01-01 00:00:00' WHERE id=?").run(dep2.id);
matureDeposit(t, dep2.id);
const total2After = calcBalance(kid2).total;
const renewals = db.prepare("SELECT * FROM deposit WHERE child_id=? AND type='fixed' AND status='active'").all(kid2);
check('自动续存生成新存款', renewals.length === 1, `实际 ${renewals.length} 笔`);
check('续存本金不变', renewals[0].principal === 900, `实际 ${renewals[0].principal}`);
// 900×12%×1/12 = 9 利息。总资产守恒：续存的 900 仍锁在定期里，故只增加利息部分
check('自动续存后总资产 = 原 + 利息(9)', total2After === total2Before + 9,
  `${total2Before} → ${total2After}（应+9）`);
const dupFixed = calcBalance(kid2).fixed;
check('续存后固定部分仅一笔（无重复计算）', dupFixed === 900, `fixed=${dupFixed}`);
check('续存后可用+固定 = 总资产（守恒）',
  calcBalance(kid2).available + calcBalance(kid2).fixed === total2After,
  `${calcBalance(kid2).available} + ${dupFixed} ≠ ${total2After}`);

/* ═══════ 7. 冲正正确性 ═══════ */
section('冲正 · 余额与等级');
writeLedger({ tenantId: t, childId: kid2, type: 'reward', amount: 100, reason: '冲正测试基数' });
const balA = calcBalance(kid2).available;
const cumA = calcCumulative(kid2);
const lid = writeLedger({ tenantId: t, childId: kid2, type: 'task', amount: 50, reason: '任务加分' });
check('加分后余额增加', calcBalance(kid2).available === balA + 50);
reverseLedger({ tenantId: t, ledgerId: lid, reason: '测试冲正', operatorId: dad });
check('冲正后余额回退', calcBalance(kid2).available === balA, `${balA} vs ${calcBalance(kid2).available}`);
check('冲正后累计获得量同步回退', calcCumulative(kid2) === cumA, `${cumA} vs ${calcCumulative(kid2)}`);
let threw = false;
try { reverseLedger({ tenantId: t, ledgerId: lid, reason: '重复冲正', operatorId: dad }); }
catch { threw = true; }
check('同一记录不可重复冲正', threw);

/* ═══════ 8. 账本不可删除（触发器） */
section('账本 · 数据库层不可删除');
let dbBlocked = false;
try { db.prepare('DELETE FROM point_ledger WHERE id=?').run(lid); }
catch (e) { dbBlocked = String(e.message).includes('不可删除'); }
check('直接 DELETE 被数据库触发器拦截', dbBlocked);

/* ═══════ 9. 越权防护 */
section('权限 · 跨租户与角色越权');
const otherTask = db.prepare('INSERT INTO task (tenant_id,title,points) VALUES (?,?,?)').run(t2, '他人任务', 10).lastInsertRowid;
const crossSubmit = await checkApi('POST', `/tasks/${otherTask}/submissions`, { childId: kid, note: 'x' });
check('不能向其他家庭的任务提交', crossSubmit.status === 403, `status=${crossSubmit.status}`);

const notFoundTask = await checkApi('POST', `/tasks/999999/submissions`, { childId: kid, note: 'x' });
check('不存在的任务返回 404', notFoundTask.status === 404, `status=${notFoundTask.status}`);

const noSuchChild = await checkApi('POST', '/ledger/adjust', { childId: 999999, amount: 10, reason: 'x', operatorId: dad });
check('不存在的孩子返回 404 而非 500', noSuchChild.status === 404, `status=${noSuchChild.status}`);

const selfScore = await checkApi('POST', '/ledger/adjust', { childId: kid, amount: 999, reason: '自己加', operatorId: kid });
check('孩子不能给自己记分', selfScore.status === 403, `status=${selfScore.status}`);

const parentTarget = await checkApi('POST', '/ledger/adjust', { childId: dad, amount: 10, reason: '给家长加', operatorId: dad });
check('不能给家长（非孩子）记分', parentTarget.status === 400, `status=${parentTarget.status}`);

const crossTenantScore = await checkApi('POST', '/ledger/adjust', { childId: otherKid, amount: 10, reason: '越权', operatorId: dad });
check('不能给其他家庭的孩子记分', crossTenantScore.status === 403, `status=${crossTenantScore.status}`);

const noReason = await checkApi('POST', '/ledger/adjust', { childId: kid, amount: 10, reason: '   ', operatorId: dad });
check('空白原因被拒绝', noReason.status === 400, `status=${noReason.status}`);

const zeroAmount = await checkApi('POST', '/ledger/adjust', { childId: kid, amount: 0, reason: '零', operatorId: dad });
check('零分值被拒绝', zeroAmount.status === 400, `status=${zeroAmount.status}`);

const hugeAmount = await checkApi('POST', '/ledger/adjust', { childId: kid, amount: 99999999, reason: '异常', operatorId: dad });
check('异常大额被拒绝', hugeAmount.status === 400, `status=${hugeAmount.status}`);

const crossReward = await checkApi('POST', '/rewards/999999/redeem', { childId: kid });
check('不存在的奖励返回 404', crossReward.status === 404, `status=${crossReward.status}`);

/* ═══════ 10. 申诉时限（PRD 要求 48 小时） */
section('申诉 · 48 小时时限');
await checkJson('POST', '/ledger/adjust', { childId: kid, amount: -10, reason: '测试扣分', type: 'penalty', operatorId: dad });
// 通过 API 取记录，避免与 HTTP 请求走不同数据库连接导致的可见性问题
const { data: ledForAppeal } = await checkJson('GET', `/children/${kid}/ledger?type=penalty&limit=1`);
const penLedger = ledForAppeal?.rows?.[0];

const okAppeal = await checkApi('POST', '/appeals', { ledgerId: penLedger?.id, childId: kid, reason: '情有可原' });
check('48 小时内可申诉', okAppeal.status === 200, `status=${okAppeal.status} ${JSON.stringify(okAppeal.data).slice(0, 80)}`);

// 制造一条 3 天前的扣分（operator_id 走占位符）
db.prepare(`INSERT INTO point_ledger (tenant_id,child_id,type,amount,balance_after,reason,source_type,operator_id,occurred_at)
            VALUES (?,?,?,?,?,?,'test',?, datetime('now','localtime','-3 days'))`)
  .run(t, kid, 'penalty', -10, 0, '三天前的扣分', dad);
const oldLedger = db.prepare("SELECT * FROM point_ledger WHERE child_id=? AND reason='三天前的扣分' ORDER BY id DESC LIMIT 1").get(kid);
const lateAppeal = await checkApi('POST', '/appeals', { ledgerId: oldLedger.id, childId: kid, reason: '超时申诉' });
check('超过 48 小时申诉被拒绝', lateAppeal.status === 400, `status=${lateAppeal.status}`);
check('超期提示明确说明时限', String(lateAppeal.data?.message || lateAppeal.data?.error || '').includes('48'),
  JSON.stringify(lateAppeal.data).slice(0, 100));

const taskLedgerId = writeLedger({ tenantId: t, childId: kid, type: 'task', amount: 20, reason: '任务加分测试' });
const nonPenaltyAppeal = await checkApi('POST', '/appeals', {
  ledgerId: taskLedgerId,
  childId: kid, reason: '申诉加分',
});
check('加分记录不可申诉', nonPenaltyAppeal.status === 400, `status=${nonPenaltyAppeal.status}`);

/* ═══════ 11. 任务周期边界 ═══════ */
section('任务 · 周期与频次控制');
const { data: weeklyTask } = await checkJson('POST', `/tenants/${t}/tasks`, {
  title: '每周任务测试', points: 10, cycle: 'weekly', weekdays: [new Date().getDay() === 0 ? 7 : new Date().getDay()],
  maxScorePerWeek: 2, proofRequired: 0,
});
// 清理该任务的历史提交，保证测试从零开始
db.prepare('DELETE FROM task_submission WHERE task_id=?').run(weeklyTask.id);

const firstTry = await checkApi('POST', `/tasks/${weeklyTask.id}/submissions`, { childId: kid, note: '第一次' });
check('首次提交成功', firstTry.status === 200, `status=${firstTry.status}`);
const dupAgain = await checkApi('POST', `/tasks/${weeklyTask.id}/submissions`, { childId: kid, note: '当日第二次' });
check('同日重复提交被拦截', dupAgain.status === 400 && String(dupAgain.data?.error).includes('已经提交'),
  JSON.stringify(dupAgain.data).slice(0, 80));

// 审核通过今日这次（本周计数 = 1）
if (firstTry.status === 200) {
  await checkJson('POST', `/submissions/${firstTry.data.id}/review`, { approve: true, reviewerId: dad });
}
// 补两条"本周内其他天"的已通过提交，使本周计数达到上限 2
const ws = weekRange(0).start;
db.prepare(
  `INSERT INTO task_submission (tenant_id,task_id,child_id,note,proof_images,submitted_at,review_status,task_date)
   VALUES (?,?,?,'本周补记1','[]',?,'approved', ?)`
).run(t, weeklyTask.id, kid, '2026-10-06 10:00:00', ws);
db.prepare(
  `INSERT INTO task_submission (tenant_id,task_id,child_id,note,proof_images,submitted_at,review_status,task_date)
   VALUES (?,?,?,'本周补记2','[]',?,'approved', ?)`
).run(t, weeklyTask.id, kid, '2026-10-07 10:00:00', ws);

// 清掉今日那条，让新的提交能进入周上限校验
db.prepare("DELETE FROM task_submission WHERE task_id=? AND task_date=date('now','localtime')").run(weeklyTask.id);
const cntNow = db.prepare(
  "SELECT COUNT(*) c FROM task_submission WHERE task_id=? AND child_id=? AND review_status='approved' AND task_date BETWEEN ? AND ?"
).get(weeklyTask.id, kid, ws, weekRange(0).end).c;
check('本周已通过计数达上限', cntNow === 2, `实际 ${cntNow}`);

const overLimit = await checkApi('POST', `/tasks/${weeklyTask.id}/submissions`, { childId: kid, note: '触发周上限' });
check('超过每周计次上限被拒绝', overLimit.status === 400 && String(overLimit.data?.error).includes('上限'),
  JSON.stringify(overLimit.data).slice(0, 90));

const { data: noTask } = await checkJson('POST', `/tenants/${t}/tasks`, { title: '', points: 0 });
check('空任务名被拒绝', !noTask?.id || !!noTask.error);

/* ═══════ 12. 冻结范围精确性 */
section('商城冻结 · 范围与自动解冻');
const { data: freezeReward } = await checkJson('POST', `/tenants/${t}/rewards`, { title: '冻结测试奖励', type: 'instant', points: 10 });
const { data: shortFreeze } = await checkJson('POST', `/tenants/${t}/freezes`, {
  scope: 'single_child', targetChildIds: [kid], reason: '测试', days: 1,
});
const kidBlocked = await checkApi('POST', `/rewards/${freezeReward.id}/redeem`, { childId: kid });
const kid2Ok = await checkApi('POST', `/rewards/${freezeReward.id}/redeem`, { childId: kid2 });
check('被冻结孩子兑换被拒', kidBlocked.status === 400 && kidBlocked.data?.error === 'FROZEN');
check('未冻结孩子不受影响', kid2Ok.status === 200, `status=${kid2Ok.status}`);

// 过期冻结应自动失效
db.prepare("UPDATE mall_freeze SET end_at='2000-01-01 00:00:00' WHERE id=?").run(shortFreeze.id);
const afterExpire = await checkApi('GET', `/tenants/${t}/redeem-status?childId=${kid}`);
check('过期冻结自动失效', afterExpire.data?.ok === true, JSON.stringify(afterExpire.data).slice(0, 80));

/* ═══════ 13. 边界分值 ═══════ */
section('积分 · 边界场景');
writeLedger({ tenantId: t, childId: kid2, type: 'penalty', amount: -100000, reason: '巨额扣分测试' });
check('大额扣分后可为负且不崩溃', calcBalance(kid2).available < -90000, `余额=${calcBalance(kid2).available}`);
writeLedger({ tenantId: t, childId: kid2, type: 'reward', amount: 100001, reason: '补回' });
check('补回后余额正常', calcBalance(kid2).available >= 0, `余额=${calcBalance(kid2).available}`);

const zeroWrite = writeLedger({ tenantId: t, childId: kid2, type: 'reward', amount: 0, reason: '零' });
check('零分值不写入账本', zeroWrite === null);

/* ═══════ 14. 改价不追溯（接口层） */
section('改价 · 不追溯与二次确认');
const { data: rw } = await checkJson('POST', `/tenants/${t}/rewards`, { title: '改价测试', type: 'instant', points: 100 });
// 开放时段以便兑换
db.prepare('DELETE FROM redeem_window WHERE tenant_id=?').run(t);
writeLedger({ tenantId: t, childId: kid, type: 'reward', amount: 500, reason: '充值' });
const { data: order } = await checkJson('POST', `/rewards/${rw.id}/redeem`, { childId: kid });

const riseNoConfirm = await checkApi('PATCH', `/rewards/${rw.id}`, { points: 300 });
check('调高积分需二次确认', riseNoConfirm.status === 400 && riseNoConfirm.data?.error === 'NEED_CONFIRM');
const rise = await checkApi('PATCH', `/rewards/${rw.id}`, { points: 300, confirm: true });
check('确认后调高成功', rise.data?.points === 300);
const { data: orderAfter } = await checkJson('GET', `/tenants/${t}/redemptions`);
const mine = orderAfter.find((r) => r.id === order.id);
check('已有订单仍按下单价快照', mine.points_snapshot === 100, `快照=${mine.points_snapshot} 现价=300`);
check('接口提示受影响订单数', rise.data?.affectedOrders >= 1, `affectedOrders=${rise.data?.affectedOrders}`);

const lower = await checkApi('PATCH', `/rewards/${rw.id}`, { points: 80 });
check('调低积分无需确认', lower.status === 200 && lower.data?.points === 80);

/* ═══════ 汇总 ═══════ */
console.log(lines.join('\n'));
console.log(`\n${'═'.repeat(46)}`);
console.log(`  通过 ${pass} 项，失败 ${fail} 项`);
console.log(`${'═'.repeat(46)}\n`);
process.exit(fail > 0 ? 1 : 0);

/* ───────── HTTP 辅助 ───────── */
async function checkApi(method, path, body) {
  try {
    const res = await fetch('http://localhost:5178/api' + path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
    return { status: res.status, data };
  } catch (e) { return { status: 0, data: { error: e.message } }; }
}
async function checkJson(method, path, body) {
  const r = await checkApi(method, path, body);
  return { status: r.status, data: r.data };
}
