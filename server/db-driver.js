/**
 * SQLite 驱动适配层
 *
 * 背景：better-sqlite3 需要原生模块编译，在部分部署环境（Linux 容器、只读文件系统）
 * 会安装或编译失败。Node 22 内置了 node:sqlite，无需编译，是可靠的降级方案。
 *
 * 策略：优先 better-sqlite3，不可用时自动降级到 node:sqlite，
 *        对上层暴露一致的 API（prepare/run/get/all/exec/pragma/transaction）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

let Driver = null;
let driverName = '';

/* ═════════ node:sqlite 适配器 ═════════ */

function createNodeSqlite(file) {
  const { DatabaseSync } = require('node:sqlite');

  class Stmt {
    constructor(stmt) { this.s = stmt; }
    run(...args) {
      const r = this.s.run(...args);
      // node:sqlite 返回 { changes, lastInsertRowid }
      return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
    }
    get(...args) { return this.s.get(...args); }
    all(...args) { return this.s.all(...args); }
  }

  class Db {
    constructor(f) {
      this.raw = new DatabaseSync(f);
      this.isNodeSqlite = true;
    }
    prepare(sql) { return new Stmt(this.raw.prepare(sql)); }
    exec(sql) { return this.raw.exec(sql); }
    pragma(str) {
      // 设置型 pragma（如 journal_mode = WAL / foreign_keys = ON）
      // node:sqlite 的 exec 不支持 PRAGMA 赋值语法，需用 prepare().run()
      try {
        const [key, ...rest] = String(str).split('=');
        if (rest.length > 0) {
          const value = rest.join('=').trim();
          this.raw.prepare(`PRAGMA ${key.trim()} = ${value}`).run();
          return [];
        }
        return this.raw.prepare(`PRAGMA ${str}`).all();
      } catch {
        return [];
      }
    }
    transaction(fn) {
      return (...args) => {
        this.raw.exec('BEGIN');
        try {
          const r = fn(...args);
          this.raw.exec('COMMIT');
          return r;
        } catch (e) {
          try { this.raw.exec('ROLLBACK'); } catch { /* ignore */ }
          throw e;
        }
      };
    }
    close() { try { this.raw.close(); } catch { /* ignore */ } }
  }
  return new Db(file);
}

/* ═════════ 驱动选择 ═════════ */

export async function openDatabase(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    const { default: BetterSqlite3 } = await import('better-sqlite3');
    const db = new BetterSqlite3(file);
    driverName = 'better-sqlite3';
    return db;
  } catch (e) {
    console.warn('[db] better-sqlite3 不可用，降级到 node:sqlite（原因：' + e.message.split('\n')[0] + '）');
    driverName = 'node:sqlite';
    return createNodeSqlite(file);
  }
}

export function getDriverName() {
  return driverName;
}
