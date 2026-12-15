/**
 * 将 package-lock.json 中的镜像源 URL 替换为官方 registry
 * npm 官方源的 tarball 路径规则与镜像一致，替换是安全的
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOCK = path.join(__dirname, '..', 'package-lock.json');

const MIRROR = 'https://registry.npmmirror.com/';
const OFFICIAL = 'https://registry.npmjs.org/';

const raw = fs.readFileSync(LOCK, 'utf8');
const before = (raw.match(/registry\.npmmirror\.com/g) || []).length;
const updated = raw.split(MIRROR).join(OFFICIAL);
const after = (updated.match(/registry\.npmmirror\.com/g) || []).length;

if (before > 0) {
  JSON.parse(updated); // 先验证 JSON 合法性再写入
  fs.writeFileSync(LOCK, updated);
}

console.log(`替换前 npmmirror 引用: ${before}`);
console.log(`替换后 npmmirror 引用: ${after}`);

const lock = JSON.parse(fs.readFileSync(LOCK, 'utf8'));
const hosts = {};
for (const p of Object.values(lock.packages)) {
  if (!p.resolved) continue;
  try {
    const h = new URL(p.resolved).host;
    hosts[h] = (hosts[h] || 0) + 1;
  } catch { /* 忽略非法 URL */ }
}
console.log('\nresolved 域名分布:');
Object.entries(hosts).forEach(([h, c]) => console.log(`  ${h}: ${c} 处`));

if (after > 0) {
  console.error('\n✗ 仍有镜像源残留');
  process.exit(1);
}
console.log('\n✓ lock 文件已全部指向官方源');
