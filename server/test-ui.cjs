/**
 * 前端 UI 端到端测试
 * 模拟真实用户操作路径，验证界面行为与后端联动
 * 用法：node server/test-ui.cjs（需先启动前后端）
 */
const { chromium } = require('playwright-core');

const WEB = 'http://localhost:5173';
const API = 'http://localhost:5178/api';

let pass = 0, fail = 0;
const lines = [];
const errors = [];

const section = (t) => lines.push(`\n【${t}】`);
const check = (name, cond, detail = '') => {
  if (cond) { pass++; lines.push(`  ✓ ${name}`); }
  else { fail++; lines.push(`  ✗ ${name}${detail ? ' → ' + detail : ''}`); }
};

async function api(method, path, body) {
  const res = await fetch(API + path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  try { return JSON.parse(text); } catch { return null; }
}

(async () => {
  // 准备独立的测试家庭
  const tag = 'UI' + Math.random().toString(36).slice(2, 6).toUpperCase();
  const tenant = await api('POST', '/tenants', { name: 'UI测试家庭', unitName: '分' });
  const T = tenant.id;
  const dad = await api('POST', `/tenants/${T}/members`, { role: 'admin', name: '测试爸爸', avatar: '👨', relation: '爸爸' });
  const kid = await api('POST', `/tenants/${T}/members`, { role: 'child', name: '小明', avatar: '🧒', birthYear: new Date().getFullYear() - 7 });
  const task = await api('POST', `/tenants/${T}/tasks`, {
    title: '每日阅读', category: 'reading', points: 10, icon: '📖', operatorId: dad.id,
  });
  const reward = await api('POST', `/tenants/${T}/rewards`, {
    title: '小奖励', type: 'instant', image: '🍬', points: 50, operatorId: dad.id,
  });
  await api('POST', '/ledger/adjust', { childId: kid.id, amount: 500, reason: '测试充值', operatorId: dad.id });

  const browser = await chromium.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
  });

  const ctx = await browser.newContext({
    viewport: { width: 420, height: 880 }, deviceScaleFactor: 2,
    isMobile: true, hasTouch: true,
  });
  const page = await ctx.newPage();
  const consoleErrors = [];
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('favicon')) consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => consoleErrors.push('PAGEERROR: ' + e.message));

  const setIdentity = async (memberId) => {
    await page.goto(WEB, { waitUntil: 'networkidle' });
    await page.evaluate((s) => {
      localStorage.setItem('tenantId', String(s.T));
      localStorage.setItem('actingAs', String(s.m));
      localStorage.removeItem('mode');
      localStorage.removeItem('kidTab');
      localStorage.removeItem('parentTab');
    }, { T, m: memberId });
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(1100);
  };

  /* ═════ 1. 家长端首页 ═════ */
  section('家长端 · 首页渲染');
  await setIdentity(dad.id);
  const bodyText = await page.evaluate(() => document.body.innerText);
  check('家长端加载成功', bodyText.includes('家长中心'), bodyText.slice(0, 60));
  check('显示当前家长身份', bodyText.includes('测试爸爸'), bodyText.slice(0,60));
  check('待审核区块存在', bodyText.includes('待审核'));
  check('快捷操作区存在', bodyText.includes('快速记分') && bodyText.includes('惩罚规则库'));

  /* ═════ 2. 孩子端任务提交 ═════ */
  section('孩子端 · 任务提交');
  await setIdentity(kid.id);
  const kidText = await page.evaluate(() => document.body.innerText);
  check('孩子端加载成功', kidText.includes('今天要做的'), kidText.slice(0, 60));
  check('显示积分余额', /\d+/.test(kidText), kidText.slice(0, 40));
  check('任务清单含每日阅读', kidText.includes('每日阅读'));
  check('显示提交按钮', (await page.$$('text=提交')).length > 0);

  // 点击提交 → 弹层 → 填写 → 提交
  await page.click('text=提交');
  await page.waitForTimeout(700);
  const sheetOpen = await page.evaluate(() => !!document.querySelector('.sheet'));
  check('提交弹层打开', sheetOpen);
  await page.fill('.sheet textarea', '今天读了小王子');
  await page.click('.sheet >> text=提交给家长审核');
  await page.waitForTimeout(1200);
  const afterSubmit = await page.evaluate(() => document.body.innerText);
  check('提交成功提示出现', afterSubmit.includes('等家长审核') || afterSubmit.includes('等待审核'), afterSubmit.slice(0, 80));

  const subs = await api('GET', `/tenants/${T}/submissions?childId=${kid.id}`);
  check('后端已收到提交', subs.length === 1, `实际 ${subs.length} 条`);
  check('提交内容正确', subs[0]?.note === '今天读了小王子', subs[0]?.note);
  check('状态为待审核', subs[0]?.review_status === 'pending', subs[0]?.review_status);

  /* ═════ 3. 家长审核 ═════ */
  section('家长端 · 审核通过');
  await setIdentity(dad.id);
  const beforeBal = (await api('GET', `/children/${kid.id}/ledger?limit=1`)).balance.available;
  const homeText = await page.evaluate(() => document.body.innerText);
  check('待审核列表出现该提交', homeText.includes('每日阅读'), homeText.slice(0, 100));

  await page.click('text=通过');
  await page.waitForTimeout(1300);
  const afterBal = (await api('GET', `/children/${kid.id}/ledger?limit=1`)).balance.available;
  check('审核后积分入账 +10', afterBal === beforeBal + 10, `${beforeBal} → ${afterBal}`);

  const subs2 = await api('GET', `/tenants/${T}/submissions?childId=${kid.id}`);
  check('提交状态变为已通过', subs2[0]?.review_status === 'approved', subs2[0]?.review_status);

  /* ═════ 4. 商城兑换（时段限制） ═════ */
  section('孩子端 · 商城兑换');
  await setIdentity(kid.id);
  // 切到兑换 tab
  const tabs = await page.$$('.tabbar button');
  await tabs[1].click();
  await page.waitForTimeout(1200);
  const shopText = await page.evaluate(() => document.body.innerText);
  check('商城页加载', shopText.includes('积分商城'), shopText.slice(0, 60));
  check('展示奖励列表', shopText.includes('小奖励'));

  // 设置一个不可能命中的时段 → 应拦截
  await api('POST', `/tenants/${T}/redeem-windows`, {
    name: '深夜档', mode: 'daily', startTime: '03:00', endTime: '03:10',
  });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(1300);
  const blockedText = await page.evaluate(() => document.body.innerText);
  check('时段外显示拦截提示', blockedText.includes('现在还不能兑换'), blockedText.slice(0, 160));

  // 移除时段 → 应可兑换（tab 持久化使刷新后仍停留在兑换页）
  const wins = await api('GET', `/tenants/${T}/redeem-windows`);
  for (const w of wins) await api('DELETE', `/redeem-windows/${w.id}`);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  const openText = await page.evaluate(() => document.body.innerText);
  check('刷新后仍停留在兑换页（tab 持久化）', openText.includes('积分商城'), openText.slice(0, 100));
  check('时段开放后拦截提示消失', !openText.includes('现在还不能兑换'), openText.slice(0, 160));
  check('兑换按钮恢复可用', openText.includes('兑换'), openText.slice(0, 220));

  const balBefore = (await api('GET', `/children/${kid.id}/ledger?limit=1`)).balance.available;
  // 点击奖励卡片上的兑换按钮（.card 内，避免点到导航 tab）
  await page.click('.card >> text=兑换');
  await page.waitForTimeout(900);
  const confirmBtn = await page.$('text=确认兑换');
  check('弹出兑换详情', !!confirmBtn);
  if (confirmBtn) {
    await confirmBtn.click();
    await page.waitForTimeout(1400);
  }
  const balAfter = (await api('GET', `/children/${kid.id}/ledger?limit=1`)).balance.available;
  check('兑换成功扣 50 分', balAfter === balBefore - 50, `${balBefore} → ${balAfter}`);

  /* ═════ 5. 商城冻结生效 ═════ */
  section('商城冻结 · UI 反馈');
  await api('POST', `/tenants/${T}/freezes`, { scope: 'family', reason: '这周表现不错，暂停兑换', days: 3 });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(1400);
  const frozenText = await page.evaluate(() => document.body.innerText);
  check('孩子端任意页面显示冻结状态', frozenText.includes('兑换暂时关闭'), frozenText.slice(0, 150));
  check('冻结原因可对孩子展示', frozenText.includes('这周表现不错'), frozenText.slice(0, 260));
  check('提示仍可继续赚分', frozenText.includes('也能赚积分'), frozenText.slice(0, 260));

  // 家长端应能看到冻结状态
  await setIdentity(dad.id);
  const dadFrozen = await page.evaluate(() => document.body.innerText);
  check('家长端显示冻结提示', dadFrozen.includes('商城已冻结'), dadFrozen.slice(0, 150));

  // 解冻
  const freezes = await api('GET', `/tenants/${T}/freezes`);
  const active = freezes.find((f) => f.status === 'active');
  if (active) await api('POST', `/freezes/${active.id}/release`, { operatorId: dad.id });

  /* ═════ 6. 分龄适配 ═════ */
  section('儿童端 · 分龄适配');
  await setIdentity(kid.id); // 7 岁
  const littleText = await page.evaluate(() => document.body.innerText);
  check('7 岁显示极简模式提示', littleText.includes('极简模式'), littleText.slice(-120));

  const teen = await api('POST', `/tenants/${T}/members`, {
    role: 'child', name: '大孩', avatar: '👦', birthYear: new Date().getFullYear() - 15,
  });
  await setIdentity(teen.id);
  const teenText = await page.evaluate(() => document.body.innerText);
  check('15 岁不显示极简提示', !teenText.includes('极简模式'), teenText.slice(-100));

  /* ═════ 7. 大屏 ═════ */
  section('客厅大屏 · 只读展示');
  await page.goto(WEB, { waitUntil: 'networkidle' });
  await page.evaluate((s) => {
    localStorage.setItem('tenantId', String(s.T));
    localStorage.setItem('mode', 'screen');
    localStorage.setItem('screenTenant', String(s.T));
  }, { T });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(1600);
  const screenText = await page.evaluate(() => document.body.innerText);
  check('大屏渲染成功', screenText.includes('UI测试家庭'), screenText.slice(0, 80));
  check('大屏显示积分榜', screenText.includes('本周积分榜'));
  check('大屏显示待办提醒', screenText.includes('待办提醒'));
  check('大屏显示积分数据', /\d+/.test(screenText));
  const hasTabbar = await page.evaluate(() => !!document.querySelector('.tabbar'));
  check('大屏无底部导航（沉浸式）', !hasTabbar);

  /* ═════ 8. 空状态与异常 ═════ */
  section('异常场景');
  await page.evaluate(() => { localStorage.clear(); });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);
  const emptyText = await page.evaluate(() => document.body.innerText);
  check('未加入家庭显示入口页', emptyText.includes('加入已有家庭'), emptyText.slice(0, 80));
  check('提供创建家庭选项', emptyText.includes('创建新家庭'));

  /* ═════ 汇总 ═════ */
  await browser.close();

  section('控制台错误');
  const realErrors = [...new Set(consoleErrors)].filter((e) => !e.includes('404') && !e.includes('Failed to load resource'));
  check('无 JS 运行时错误', realErrors.length === 0, realErrors.slice(0, 3).join(' | ').slice(0, 200));

  console.log(lines.join('\n'));
  console.log(`\n${'═'.repeat(46)}`);
  console.log(`  通过 ${pass} 项，失败 ${fail} 项`);
  console.log(`${'═'.repeat(46)}\n`);
  process.exit(fail > 0 ? 1 : 0);
})().catch((e) => { console.error('UI 测试异常:', e); process.exit(1); });