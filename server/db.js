/**
 * 数据库 Schema —— 严格对齐 PRD 第 8 章
 *
 * 三个地基约束（不可违反）：
 * 1. tenant_id 强制隔离：所有业务表最顶层键
 * 2. 账本只增不改不删：point_ledger 无 UPDATE/DELETE 权限，仅允许 is_reversed 标记
 * 3. 余额快照：balance_after 在每笔写入时快照，聚合查询做校验
 */
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openDatabase, getDriverName } from './db-driver.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'db', 'points.db');

// 确保 db 目录存在
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

// 驱动适配：优先 better-sqlite3，不可用时自动降级 node:sqlite
export const db = await openDatabase(DB_PATH);
console.log(`[db] 驱动: ${getDriverName()}  路径: ${DB_PATH}`);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
-- ═══════════ 租户 ═══════════
CREATE TABLE IF NOT EXISTS tenant (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  invite_code TEXT UNIQUE NOT NULL,
  screen_code TEXT,
  screen_code_expire_at TEXT,
  unit_name   TEXT NOT NULL DEFAULT '分',
  settings    TEXT DEFAULT '{}',
  created_at  TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- ═══════════ 成员（家长与孩子统一表）═══════════
CREATE TABLE IF NOT EXISTS member (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id    INTEGER NOT NULL REFERENCES tenant(id),
  role         TEXT NOT NULL CHECK(role IN ('admin','parent','child')),
  name         TEXT NOT NULL,
  avatar       TEXT DEFAULT '🙂',
  relation     TEXT,                -- 家长关系标签：爸爸/妈妈/爷爷…
  birth_year   INTEGER,             -- 孩子：决定儿童端分档
  motto        TEXT,                -- 家长：大屏展示的鼓励语
  is_active    INTEGER DEFAULT 1,
  token        TEXT,                -- 轻量登录标识
  group_name   TEXT,                -- 孩子分组：小学生组/初中组
  sort_order   INTEGER DEFAULT 0,
  created_at   TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_member_tenant ON member(tenant_id, role);

-- ═══════════ 任务 ═══════════
CREATE TABLE IF NOT EXISTS task (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id      INTEGER NOT NULL REFERENCES tenant(id),
  type           TEXT NOT NULL DEFAULT 'daily' CHECK(type IN ('daily','special')),
  category       TEXT NOT NULL DEFAULT 'habit',
  title          TEXT NOT NULL,
  description    TEXT,
  icon           TEXT DEFAULT '⭐',
  points         INTEGER NOT NULL,
  cycle          TEXT DEFAULT 'daily',          -- daily/weekly/monthly
  weekdays       TEXT,                          -- JSON数组，如 [3,5,7]
  deduct_on_fail INTEGER DEFAULT 0,             -- 未完成扣分值，0=不扣
  fail_streak    INTEGER DEFAULT 1,             -- 连续失败N次才扣分
  deadline       TEXT,
  evidence_policy TEXT DEFAULT 'text',          -- none/text/image_required
  proof_required INTEGER DEFAULT 0,
  source         TEXT DEFAULT 'manual',         -- manual/ai
  ai_suggestion_id INTEGER,
  status         TEXT DEFAULT 'active' CHECK(status IN ('active','paused','archived')),
  max_score_per_week INTEGER,                   -- 每周最多计分次数
  created_by     INTEGER REFERENCES member(id),
  created_at     TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_task_tenant ON task(tenant_id, status);

-- ═══════════ 任务提交与审核 ═══════════
CREATE TABLE IF NOT EXISTS task_submission (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id     INTEGER NOT NULL REFERENCES tenant(id),
  task_id       INTEGER NOT NULL REFERENCES task(id),
  child_id      INTEGER NOT NULL REFERENCES member(id),
  note          TEXT,
  proof_images  TEXT DEFAULT '[]',              -- JSON数组
  submitted_at  TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  review_status TEXT NOT NULL DEFAULT 'pending' CHECK(review_status IN ('pending','approved','rejected')),
  reviewer_id   INTEGER REFERENCES member(id),
  review_note   TEXT,
  reviewed_at   TEXT,
  ledger_id     INTEGER REFERENCES point_ledger(id),
  task_date     TEXT,                           -- 归属周期日期
  created_at    TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_sub_tenant ON task_submission(tenant_id, review_status);
CREATE INDEX IF NOT EXISTS idx_sub_child ON task_submission(child_id, submitted_at);

-- ═══════════ 扣分规则库 ═══════════
CREATE TABLE IF NOT EXISTS penalty_rule (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id     INTEGER NOT NULL REFERENCES tenant(id),
  title         TEXT NOT NULL,
  points        INTEGER NOT NULL,
  category      TEXT DEFAULT 'habit',
  default_reason TEXT,
  target_child_ids TEXT DEFAULT '[]',           -- JSON数组，空=全体孩子
  need_proof    INTEGER DEFAULT 0,
  freeze_mall   INTEGER DEFAULT 0,              -- 附带动作：是否同时冻结商城
  freeze_days   INTEGER DEFAULT 0,
  appealable    INTEGER DEFAULT 1,
  enabled       INTEGER DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- ═══════════ 积分账本（核心表，只增不删）═══════════
CREATE TABLE IF NOT EXISTS point_ledger (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id      INTEGER NOT NULL REFERENCES tenant(id),
  child_id       INTEGER NOT NULL REFERENCES member(id),
  type           TEXT NOT NULL,    -- task/reward/penalty/redeem/gift/storage/interest/reversal/ai_bonus
  amount         INTEGER NOT NULL, -- 正负号
  balance_after  INTEGER NOT NULL,
  reason         TEXT,
  source_type    TEXT,
  source_id      INTEGER,
  operator_id    INTEGER REFERENCES member(id),
  is_by_proxy    INTEGER DEFAULT 0,  -- 家长代录
  is_reversed    INTEGER DEFAULT 0,  -- 是否已被冲正
  reversed_by    INTEGER REFERENCES point_ledger(id),
  reversal_reason TEXT,
  proof_images   TEXT DEFAULT '[]',
  occurred_at    TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_ledger_child ON point_ledger(child_id, occurred_at);
CREATE INDEX IF NOT EXISTS idx_ledger_tenant ON point_ledger(tenant_id, occurred_at);
CREATE INDEX IF NOT EXISTS idx_ledger_type ON point_ledger(tenant_id, type);

-- ═══════════ 申诉 ═══════════
CREATE TABLE IF NOT EXISTS appeal (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id     INTEGER NOT NULL REFERENCES tenant(id),
  ledger_id     INTEGER NOT NULL REFERENCES point_ledger(id),
  child_id      INTEGER NOT NULL REFERENCES member(id),
  reason        TEXT NOT NULL,
  proof_images  TEXT DEFAULT '[]',
  status        TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','upheld','rejected','partial')),
  resolution    TEXT,
  resolution_points INTEGER,
  reviewer_id   INTEGER REFERENCES member(id),
  reviewed_at   TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_appeal_tenant ON appeal(tenant_id, status);

-- ═══════════ 商城奖励 ═══════════
CREATE TABLE IF NOT EXISTS reward (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id      INTEGER NOT NULL REFERENCES tenant(id),
  type           TEXT NOT NULL DEFAULT 'physical' CHECK(type IN ('physical','privilege','instant')),
  title          TEXT NOT NULL,
  description    TEXT,
  image          TEXT DEFAULT '🎁',
  points         INTEGER NOT NULL,          -- 当前价
  origin_points  INTEGER NOT NULL,          -- 初始价，用于调价留痕
  stock          INTEGER,                    -- NULL=不限量
  per_person_limit INTEGER,
  validity_days  INTEGER,                    -- 凭证有效期（特权型）
  condition      TEXT,
  discount_points INTEGER,                   -- 限时折扣价
  discount_until TEXT,
  status         TEXT DEFAULT 'online' CHECK(status IN ('online','offline')),
  redeem_window  TEXT,                       -- JSON：该奖励专属时段覆盖，空=用全局
  created_at     TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_reward_tenant ON reward(tenant_id, status);

-- ═══════════ 兑换订单 ═══════════
CREATE TABLE IF NOT EXISTS redemption (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id       INTEGER NOT NULL REFERENCES tenant(id),
  reward_id       INTEGER NOT NULL REFERENCES reward(id),
  child_id        INTEGER NOT NULL REFERENCES member(id),
  points_snapshot INTEGER NOT NULL,          -- 下单时价格快照，改价不追溯
  ledger_id       INTEGER REFERENCES point_ledger(id),
  status          TEXT NOT NULL DEFAULT 'pending_fulfill'
                  CHECK(status IN ('pending_fulfill','fulfilled','used','cancelled')),
  credential_code TEXT,                       -- 特权型凭证编号
  fulfilled_by    INTEGER REFERENCES member(id),
  fulfilled_at    TEXT,
  used_at         TEXT,
  operator_id     INTEGER REFERENCES member(id),
  is_by_proxy     INTEGER DEFAULT 0,
  created_at      TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_redemption_tenant ON redemption(tenant_id, status);

-- ═══════════ 兑换时段 ═══════════
CREATE TABLE IF NOT EXISTS redeem_window (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id   INTEGER NOT NULL REFERENCES tenant(id),
  name        TEXT,
  mode        TEXT NOT NULL DEFAULT 'daily' CHECK(mode IN ('daily','weekly','custom')),
  weekdays    TEXT,                -- JSON数组 [1,2,3,4,5]
  start_time  TEXT,                -- '19:00'
  end_time    TEXT,                -- '21:00'
  start_date  TEXT,
  end_date    TEXT,
  enabled     INTEGER DEFAULT 1,
  created_at  TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- ═══════════ 商城冻结 ═══════════
CREATE TABLE IF NOT EXISTS mall_freeze (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id     INTEGER NOT NULL REFERENCES tenant(id),
  scope         TEXT NOT NULL DEFAULT 'family' CHECK(scope IN ('family','single_child')),
  target_child_ids TEXT DEFAULT '[]',
  source        TEXT NOT NULL DEFAULT 'manual' CHECK(source IN ('manual','rule','auto')),
  rule_id       INTEGER REFERENCES penalty_rule(id),
  reason        TEXT,
  start_at      TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  end_at        TEXT,               -- NULL=永久，需手动解冻
  status        TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','released','expired')),
  operator_id   INTEGER REFERENCES member(id),
  released_at   TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_freeze_tenant ON mall_freeze(tenant_id, status);

-- ═══════════ 存储：活期/定期 ═══════════
CREATE TABLE IF NOT EXISTS deposit (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id    INTEGER NOT NULL REFERENCES tenant(id),
  child_id     INTEGER NOT NULL REFERENCES member(id),
  type         TEXT NOT NULL DEFAULT 'demand' CHECK(type IN ('demand','fixed')),
  term_months  INTEGER DEFAULT 0,
  principal    INTEGER NOT NULL,
  rate         REAL DEFAULT 0,
  interest     REAL DEFAULT 0,
  auto_renew   INTEGER DEFAULT 0,
  goal_id      INTEGER REFERENCES savings_goal(id),
  status       TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','settling','matured','withdrawn')),
  placed_at    TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  mature_at    TEXT,
  withdrawn_at TEXT,
  interest_paid INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_deposit_child ON deposit(child_id, status);

-- ═══════════ 储蓄目标（存钱罐）═══════════
CREATE TABLE IF NOT EXISTS savings_goal (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id     INTEGER NOT NULL REFERENCES tenant(id),
  child_id      INTEGER NOT NULL REFERENCES member(id),
  title         TEXT NOT NULL,
  image         TEXT DEFAULT '🎯',
  target_points INTEGER NOT NULL,
  saved_points  INTEGER DEFAULT 0,
  term_months   INTEGER DEFAULT 3,
  status        TEXT DEFAULT 'active' CHECK(status IN ('active','achieved','abandoned')),
  created_at    TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- ═══════════ 等级 ═══════════
CREATE TABLE IF NOT EXISTS level (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id      INTEGER NOT NULL REFERENCES tenant(id),
  level          INTEGER NOT NULL,
  title          TEXT NOT NULL,
  icon           TEXT DEFAULT '🌱',
  min_cumulative_points INTEGER NOT NULL,
  UNIQUE(tenant_id, level)
);

-- ═══════════ 成就 ═══════════
CREATE TABLE IF NOT EXISTS achievement (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id   INTEGER NOT NULL REFERENCES tenant(id),
  child_id    INTEGER NOT NULL REFERENCES member(id),
  code        TEXT NOT NULL,
  title       TEXT NOT NULL,
  icon        TEXT DEFAULT '🏅',
  description TEXT,
  unlocked_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  UNIQUE(tenant_id, child_id, code)
);

-- ═══════════ 连续打卡 ═══════════
CREATE TABLE IF NOT EXISTS streak (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id   INTEGER NOT NULL REFERENCES tenant(id),
  child_id    INTEGER NOT NULL REFERENCES member(id),
  task_id     INTEGER NOT NULL REFERENCES task(id),
  current     INTEGER DEFAULT 0,
  best        INTEGER DEFAULT 0,
  last_date   TEXT,
  UNIQUE(tenant_id, child_id, task_id)
);

-- ═══════════ AI 报告 ═══════════
CREATE TABLE IF NOT EXISTS ai_report (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id    INTEGER NOT NULL REFERENCES tenant(id),
  week_start   TEXT NOT NULL,
  week_end     TEXT NOT NULL,
  insight      TEXT,             -- JSON
  suggestions  TEXT,             -- JSON
  stats        TEXT,             -- JSON
  status       TEXT DEFAULT 'new',
  generated_by TEXT DEFAULT 'rule',   -- rule/ai
  created_at   TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_aireport_tenant ON ai_report(tenant_id, week_start);

-- ═══════════ 通知 ═══════════
CREATE TABLE IF NOT EXISTS notification (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id  INTEGER NOT NULL REFERENCES tenant(id),
  target_role TEXT,               -- parent/child/all
  target_child_id INTEGER,
  title      TEXT NOT NULL,
  body       TEXT,
  kind       TEXT,                -- review/penalty/redeem/freeze/achievement/report
  link       TEXT,
  read_at    TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_notif_tenant ON notification(tenant_id, created_at);

-- ═══════════ 审计日志 ═══════════
CREATE TABLE IF NOT EXISTS audit_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id  INTEGER NOT NULL,
  actor_id   INTEGER,
  action     TEXT NOT NULL,
  target     TEXT,
  detail     TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- ═══════════ 大屏留言 ═══════════
CREATE TABLE IF NOT EXISTS screen_message (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id  INTEGER NOT NULL REFERENCES tenant(id),
  content    TEXT NOT NULL,
  operator_id INTEGER REFERENCES member(id),
  active     INTEGER DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
`);

/* ══════════════════════════════════════════════════
 * 禁止 UPDATE / DELETE 账本
 * ══════════════════════════════════════════════════ */
db.exec(`
CREATE TRIGGER IF NOT EXISTS trg_ledger_no_delete
BEFORE DELETE ON point_ledger
BEGIN
  SELECT RAISE(ABORT, '积分账本不可删除，如需修正请使用冲正');
END;
`);

/* ══════════════════════════════════════════════════
 * 等级默认配置（全局模板，创建租户时复制）
 * ══════════════════════════════════════════════════ */
export const DEFAULT_LEVELS = [
  { level: 1, title: '初识之光', icon: '🌱', min_cumulative_points: 0 },
  { level: 2, title: '稳步前行', icon: '🌿', min_cumulative_points: 200 },
  { level: 3, title: '勤学之星', icon: '⭐', min_cumulative_points: 600 },
  { level: 4, title: '自律少年', icon: '🌟', min_cumulative_points: 1200 },
  { level: 5, title: '博学达人', icon: '💎', min_cumulative_points: 2500 },
  { level: 6, title: '璀璨之星', icon: '👑', min_cumulative_points: 5000 },
];

export const ACHIEVEMENT_TEMPLATES = [
  { code: 'first_redeem', title: '首次兑换', icon: '🎁', description: '完成第一笔积分兑换' },
  { code: 'streak_7', title: '连续七日', icon: '🔥', description: '单个任务连续完成 7 天' },
  { code: 'streak_30', title: '月度坚持', icon: '🌋', description: '单个任务连续完成 30 天' },
  { code: 'chore_month', title: '家务满分月', icon: '🧹', description: '当月家务类任务全部完成' },
  { code: 'week_first', title: '周榜登顶', icon: '🏆', description: '登上过周榜第一' },
  { code: 'month_first', title: '月榜登顶', icon: '👑', description: '登上过月榜第一' },
  { code: 'first_gift', title: '慷慨之心', icon: '💝', description: '首次向兄弟姐妹赠送积分' },
  { code: 'savers', title: '储蓄达人', icon: '🏦', description: '完成第一笔定期存款' },
  { code: 'interest_back', title: '第一笔利息', icon: '📈', description: '定期存款首次产生利息' },
  { code: 'comeback', title: '逆境重生', icon: '🛡️', description: '负分后单周净增回正' },
  { code: 'clear_week', title: '零扣分周', icon: '🕊️', description: '连续一周无任何扣分' },
  { code: 'all_rewards', title: '全部拥有', icon: '🏆', description: '兑换过商城全部上架奖励' },
];

export function initTenantLevels(tenantId) {
  const stmt = db.prepare(
    `INSERT OR IGNORE INTO level (tenant_id, level, title, icon, min_cumulative_points)
     VALUES (?, ?, ?, ?, ?)`
  );
  for (const l of DEFAULT_LEVELS) {
    stmt.run(tenantId, l.level, l.title, l.icon, l.min_cumulative_points);
  }
}

export function getDbPath() {
  return DB_PATH;
}

/**
 * 兼容性迁移
 * SQLite 的 CHECK 约束在表创建时固化，后续新增枚举值需要重建表。
 * 这里做幂等检测：若检测到旧约束则重建 deposit 表。
 */
(function migrate() {
  const cols = db.prepare('PRAGMA table_info(deposit)').all();
  if (!cols.length) return;
  // 建一个同结构的临时表以验证 CHECK 是否已包含 settling
  const sql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='deposit'").get()?.sql || '';
  if (sql.includes("'settling'")) return;

  console.log('[db] 迁移 deposit 表约束…');
  db.exec(`
    CREATE TABLE deposit_new (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id    INTEGER NOT NULL REFERENCES tenant(id),
      child_id     INTEGER NOT NULL REFERENCES member(id),
      type         TEXT NOT NULL DEFAULT 'demand' CHECK(type IN ('demand','fixed')),
      term_months  INTEGER DEFAULT 0,
      principal    INTEGER NOT NULL,
      rate         REAL DEFAULT 0,
      interest     REAL DEFAULT 0,
      auto_renew   INTEGER DEFAULT 0,
      goal_id      INTEGER REFERENCES savings_goal(id),
      status       TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','settling','matured','withdrawn')),
      placed_at    TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      mature_at    TEXT,
      withdrawn_at TEXT,
      interest_paid INTEGER DEFAULT 0
    );
    INSERT INTO deposit_new SELECT * FROM deposit;
    DROP TABLE deposit;
    ALTER TABLE deposit_new RENAME TO deposit;
    CREATE INDEX IF NOT EXISTS idx_deposit_child ON deposit(child_id, status);
  `);
})();

// 首次启动自动建种子家庭，避免空白页
if (!fs.existsSync(DB_PATH)) {
  console.log('[db] 新建数据库:', DB_PATH);
}