/**
 * 服务入口
 */
import express from 'express';
import cors from 'cors';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import coreRoutes from './routes/core.routes.js';
import mallRoutes from './routes/mall.routes.js';
import aiRoutes from './routes/ai.routes.js';
import { sweepDeposits } from './core.js';
import { db } from './db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 5178);

/**
 * 首次启动自动初始化演示数据
 * 部署到全新环境（如沙箱）时数据库为空，没有家庭就无法进入应用。
 * 仅在检测不到任何家庭时执行一次，不会覆盖已有数据。
 */
async function ensureSeedData() {
  try {
    const count = db.prepare('SELECT COUNT(*) c FROM tenant').get().c;
    if (count > 0) return false;
    console.log('[init] 检测到空数据库，初始化演示数据…');
    const { seedDemoData } = await import('./seed.js');
    seedDemoData();
    return true;
  } catch (e) {
    console.error('[init] 初始化演示数据失败:', e.message);
    return false;
  }
}

// 启动前确保有可用数据（不影响已有数据）
await ensureSeedData();

const app = express();
app.use(cors());
app.use(express.json({ limit: '10mb' }));

app.get('/api/health', (req, res) => res.json({ ok: true, ts: new Date().toISOString() }));

app.use('/api', coreRoutes);
app.use('/api', mallRoutes);
app.use('/api', aiRoutes);

// 生产构建产物
// 部署时构建产物可能被当作 build output 排除，因此同时保留一份在 public/ 下
const distCandidates = [
  path.join(__dirname, '..', 'web', 'dist'),
  path.join(__dirname, '..', 'public'),
];
const dist = distCandidates.find((d) => fs.existsSync(path.join(d, 'index.html')));
if (dist) {
  console.log(`[serve] 静态资源目录: ${dist}`);
  app.use(express.static(dist));
  app.get('*', (req, res) => res.sendFile(path.join(dist, 'index.html')));
} else {
  console.warn('[serve] 未找到前端构建产物，仅提供 API。开发模式请运行 npm run dev');
  app.get('/', (req, res) => res.status(503).send('前端尚未构建，请运行 npm run build'));
}

// 定时任务：定期到期结算 + 冻结过期
setInterval(() => {
  try { sweepDeposits(); } catch (e) { console.error('[sweep:deposit]', e.message); }
}, 60 * 1000);

app.use((err, req, res, next) => {
  console.error('[error]', err);
  res.status(500).json({ error: '服务器内部错误', message: err.message });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`\n  积分任务管理 · 服务已启动`);
  console.log(`  → http://localhost:${PORT}\n`);
});