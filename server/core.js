/**
 * 核心业务逻辑层
 * 账本写入 / 余额计算 / 存储计息 / 时段判定 / 冻结判定
 */
import { db, initTenantLevels, ACHIEVEMENT_TEMPLATES } from './db.js';

/* ═════════════ 工具 ═════════════ */

export function nowLocal() {
  return new Date().toLocaleString('sv-SE').replace('T', ' '); // YYYY-MM-DD HH:mm:ss
}
export function todayStr() {
  return new Date().toLocaleDateString('sv-SE'); // YYYY-MM-DD
}
export function dayOffset(dateStr, offsetDays) {
  const d = new Date(dateStr + 'T00:00:00');
  d.setDate(d.getDate() + offsetDays);
  return d.toLocaleDateString('sv-SE');
}
export function weekRange(offsetWeeks = 0) {
  const d = new Date();
  const day = d.getDay(); // 0=周日
  const diff = offsetWeeks * 7 - (day === 0 ? 6 : day - 1);
  const start = dayOffset(todayStr(), diff - (offsetWeeks === 0 ? 0 : 0));
  return { start, end: dayOffset(start, 6) };
}
export function monthRange(offsetMonths = 0) {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() + offsetMonths);
  const start = d.toLocaleDateString('sv-SE');
  d.setMonth(d.getMonth() + 1);
  d.setDate(0);
  return { start, end: d.toLocaleDateString('sv-SE') };
}

export function genCode(len = 6) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < len; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

/** 安全 JSON 解析 */
export function pj(v, fallback) {
  if (v == null) return fallback;
  if (typeof v === 'object') return v;
  try { return JSON.parse(v); } catch { return fallback; }
}

/* ═════════════ 租户 ═════════════ */

export function getTenant(tenantId) {
  return db.prepare('SELECT * FROM tenant WHERE id = ?').get(tenantId);
}

export function createTenant({ name, unitName = '分' }) {
  const info = db
    .prepare('INSERT INTO tenant (name, invite_code, unit_name) VALUES (?, ?, ?)')
    .run(name, genCode(6), unitName);
  initTenantLevels(info.lastInsertRowid);
  return getTenant(info.lastInsertRowid);
}

/* ═════════════ 积分账本 ═════════════ */

/**
 * 计算孩子当前可用余额（活期）
 *
 * 关键：已冲正的记录（is_reversed=1）仍参与金额累加。
 * 因为冲正是通过新增一条反向记录实现的，原记录本身并未消失——
 * 若将其排除，会导致原金额与反向金额无法相抵，余额算错。
 * 排除逻辑仅用于「净变动」统计，不用于余额计算。
 */
export function calcBalance(childId) {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(amount),0) AS total
       FROM point_ledger
       WHERE child_id = ?`
    )
    .get(childId);
  const available = row.total;
  const fixed = db
    .prepare(
      `SELECT COALESCE(SUM(principal),0) AS s
       FROM deposit WHERE child_id = ? AND type='fixed' AND status='active'`
    )
    .get(childId);
  return {
    available,
    fixed: fixed.s,
    total: available + fixed.s,
  };
}

/**
 * 累计获得量（仅加分，扣分与消耗不计）—— 用于等级判定
 *
 * 与 calcBalance 的处理相反：这里必须排除已冲正的原记录。
 * 冲正后原记录变为作废态，不应再计入"累计获得"，否则等级评定虚高。
 * 注意余额计算不能这么做 —— 余额需要原记录与反向记录相抵。
 */
export function calcCumulative(childId) {
  const r = db
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN amount>0 THEN amount ELSE 0 END),0) AS v
       FROM point_ledger
       WHERE child_id=? AND is_reversed = 0
         AND type IN ('task','reward','interest','ai_bonus')`
    )
    .get(childId);
  return r.v;
}

/**
 * 写入一笔账本记录（核心）
 * 所有积分变动必须经由此函数，确保余额快照一致
 */
