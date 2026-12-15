/**
 * 家庭与成员 / 任务 / 提交审核 / 账本 / 惩罚 / 申诉 路由
 */
import { Router } from 'express';
import { db, initTenantLevels } from '../db.js';
import {
  nowLocal, todayStr, genCode, pj, weekRange,
  calcBalance, calcCumulative, writeLedger, reverseLedger,
  getLevelInfo, checkAchievements, pushAchievementNotifs,
  notify, audit, updateStreak,
} from '../core.js';

export const r = Router();

/* ═══════════ 家庭 ═══════════ */

r.post('/tenants', (req, res) => {
  const { name = '我们家', unitName = '分' } = req.body || {};
  const invite = genCode(6);
  const screen = genCode(6);
  const info = db
    .prepare('INSERT INTO tenant (name, invite_code, screen_code, screen_code_expire_at, unit_name) VALUES (?,?,?,?,?)')
    .run(name, invite, screen, new Date(Date.now() + 86400000).toLocaleString('sv-SE').replace('T', ' '), unitName);
  initTenantLevels(info.lastInsertRowid);
  res.json(db.prepare('SELECT * FROM tenant WHERE id=?').get(info.lastInsertRowid));
});

r.get('/tenants/:id', (req, res) => {
  res.json(db.prepare('SELECT * FROM tenant WHERE id=?').get(req.params.id));
});

r.get('/tenants/by-code/:code', (req, res) => {
  const t = db.prepare('SELECT * FROM tenant WHERE invite_code=?').get(req.params.code.toUpperCase());
  res.json(t || null);
});

r.get('/tenants/:id/members', (req, res) => {
  const rows = db
    .prepare('SELECT * FROM member WHERE tenant_id=? AND is_active=1 ORDER BY role DESC, sort_order, id')
    .all(req.params.id);
  res.json(rows.map((m) => (m.role === 'child'
    ? { ...m, balance: calcBalance(m.id), level: getLevelInfo(m.tenant_id, m.id) }
    : m)));
});

r.post('/tenants/:id/members', (req, res) => {
  const { role, name, avatar, relation, birthYear, motto, groupName } = req.body || {};
  if (!role || !name) return res.status(400).json({ error: '缺少角色或名称' });
  const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order),0) m FROM member WHERE tenant_id=?').get(req.params.id).m;
  const info = db
    .prepare(
      `INSERT INTO member (tenant_id, role, name, avatar, relation, birth_year, motto, group_name, sort_order)
       VALUES (?,?,?,?,?,?,?,?,?)`
    )
    .run(req.params.id, role, name, avatar || (role === 'child' ? '🧒' : '🙂'),
      relation || '', birthYear || null, motto || '', groupName || '', maxOrder + 1);
  res.json(db.prepare('SELECT * FROM member WHERE id=?').get(info.lastInsertRowid));
});

r.patch('/members/:id', (req, res) => {
  const allowed = ['name', 'avatar', 'relation', 'birth_year', 'motto', 'group_name', 'is_active', 'sort_order'];
  const sets = [], vals = [];
  for (const [k, v] of Object.entries(req.body || {})) {
    const col = allowed.find((a) => a === k);
    if (col) { sets.push(`${col}=?`); vals.push(v); }
  }
  if (!sets.length) return res.status(400).json({ error: '无可更新字段' });
  vals.push(req.params.id);
  db.prepare(`UPDATE member SET ${sets.join(',')} WHERE id=?`).run(...vals);
  res.json(db.prepare('SELECT * FROM member WHERE id=?').get(req.params.id));
});

r.delete('/members/:id', (req, res) => {
  const m = db.prepare('SELECT * FROM member WHERE id=?').get(req.params.id);
  if (!m) return res.status(404).json({ error: '成员不存在' });
  const admins = db.prepare(`SELECT COUNT(*) c FROM member WHERE tenant_id=? AND role='admin' AND is_active=1`).get(m.tenant_id).c;
  if (m.role === 'admin' && admins <= 1) {
    return res.status(400).json({ error: '至少保留一位管理员' });
  }
  // 软删除，保留历史账本
  db.prepare('UPDATE member SET is_active=0 WHERE id=?').run(req.params.id);
  res.json({ ok: true });
});

