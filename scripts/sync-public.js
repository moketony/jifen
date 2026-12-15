/**
 * 把 web/dist 的构建产物同步到 public/
 *
 * 部署时构建产物可能被当作 build output 排除上传，
 * 因此保留一份在 public/ 下（server 会优先读取该目录）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'web', 'dist');
const DEST = path.join(ROOT, 'public');

if (!fs.existsSync(path.join(SRC, 'index.html'))) {
  console.error('[sync] 未找到 web/dist，请先运行 vite build');
  process.exit(1);
}

// 清空目标目录
fs.rmSync(DEST, { recursive: true, force: true });
fs.mkdirSync(DEST, { recursive: true });

// 递归复制
function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}
copyDir(SRC, DEST);

const count = fs.readdirSync(DEST, { recursive: true }).length;
console.log(`[sync] 已同步构建产物到 public/（${count} 个文件）`);
