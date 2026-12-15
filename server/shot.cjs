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

  const shot = async (name, path, opts = {}) => {
    const ctx = await browser.newContext({
      viewport: opts.viewport || { width: 420, height: 880 },
      deviceScaleFactor: 2,
      isMobile: opts.mobile !== false,
      hasTouch: opts.mobile !== false,
    });
    const page = await ctx.newPage();
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`[${name}] ${m.text()}`); });
    page.on('pageerror', (e) => errors.push(`[${name}] PAGEERROR ${e.message}`));

    await page.goto('http://localhost:5173' + path, { waitUntil: 'networkidle' });
    if (opts.setup) await opts.setup(page);
    await page.waitForTimeout(opts.wait || 1200);

    await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: !!opts.full });
    const text = await page.evaluate(() => document.body.innerText.slice(0, 400));
    console.log(`\n━━ ${name} ━━`);
    console.log(text.split('\n').filter(Boolean).slice(0, 14).join(' | '));
    await ctx.close();
  };

  // 1. 家庭入口
  await shot('01-gate', '/');

  // 2. 直接进入家长端（注入本地状态）
  const seed = {
    tenantId: '1', actingAs: '1',
  };
  await shot('02-parent-home', '/', {
    setup: async (page) => {
      await page.evaluate((s) => {
        localStorage.setItem('tenantId', s.tenantId);
        localStorage.setItem('actingAs', s.actingAs);
      }, seed);
      await page.reload({ waitUntil: 'networkidle' });
    },
  });

  // 3. 孩子端
  await shot('03-kid-today', '/', {
    setup: async (page) => {
      await page.evaluate(() => {
        localStorage.setItem('tenantId', '1');
        localStorage.setItem('actingAs', '4');
      });
      await page.reload({ waitUntil: 'networkidle' });
    },
  });

  // 4. 商城
  await shot('04-kid-shop', '/', {
    setup: async (page) => {
      await page.evaluate(() => {
        localStorage.setItem('tenantId', '1');
        localStorage.setItem('actingAs', '4');
      });
      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForTimeout(800);
      const tabs = await page.$$('.tabbar button');
      if (tabs[1]) await tabs[1].click();
    },
  });

  // 5. 大屏
  await shot('05-screen', '/', {
    viewport: { width: 1280, height: 720 },
    mobile: false,
    setup: async (page) => {
      await page.evaluate(() => {
        localStorage.setItem('mode', 'screen');
        localStorage.setItem('screenTenant', '1');
      });
      await page.reload({ waitUntil: 'networkidle' });
    },
  });

  await browser.close();

  if (errors.length) {
    console.log('\n⚠️ 控制台错误：');
    [...new Set(errors)].forEach((e) => console.log('  ' + e.slice(0, 180)));
  } else {
    console.log('\n✓ 无控制台错误');
  }
  console.log(`\n截图已保存到 ${OUT}`);
})();