/* ═══════════ 任务 ═══════════ */

r.get('/tenants/:id/tasks', (req, res) => {
  const { status } = req.query;
  const rows = status
    ? db.prepare('SELECT * FROM task WHERE tenant_id=? AND status=? ORDER BY created_at DESC').all(req.params.id, status)
    : db.prepare(`SELECT * FROM task WHERE tenant_id=? AND status!='archived' ORDER BY created_at DESC`).all(req.params.id);
  res.json(rows.map((t) => ({ ...t, weekdays: pj(t.weekdays, []) })));
});

r.post('/tenants/:id/tasks', (req, res) => {
  const b = req.body || {};
  if (!b.title || b.points == null) return res.status(400).json({ error: '缺少名称或分值' });
  const info = db.prepare(
    `INSERT INTO task (tenant_id, type, category, title, description, icon, points, cycle, weekdays,
       deduct_on_fail, fail_streak, deadline, evidence_policy, proof_required, source, ai_suggestion_id, max_score_per_week, created_by)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  ).run(req.params.id, b.type || 'daily', b.category || 'habit', b.title, b.description || '',
    b.icon || '⭐', b.points, b.cycle || 'daily', JSON.stringify(b.weekdays || []),
    b.deductOnFail || 0, b.failStreak || 1, b.deadline || null,
    b.evidencePolicy || 'text', b.proofRequired ? 1 : 0,
    b.source || 'manual', b.aiSuggestionId || null, b.maxScorePerWeek || null, b.operatorId || null);
  audit(req.params.id, b.operatorId, 'task.create', 'task:' + info.lastInsertRowid, { title: b.title, points: b.points });
  res.json(db.prepare('SELECT * FROM task WHERE id=?').get(info.lastInsertRowid));
});

r.patch('/tasks/:id', (req, res) => {
  const map = {
    title: 'title', description: 'description', icon: 'icon', points: 'points',
    category: 'category', cycle: 'cycle', deduct_on_fail: 'deductOnFail',
    fail_streak: 'failStreak', deadline: 'deadline', evidence_policy: 'evidencePolicy',
    proof_required: 'proofRequired', status: 'status', max_score_per_week: 'maxScorePerWeek',
  };
  const sets = [], vals = [];
  for (const [k, v] of Object.entries(req.body || {})) {
    const col = map[k];
    if (col) { sets.push(`${col}=?`); vals.push(v); }
  }
  if (req.body?.weekdays) { sets.push('weekdays=?'); vals.push(JSON.stringify(req.body.weekdays)); }
  if (!sets.length) return res.status(400).json({ error: '无可更新字段' });
  vals.push(req.params.id);
  db.prepare(`UPDATE task SET ${sets.join(',')} WHERE id=?`).run(...vals);
  res.json(db.prepare('SELECT * FROM task WHERE id=?').get(req.params.id));
});

r.delete('/tasks/:id', (req, res) => {
  db.prepare(`UPDATE task SET status='archived' WHERE id=?`).run(req.params.id);
  res.json({ ok: true });
});

/** 孩子端：我的任务清单（含今日完成状态） */
r.get('/children/:id/tasks', (req, res) => {
  const today = todayStr();
  const tasks = db
    .prepare(`SELECT * FROM task WHERE tenant_id=(SELECT tenant_id FROM member WHERE id=?) AND status='active' ORDER BY type, category`)
    .all(req.params.id);
  const subs = db
    .prepare(`SELECT task_id, review_status FROM task_submission
              WHERE child_id=? AND task_date=? AND review_status != 'rejected'`)
    .all(req.params.id, today);
  const doneMap = new Map(subs.map((s) => [s.task_id, s.review_status]));
  const dow = new Date().getDay() === 0 ? 7 : new Date().getDay();

  res.json(tasks.map((t) => {
    let available = true;
    if (t.type === 'daily' && t.cycle === 'weekly') {
      const days = pj(t.weekdays, []);
      if (days.length > 0) available = days.includes(dow);
    }
    return {
      ...t,
      weekdays: pj(t.weekdays, []),
      available,
      submittedStatus: doneMap.get(t.id) || null,
      streaks: db.prepare('SELECT current, best FROM streak WHERE child_id=? AND task_id=?').get(req.params.id, t.id) || { current: 0, best: 0 },
    };
  }));
});

/* ═══════════ 提交与审核 ═══════════ */

r.post('/tasks/:id/submissions', (req, res) => {
  const b = req.body || {};
  const task = db.prepare('SELECT * FROM task WHERE id=?').get(req.params.id);
  if (!task) return res.status(404).json({ error: '任务不存在' });
  if (task.status !== 'active') return res.status(400).json({ error: '该任务已停用' });
  if (!b.childId) return res.status(400).json({ error: '缺少孩子' });

  // 校验提交者是孩子本人，且与任务同属一个家庭
  const child = db.prepare('SELECT * FROM member WHERE id=?').get(b.childId);
  if (!child) return res.status(404).json({ error: '孩子不存在' });
  if (child.role !== 'child') return res.status(400).json({ error: '只能由孩子提交任务' });
  if (child.tenant_id !== task.tenant_id) {
    return res.status(403).json({ error: '无权提交其他家庭的任务' });
  }

  const images = b.proofImages || [];
  if (task.proof_required && !b.note && images.length === 0) {
    return res.status(400).json({ error: '该任务要求至少提交文字说明或图片举证' });
  }

  // 频次校验：周期任务每日一次
  const today = todayStr();
  if (task.type === 'daily') {
    const dup = db.prepare(
      `SELECT id FROM task_submission WHERE task_id=? AND child_id=? AND task_date=? AND review_status!='rejected'`
    ).get(task.id, b.childId, today);
    if (dup) return res.status(400).json({ error: '今天已经提交过这个任务了' });

    // 每周计次上限
    if (task.max_score_per_week) {
      const ws = weekRange(0);
      const cnt = db.prepare(
        `SELECT COUNT(*) c FROM task_submission
         WHERE task_id=? AND child_id=? AND review_status='approved' AND task_date BETWEEN ? AND ?`
      ).get(task.id, b.childId, ws.start, ws.end).c;
      if (cnt >= task.max_score_per_week) {
        return res.status(400).json({ error: `该任务本周计分已达上限（${task.max_score_per_week}次）` });
      }
    }
  }

  const info = db.prepare(
    `INSERT INTO task_submission (tenant_id, task_id, child_id, note, proof_images, submitted_at, review_status, task_date)
     VALUES (?,?,?,?,?,?,'pending',?)`
  ).run(task.tenant_id, task.id, b.childId, b.note || '', JSON.stringify(images), nowLocal(), today);

  notify(task.tenant_id, {
    targetRole: 'parent',
    title: `📋 新的任务提交：${task.title}`,
    body: `${b.childName || '孩子'}提交了完成记录，等待审核`,
    kind: 'review', link: `/parent/review/${b.childId}`,
  });
  res.json(db.prepare('SELECT * FROM task_submission WHERE id=?').get(info.lastInsertRowid));
});

r.get('/tenants/:id/submissions', (req, res) => {
  const { status, childId } = req.query;
  let sql = `SELECT s.*, t.title task_title, t.points, t.icon, t.evidence_policy, m.name child_name, m.avatar child_avatar
             FROM task_submission s
             JOIN task t ON t.id=s.task_id
             JOIN member m ON m.id=s.child_id
             WHERE s.tenant_id=?`;
  const vals = [req.params.id];
  if (status) { sql += ' AND s.review_status=?'; vals.push(status); }
  if (childId) { sql += ' AND s.child_id=?'; vals.push(childId); }
  sql += ' ORDER BY s.submitted_at DESC';
  res.json(db.prepare(sql).all(...vals).map((s) => ({ ...s, proof_images: pj(s.proof_images, []) })));
});

/** 审核：通过则入账并更新连续打卡；驳回必须填理由 */
r.post('/submissions/:id/review', (req, res) => {
  const { approve, reviewNote, reviewerId, deductPoints } = req.body || {};
  const sub = db.prepare('SELECT * FROM task_submission WHERE id=?').get(req.params.id);
  if (!sub) return res.status(404).json({ error: '提交记录不存在' });
  if (sub.review_status !== 'pending') return res.status(400).json({ error: '该记录已审核' });
  const task = db.prepare('SELECT * FROM task WHERE id=?').get(sub.task_id);
  const child = db.prepare('SELECT * FROM member WHERE id=?').get(sub.child_id);

  if (approve) {
    const ledgerId = writeLedger({
      tenantId: sub.tenant_id, childId: sub.child_id, type: 'task', amount: task.points,
      reason: `完成任务：${task.title}`, sourceType: 'submission', sourceId: sub.id,
      operatorId: reviewerId, proofImages: pj(sub.proof_images, []),
    });
    db.prepare(`UPDATE task_submission SET review_status='approved', reviewer_id=?, review_note=?, reviewed_at=?, ledger_id=? WHERE id=?`)
      .run(reviewerId || null, reviewNote || '', nowLocal(), ledgerId, sub.id);
    const streak = updateStreak(sub.tenant_id, sub.child_id, task.id, sub.task_date);
    const achieved = checkAchievements(sub.tenant_id, sub.child_id);
    if (achieved.length) pushAchievementNotifs(sub.tenant_id, achieved);
    notify(sub.tenant_id, {
      targetRole: 'child', targetChildId: sub.child_id,
      title: `✅ 任务通过：${task.title}`, body: `获得 ${task.points} 分${streak > 1 ? `，已连续 ${streak} 天 🔥` : ''}`,
      kind: 'review',
    });
  } else {
    if (!reviewNote) return res.status(400).json({ error: '驳回必须填写理由' });
    db.prepare(`UPDATE task_submission SET review_status='rejected', reviewer_id=?, review_note=?, reviewed_at=? WHERE id=?`)
      .run(reviewerId || null, reviewNote, nowLocal(), sub.id);
    // 可选：驳回时同时扣分（如任务未完成的规则扣分）
    if (deductPoints) {
      writeLedger({
        tenantId: sub.tenant_id, childId: sub.child_id, type: 'penalty',
        amount: -Math.abs(deductPoints), reason: `任务未完成：${task.title}（${reviewNote}）`,
        sourceType: 'submission', sourceId: sub.id, operatorId: reviewerId,
      });
      notify(sub.tenant_id, {
        targetRole: 'child', targetChildId: sub.child_id,
        title: `⚠️ 任务未通过：${task.title}`, body: `${reviewNote}${deductPoints ? `，扣 ${Math.abs(deductPoints)} 分` : ''}`,
        kind: 'penalty',
      });
    } else {
      notify(sub.tenant_id, {
        targetRole: 'child', targetChildId: sub.child_id,
        title: `⚠️ 任务未通过：${task.title}`, body: reviewNote, kind: 'review',
      });
    }
  }
  res.json({ ok: true });
});

/** 家长代孩子提交（记录为代录） */
r.post('/children/:id/tasks/:taskId/submit', (req, res) => {
  const member = db.prepare('SELECT * FROM member WHERE id=?').get(req.params.id);
  if (!member) return res.status(404).json({ error: '成员不存在' });
  req.body = { ...req.body, childId: req.params.id, childName: member.name };
  // 复用提交接口并标记代录
  const task = db.prepare('SELECT * FROM task WHERE id=?').get(req.params.taskId);
  const b = req.body || {};
  const today = todayStr();
  const info = db.prepare(
    `INSERT INTO task_submission (tenant_id, task_id, child_id, note, proof_images, submitted_at, review_status, task_date)
     VALUES (?,?,?,?,?,?,'approved',?)`
  ).run(member.tenant_id, req.params.taskId, req.params.id, b.note || '家长代录', JSON.stringify(b.proofImages || []), nowLocal(), today);
  const ledgerId = writeLedger({
    tenantId: member.tenant_id, childId: req.params.id, type: 'task', amount: task.points,
    reason: `完成任务：${task.title}（家长代录）`, sourceType: 'submission', sourceId: info.lastInsertRowid,
    operatorId: b.operatorId, isByProxy: 1,
  });
  db.prepare('UPDATE task_submission SET ledger_id=? WHERE id=?').run(ledgerId, info.lastInsertRowid);
  updateStreak(member.tenant_id, req.params.id, task.id, today);
  const achieved = checkAchievements(member.tenant_id, req.params.id);
  if (achieved.length) pushAchievementNotifs(member.tenant_id, achieved);
  res.json({ ok: true, ledgerId });
});

/* ═══════════ 积分账本 ═══════════ */

r.get('/children/:id/ledger', (req, res) => {
  const { type, limit = 100 } = req.query;
  // 展示完整历史：已冲正记录也返回并标记状态，孩子有权知道每一笔的来龙去脉
  let sql = `SELECT l.*, m.name operator_name FROM point_ledger l
             LEFT JOIN member m ON m.id=l.operator_id
             WHERE l.child_id=?`;
  const vals = [req.params.id];
  if (type) { sql += ' AND l.type=?'; vals.push(type); }
  sql += ' ORDER BY l.occurred_at DESC, l.id DESC LIMIT ?';
  vals.push(Number(limit));
  const rows = db.prepare(sql).all(...vals).map((r2) => ({ ...r2, proof_images: pj(r2.proof_images, []) }));
  const bal = calcBalance(req.params.id);
  const totals = db.prepare(
    `SELECT COALESCE(SUM(CASE WHEN amount>0 THEN amount ELSE 0 END),0) earned,
            COALESCE(SUM(CASE WHEN amount<0 THEN -amount ELSE 0 END),0) spent
     FROM point_ledger WHERE child_id=?`
  ).get(req.params.id);
  res.json({ rows, balance: bal, cumulative: calcCumulative(req.params.id), totals, level: getLevelInfo(db.prepare('SELECT tenant_id FROM member WHERE id=?').get(req.params.id).tenant_id, req.params.id) });
});

r.post('/ledger/adjust', (req, res) => {
  const { childId, amount, reason, type = 'reward', operatorId } = req.body || {};
  if (!childId) return res.status(400).json({ error: '缺少孩子' });
  if (!amount) return res.status(400).json({ error: '缺少分值' });
  if (!reason || !String(reason).trim()) return res.status(400).json({ error: '缺少原因' });

  const member = db.prepare('SELECT * FROM member WHERE id=?').get(childId);
  if (!member) return res.status(404).json({ error: '孩子不存在' });
  if (member.role !== 'child') return res.status(400).json({ error: '只能对孩子记分' });

  // 底线约束：孩子身份不能给自己记分（PRD 规则 5：入账须家长审核）
  if (operatorId) {
    const operator = db.prepare('SELECT * FROM member WHERE id=?').get(operatorId);
    if (!operator) return res.status(404).json({ error: '操作人不存在' });
    if (operator.role === 'child') {
      return res.status(403).json({ error: '孩子不能给自己记分，需由家长操作' });
    }
    if (operator.tenant_id !== member.tenant_id) {
      return res.status(403).json({ error: '无权操作其他家庭的孩子' });
    }
  }

  const amt = Number(amount);
  if (!Number.isFinite(amt) || amt === 0) {
    return res.status(400).json({ error: '分值必须是非零数字' });
  }
  // 极端值保护，防止手滑输入导致账本失真
  if (Math.abs(amt) > 100000) {
    return res.status(400).json({ error: '单笔分值超出合理范围（±100000）' });
  }

  const id = writeLedger({
    tenantId: member.tenant_id, childId, type, amount: amt, reason: String(reason).trim(),
    sourceType: 'manual', operatorId,
  });
  audit(member.tenant_id, operatorId, 'ledger.manual', 'child:' + childId, { amount: amt, reason });
  notify(member.tenant_id, {
    targetRole: 'child', targetChildId: childId,
    title: `${amt > 0 ? '🎉 获得积分' : '⚠️ 积分调整'} ${amt > 0 ? '+' : ''}${amt} 分`,
    body: reason, kind: amt > 0 ? 'reward' : 'penalty',
  });
  const achieved = checkAchievements(member.tenant_id, childId);
  if (achieved.length) pushAchievementNotifs(member.tenant_id, achieved);
  res.json({ ok: true, id });
});

/** 冲正 */
r.post('/ledger/:id/reverse', (req, res) => {
  const { reason, operatorId } = req.body || {};
  if (!reason) return res.status(400).json({ error: '冲正必须填写原因' });
  const origin = db.prepare('SELECT * FROM point_ledger WHERE id=?').get(req.params.id);
  if (!origin) return res.status(404).json({ error: '记录不存在' });
  const id = reverseLedger({ tenantId: origin.tenant_id, ledgerId: req.params.id, reason, operatorId });
  audit(origin.tenant_id, operatorId, 'ledger.reverse', 'ledger:' + req.params.id, { reason });
  notify(origin.tenant_id, {
    targetRole: 'child', targetChildId: origin.child_id,
    title: '🔄 一条记录已被冲正', body: `${origin.reason}（原因：${reason}）`, kind: 'penalty',
  });
  res.json({ ok: true, reversalId: id });
});

/* ═══════════ 惩罚规则库 ═══════════ */

r.get('/tenants/:id/penalty-rules', (req, res) => {
  res.json(db.prepare('SELECT * FROM penalty_rule WHERE tenant_id=? ORDER BY enabled DESC, id')
    .all(req.params.id).map((x) => ({ ...x, target_child_ids: pj(x.target_child_ids, []) })));
});

r.post('/tenants/:id/penalty-rules', (req, res) => {
  const b = req.body || {};
  if (!b.title || !b.points) return res.status(400).json({ error: '缺少名称或扣分值' });
  const info = db.prepare(
    `INSERT INTO penalty_rule (tenant_id, title, points, category, default_reason, target_child_ids, need_proof, freeze_mall, freeze_days, appealable)
     VALUES (?,?,?,?,?,?,?,?,?,?)`
  ).run(req.params.id, b.title, b.points, b.category || 'habit', b.defaultReason || b.title,
    JSON.stringify(b.targetChildIds || []), b.needProof ? 1 : 0,
    b.freezeMall ? 1 : 0, b.freezeDays || 0, b.appealable === false ? 0 : 1);
  res.json(db.prepare('SELECT * FROM penalty_rule WHERE id=?').get(info.lastInsertRowid));
});

r.patch('/penalty-rules/:id', (req, res) => {
  const map = { title: 'title', points: 'points', category: 'category', default_reason: 'defaultReason',
    need_proof: 'needProof', freeze_mall: 'freezeMall', freeze_days: 'freezeDays',
    appealable: 'appealable', enabled: 'enabled' };
  const sets = [], vals = [];
  for (const [k, v] of Object.entries(req.body || {})) {
    const col = map[k]; if (col) { sets.push(`${col}=?`); vals.push(v); }
  }
  if (req.body?.targetChildIds) { sets.push('target_child_ids=?'); vals.push(JSON.stringify(req.body.targetChildIds)); }
  if (!sets.length) return res.status(400).json({ error: '无可更新字段' });
  vals.push(req.params.id);
  db.prepare(`UPDATE penalty_rule SET ${sets.join(',')} WHERE id=?`).run(...vals);
  res.json(db.prepare('SELECT * FROM penalty_rule WHERE id=?').get(req.params.id));
});

r.delete('/penalty-rules/:id', (req, res) => {
  db.prepare('UPDATE penalty_rule SET enabled=0 WHERE id=?').run(req.params.id);
  res.json({ ok: true });
});

/* ═══════════ 申诉 ═══════════ */

r.get('/tenants/:id/appeals', (req, res) => {
  const { status } = req.query;
  let sql = `SELECT a.*, m.name child_name, m.avatar, l.amount, l.reason orig_reason
             FROM appeal a JOIN member m ON m.id=a.child_id
             JOIN point_ledger l ON l.id=a.ledger_id WHERE a.tenant_id=?`;
  const vals = [req.params.id];
  if (status) { sql += ' AND a.status=?'; vals.push(status); }
  sql += ' ORDER BY a.created_at DESC';
  res.json(db.prepare(sql).all(...vals).map((a) => ({ ...a, proof_images: pj(a.proof_images, []) })));
});

/** 48 小时内可申诉，同一记录仅一次 */
r.post('/appeals', (req, res) => {
  const { ledgerId, childId, reason, proofImages } = req.body || {};
  if (!ledgerId) return res.status(400).json({ error: '缺少扣分记录' });
  if (!childId) return res.status(400).json({ error: '缺少孩子' });
  if (!reason || !String(reason).trim()) return res.status(400).json({ error: '请说明申诉理由' });
  const exists = db.prepare(`SELECT id FROM appeal WHERE ledger_id=?`).get(ledgerId);
  if (exists) return res.status(400).json({ error: '该记录已申诉过，不能重复提交' });
  const ledger = db.prepare('SELECT * FROM point_ledger WHERE id=? AND child_id=?').get(ledgerId, childId);
  if (!ledger) return res.status(404).json({ error: '记录不存在' });
  if (ledger.type !== 'penalty') {
    return res.status(400).json({ error: '只有扣分记录可以申诉' });
  }
  if (ledger.is_reversed) {
    return res.status(400).json({ error: '该扣分已被冲正，无需申诉' });
  }

  // 48 小时时限（PRD 5.4.3）
  const hoursPassed = (Date.now() - new Date(String(ledger.occurred_at).replace(' ', 'T')).getTime()) / 3600000;
  if (hoursPassed > 48) {
    return res.status(400).json({
      error: '申诉已超期',
      message: `扣分发生已超过 48 小时（约 ${Math.floor(hoursPassed)} 小时），不再受理申诉`,
    });
  }

  const info = db.prepare(
    `INSERT INTO appeal (tenant_id, ledger_id, child_id, reason, proof_images, created_at) VALUES (?,?,?,?,?,?)`
  ).run(ledger.tenant_id, ledgerId, childId, String(reason).trim(), JSON.stringify(proofImages || []), nowLocal());
  notify(ledger.tenant_id, {
    targetRole: 'parent',
    title: '⚖️ 有一条扣分申诉待处理',
    body: reason, kind: 'penalty', link: `/parent/appeals`,
  });
  res.json({ ok: true, id: info.lastInsertRowid });
});

/** 处理申诉：通过→冲正 / 部分抵扣→冲正部分 / 维持原判 */
r.post('/appeals/:id/resolve', (req, res) => {
  const { decision, resolution, resolutionPoints, reviewerId } = req.body || {};
  const ap = db.prepare('SELECT * FROM appeal WHERE id=?').get(req.params.id);
  if (!ap || ap.status !== 'pending') return res.status(400).json({ error: '申诉不存在或已处理' });

  if (decision === 'upheld') {
    reverseLedger({ tenantId: ap.tenant_id, ledgerId: ap.ledger_id, reason: `申诉成立：${resolution}`, operatorId: reviewerId });
    db.prepare(`UPDATE appeal SET status='upheld', resolution=?, reviewer_id=?, reviewed_at=? WHERE id=?`)
      .run(resolution || '申诉成立', reviewerId, nowLocal(), ap.id);
  } else if (decision === 'partial') {
    const pts = Number(resolutionPoints || 0);
    if (pts <= 0) return res.status(400).json({ error: '请填写抵扣分值' });
    const ledger = db.prepare('SELECT * FROM point_ledger WHERE id=?').get(ap.ledger_id);
    writeLedger({
      tenantId: ap.tenant_id, childId: ap.child_id, type: 'reversal',
      amount: Math.abs(pts), reason: `申诉部分成立，抵扣 ${pts} 分：${resolution}`,
      sourceType: 'appeal', sourceId: ap.id, operatorId: reviewerId,
    });
    db.prepare(`UPDATE appeal SET status='partial', resolution=?, resolution_points=?, reviewer_id=?, reviewed_at=? WHERE id=?`)
      .run(resolution || `抵扣 ${pts} 分`, pts, reviewerId, nowLocal(), ap.id);
    void ledger;
  } else {
    db.prepare(`UPDATE appeal SET status='rejected', resolution=?, reviewer_id=?, reviewed_at=? WHERE id=?`)
      .run(resolution || '维持原判', reviewerId, nowLocal(), ap.id);
  }
  notify(ap.tenant_id, {
    targetRole: 'child', targetChildId: ap.child_id,
    title: '⚖️ 申诉处理结果',
    body: resolution || '', kind: 'penalty',
  });
  res.json({ ok: true });
});

/* ═══════════ 积分赠送 ═══════════ */

r.post('/children/:id/gift', (req, res) => {
  const { toChildId, amount, reason, operatorId } = req.body || {};
  const from = db.prepare('SELECT * FROM member WHERE id=?').get(req.params.id);
  if (!from || !toChildId || !amount || Number(amount) <= 0) {
    return res.status(400).json({ error: '参数错误' });
  }
  writeLedger({
    tenantId: from.tenant_id, childId: req.params.id, type: 'gift', amount: -Number(amount),
    reason: `赠送积分给 ${db.prepare('SELECT name FROM member WHERE id=?').get(toChildId).name}：${reason || '分享成果'}`,
    sourceType: 'gift', operatorId,
  });
  writeLedger({
    tenantId: from.tenant_id, childId: toChildId, type: 'gift', amount: Number(amount),
    reason: `收到 ${from.name} 的赠送：${reason || '分享成果'}`,
    sourceType: 'gift', operatorId,
  });
  notify(from.tenant_id, {
    targetRole: 'all',
    title: '💝 积分赠送', body: `${from.name} 赠送了 ${amount} 分`, kind: 'reward',
  });
  const achieved = checkAchievements(from.tenant_id, req.params.id);
  if (achieved.length) pushAchievementNotifs(from.tenant_id, achieved);
  res.json({ ok: true });
});

/* ═══════════ 导出账本 ═══════════ */

r.get('/tenants/:id/export.csv', (req, res) => {
  const rows = db.prepare(
    `SELECT l.occurred_at, c.name child, m.name operator, l.type, l.amount,
            l.balance_after, l.reason, l.source_type, l.is_reversed, l.reversal_reason
     FROM point_ledger l
     JOIN member c ON c.id=l.child_id
     LEFT JOIN member m ON m.id=l.operator_id
     WHERE l.tenant_id=? ORDER BY l.occurred_at, l.id`
  ).all(req.params.id);

  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const header = '时间,孩子,操作人,类型,分值,变更后余额,事由,来源,是否作废,冲正原因';
  const body = rows.map((r2) => [
    r2.occurred_at, r2.child, r2.operator || '', r2.type, r2.amount,
    r2.balance_after, r2.reason, r2.source_type || '',
    r2.is_reversed ? '是' : '否', r2.reversal_reason || '',
  ].map(esc).join(','));

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="ledger-${req.params.id}.csv"`);
  res.send('﻿' + [header, ...body].join('\n'));
});

export default r;