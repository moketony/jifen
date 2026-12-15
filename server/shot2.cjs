const { chromium } = require('playwright-core');
const fs = require('fs');

const OUT = 'C:/Users/Administrator/WorkBuddy/积分任务管理/screenshots';
fs.mkdirSync(OUT, { recursive: true });

(async () => {
  const browser = await chromium.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
  });
  const errors = [];

  const shot = async (name, opts = {}) => {
    const ctx = await browser.newContext({
      viewport: opts.viewport || { width: 420, height: 880 },
      deviceScaleFactor: 2, isMobile: opts.mobile !== false, hasTouch: true,
    });
    const page = await ctx.newPage();
    page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('404')) errors.push(`[${name}] ${m.text()}`); });
    page.on('pageerror', (e) => errors.push(`[${name}] PAGEERROR ${e.message}`));

    await page.goto('http://localhost:5173', { waitUntil: 'networkidle' });
    await page.evaluate((s) => {
      localStorage.setItem('tenantId', '1');
      localStorage.setItem('actingAs', s.as);
      if (s.screen) localStorage.setItem('screenTenant', '1');
      if (s.mode) localStorage.setItem('mode', s.mode);
      else localStorage.removeItem('mode');
    }, opts);
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(opts.wait || 1300);

    if (opts.clickTab != null) {
      const tabs = await page.$$('.tabbar button');
      if (tabs[opts.clickTab]) await tabs[opts.clickTab].click();
      await page.waitForTimeout(900);
    }
    if (opts.clickText) {
      const btn = await page.$(`text=${opts.clickText}`);
      if (btn) { await btn.click(); await page.waitForTimeout(900); }
    }

    await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: !!opts.full });
    const text = await page.evaluate(() => document.body.innerText.slice(0, 340));
    console.log(`\n━━ ${name} ━━`);
    console.log(text.split('\n').filter(Boolean).slice(0, 11).join(' | '));
    await ctx.close();
  };

  // 家长端各页
  await shot('11-shop-manage', { as: '1', clickTab: 2 });
  await shot('12-shop-window', { as: '1', clickTab: 2, clickText: '兑换时段' });
  await shot('13-board', { as: '1', clickTab: 3 });
  await shot('14-family', { as: '1', clickTab: 4 });
  await shot('15-tasks', { as: '1', clickTab: 1, full: true });

  // 孩子端成长页
  await shot('16-kid-growth', { as: '4', clickTab: 2, full: true });

  // 大屏各页
  await shot('17-screen-growth', { as: '1', screen: true, mode: 'screen', viewport: { width: 1280, height: 720 }, mobile: false, clickText: '成长曲线' });
  await shot('18-screen-achieve', { as: '1', screen: true, mode: 'screen', viewport: { width: 1280, height: 720 }, mobile: false, clickText: '成就墙' });

  await browser.close();
  if (errors.length) {
    console.log('\n⚠️ 错误：');
    [...new Set(errors)].forEach((e) => console.log('  ' + e.slice(0, 160)));
  } else console.log('\n✓ 无控制台错误');
})();