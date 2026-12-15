/**
 * 商城（时段/冻结/核销）、存储计息、排行榜、成长体系、AI、大屏
 */
import { Router } from 'express';
import { db } from '../db.js';
import {
  nowLocal, todayStr, genCode, pj, calcBalance, writeLedger,
  getLevelInfo, notify, audit, checkAchievements, pushAchievementNotifs,
  checkRedeemAllowed, sweepFreezes, freezeMall, releaseFreeze,
  placeFixedDeposit, withdrawDeposit, matureDeposit, sweepDeposits,
  weekRange, monthRange,
} from '../core.js';

export const r = Router();

/* ═══════════ 商城：奖励 ═══════════ */

r.get('/tenants/:id/rewards', (req, res) => {
  sweepFreezes(req.params.id);
  const rows = db
    .prepare(`SELECT * FROM reward WHERE tenant_id=? ORDER BY status, points`)
    .all(req.params.id);
  res.json(rows.map((x) => ({
    ...x,
    redeem_window: pj(x.redeem_window, null),
    redeemed_count: db.prepare(`SELECT COUNT(*) c FROM redemption WHERE reward_id=? AND status<>'cancelled'`).get(x.id).c,
  })));
});

r.post('/tenants/:id/rewards', (req, res) => {
  const b = req.body || {};
  if (!b.title || b.points == null) return res.status(400).json({ error: '缺少名称或积分' });
  const info = db.prepare(
    `INSERT INTO reward (tenant_id, type, title, description, image, points, origin_points,
       stock, per_person_limit, validity_days, condition, status)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
  ).run(req.params.id, b.type || 'physical', b.title, b.description || '',
    b.image || '🎁', b.points, b.points, b.stock ?? null,
    b.perPersonLimit ?? null, b.validityDays ?? null, b.condition || '', b.status || 'online');
  audit(req.params.id, b.operatorId, 'reward.create', 'reward:' + info.lastInsertRowid, { title: b.title, points: b.points });
  res.json(db.prepare('SELECT * FROM reward WHERE id=?').get(info.lastInsertRowid));
});

/**
 * 编辑已上架奖励（PRD 5.5.5）
 * 关键：已生成订单按下单快照 points_snapshot 执行，改价不追溯
 * 调高积分需二次确认（confirm 字段），并通知正在攒该奖励的孩子
 */
r.patch('/rewards/:id', (req, res) => {
  const b = req.body || {};
  const origin = db.prepare('SELECT * FROM reward WHERE id=?').get(req.params.id);
  if (!origin) return res.status(404).json({ error: '奖励不存在' });

  // 调价校验
  if (b.points != null && Number(b.points) !== origin.points) {
    const rising = Number(b.points) > origin.points;
    if (rising && !b.confirm) {
      return res.status(400).json({
        error: 'NEED_CONFIRM',
        message: `积分从 ${origin.points} 上调至 ${b.points}，会影响孩子已有的攒分预期。请二次确认。`,
      });
    }
    // 找出正在攒这个奖励的孩子（余额已接近原价）
    const saving = db.prepare(
      `SELECT s.*, m.name, m.avatar FROM savings_goal s JOIN member m ON m.id=s.child_id
       WHERE s.tenant_id=? AND s.status='active' AND s.target_points=?
       LIMIT 3`
    ).all(origin.tenant_id, origin.points);

    const map = {
      title: 'title', description: 'description', image: 'image', points: 'points',
      stock: 'stock', per_person_limit: 'perPersonLimit', validity_days: 'validityDays',
      condition: 'condition', status: 'status', type: 'type',
      discount_points: 'discountPoints', discount_until: 'discountUntil',
    };
    const sets = [], vals = [];
    for (const [k, v] of Object.entries(b)) {
      const col = map[k]; if (col) { sets.push(`${col}=?`); vals.push(v); }
    }
    if (sets.length) {
      vals.push(req.params.id);
      db.prepare(`UPDATE reward SET ${sets.join(',')} WHERE id=?`).run(...vals);
    }
    audit(origin.tenant_id, b.operatorId, 'reward.update', 'reward:' + req.params.id, {
      old_points: origin.points, new_points: Number(b.points),
    });
    // 调价需通知
    if (rising) {
      notify(origin.tenant_id, {
        targetRole: 'all',
        title: `🏷️ 「${origin.title}」积分调整为 ${b.points} 分`,
        body: `原为 ${origin.points} 分，请留意攒分进度。`, kind: 'reward',
      });
      for (const s of saving) {
        notify(origin.tenant_id, {
          targetRole: 'child', targetChildId: s.child_id,
          title: `你正在攒的「${origin.title}」价格有变化`,
          body: `从 ${origin.points} 分调整为 ${b.points} 分`, kind: 'reward',
        });
      }
    }
    // 已存在订单记录价格已变（但不追溯），返回提示
    const affected = db.prepare(
      `SELECT COUNT(*) c FROM redemption WHERE reward_id=? AND points_snapshot != ?`
    ).get(req.params.id, Number(b.points)).c;
    return res.json({
      ...db.prepare('SELECT * FROM reward WHERE id=?').get(req.params.id),
      priceChanged: true,
      affectedOrders: affected,
      note: affected > 0 ? `已有 ${affected} 笔兑换订单仍按原价格 ${origin.points} 分执行（不追溯）` : '',
    });
  }

  const map = {
    title: 'title', description: 'description', image: 'image', points: 'points',
    stock: 'stock', per_person_limit: 'perPersonLimit', validity_days: 'validityDays',
    condition: 'condition', status: 'status', type: 'type',
    discount_points: 'discountPoints', discount_until: 'discountUntil',
  };
  const sets = [], vals = [];
  for (const [k, v] of Object.entries(b)) {
    const col = map[k]; if (col) { sets.push(`${col}=?`); vals.push(v); }
  }
  if (!sets.length) return res.status(400).json({ error: '无可更新字段' });
  vals.push(req.params.id);
  db.prepare(`UPDATE reward SET ${sets.join(',')} WHERE id=?`).run(...vals);
  res.json(db.prepare('SELECT * FROM reward WHERE id=?').get(req.params.id));
});

r.delete('/rewards/:id', (req, res) => {
  db.prepare(`UPDATE reward SET status='offline' WHERE id=?`).run(req.params.id);
  res.json({ ok: true });
});

/* ═══════════ 商城：兑换 ═══════════ */

r.post('/rewards/:id/redeem', (req, res) => {
  const { childId, operatorId, isByProxy = 0 } = req.body || {};
  const reward = db.prepare('SELECT * FROM reward WHERE id=?').get(req.params.id);
  if (!reward) return res.status(404).json({ error: '奖励不存在' });
  if (reward.status !== 'online') return res.status(400).json({ error: '奖励已下架' });
  if (!childId) return res.status(400).json({ error: '缺少孩子' });
  const child = db.prepare('SELECT * FROM member WHERE id=? AND role=\'child\'').get(childId);
  if (!child) return res.status(404).json({ error: '孩子不存在' });
  if (child.tenant_id !== reward.tenant_id) {
    return res.status(403).json({ error: '无权兑换其他家庭的奖励' });
  }

  // 双重校验：冻结优先，其次时段（服务端强制，不可绕过）
  const gate = checkRedeemAllowed(reward.tenant_id, childId);
  if (!gate.ok) {
    return res.status(400).json({ error: gate.code, message: gate.message });
  }

  // 库存
  if (reward.stock != null) {
    const used = db.prepare(`SELECT COUNT(*) c FROM redemption WHERE reward_id=? AND status<>'cancelled'`).get(reward.id).c;
    if (used >= reward.stock) return res.status(400).json({ error: '该奖励已兑完' });
  }
  // 限兑
  if (reward.per_person_limit) {
    const mine = db.prepare(`SELECT COUNT(*) c FROM redemption WHERE reward_id=? AND child_id=? AND status<>'cancelled'`).get(reward.id, childId).c;
    if (mine >= reward.per_person_limit) return res.status(400).json({ error: `每人最多兑换 ${reward.per_person_limit} 次` });
  }

  const price = reward.discount_points && reward.discount_until && reward.discount_until > nowLocal()
    ? reward.discount_points : reward.points;

  // 允许透支至负分
  const ledgerId = writeLedger({
    tenantId: reward.tenant_id, childId, type: 'redeem', amount: -price,
    reason: `兑换奖励：${reward.title}`, sourceType: 'reward', sourceId: reward.id,
    operatorId, isByProxy,
  });

  const code = reward.type === 'privilege' ? genCode(8) : null;
  const status = reward.type === 'instant' ? 'fulfilled' : 'pending_fulfill';
  const info = db.prepare(
    `INSERT INTO redemption (tenant_id, reward_id, child_id, points_snapshot, ledger_id, status, credential_code, operator_id, is_by_proxy, fulfilled_at, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`
  ).run(reward.tenant_id, reward.id, childId, price, ledgerId, status, code,
    operatorId || null, isByProxy ? 1 : 0, reward.type === 'instant' ? nowLocal() : null, nowLocal());

  notify(reward.tenant_id, {
    targetRole: 'all',
    title: `🎁 ${child.name} 兑换了「${reward.title}」`,
    body: `消耗 ${price} 分${reward.type === 'privilege' ? `，凭证码 ${code}` : ''}`,
    kind: 'redeem',
  });
  const achieved = checkAchievements(reward.tenant_id, childId);
  if (achieved.length) pushAchievementNotifs(reward.tenant_id, achieved);
  res.json({ ok: true, id: info.lastInsertRowid, code, points: price });
});

/* ═══════════ 商城：核销 ═══════════ */

r.get('/tenants/:id/redemptions', (req, res) => {
  const { status } = req.query;
  let sql = `SELECT rd.*, rw.title, rw.type, rw.image, rw.validity_days, m.name child_name, m.avatar
             FROM redemption rd JOIN reward rw ON rw.id=rd.reward_id
             JOIN member m ON m.id=rd.child_id WHERE rd.tenant_id=?`;
  const vals = [req.params.id];
  if (status) { sql += ' AND rd.status=?'; vals.push(status); }
  sql += ' ORDER BY rd.created_at DESC';
  res.json(db.prepare(sql).all(...vals));
});

/** 实物型：家长点「已交付」核销 */
r.post('/redemptions/:id/fulfill', (req, res) => {
  const rd = db.prepare('SELECT * FROM redemption WHERE id=?').get(req.params.id);
  if (!rd) return res.status(404).json({ error: '订单不存在' });
  const nextStatus = req.body?.markUsed ? 'used' : 'fulfilled';
  db.prepare(
    `UPDATE redemption SET status=?, fulfilled_by=?, fulfilled_at=COALESCE(fulfilled_at,?), used_at=? WHERE id=?`
  ).run(nextStatus, req.body?.operatorId || null, nowLocal(),
    nextStatus === 'used' ? nowLocal() : null, req.params.id);
  const reward = db.prepare('SELECT title FROM reward WHERE id=?').get(rd.reward_id);
  notify(rd.tenant_id, {
    targetRole: 'child', targetChildId: rd.child_id,
    title: `📦 「${reward.title}」已${nextStatus === 'used' ? '使用' : '交付'}`,
    body: nextStatus === 'used' ? '记得兑现承诺哦' : '奖励已发放，恭喜！', kind: 'redeem',
  });
  res.json({ ok: true });
});

/* ═══════════ 兑换时段 ═══════════ */

r.get('/tenants/:id/redeem-windows', (req, res) => {
  res.json(db.prepare('SELECT * FROM redeem_window WHERE tenant_id=? ORDER BY id').all(req.params.id)
    .map((w) => ({ ...w, weekdays: pj(w.weekdays, []) })));
});

r.post('/tenants/:id/redeem-windows', (req, res) => {
  const b = req.body || {};
  // 重叠校验
  const exists = db.prepare(
    `SELECT id FROM redeem_window WHERE tenant_id=? AND enabled=1 AND mode=? AND COALESCE(start_time,'')=COALESCE(?,'')`)
    .get(req.params.id, b.mode || 'daily', b.startTime || '');
  if (exists && b.mode !== 'custom') return res.status(400).json({ error: '相同时段已存在，请勿重复添加' });
  const info = db.prepare(
    `INSERT INTO redeem_window (tenant_id, name, mode, weekdays, start_time, end_time, start_date, end_date, enabled)
     VALUES (?,?,?,?,?,?,?,?,?)`
  ).run(req.params.id, b.name || '', b.mode || 'daily', JSON.stringify(b.weekdays || []),
    b.startTime || null, b.endTime || null, b.startDate || null, b.endDate || null,
    b.enabled === false ? 0 : 1);
  res.json(db.prepare('SELECT * FROM redeem_window WHERE id=?').get(info.lastInsertRowid));
});

r.patch('/redeem-windows/:id', (req, res) => {
  const b = req.body || {};
  const map = { name: 'name', mode: 'mode', start_time: 'startTime', end_time: 'endTime',
    start_date: 'startDate', end_date: 'endDate', enabled: 'enabled' };
  const sets = [], vals = [];
  for (const [k, v] of Object.entries(b)) { const col = map[k]; if (col) { sets.push(`${col}=?`); vals.push(v); } }
  if (b.weekdays) { sets.push('weekdays=?'); vals.push(JSON.stringify(b.weekdays)); }
  if (!sets.length) return res.status(400).json({ error: '无可更新字段' });
  vals.push(req.params.id);
  db.prepare(`UPDATE redeem_window SET ${sets.join(',')} WHERE id=?`).run(...vals);
  res.json(db.prepare('SELECT * FROM redeem_window WHERE id=?').get(req.params.id));
});

r.delete('/redeem-windows/:id', (req, res) => {
  db.prepare('DELETE FROM redeem_window WHERE id=?').run(req.params.id);
  res.json({ ok: true });
});

/** 当前兑换状态：时段 + 冻结 */
r.get('/tenants/:id/redeem-status', (req, res) => {
  const { childId } = req.query;
  sweepFreezes(req.params.id);
  const gate = checkRedeemAllowed(req.params.id, childId ? Number(childId) : null);
  res.json(gate);
});

/* ═══════════ 商城冻结 ═══════════ */

r.get('/tenants/:id/freezes', (req, res) => {
  sweepFreezes(req.params.id);
  res.json(db.prepare('SELECT * FROM mall_freeze WHERE tenant_id=? ORDER BY start_at DESC LIMIT 50').all(req.params.id)
    .map((f) => ({ ...f, target_child_ids: pj(f.target_child_ids, []) })));
});

r.post('/tenants/:id/freezes', (req, res) => {
  const b = req.body || {};
  const id = freezeMall({
    tenantId: req.params.id,
    scope: b.scope || 'family',
    targetChildIds: b.targetChildIds || [],
    source: 'manual',
    reason: b.reason || '家长手动冻结',
    days: b.days || null,
    operatorId: b.operatorId,
  });
  audit(req.params.id, b.operatorId, 'mall.freeze', 'freeze:' + id, { reason: b.reason, days: b.days });
  res.json({ ok: true, id });
});

r.post('/freezes/:id/release', (req, res) => {
  const f = db.prepare('SELECT * FROM mall_freeze WHERE id=?').get(req.params.id);
  if (!f) return res.status(404).json({ error: '记录不存在' });
  releaseFreeze(f.tenant_id, req.params.id, req.body?.operatorId);
  res.json({ ok: true });
});

/* ═══════════ 存储：活期/定期 ═══════════ */

/** 利率档位配置存在 tenant.settings */
r.get('/tenants/:id/deposit-rates', (req, res) => {
  const t = db.prepare('SELECT settings FROM tenant WHERE id=?').get(req.params.id);
  const s = pj(t?.settings, {});
  res.json(s.depositRates || [
    { months: 0, rate: 0, label: '活期' },
    { months: 1, rate: 2, label: '1 个月' },
    { months: 3, rate: 6, label: '3 个月' },
    { months: 6, rate: 14, label: '6 个月' },
    { months: 12, rate: 30, label: '12 个月' },
  ]);
});

r.put('/tenants/:id/deposit-rates', (req, res) => {
  const { rates } = req.body || {};
  if (!Array.isArray(rates)) return res.status(400).json({ error: 'rates 需为数组' });
  // 利率上限保护，防止积分通胀（PRD 5.7.3.2）
  for (const r0 of rates) {
    if (Number(r0.rate) > 100) return res.status(400).json({ error: '利率上限为 100%，防止积分通胀' });
  }
  const t = db.prepare('SELECT settings FROM tenant WHERE id=?').get(req.params.id);
  const s = pj(t?.settings, {});
  s.depositRates = rates;
  db.prepare('UPDATE tenant SET settings=? WHERE id=?').run(JSON.stringify(s), req.params.id);
  res.json({ ok: true, rates });
});

r.get('/children/:id/deposits', (req, res) => {
  const rows = db.prepare(
    `SELECT * FROM deposit WHERE child_id=? ORDER BY status='active' DESC, placed_at DESC`
  ).all(req.params.id);
  const goals = db.prepare(
    `SELECT * FROM savings_goal WHERE child_id=? ORDER BY status='active' DESC, created_at DESC`
  ).all(req.params.id);
  res.json({ deposits: rows, goals, balance: calcBalance(req.params.id) });
});

r.post('/children/:id/deposits', (req, res) => {
  const { principal, termMonths, rate, autoRenew, goalId } = req.body || {};
  if (!principal || principal <= 0) return res.status(400).json({ error: '请输入正确的金额' });
  const bal = calcBalance(req.params.id);
  if (principal > bal.available) {
    return res.status(400).json({ error: `活期余额不足，当前可用 ${bal.available} 分（不能透支存储）` });
  }
  placeFixedDeposit({
    tenantId: db.prepare('SELECT tenant_id FROM member WHERE id=?').get(req.params.id).tenant_id,
    childId: req.params.id, principal: Number(principal),
    termMonths: Number(termMonths || 3), rate: Number(rate || 0),
    autoRenew: autoRenew ? 1 : 0, goalId: goalId || null,
  });
  res.json({ ok: true, balance: calcBalance(req.params.id) });
});

/** 提前支取：利息作废 */
r.post('/deposits/:id/withdraw', (req, res) => {
  const dep = withdrawDeposit(db.prepare('SELECT tenant_id FROM deposit WHERE id=?').get(req.params.id).tenant_id, req.params.id);
  res.json({ ok: true, principal: dep.principal, balance: calcBalance(dep.child_id) });
});

/** 手动结算到期定期（用于测试与管理员手动触发） */
r.post('/deposits/:id/mature', (req, res) => {
  const dep = db.prepare('SELECT tenant_id FROM deposit WHERE id=?').get(req.params.id);
  if (!dep) return res.status(404).json({ error: '存款不存在' });
  res.json(matureDeposit(dep.tenant_id, req.params.id) || { ok: false });
});

r.post('/tenants/:id/deposits/sweep', (req, res) => {
  res.json({ settled: sweepDeposits() });
});

/* ═══════════ 储蓄目标 ═══════════ */

r.post('/children/:id/goals', (req, res) => {
  const { title, targetPoints, termMonths, image } = req.body || {};
  if (!title || !targetPoints) return res.status(400).json({ error: '缺少名称或目标积分' });
  const tenantId = db.prepare('SELECT tenant_id FROM member WHERE id=?').get(req.params.id).tenant_id;
  const info = db.prepare(
    `INSERT INTO savings_goal (tenant_id, child_id, title, image, target_points, term_months) VALUES (?,?,?,?,?,?)`
  ).run(tenantId, req.params.id, title, image || '🎯', targetPoints, termMonths || 3);
  res.json(db.prepare('SELECT * FROM savings_goal WHERE id=?').get(info.lastInsertRowid));
});

r.patch('/goals/:id', (req, res) => {
  const b = req.body || {};
  const map = { title: 'title', target_points: 'targetPoints', image: 'image', status: 'status', term_months: 'termMonths' };
  const sets = [], vals = [];
  for (const [k, v] of Object.entries(b)) { const col = map[k]; if (col) { sets.push(`${col}=?`); vals.push(v); } }
  if (!sets.length) return res.status(400).json({ error: '无可更新字段' });
  vals.push(req.params.id);
  db.prepare(`UPDATE savings_goal SET ${sets.join(',')} WHERE id=?`).run(...vals);
  res.json(db.prepare('SELECT * FROM savings_goal WHERE id=?').get(req.params.id));
});

/* ═══════════ 排行榜 ═══════════ */

function rankBy(rows, valFn) {
  return rows
    .map((x) => ({ ...x, value: valFn(x) }))
    .sort((a, b) => b.value - a.value);
}

r.get('/tenants/:id/leaderboard', (req, res) => {
  const { period = 'total', taskId, category, groupName } = req.query;
  const tenantId = req.params.id;
  let kids = db.prepare(`SELECT * FROM member WHERE tenant_id=? AND role='child' AND is_active=1`).all(tenantId);
  if (groupName) kids = kids.filter((k) => k.group_name === groupName);

  let list = [];
  if (period === 'total') {
    list = rankBy(kids, (k) => calcBalance(k.id).available);
  } else if (period === 'week' || period === 'month') {
    const { start, end } = period === 'week' ? weekRange(0) : monthRange(0);
    list = rankBy(kids, (k) => db.prepare(
      `SELECT COALESCE(SUM(amount),0) v FROM point_ledger
       WHERE child_id=? AND occurred_at BETWEEN ? AND ?`
    ).get(k.id, start, end).v);
  } else if (period === 'task' && taskId) {
    const t = db.prepare('SELECT title FROM task WHERE id=?').get(taskId);
    list = rankBy(kids, (k) => db.prepare(
      `SELECT COUNT(*) c FROM task_submission WHERE task_id=? AND child_id=? AND review_status='approved'`
    ).get(taskId, k.id).c).map((x) => ({ ...x, taskTitle: t?.title }));
  } else if (period === 'category' && category) {
    const { start, end } = weekRange(0);
    list = rankBy(kids, (k) => db.prepare(
      `SELECT COALESCE(SUM(t.points),0) v FROM task_submission s JOIN task t ON t.id=s.task_id
       WHERE s.child_id=? AND s.review_status='approved' AND t.category=? AND s.task_date BETWEEN ? AND ?`
    ).get(k.id, category, start, end).v);
  }

  // 上周排名（用于涨跌箭头）
  const prevWeek = weekRange(-1);
  const prevRank = rankBy(kids, (k) => db.prepare(
    `SELECT COALESCE(SUM(amount),0) v FROM point_ledger
     WHERE child_id=? AND occurred_at BETWEEN ? AND ?`
  ).get(k.id, prevWeek.start, prevWeek.end).v);

  res.json({
    period, category, taskId,
    list: list.map((k, i) => {
      const prevIdx = prevRank.findIndex((p) => p.id === k.id);
      const b = calcBalance(k.id);
      const stats = db.prepare(
        `SELECT COUNT(*) total,
                SUM(CASE WHEN review_status='approved' THEN 1 ELSE 0 END) approved
         FROM task_submission WHERE child_id=? AND task_date BETWEEN ? AND ?`
      ).get(k.id, prevWeek.start, todayStr());
      return {
        ...k,
        rank: i + 1,
        value: k.value,
        balance: b,
        trend: prevIdx === -1 ? 0 : prevIdx - i,
        completionRate: stats.total > 0 ? Math.round((stats.approved / stats.total) * 100) : 0,
        tasksDone: stats.approved || 0,
      };
    }),
  });
});

/* ═══════════ 成长体系 ═══════════ */

r.get('/tenants/:id/growth/:childId', (req, res) => {
  const { childId } = req.params;
  const level = getLevelInfo(req.params.id, Number(childId));
  const achievements = db.prepare(
    'SELECT * FROM achievement WHERE tenant_id=? AND child_id=? ORDER BY unlocked_at DESC'
  ).all(req.params.id, childId);
  const streaks = db.prepare(
    `SELECT s.*, t.title, t.icon FROM streak s JOIN task t ON t.id=s.task_id
     WHERE s.child_id=? AND s.current > 0 ORDER BY s.current DESC`
  ).all(childId);

  // 近 30 天趋势
  const from = new Date(Date.now() - 29 * 86400000).toLocaleDateString('sv-SE');
  const trend = db.prepare(
    `SELECT substr(occurred_at,1,10) d,
            COALESCE(SUM(CASE WHEN amount>0 THEN amount ELSE 0 END),0) earned,
            COALESCE(SUM(CASE WHEN amount<0 THEN -amount ELSE 0 END),0) spent
     FROM point_ledger WHERE child_id=? AND occurred_at >= ?
     GROUP BY d ORDER BY d`
  ).all(childId, from);

  // 构成占比
  const composition = db.prepare(
    `SELECT type, COALESCE(SUM(amount),0) v FROM point_ledger
     WHERE child_id=? AND occurred_at>=? GROUP BY type`
  ).all(childId, from);

  res.json({ level, achievements, streaks, trend, composition, balance: calcBalance(childId) });
});

/* ═══════════ 通知 ═══════════ */

r.get('/tenants/:id/notifications', (req, res) => {
  const { role, childId, limit = 50 } = req.query;
  let sql = 'SELECT * FROM notification WHERE tenant_id=?';
  const vals = [req.params.id];
  if (role) { sql += ' AND target_role IN (?,?)'; vals.push(role, 'all'); }
  if (childId) { sql += ' AND (target_child_id=? OR target_child_id IS NULL)'; vals.push(childId); }
  sql += ' ORDER BY created_at DESC LIMIT ?';
  vals.push(Number(limit));
  res.json(db.prepare(sql).all(...vals));
});

r.post('/notifications/read', (req, res) => {
  const { tenantId, ids } = req.body || {};
  if (!Array.isArray(ids) || !ids.length) return res.json({ ok: true });
  const stmt = db.prepare('UPDATE notification SET read_at=? WHERE id=? AND tenant_id=?');
  for (const id of ids) stmt.run(nowLocal(), id, tenantId);
  res.json({ ok: true });
});

/* ═══════════ 大屏：免登录只读 ═══════════ */

r.post('/screen/pair', (req, res) => {
  const { code, tenantId } = req.body || {};
  if (tenantId) {
    const t = db.prepare('SELECT * FROM tenant WHERE id=?').get(tenantId);
    const nc = genCode(6);
    const exp = new Date(Date.now() + 86400000).toLocaleString('sv-SE').replace('T', ' ');
    db.prepare('UPDATE tenant SET screen_code=?, screen_code_expire_at=? WHERE id=?').run(nc, exp, t.id);
    return res.json({ code: nc, expireAt: exp, tenantId: t.id });
  }
  const t = db.prepare('SELECT * FROM tenant WHERE screen_code=?').get(String(code || '').toUpperCase());
  if (!t) return res.status(404).json({ error: '配对码无效' });
  if (t.screen_code_expire_at && t.screen_code_expire_at < nowLocal()) {
    return res.status(400).json({ error: '配对码已过期，请在家长端重新获取' });
  }
  res.json({ ok: true, tenantId: t.id, name: t.name });
});

r.get('/screen/:tenantId', (req, res) => {
  const tenantId = Number(req.params.tenantId);
  sweepFreezes(tenantId);
  const tenant = db.prepare('SELECT * FROM tenant WHERE id=?').get(tenantId);
  if (!tenant) return res.status(404).json({ error: '家庭不存在' });

  const kids = db.prepare(`SELECT * FROM member WHERE tenant_id=? AND role='child' AND is_active=1`).all(tenantId);
  const prevWeek = weekRange(-1);
  const board = rankBy(kids, (k) => db.prepare(
    `SELECT COALESCE(SUM(amount),0) v FROM point_ledger
     WHERE child_id=? AND occurred_at BETWEEN ? AND ?`
  ).get(k.id, prevWeek.start, todayStr()).v).map((k, i) => {
    const b = calcBalance(k.id);
    const todayEarn = db.prepare(
      `SELECT COALESCE(SUM(amount),0) v FROM point_ledger
       WHERE child_id=? AND substr(occurred_at,1,10)=? AND amount>0`
    ).get(k.id, todayStr()).v;
    return {
      id: k.id, name: k.name, avatar: k.avatar,
      balance: b.available, fixed: b.fixed, total: b.total,
      weekValue: k.value, rank: i + 1, todayEarn,
      level: getLevelInfo(tenantId, k.id).current,
      streaks: db.prepare(`SELECT current, t.title FROM streak s JOIN task t ON t.id=s.task_id WHERE s.child_id=? AND s.current>=2`).all(k.id),
    };
  });

  const today = todayStr();
  const pendingReviews = db.prepare(
    `SELECT COUNT(*) c FROM task_submission WHERE tenant_id=? AND review_status='pending'`
  ).get(tenantId).c;
  const pendingFulfill = db.prepare(
    `SELECT COUNT(*) c FROM redemption WHERE tenant_id=? AND status='pending_fulfill'`
  ).get(tenantId).c;

  // 今日之星：当日净增分最高
  const star = [...kids].map((k) => ({
    kid: k,
    v: db.prepare(
      `SELECT COALESCE(SUM(amount),0) v FROM point_ledger
       WHERE child_id=? AND substr(occurred_at,1,10)=?`
    ).get(k.id, today).v,
  })).sort((a, b) => b.v - a.v)[0];

  // 今日待办
  const todayTasks = db.prepare(
    `SELECT t.id, t.title, t.icon, t.points,
            (SELECT COUNT(*) FROM task_submission s WHERE s.task_id=t.id AND s.task_date=? AND s.child_id=?) done
     FROM task t
     WHERE t.tenant_id=? AND t.status='active' AND t.type='daily' AND (SELECT 1 FROM member WHERE id=? LIMIT 1)
     ORDER BY t.category`
  ).all(today, kids[0]?.id || 0, tenantId, kids[0]?.id || 0)
    .filter((t) => !t.done);

  // 即将到期存款
  const maturing = db.prepare(
    `SELECT d.*, m.name, m.avatar FROM deposit d JOIN member m ON m.id=d.child_id
     WHERE d.tenant_id=? AND d.status='active' AND d.type='fixed' AND d.mature_at IS NOT NULL
     ORDER BY d.mature_at LIMIT 5`
  ).all(tenantId);

  const recentAchievements = db.prepare(
    `SELECT a.*, m.name, m.avatar FROM achievement a JOIN member m ON m.id=a.child_id
     WHERE a.tenant_id=? ORDER BY a.unlocked_at DESC LIMIT 5`
  ).all(tenantId);

  const messages = db.prepare(
    `SELECT sm.*, m.name FROM screen_message sm LEFT JOIN member m ON m.id=sm.operator_id
     WHERE sm.tenant_id=? AND sm.active=1 ORDER BY sm.created_at DESC LIMIT 5`
  ).all(tenantId);

  const freeze = db.prepare(
    `SELECT * FROM mall_freeze WHERE tenant_id=? AND status='active' AND (end_at IS NULL OR end_at > ?) ORDER BY start_at DESC LIMIT 1`
  ).get(tenantId, nowLocal());

  res.json({
    tenant: { name: tenant.name, unitName: tenant.unit_name },
    board,
    todayStar: star && star.v > 0 ? { name: star.kid.name, avatar: star.kid.avatar, value: star.v } : null,
    pending: { reviews: pendingReviews, fulfillments: pendingFulfill },
    todayTasks: todayTasks.slice(0, 8),
    maturing, recentAchievements, messages,
    freeze: freeze ? { reason: freeze.reason, endAt: freeze.end_at, scope: freeze.scope } : null,
    serverTime: nowLocal(),
  });
});

r.post('/tenants/:id/messages', (req, res) => {
  const { content, operatorId } = req.body || {};
  if (!content) return res.status(400).json({ error: '内容为空' });
  const info = db.prepare('INSERT INTO screen_message (tenant_id, content, operator_id) VALUES (?,?,?)')
    .run(req.params.id, content, operatorId || null);
  res.json({ ok: true, id: info.lastInsertRowid });
});

r.delete('/tenants/:id/messages/:mid', (req, res) => {
  db.prepare('UPDATE screen_message SET active=0 WHERE id=? AND tenant_id=?').run(req.params.mid, req.params.id);
  res.json({ ok: true });
});

export default r;