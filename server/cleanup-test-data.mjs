/**
 * 清理测试残留数据
 * 保留：真实家庭（#1 我们家）与用户手动创建的家庭
 * 用法：node server/cleanup-test-data.mjs [--keep "名字1,名字2"]
 */
import { db } from './db.js';

const argIdx = process.argv.indexOf('--keep');
const keepNames = argIdx > -1
  ? process.argv[argIdx + 1].split(',').map((s) => s.trim()).filter(Boolean)
  : [];

// 测试套件固定使用的家庭名
const TEST_NAMES = new Set([
  '测试家庭', '另一家', 'UI测试家庭', '深度测试家庭', '他人家',
  '续存测试', '累计测试', '周界测试', '周界', '调试',
]);

const all = db.prepare('SELECT id,name FROM tenant ORDER BY id').all();
const toDelete = all.filter((t) => TEST_NAMES.has(t.name) && !keepNames.includes(t.name));
const keep = all.filter((t) => !toDelete.includes(t));

if (!toDelete.length) {
  console.log('✓ 没有需要清理的测试数据');
  process.exit(0);
}

console.log(`准备清理 ${toDelete.length} 个测试家庭：`);
toDelete.forEach((t) => console.log(`  #${t.id} ${t.name}`));
console.log(`\n保留 ${keep.length} 个：`);
keep.forEach((t) => console.log(`  #${t.id} ${t.name}`));

// 账本有不可删除触发器，需先移除再重建
db.exec('DROP TRIGGER IF EXISTS trg_ledger_no_delete;');
const tables = ['redemption', 'deposit', 'savings_goal', 'appeal', 'task_submission',
  'achievement', 'streak', 'notification', 'mall_freeze', 'penalty_rule',
  'redeem_window', 'screen_message', 'ai_report', 'audit_log',
  'point_ledger', 'task', 'reward', 'member', 'level'];

const run = db.transaction(() => {
  for (const t of toDelete) {
    for (const tb of tables) db.prepare(`DELETE FROM ${tb} WHERE tenant_id=?`).run(t.id);
    db.prepare('DELETE FROM tenant WHERE id=?').run(t.id);
  }
});
run();

// 重建触发器
db.exec(`
CREATE TRIGGER IF NOT EXISTS trg_ledger_no_delete
BEFORE DELETE ON point_ledger
BEGIN
  SELECT RAISE(ABORT, '积分账本不可删除，如需修正请使用冲正');
END;`);

console.log(`\n✓ 清理完成，剩余 ${db.prepare('SELECT COUNT(*) c FROM tenant').get().c} 个家庭`);