export function writeLedger({
  tenantId, childId, type, amount, reason,
  sourceType = null, sourceId = null, operatorId = null,
  isByProxy = 0, proofImages = [],
}) {
  if (amount === 0) return null;
  const bal = calcBalance(childId);
  const nextAvailable = bal.available + amount;
  const info = db
    .prepare(
      `INSERT INTO point_ledger
       (tenant_id, child_id, type, amount, balance_after, reason,
        source_type, source_id, operator_id, is_by_proxy, proof_images, occurred_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
    )
    .run(
      tenantId, childId, type, amount, nextAvailable, reason,
      sourceType, sourceId, operatorId, isByProxy ? 1 : 0,
      JSON.stringify(proofImages || []), nowLocal()
    );
  checkAchievements(tenantId, childId);
  return info.lastInsertRowid;
}

/** 冲正：生成反向记录，原记录标记作废（PRD 规则 3） */
export function reverseLedger({ tenantId, ledgerId, reason, operatorId }) {
  const origin = db
    .prepare('SELECT * FROM point_ledger WHERE id=? AND tenant_id=?')
    .get(ledgerId, tenantId);
  if (!origin) throw new Error('账本记录不存在');
  if (origin.is_reversed) throw new Error('该记录已被冲正，不能重复操作');

  const id = writeLedger({
    tenantId, childId: origin.child_id, type: 'reversal',
    amount: -origin.amount, reason: `冲正：${reason}`,
    sourceType: 'ledger', sourceId: origin.id, operatorId,
  });
  db.prepare(
    `UPDATE point_ledger SET is_reversed=1, reversed_by=?, reversal_reason=? WHERE id=?`
  ).run(id, reason, ledgerId);
  return id;
}

/* ═════════════ 等级与成就 ═════════════ */

export function getLevelInfo(tenantId, childId) {
  const cumulative = calcCumulative(childId);
  const levels = db
    .prepare('SELECT * FROM level WHERE tenant_id=? ORDER BY level')
    .all(tenantId);
  let cur = levels[0], next = null;
  for (const l of levels) {
    if (cumulative >= l.min_cumulative_points) { cur = l; next = null; }
    else { next = l; break; }
  }
  const span = next ? next.min_cumulative_points - cur.min_cumulative_points : 1;
  const progress = next
    ? Math.min(100, Math.round(((cumulative - cur.min_cumulative_points) / span) * 100))
    : 100;
  return { current: cur, next, cumulative, progress };
}

export function checkAchievements(tenantId, childId) {
  const unlocked = new Set(
    db.prepare('SELECT code FROM achievement WHERE tenant_id=? AND child_id=?')
      .all(tenantId, childId).map((r) => r.code)
  );
  const bal = calcBalance(childId);
  const add = [];

  // 首次兑换
  if (db.prepare(`SELECT COUNT(*) c FROM redemption WHERE child_id=? AND status<>'cancelled'`).get(childId).c > 0) {
    if (!unlocked.has('first_redeem')) add.push('first_redeem');
  }
  // 储蓄 / 利息
  if (db.prepare(`SELECT COUNT(*) c FROM deposit WHERE child_id=? AND type='fixed'`).get(childId).c > 0) {
    if (!unlocked.has('savers')) add.push('savers');
  }
  if (db.prepare(`SELECT COUNT(*) c FROM deposit WHERE child_id=? AND interest_paid>0`).get(childId).c > 0) {
    if (!unlocked.has('interest_back')) add.push('interest_back');
  }
  // 连续打卡
  const streaks = db
    .prepare(`SELECT MAX(best) b FROM streak WHERE child_id=?`)
    .get(childId);
  if (streaks?.b >= 7 && !unlocked.has('streak_7')) add.push('streak_7');
  if (streaks?.b >= 30 && !unlocked.has('streak_30')) add.push('streak_30');
  // 赠送
  if (db.prepare(`SELECT COUNT(*) c FROM point_ledger WHERE child_id=? AND type='gift' AND amount>0`).get(childId).c > 0) {
    if (!unlocked.has('first_gift')) add.push('first_gift');
  }

  const tpl = ACHIEVEMENT_TEMPLATES;
  const notif = [];
  for (const code of add) {
    const t = tpl.find((x) => x.code === code);
    if (!t) continue;
    try {
      db.prepare(
        `INSERT INTO achievement (tenant_id, child_id, code, title, icon, description)
         VALUES (?,?,?,?,?,?)`
      ).run(tenantId, childId, t.code, t.title, t.icon, t.description);
      notif.push(t);
    } catch { /* 唯一约束冲突则跳过 */ }
  }
  return notif;
}

export function pushAchievementNotifs(tenantId, items) {
  for (const t of items) {
    notify(tenantId, {
      targetRole: 'all', title: `🏅 达成成就：${t.title}`, body: t.description, kind: 'achievement',
    });
  }
}

/* ═════════════ 通知 ═════════════ */

export function notify(tenantId, { targetRole = 'all', targetChildId = null, title, body, kind, link }) {
  db.prepare(
    `INSERT INTO notification (tenant_id, target_role, target_child_id, title, body, kind, link, created_at)
     VALUES (?,?,?,?,?,?,?,?)`
  ).run(tenantId, targetRole, targetChildId, title, body || '', kind || 'info', link || '', nowLocal());
}

/* ═════════════ 兑换时段（PRD 5.5.3）═════════════ */

export function isRedeemWindowOpen(tenantId, at = new Date()) {
  const all = db
    .prepare('SELECT * FROM redeem_window WHERE tenant_id=?')
    .all(tenantId);
  // 从未配置时段 = 不限制兑换
  if (all.length === 0) return { open: true, reason: '', nextOpen: null, configured: false };

  // 配置过但全部禁用 = 暂停兑换（而非退化为不限制）
  const windows = all.filter((w) => w.enabled);
  if (windows.length === 0) {
    return { open: false, reason: '家长已暂停兑换，请稍后再试', nextOpen: null, configured: true };
  }

  const dayStr = at.toLocaleDateString('sv-SE');
  const nowMin = at.getHours() * 60 + at.getMinutes();
  const curDow = at.getDay() === 0 ? 7 : at.getDay(); // 1=周一...7=周日
  const prevDow = curDow === 1 ? 7 : curDow - 1;

  const toMin = (t) => {
    const [h, m] = String(t).split(':').map(Number);
    return h * 60 + (m || 0);
  };

  /**
   * 判断某分钟是否落在 [start, end] 内，支持跨天。
   * 例：23:00–01:00 时，22:00 落在前一天，需用 prevDow 判断"昨天是否属于该周"。
   */
  const inRange = (now, start, end) =>
    start <= end ? (now >= start && now <= end) : (now >= start || now <= end);

  const matches = [];
  for (const w of windows) {
    if (w.mode === 'custom') {
      // 纯日期区间模式
      if (w.start_date && w.end_date && dayStr >= w.start_date && dayStr <= w.end_date) matches.push(w);
      continue;
    }
    if (!w.start_time || !w.end_time) continue;

    // 日期区间约束（若配置了）
    if (w.start_date && dayStr < w.start_date) continue;
    if (w.end_date && dayStr > w.end_date) {
      // 跨天且当天已超过 end_date，但时段可能从前一天延续而来
      const cross = toMin(w.start_time) > toMin(w.end_time);
      if (!cross) continue;
    }

    const s = toMin(w.start_time), e = toMin(w.end_time);
    const days = pj(w.weekdays, []);
    const cross = s > e;

    if (w.mode === 'daily') {
      if (inRange(nowMin, s, e)) matches.push(w);
    } else if (w.mode === 'weekly') {
      if (cross) {
        // 跨天时段分两段判断：
        //   当天属于该星期 且 已过起始时间 → 落在时段的前半段（深夜）
        //   前一天属于该星期 且 未过结束时间 → 落在时段的后半段（次日凌晨的延续）
        if (days.includes(curDow) && nowMin >= s) matches.push(w);
        else if (days.includes(prevDow) && nowMin <= e) matches.push(w);
      } else if (days.includes(curDow) && nowMin >= s && nowMin <= e) {
        matches.push(w);
      }
    }
  }
  if (matches.length > 0) return { open: true, reason: '', nextOpen: null };

  // 计算下次开放时间（用于前端倒计时）
  let nextOpen = null;
  let nextTime = null;
  for (let i = 0; i < 8; i++) {
    const d = new Date(at);
    d.setDate(d.getDate() + i);
    const ds = d.toLocaleDateString('sv-SE');
    const dm = d.getHours() * 60 + d.getMinutes();
    const dow = d.getDay() === 0 ? 7 : d.getDay();
    for (const w of windows) {
      if (w.mode === 'custom' || !w.start_time) continue;
      const s = toMin(w.start_time);
      const days = pj(w.weekdays, []);
      const dayOk = w.mode === 'daily' || days.includes(dow);
      if (!dayOk) continue;
      if (w.end_date && ds > w.end_date) continue;
      if (dm < s || i > 0) {
        nextOpen = ds; nextTime = w.start_time;
        break;
      }
    }
    if (nextOpen) break;
  }
  return {
    open: false,
    reason: '当前不在允许兑换的时段内',
    nextOpen,
    nextTime,
  };
}

/* ═════════════ 商城冻结（PRD 5.5.4）═════════════ */

export function getActiveFreeze(tenantId, childId = null) {
  const now = nowLocal();
  const rows = db
    .prepare(
      `SELECT * FROM mall_freeze
       WHERE tenant_id=? AND status='active'
         AND (end_at IS NULL OR end_at > ?)
       ORDER BY start_at DESC`
    )
    .all(tenantId, now);
  for (const f of rows) {
    if (f.scope === 'family') return f;
    if (childId && pj(f.target_child_ids, []).includes(childId)) return f;
  }
  return null;
}

/** 到期冻结自动转为 expired */
export function sweepFreezes(tenantId) {
  const now = nowLocal();
  db.prepare(
    `UPDATE mall_freeze SET status='expired'
     WHERE tenant_id=? AND status='active' AND end_at IS NOT NULL AND end_at <= ?`
  ).run(tenantId, now);
}

export function freezeMall({ tenantId, scope = 'family', targetChildIds = [], source = 'manual', ruleId = null, reason, days = null, operatorId }) {
  const endAt = days ? new Date(Date.now() + days * 86400000).toLocaleString('sv-SE').replace('T', ' ') : null;
  const info = db
    .prepare(
      `INSERT INTO mall_freeze
       (tenant_id, scope, target_child_ids, source, rule_id, reason, start_at, end_at, operator_id, status)
       VALUES (?,?,?,?,?,?,?,?,?,'active')`
    )
    .run(tenantId, scope, JSON.stringify(targetChildIds), source, ruleId, reason || '', nowLocal(), endAt, operatorId);

  notify(tenantId, {
    targetRole: 'all',
    title: '🔒 商城已冻结',
    body: `${reason || '管理员冻结'}${endAt ? `，预计 ${endAt.slice(0, 16)} 解冻` : '，需手动解冻'}。冻结期间仍可继续赚取积分。`,
    kind: 'freeze',
  });
  return info.lastInsertRowid;
}

export function releaseFreeze(tenantId, freezeId, operatorId) {
  db.prepare(
    `UPDATE mall_freeze SET status='released', released_at=? WHERE id=? AND tenant_id=?`
  ).run(nowLocal(), freezeId, tenantId);
  notify(tenantId, { targetRole: 'all', title: '🔓 商城已解冻', body: '现在可以正常兑换奖励了', kind: 'freeze' });
}

/** 兑换前置校验：时段 + 冻结（PRD 规则 9，服务端强制） */
export function checkRedeemAllowed(tenantId, childId) {
  sweepFreezes(tenantId);
  const freeze = getActiveFreeze(tenantId, childId);
  if (freeze) {
    return {
      ok: false,
      code: 'FROZEN',
      message: `商城已冻结：${freeze.reason || '家长暂停了兑换'}${freeze.end_at ? `（${freeze.end_at.slice(0, 16)} 解冻）` : ''}`,
      freeze,
    };
  }
  const w = isRedeemWindowOpen(tenantId);
  if (!w.open) {
    return {
      ok: false, code: 'OUT_OF_WINDOW',
      message: w.nextOpen ? `当前不在兑换时段，将于 ${w.nextOpen.slice(5)} ${nextOpenTimeText(tenantId, w.nextOpen)} 开放` : '当前不在兑换时段内',
      window: w,
    };
  }
  return { ok: true };
}

function nextOpenTimeText(tenantId, dateStr) {
  const w = db
    .prepare(`SELECT start_time FROM redeem_window WHERE tenant_id=? AND enabled=1 AND start_time IS NOT NULL LIMIT 1`)
    .get(tenantId);
  return w?.start_time ? '起' : '';
}

/* ═════════════ 存储与利息（PRD 5.7.3）═════════════ */

/**
 * 存入定期
 * 划转为总量不变操作，不改变总资产
 */
export function placeFixedDeposit({ tenantId, childId, principal, termMonths, rate, autoRenew = 0, goalId = null }) {
  const mature = new Date();
  mature.setMonth(mature.getMonth() + termMonths);

  // 先从可用余额扣除（storage 负向划转）
  writeLedger({
    tenantId, childId, type: 'storage', amount: -principal,
    reason: `存入定期 ${termMonths} 个月（利率 ${rate}%）`,
    sourceType: 'deposit',
  });
  const info = db
    .prepare(
      `INSERT INTO deposit (tenant_id, child_id, type, term_months, principal, rate, auto_renew, goal_id, status, placed_at, mature_at)
       VALUES (?,?,?,?,?,?,?,?,'active',?,?)`
    )
    .run(tenantId, childId, 'fixed', termMonths, principal, rate, autoRenew ? 1 : 0, goalId,
      nowLocal(), mature.toLocaleString('sv-SE').replace('T', ' '));

  if (goalId) {
    db.prepare('UPDATE savings_goal SET saved_points=saved_points+? WHERE id=?').run(principal, goalId);
    maybeCompleteGoal(tenantId, goalId);
  }
  return info.lastInsertRowid;
}

/** 利息计算：principal × rate × term ÷ 12 */
export function calcInterest(principal, rate, termMonths) {
  const raw = principal * (rate / 100) * (termMonths / 12);
  return Math.floor(raw); // 默认向下取整，避免通胀
}

/**
 * 定期到期结算：利息独立写入账本并转入活期（PRD 规则 10）
 *
 * 幂等性保证（防止重复结算导致本金重复扣、利息重复发）：
 *   使用事务 + 条件更新（UPDATE ... WHERE status='active'）。
 *   若返回 changes=0，说明该存款已被其他调用结算过，直接放弃。
 */
export function matureDeposit(tenantId, depositId) {
  const run = db.transaction(() => {
    const dep = db
      .prepare('SELECT * FROM deposit WHERE id=? AND tenant_id=?')
      .get(depositId, tenantId);
    if (!dep || dep.status !== 'active') return null;

    // 原子抢占：只有把 active 成功改成 settling 的调用方才继续执行
    const claimed = db
      .prepare(`UPDATE deposit SET status='settling' WHERE id=? AND status='active'`)
      .run(depositId);
    if (claimed.changes === 0) return null;

    const interest = calcInterest(dep.principal, dep.rate, dep.term_months);

    // 本金回活期
    writeLedger({
      tenantId, childId: dep.child_id, type: 'storage', amount: dep.principal,
      reason: `定期到期，本金退回活期`, sourceType: 'deposit', sourceId: dep.id,
    });
    // 利息独立记账（唯一凭空增加总资产的类型）
    if (interest > 0) {
      writeLedger({
        tenantId, childId: dep.child_id, type: 'interest', amount: interest,
        reason: `定期存款利息（本金 ${dep.principal} × 利率 ${dep.rate}% × ${dep.term_months}个月 ÷ 12）`,
        sourceType: 'deposit', sourceId: dep.id,
      });
      notify(tenantId, {
        targetRole: 'child', targetChildId: dep.child_id,
        title: `📈 利息到账 +${interest} 分`,
        body: `定期存款到期，利息已转入活期余额`, kind: 'achievement',
      });
    }
    db.prepare(`UPDATE deposit SET status='matured', interest=?, interest_paid=1 WHERE id=?`)
      .run(interest, depositId);

    // 自动续存：必须在本金退回之后，且本金已回到活期，不会凭空扣两次
    if (dep.auto_renew) {
      placeFixedDeposit({
        tenantId, childId: dep.child_id, principal: dep.principal,
        termMonths: dep.term_months, rate: dep.rate, autoRenew: 1, goalId: dep.goal_id,
      });
    }
    const achieved = checkAchievements(tenantId, dep.child_id);
    if (achieved.length) pushAchievementNotifs(tenantId, achieved);
    return { interest, achieved };
  });

  try {
    return run();
  } catch (e) {
    // 事务失败时回滚状态，避免存款卡在 settling
    try { db.prepare(`UPDATE deposit SET status='active' WHERE id=? AND status='settling'`).run(depositId); } catch { /* ignore */ }
    throw e;
  }
}

/** 提前支取：利息作废，本金全额退回活期 */
export function withdrawDeposit(tenantId, depositId) {
  const dep = db.prepare('SELECT * FROM deposit WHERE id=? AND tenant_id=?').get(depositId, tenantId);
  if (!dep || dep.status !== 'active') throw new Error('存款不存在或已结束');

  writeLedger({
    tenantId, childId: dep.child_id, type: 'storage', amount: dep.principal,
    reason: `提前支取定期，本金退回活期（利息作废）`, sourceType: 'deposit', sourceId: dep.id,
  });
  db.prepare(`UPDATE deposit SET status='withdrawn', withdrawn_at=? WHERE id=?`).run(nowLocal(), depositId);
  if (dep.goal_id) {
    db.prepare('UPDATE savings_goal SET saved_points=MAX(0, saved_points-?) WHERE id=?').run(dep.principal, dep.goal_id);
  }
  return dep;
}

export function maybeCompleteGoal(tenantId, goalId) {
  const g = db.prepare('SELECT * FROM savings_goal WHERE id=? AND tenant_id=?').get(goalId, tenantId);
  if (g && g.status === 'active' && g.saved_points >= g.target_points) {
    db.prepare(`UPDATE savings_goal SET status='achieved' WHERE id=?`).run(goalId);
    notify(tenantId, {
      targetRole: 'all', targetChildId: g.child_id,
      title: `🎯 储蓄目标达成：${g.title}`, body: `已存满 ${g.target_points} 分，请家长确认兑现方式`, kind: 'achievement',
    });
    return true;
  }
  return false;
}

/** 定时任务：扫描到期定期并结算 */
export function sweepDeposits() {
  const now = nowLocal();
  const due = db
    .prepare(`SELECT DISTINCT tenant_id FROM deposit WHERE status='active' AND mature_at IS NOT NULL AND mature_at <= ?`)
    .all(now);
  let n = 0;
  for (const { tenant_id } of due) {
    const items = db
      .prepare(`SELECT id FROM deposit WHERE tenant_id=? AND status='active' AND mature_at IS NOT NULL AND mature_at <= ?`)
      .all(tenant_id, now);
    for (const it of items) { matureDeposit(tenant_id, it.id); n++; }
  }
  return n;
}

/* ═════════════ 连续打卡 ═════════════ */

export function updateStreak(tenantId, childId, taskId, dateStr) {
  const s = db
    .prepare('SELECT * FROM streak WHERE tenant_id=? AND child_id=? AND task_id=?')
    .get(tenantId, childId, taskId);
  const today = todayStr();
  if (!s) {
    db.prepare(`INSERT INTO streak (tenant_id, child_id, task_id, current, best, last_date) VALUES (?,?,?,1,1,?)`)
      .run(tenantId, childId, taskId, today);
    return 1;
  }
  if (s.last_date === today) return s.current;

  const yesterday = dayOffset(today, -1);
  const cur = s.last_date === yesterday ? s.current + 1 : 1;
  db.prepare('UPDATE streak SET current=?, best=MAX(best,?), last_date=? WHERE id=?')
    .run(cur, cur, today, s.id);
  return cur;
}

/* ═════════════ 审计 ═════════════ */

export function audit(tenantId, actorId, action, target, detail) {
  db.prepare(
    `INSERT INTO audit_log (tenant_id, actor_id, action, target, detail, created_at) VALUES (?,?,?,?,?,?)`
  ).run(tenantId, actorId, action, target, detail ? JSON.stringify(detail) : null, nowLocal());
}