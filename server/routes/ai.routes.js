/**
 * AI 育儿教练（PRD 5.8）
 *
 * 双层设计：
 *  - 基��：规则引擎，基于真实积分数据做统计与规则推断，无需任何外部依赖，永远可用
 *  - 增强：若配置了 LLM，则将规则统计结果交由大模型润色并生成更自然的建议
 *
 * 约束（PRD 5.8.2）：AI 只产出建议，绝不直接创建任务，必须家长双次确认。
 */
import { Router } from 'express';
import { db } from '../db.js';
import {
  dayOffset, weekRange, pj, calcBalance, notify,
} from '../core.js';

export const r = Router();

/* ═══════════ 数据统计（规则引擎的事实基础）═══════════ */

function collectStats(tenantId, weekStart, weekEnd) {
  const kids = db.prepare(
    `SELECT * FROM member WHERE tenant_id=? AND role='child' AND is_active=1`
  ).all(tenantId);

  const perKid = kids.map((k) => {
    const prev = db.prepare(
      `SELECT COALESCE(SUM(amount),0) v FROM point_ledger
       WHERE child_id=? AND occurred_at BETWEEN ? AND ?`
    ).get(k.id, dayOffset(weekStart, -7), dayOffset(weekStart, -1)).v;
    const curr = db.prepare(
      `SELECT COALESCE(SUM(amount),0) v FROM point_ledger
       WHERE child_id=? AND occurred_at BETWEEN ? AND ?`
    ).get(k.id, weekStart, weekEnd).v;

    const subs = db.prepare(
      `SELECT COUNT(*) total,
              SUM(CASE WHEN review_status='approved' THEN 1 ELSE 0 END) approved,
              SUM(CASE WHEN review_status='rejected' THEN 1 ELSE 0 END) rejected
       FROM task_submission WHERE child_id=? AND task_date BETWEEN ? AND ?`
    ).get(k.id, weekStart, weekEnd);

    const penalties = db.prepare(
      `SELECT COUNT(*) c, COALESCE(SUM(-amount),0) pts FROM point_ledger
       WHERE child_id=? AND type='penalty' AND occurred_at BETWEEN ? AND ?`
    ).get(k.id, weekStart, weekEnd);

    // 分任务类别的完成率
    const byCategory = db.prepare(
      `SELECT t.category, COUNT(*) total,
              SUM(CASE WHEN s.review_status='approved' THEN 1 ELSE 0 END) approved
       FROM task_submission s JOIN task t ON t.id=s.task_id
       WHERE s.child_id=? AND s.task_date BETWEEN ? AND ? GROUP BY t.category`
    ).all(k.id, weekStart, weekEnd);

    // 按星期分布（找薄弱日）
    const byDow = db.prepare(
      `SELECT CAST(strftime('%w', task_date) AS INTEGER) dow, COUNT(*) c
       FROM task_submission WHERE child_id=? AND task_date BETWEEN ? AND ?
         AND review_status='approved' GROUP BY dow`
    ).all(k.id, weekStart, weekEnd);

    const redeems = db.prepare(
      `SELECT COUNT(*) c FROM redemption WHERE child_id=? AND created_at BETWEEN ? AND ?`
    ).get(k.id, weekStart, weekEnd).c;

    const balance = calcBalance(k.id);

    return {
      id: k.id, name: k.name, avatar: k.avatar,
      earned: curr, prevEarned: prev,
      delta: curr - prev,
      growthRate: prev > 0 ? Math.round(((curr - prev) / prev) * 100) : (curr > 0 ? 100 : 0),
      submitTotal: subs.total || 0,
      submitApproved: subs.approved || 0,
      submitRejected: subs.rejected || 0,
      completionRate: subs.total > 0 ? Math.round((subs.approved / subs.total) * 100) : null,
      penaltyCount: penalties.c, penaltyPoints: penalties.pts,
      byCategory, byDow, redeemCount: redeems.c,
      balance: balance.available, negative: balance.available < 0,
    };
  });

  const totalPenalty = db.prepare(
    `SELECT COUNT(*) c FROM point_ledger WHERE tenant_id=? AND type='penalty'
      AND occurred_at BETWEEN ? AND ?`
  ).get(tenantId, weekStart, weekEnd).c;

  const topTasks = db.prepare(
    `SELECT t.id, t.title, t.icon, t.category, t.points, COUNT(s.id) done
     FROM task t LEFT JOIN task_submission s ON s.task_id=t.id AND s.task_date BETWEEN ? AND ? AND s.review_status='approved'
     WHERE t.tenant_id=? AND t.status='active'
     GROUP BY t.id ORDER BY done ASC LIMIT 5`
  ).all(weekStart, weekEnd, tenantId);

  return { perKid, totalPenalty, topTasks, kids };
}

