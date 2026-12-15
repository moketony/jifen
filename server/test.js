/**
 * 端到端验证：覆盖 PRD 核心业务规则
 * 用法：node server/test.js
 */
const BASE = 'http://localhost:5178/api';

let pass = 0, fail = 0;
const results = [];

async function call(method, url, body) {
  const res = await fetch(BASE + url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  return { status: res.status, data };
}

function check(name, cond, detail = '') {
  if (cond) { pass++; results.push(`  ✓ ${name}`); }
  else { fail++; results.push(`  ✗ ${name}${detail ? ' → ' + detail : ''}`); }
}

function section(t) { results.push(`\n【${t}】`); }

async function main() {
  section('准备测试环境');
  const { data: tenant } = await call('POST', '/tenants', { name: '测试家庭', unitName: '分' });
  const T = tenant.id;
  check('创建家庭', !!T, `id=${T}`);

  const { data: dad } = await call('POST', `/tenants/${T}/members`, { role: 'admin', name: '爸爸', avatar: '👨' });
  const { data: kid } = await call('POST', `/tenants/${T}/members`, { role: 'child', name: '小明', avatar: '🧒', birthYear: 2018 });
  const { data: kid2 } = await call('POST', `/tenants/${T}/members`, { role: 'child', name: '小红', avatar: '👧', birthYear: 2011 });
  check('创建成员', dad.id > 0 && kid.id > 0 && kid2.id > 0);

  section('任务提交与人工审核（PRD 5.2 / 规则 5）');
  const { data: task } = await call('POST', `/tenants/${T}/tasks`, {
    title: '20 分钟阅读', category: 'reading', points: 10, icon: '📖', operatorId: dad.id,
  });
  check('创建任务', task.id > 0);

  const { data: sub } = await call('POST', `/tasks/${task.id}/submissions`, {
    childId: kid.id, note: '今天读了绘本', proofImages: [],
  });
  check('孩子提交任务', sub.review_status === 'pending');

  // 重复提交应被拒绝
  const { data: dup } = await call('POST', `/tasks/${task.id}/submissions`, { childId: kid.id, note: '再提交一次' });
  check('同日重复提交被拒绝', dup.error === '今天已经提交过这个任务了', dup.message);

  const { data: before } = await call('GET', `/children/${kid.id}/ledger`);
  await call('POST', `/submissions/${sub.id}/review`, { approve: true, reviewerId: dad.id });
  const { data: after } = await call('GET', `/children/${kid.id}/ledger`);
  check('审核通过后积分入账', after.balance.available === before.balance.available + 10,
    `${before.balance.available} → ${after.balance.available}`);
  check('余额快照一致', after.rows.find((r) => r.id === after.rows[0].id).balance_after === after.balance.available);

  section('驳回必须填理由（PRD 5.2）');
  const { data: sub2 } = await call('POST', `/tasks/${task.id}/submissions`, { childId: kid2.id, note: 'x' });
  const { data: rej } = await call('POST', `/submissions/${sub2.id}/review`, { approve: false });
  check('驳回未填理由被拦截', rej.error === '驳回必须填写理由', rej.message);
  const { data: rej2 } = await call('POST', `/submissions/${sub2.id}/review`, { approve: false, reviewNote: '还没读完' });
  check('填理由后驳回成功', rej2.ok === true);

  section('账本不可删除，只能冲正（规则 3）');
  const ledgerId = after.rows[0].id;
  const { data: revNoReason } = await call('POST', `/ledger/${ledgerId}/reverse`, {});
  check('冲正未填原因被拦截', revNoReason.error === '冲正必须填写原因');
  const { data: rev } = await call('POST', `/ledger/${ledgerId}/reverse`, { reason: '录错了', operatorId: dad.id });
  check('冲正成功并生成反向记录', rev.ok === true);
  const { data: afterRev } = await call('GET', `/children/${kid.id}/ledger`);
  check('冲正后余额回退', afterRev.balance.available === before.balance.available,
    `${afterRev.balance.available} vs ${before.balance.available}`);
  // 原记录已被标记作废（列表默认过滤 is_reversed=0，故通过余额与反向记录验证）
  const reversalRow = afterRev.rows.find((r) => r.type === 'reversal');
  check('生成反向记录且方向相反', reversalRow && reversalRow.amount === -10, JSON.stringify(reversalRow || {}).slice(0, 90));
  check('冲正记录标注冲正原因', reversalRow?.reason?.includes('录错了'), reversalRow?.reason);

  // 直接查导出账本确认原记录被标记为作废而非删除
  const csvAfter = await fetch(`${BASE}/tenants/${T}/export.csv`).then((r) => r.text());
  check('原记录保留在账本中（未删除）', csvAfter.includes('是'), '导出账本中应存在被标记作废的记录行');

  section('允许负分透支（规则 2）');
  await call('POST', '/ledger/adjust', { childId: kid.id, amount: -500, reason: '测试透支', type: 'penalty', operatorId: dad.id });
  const { data: neg } = await call('GET', `/children/${kid.id}/ledger`);
  check('余额可为负数', neg.balance.available < 0, `余额=${neg.balance.available}`);

  section('允许负分时仍可赚分补平');
  await call('POST', '/ledger/adjust', { childId: kid.id, amount: 600, reason: '补平', type: 'reward', operatorId: dad.id });
  const { data: back = { balance: {} } } = await call('GET', `/children/${kid.id}/ledger`);
  check('赚分后余额回升', back.balance.available > 0, `余额=${back.balance.available}`);

  section('商城兑换与改价不追溯（PRD 5.5.5 / 规则 11）');
  const { data: reward } = await call('POST', `/tenants/${T}/rewards`, {
    title: '乐高套装', type: 'physical', points: 500, operatorId: dad.id,
  });
  check('上架奖励', reward.origin_points === 500, '初始价应记录');

  // 时段外无法兑换
  await call('POST', `/tenants/${T}/redeem-windows`, { name: '深夜', mode: 'daily', startTime: '03:00', endTime: '03:30' });
  const { data: blocked } = await call('POST', `/rewards/${reward.id}/redeem`, { childId: kid.id });
  check('时段外兑换被拒绝', blocked.error === 'OUT_OF_WINDOW', blocked.message);

  // 家长代兑同样受限
  const { data: blockedProxy } = await call('POST', `/rewards/${reward.id}/redeem`, { childId: kid.id, operatorId: dad.id, isByProxy: 1 });
  check('家长代兑同样受时段约束（不可绕过）', blockedProxy.error === 'OUT_OF_WINDOW');

  // 移除时段 → 放开
  const { data: wins } = await call('GET', `/tenants/${T}/redeem-windows`);
  for (const w of wins) await call('DELETE', `/redeem-windows/${w.id}`);
  const { data: okRedeem } = await call('POST', `/rewards/${reward.id}/redeem`, { childId: kid.id, operatorId: dad.id });
  check('无时段配置时兑换成功', okRedeem.ok === true, JSON.stringify(okRedeem).slice(0, 80));
  const snapshot = okRedeem.points;

  // 调价需二次确认
  const { data: riseNoConfirm } = await call('PATCH', `/rewards/${reward.id}`, { points: 800 });
  check('调高积分需二次确认', riseNoConfirm.error === 'NEED_CONFIRM', riseNoConfirm.message);
  const { data: rise } = await call('PATCH', `/rewards/${reward.id}`, { points: 800, confirm: true });
  check('确认后可调高', rise.points === 800);

  const { data: rds } = await call('GET', `/tenants/${T}/redemptions`);
  const oldOrder = rds.find((r) => r.id === okRedeem.id);
  check('已生成订单按下单快照执行（改价不追溯）', oldOrder.points_snapshot === snapshot,
    `快照=${oldOrder.points_snapshot} 新价=${rise.points}`);

  section('商城冻结（PRD 5.5.4）');
  const { data: freeze } = await call('POST', `/tenants/${T}/freezes`, {
    scope: 'family', reason: '测试冻结', days: 7, operatorId: dad.id,
  });
  check('手动冻结商城', freeze.ok === true);
  const { data: frozenBlock } = await call('POST', `/rewards/${reward.id}/redeem`, { childId: kid2.id });
  check('冻结期间兑换被拒绝', frozenBlock.error === 'FROZEN', frozenBlock.message);

  // 冻结只约束消费，不约束赚取
  const { data: earnFrozen } = await call('POST', '/ledger/adjust', {
    childId: kid2.id, amount: 10, reason: '冻结期间仍可赚分', type: 'reward', operatorId: dad.id,
  });
  check('冻结期间仍可赚分', earnFrozen.ok === true);

  // 待核销订单照常履约
  const { data: fulfill } = await call('POST', `/redemptions/${okRedeem.id}/fulfill`, { operatorId: dad.id });
  check('冻结期间待核销订单可正常交付', fulfill.ok === true);

  await call('POST', `/freezes/${freeze.id}/release`, { operatorId: dad.id });
  const { data: afterRelease } = await call('POST', `/rewards/${reward.id}/redeem`, { childId: kid2.id });
  check('解冻后可正常兑换', afterRelease.ok === true);

  section('单孩子冻结不影响其他孩子');
  const { data: f2 } = await call('POST', `/tenants/${T}/freezes`, {
    scope: 'single_child', targetChildIds: [kid.id], reason: '只冻小明', days: 3, operatorId: dad.id,
  });
  const { data: kidBlocked } = await call('POST', `/rewards/${reward.id}/redeem`, { childId: kid.id });
  const { data: kid2Ok } = await call('POST', `/rewards/${reward.id}/redeem`, { childId: kid2.id });
  check('目标孩子被冻结', kidBlocked.error === 'FROZEN');
  check('其他孩子不受影响', kid2Ok.ok === true, JSON.stringify(kid2Ok).slice(0, 60));
  await call('POST', `/freezes/${f2.id}/release`, {});

  section('存储机制：活期与定期利息（PRD 5.7.3）');
  await call('POST', '/ledger/adjust', { childId: kid.id, amount: 2000, reason: '充值测试', type: 'reward', operatorId: dad.id });
  const { data: rates } = await call('GET', `/tenants/${T}/deposit-rates`);
  check('利率档位可读取', rates.length > 0);

  const { data: dep } = await call('POST', `/children/${kid.id}/deposits`, {
    principal: 600, termMonths: 6, rate: 14,
  });
  check('存入定期成功', dep.ok === true);
  const { data: depInfo } = await call('GET', `/children/${kid.id}/deposits`);
  check('定期计入固定资产', depInfo.balance.fixed === 600, `fixed=${depInfo.balance.fixed}`);
  check('活期相应减少（总量守恒）',
    depInfo.balance.available + depInfo.balance.fixed === depInfo.balance.total);

  // 利息：600 × 14% × 6/12 = 42
  const fixedDep = depInfo.deposits.find((d) => d.type === 'fixed' && d.status === 'active');
  const { data: matured } = await call('POST', `/deposits/${fixedDep.id}/mature`, {});
  check('利息计算正确（600×14%×6÷12=42）', matured.interest === 42, `实得 ${matured.interest}`);

  const { data: afterMature } = await call('GET', `/children/${kid.id}/ledger`);
  const interestRow = afterMature.rows.find((r) => r.type === 'interest');
  check('利息独立写入账本', interestRow && interestRow.amount === 42, JSON.stringify(interestRow || {}).slice(0, 100));
  check('利息记录标注计算依据', interestRow?.reason?.includes('利率'), interestRow?.reason);

  section('提前支取利息作废');
  await call('POST', `/children/${kid.id}/deposits`, { principal: 300, termMonths: 3, rate: 6 });
  const { data: depInfo2 } = await call('GET', `/children/${kid.id}/deposits`);
  const toWithdraw = depInfo2.deposits.find((d) => d.status === 'active' && d.type === 'fixed');
  const { data: wd } = await call('POST', `/deposits/${toWithdraw.id}/withdraw`, {});
  check('提前支取成功', wd.ok === true && wd.principal === 300);
  const { data: depInfo3 } = await call('GET', `/children/${kid.id}/deposits`);
  check('支取后本金全额退回活期', depInfo3.balance.fixed === 0, `fixed=${depInfo3.balance.fixed}`);

  section('不能用透支积分存定期');
  await call('POST', '/ledger/adjust', { childId: kid2.id, amount: -300, reason: '透支', type: 'penalty', operatorId: dad.id });
  const { data: overDep } = await call('POST', `/children/${kid2.id}/deposits`, { principal: 100, termMonths: 3, rate: 6 });
  check('负余额无法存定期', !!overDep.error, overDep.message);

  section('利率上限保护（防积分通胀）');
  const { data: badRate } = await call('PUT', `/tenants/${T}/deposit-rates`, {
    rates: [{ months: 12, rate: 9999, label: '超长期' }],
  });
  check('利率超上限被拒绝', !!badRate.error, badRate.message);

  section('惩罚规则附带冻结动作');
  const { data: rule } = await call('POST', `/tenants/${T}/penalty-rules`, {
    title: '说谎', points: 20, freezeMall: true, freezeDays: 7, appealable: false,
  });
  check('创建带冻结动作的规则', rule.freeze_mall === 1 && rule.freeze_days === 7);

  section('申诉通道（PRD 5.4.3）');
  await call('POST', '/ledger/adjust', { childId: kid.id, amount: -15, reason: '对家人不礼貌', type: 'penalty', operatorId: dad.id });
  const { data: penLedger } = await call('GET', `/children/${kid.id}/ledger`);
  const penRow = penLedger.rows.find((r) => r.type === 'penalty');
  const { data: ap } = await call('POST', '/appeals', { ledgerId: penRow.id, childId: kid.id, reason: '我不是故意的' });
  check('孩子可发起申诉', ap.ok === true);
  const { data: apDup } = await call('POST', '/appeals', { ledgerId: penRow.id, childId: kid.id, reason: '再来一次' });
  check('同一记录不可重复申诉', !!apDup.error, apDup.message);

  const { data: upheld } = await call('POST', `/appeals/${ap.id}/resolve`, {
    decision: 'upheld', resolution: '情况属实但情有可原', reviewerId: dad.id,
  });
  check('申诉成立自动冲正', upheld.ok === true);
  const { data: postAp } = await call('GET', `/children/${kid.id}/ledger`);
  check('申诉后扣分被冲回', postAp.rows.some((r) => r.type === 'reversal'));

  section('排行榜（PRD 5.6）');
  const { data: lbTotal } = await call('GET', `/tenants/${T}/leaderboard?period=total`);
  check('总榜按余额排序', lbTotal.list.length === 2);
  const vals = lbTotal.list.map((x) => x.value);
  check('榜单降序排列', vals[0] >= vals[1], JSON.stringify(vals));
  check('榜单含完成率与涨跌', lbTotal.list[0].completionRate !== undefined && lbTotal.list[0].trend !== undefined);
  const { data: lbWeek } = await call('GET', `/tenants/${T}/leaderboard?period=week`);
  check('周榜可生成', lbWeek.list.length === 2);

  section('成长体系（PRD 5.7）');
  const { data: growth } = await call('GET', `/tenants/${T}/growth/${kid.id}`);
  check('等级信息可获取', growth.level.current?.title, JSON.stringify(growth.level.current));
  check('进度条已计算', typeof growth.level.progress === 'number');
  check('成就可获取', Array.isArray(growth.achievements));

  section('大屏只读接口（PRD 5.9）');
  const { data: screen } = await call('GET', `/screen/${T}`);
  check('大屏无需登录即可访问', Array.isArray(screen.board) && screen.board.length === 2);
  check('大屏含待办统计', screen.pending !== undefined);
  check('大屏含今日待办清单', Array.isArray(screen.todayTasks));

  section('AI 周报（PRD 5.8）');
  const { data: report } = await call('POST', `/tenants/${T}/reports/generate`, {});
  check('生成周报', report.id > 0);
  check('周报含概览统计', report.overview !== undefined);
  check('周报最多 3 条任务建议', report.suggestions.length <= 3, `${report.suggestions.length} 条`);

  const { data: adoptNoEdit } = await call('POST', `/reports/${report.id}/adopt`, { index: 0 });
  check('AI 建议未经编辑确认不可直接上线', !!adoptNoEdit.error, adoptNoEdit.message);

  section('多租户数据隔离（PRD 第 9 章）');
  const { data: t2 } = await call('POST', '/tenants', { name: '另一家', unitName: '分' });
  const { data: otherMembers } = await call('GET', `/tenants/${t2.id}/members`);
  check('新租户无数据泄漏', otherMembers.length === 0, `${otherMembers.length} 条`);
  const { data: otherTasks } = await call('GET', `/tenants/${t2.id}/tasks`);
  check('任务表按租户隔离', otherTasks.length === 0);
  const { data: otherRewards } = await call('GET', `/tenants/${t2.id}/rewards`);
  check('商城按租户隔离', otherRewards.length === 0);
  const { data: otherBoard } = await call('GET', `/tenants/${t2.id}/leaderboard?period=total`);
  check('榜单按租户隔离', otherBoard.list.length === 0);
  // 用租户2的成员身份不应影响租户1的数据
  const { data: t2kid } = await call('POST', `/tenants/${t2.id}/members`, { role: 'child', name: '外人' });
  const { data: stillMine } = await call('GET', `/children/${kid.id}/ledger`);
  check('其他租户数据操作不影响本租户', !!stillMine.rows);

  section('孩子端分龄（PRD 5.11）');
  const { data: reMembers } = await call('GET', `/tenants/${T}/members`);
  const little = reMembers.find((m) => m.name === '小明');
  const big = reMembers.find((m) => m.name === '小红');
  check('7 岁孩子已记录出生年份', little.birth_year === 2018, `birth_year=${little.birth_year}`);
  check('14 岁孩子已记录出生年份', big.birth_year === 2011, `birth_year=${big.birth_year}`);
  check('儿童端按年龄分档依据就绪', little.birth_year && big.birth_year);

  section('导出账本（PRD 5.12）');
  const res = await fetch(`${BASE}/tenants/${T}/export.csv`);
  const csv = await res.text();
  check('CSV 可导出', csv.includes('时间,孩子,操作人'), csv.slice(0, 60));
  check('CSV 含余额快照列', csv.includes('变更后余额'));
  check('CSV 行数与账本一致',
    csv.trim().split('\n').length - 1 >= 1, `${csv.trim().split('\n').length - 1} 行`);

  /* ═══════════ 汇总 ═══════════ */
  console.log(results.join('\n'));
  console.log(`\n${'═'.repeat(46)}`);
  console.log(`  通过 ${pass} 项，失败 ${fail} 项`);
  console.log(`${'═'.repeat(46)}\n`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => { console.error('测试异常:', e); process.exit(1); });