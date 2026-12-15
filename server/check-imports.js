/**
 * 静态检查：找出所有路由文件中"使用但未导入"或"导入但未使用"的符号
 * 这类遗漏在运行时才会暴露（ReferenceError），属于高危缺陷
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROUTES_DIR = path.join(__dirname, 'routes');

let issues = 0;

function checkFile(file, exportedNames) {
  const src = fs.readFileSync(file, 'utf8');

  // 提取本文件 import 自 core.js / db.js 的符号
  const imported = new Set();
  const importRe = /import\s*\{([^}]+)\}\s*from\s*'([^']+)'/gs;
  let m;
  while ((m = importRe.exec(src))) {
    m[1].split(',').forEach((n) => {
      const name = n.trim().split(/\s+as\s+/).pop().trim();
      if (name) imported.add(name);
    });
  }

  // 本文件定义的符号（函数/常量声明）
  const defined = new Set();
  const defRe = /(?:function|const|let|var|class)\s+([A-Za-z_$][\w$]*)/g;
  while ((m = defRe.exec(src))) defined.add(m[1]);
  // 解构赋值
  const destrRe = /(?:const|let|var)\s*\{([^}]+)\}\s*=/g;
  while ((m = destrRe.exec(src))) {
    m[1].split(',').forEach((n) => {
      const name = n.trim().split(':').pop().trim();
      if (name) defined.add(name);
    });
  }
  // import 进来的也算已定义
  imported.forEach((i) => defined.add(i));

  // 从 core.js 导出的符号里，哪些在本文件被"当函数调用"但未导入
  const calledRe = /(?<![\w.$])([a-zA-Z_$][\w$]*)\s*\(/g;
  const called = new Set();
  while ((m = calledRe.exec(src))) called.add(m[1]);

  const missing = [];
  for (const name of exportedNames) {
    if (called.has(name) && !defined.has(name)) missing.push(name);
  }

  // 反向：导入但全文未使用（可能是残留）
  const unused = [];
  for (const name of imported) {
    if (!exportedNames.has(name)) continue;
    const uses = src.split(new RegExp(`\\b${name.replace(/[$]/g, '\\$')}\\b`)).length - 1;
    if (uses <= 1) unused.push(name); // 只出现在 import 里
  }

  if (missing.length || unused.length) {
    issues += missing.length + unused.length;
    console.log(`\n📄 ${path.basename(file)}`);
    if (missing.length) console.log(`   ❌ 使用但未导入: ${missing.join(', ')}`);
    if (unused.length) console.log(`   ⚠️  导入但未使用: ${unused.join(', ')}`);
  }
  return { missing, unused };
}

/* 收集 core.js 与 db.js 的导出 */
const coreSrc = fs.readFileSync(path.join(__dirname, 'core.js'), 'utf8');
const dbSrc = fs.readFileSync(path.join(__dirname, 'db.js'), 'utf8');
const collectExports = (src) => {
  const set = new Set();
  const re = /export\s+(?:async\s+)?(?:function|const|let|class)\s+([A-Za-z_$][\w$]*)/g;
  let m;
  while ((m = re.exec(src))) set.add(m[1]);
  const re2 = /export\s*\{([^}]+)\}/g;
  while ((m = re2.exec(src))) {
    m[1].split(',').forEach((n) => {
      const name = n.trim().split(/\s+as\s+/).pop().trim();
      if (name) set.add(name);
    });
  }
  return set;
};
const coreExports = collectExports(coreSrc);
const dbExports = collectExports(dbSrc);
const allExports = new Set([...coreExports, ...dbExports]);

console.log(`core.js 导出 ${coreExports.size} 个符号，db.js 导出 ${dbExports.size} 个符号`);
console.log(`扫描 ${fs.readdirSync(ROUTES_DIR).filter((f) => f.endsWith('.js')).length} 个路由文件...\n`);

for (const f of fs.readdirSync(ROUTES_DIR)) {
  if (!f.endsWith('.js')) continue;
  checkFile(path.join(ROUTES_DIR, f), allExports);
}

// 也检查 server 根目录的脚本
for (const f of ['index.js', 'seed.js', 'test.js', 'test-deep.js']) {
  const p = path.join(__dirname, f);
  if (fs.existsSync(p)) checkFile(p, allExports);
}

console.log(`\n${'═'.repeat(46)}`);
console.log(issues === 0 ? '  ✓ 未发现导入问题' : `  发现 ${issues} 处问题`);
console.log(`${'═'.repeat(46)}\n`);
process.exit(issues > 0 ? 1 : 0);