/* ═══════════ 规则推断：生成洞察与建议 ═══════════ */

function ruleInsights(stats, weekStart, weekEnd) {
  const insights = [];
  const suggestions = [];

  for (const k of stats.perKid) {
    // 下滑识别
    if (k.prevEarned > 0 && k.growthRate <= -30 && k.earned < k.prevEarned) {
      insights.push({
        kid: k.name, kidId: k.id, type: 'decline', severity: 'warn',
        text: `${k.name} 本周积分较上周下降 ${Math.abs(k.growthRate)}%（${k.prevEarned} → ${k.earned} 分），需要关注。`,
      });
    }
    // 进步识别
    if (k.growthRate >= 30 && k.earned > k.prevEarned) {
      insights.push({
        kid: k.name, kidId: k.id, type: 'progress', severity: 'good',
        text: `${k.name} 本周净增 ${k.earned} 分，较上周增长 ${k.growthRate}%，进步明显。`,
      });
    }
    // 扣分频次
    if (k.penaltyCount >= 4) {
      insights.push({
        kid: k.name, kidId: k.id, type: 'penalty', severity: 'alert',
        text: `${k.name} 本周被扣分 ${k.penaltyCount} 次（合计 ${k.penaltyPoints} 分），扣分频次偏高，建议核对扣分规则是否过严或存在反复出现的行为问题。`,
      });
    }
    // 负分预警
    if (k.negative) {
      insights.push({
        kid: k.name, kidId: k.id, type: 'debt', severity: 'alert',
        text: `${k.name} 当前积分为负（${k.balance} 分），处于欠分状态。`,
      });
    }
    // 薄弱类别
    for (const c of k.byCategory) {
      if (c.total >= 4 && c.approved / c.total < 0.6) {
        insights.push({
          kid: k.name, kidId: k.id, type: 'category', severity: 'warn',
          text: `${k.name} 的「${categoryName(c.category)}」类任务完成率为 ${Math.round(c.approved / c.total * 100)}%（${c.approved}/${c.total}），是本周最薄弱的环节。`,
        });
        suggestions.push({
          targetKid: k.id, title: `${k.name}的${categoryName(c.category)}小目标`,
          category: c.category, points: 10, cycle: 'weekly',
          reason: `该类别本周完成率仅 ${Math.round(c.approved / c.total * 100)}%，建议拆小目标、降低难度以重建信心`,
          basis: { metric: '完成率', category: c.category, approved: c.approved, total: c.total },
        });
      }
    }
    // 提交多但通过率低
    if (k.submitTotal >= 3 && k.submitApproved / k.submitTotal < 0.5) {
      insights.push({
        kid: k.name, kidId: k.id, type: 'quality', severity: 'warn',
        text: `${k.name} 本周提交 ${k.submitTotal} 次，通过 ${k.submitApproved} 次，可能存在"先提交再返工"或任务要求与实际能力不匹配的情况。`,
      });
    }
    // 全周未提交
    if (k.submitTotal === 0) {
      insights.push({
        kid: k.name, kidId: k.id, type: 'inactive', severity: 'alert',
        text: `${k.name} 本周没有提交任何任务记录，需确认是任务设置不合适还是参与度下降。`,
      });
    }
  }

  // 长期零完成的任务
  for (const t of stats.topTasks) {
    if (t.done === 0) {
      suggestions.push({
        targetKid: null, title: t.title, category: t.category, points: t.points, cycle: 'weekly',
        reason: `该任务本周无人完成，可能是难度或时间安排不合适，建议调整分值或周期`,
        basis: { metric: '本周完成次数', taskId: t.id, done: 0 },
        isExistingTask: true,
      });
    }
  }

  // 兑换健康度
  const totalEarn = stats.perKid.reduce((s, k) => s + Math.max(0, k.earned), 0);
  const totalRedeem = stats.perKid.reduce((s, k) => s + k.redeemCount, 0);
  if (totalEarn > 0 && totalRedeem === 0) {
    suggestions.push({
      targetKid: null, title: '本周新上架奖励', category: 'reward', points: null, cycle: null,
      reason: `本周家庭共获得 ${totalEarn} 分但没有任何兑换记录，可能是缺少有吸引力的奖励上架，建议补充 1–2 个够得着的奖励`,
      basis: { metric: '兑换次数', earned: totalEarn, redeemed: 0 },
    });
  }

  return { insights, suggestions };
}

function categoryName(c) {
  return ({
    study: '学习', chore: '家务', sport: '运动', habit: '习惯',
    manners: '礼貌', skill: '技能', reading: '阅读',
  })[c] || c;
}

/* ═══════════ 报告生成 ═══════════ */

r.post('/tenants/:id/reports/generate', (req, res) => {
  const { weekOffset = 0, llmEnhance = false } = req.body || {};
  const { start, end } = weekRange(-weekOffset);
  const tenantId = req.params.id;

  const stats = collectStats(tenantId, start, end);
  const { insights, suggestions } = ruleInsights(stats, start, end);

  const report = {
    weekStart: start, weekEnd: end,
    overview: {
      totalEarned: stats.perKid.reduce((s, k) => s + Math.max(0, k.earned), 0),
      totalPenalty: stats.totalPenalty,
      totalSubmit: stats.perKid.reduce((s, k) => s + k.submitTotal, 0),
      totalApproved: stats.perKid.reduce((s, k) => s + k.submitApproved, 0),
      totalRedeem: stats.perKid.reduce((s, k) => s + k.redeemCount, 0),
    },
    kids: stats.perKid,
    insights: insights.slice(0, 12),
    // 严格 3 条任务建议（PRD 5.8.1）
    suggestions: suggestions.slice(0, 3),
  };

  const info = db.prepare(
    `INSERT INTO ai_report (tenant_id, week_start, week_end, insight, suggestions, stats, status, generated_by, created_at)
     VALUES (?,?,?,?,?,?, 'new', ?, ?)`
  ).run(tenantId, start, end, JSON.stringify(report.insights), JSON.stringify(report.suggestions),
    JSON.stringify(report.overview), llmEnhance ? 'llm' : 'rule', nowLocalStr());

  notify(tenantId, {
    targetRole: 'parent',
    title: '📊 本周家庭报告已生成',
    body: `包含 ${report.insights.length} 条洞察与 ${report.suggestions.length} 条任务建议`,
    kind: 'report', link: '/parent/ai',
  });
  res.json({ id: info.lastInsertRowid, ...report });
});

r.get('/tenants/:id/reports', (req, res) => {
  const rows = db.prepare('SELECT * FROM ai_report WHERE tenant_id=? ORDER BY week_start DESC LIMIT 20').all(req.params.id);
  res.json(rows.map((x) => ({
    ...x, insight: pj(x.insight, []), suggestions: pj(x.suggestions, []), stats: pj(x.stats, {}),
  })));
});

r.get('/reports/:id', (req, res) => {
  const x = db.prepare('SELECT * FROM ai_report WHERE id=?').get(req.params.id);
  if (!x) return res.status(404).json({ error: '报告不存在' });
  res.json({ ...x, insight: pj(x.insight, []), suggestions: pj(x.suggestions, []), stats: pj(x.stats, {}) });
});

/**
 * 采纳建议 → 进入待审核池（PRD 5.8.1）
 * AI 不可直接创建任务，必须家长二次确认
 */
r.post('/reports/:id/adopt', (req, res) => {
  const { index, operatorId, edited } = req.body || {};
  const rep = db.prepare('SELECT * FROM ai_report WHERE id=?').get(req.params.id);
  if (!rep) return res.status(404).json({ error: '报告不存在' });
  const suggestions = pj(rep.suggestions, []);
  const s = suggestions[Number(index)];
  if (!s) return res.status(400).json({ error: '建议不存在' });
  if (!edited) return res.status(400).json({ error: '请先编辑确认后再采纳' });

  // 二次确认后创建任务，source=ai 以便区分
  const info = db.prepare(
    `INSERT INTO task (tenant_id, type, category, title, description, icon, points, cycle, source, ai_suggestion_id, status, created_by)
     VALUES (?,?,?,?,?,?,?,?, 'ai', ?, 'active', ?)`
  ).run(rep.tenant_id, 'daily', s.category || 'habit',
    edited.title || s.title, s.reason || '', edited.icon || '🤖',
    edited.points ?? s.points ?? 10, edited.cycle || s.cycle || 'weekly',
    rep.id, operatorId || null);

  // 记录已采纳
  const adopted = pj(rep.suggestions, []).map((x, i) => (i === Number(index) ? { ...x, adopted: true } : x));
  db.prepare('UPDATE ai_report SET suggestions=? WHERE id=?').run(JSON.stringify(adopted), rep.id);

  notify(rep.tenant_id, {
    targetRole: 'all',
    title: `🤖 新任务上线：${edited.title || s.title}`,
    body: s.reason || '', kind: 'review',
  });
  res.json({ ok: true, taskId: info.lastInsertRowid });
});

/** 供 LLM 增强使用的统计摘要 */
r.get('/tenants/:id/reports/context', (req, res) => {
  const { weekOffset = 0 } = req.query;
  const { start, end } = weekRange(-weekOffset);
  const stats = collectStats(req.params.id, start, end);
  const { insights, suggestions } = ruleInsights(stats, start, end);
  res.json({ weekStart: start, weekEnd: end, stats, insights, suggestions });
});

function nowLocalStr() {
  return new Date().toLocaleString('sv-SE').replace('T', ' ');
}

export default r;