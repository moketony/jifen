/**
 * 通过 GitHub REST API 上传代码（绕过 git 协议）
 *
 * 背景：本机网络环境无法直连 github.com（git 协议必需域名），
 *       但 api.github.com 可用。因此改用 Contents API 逐文件上传。
 *
 * 用法：
 *   GITHUB_TOKEN=xxx node scripts/push-via-api.js
 *   或 node scripts/push-via-api.js --token xxx
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

const REPO = 'moketony/jifen';
const BRANCH = 'main';
const API = `https://api.github.com/repos/${REPO}/contents`;

/* ── 取 token ── */
function getToken() {
  const argIdx = process.argv.indexOf('--token');
  if (argIdx > -1 && process.argv[argIdx + 1]) return process.argv[argIdx + 1];
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN;
  if (process.env.GH_TOKEN) return process.env.GH_TOKEN;
  return null;
}

const TOKEN = getToken();
if (!TOKEN) {
  console.error('需要 GitHub Token。请设置环境变量 GITHUB_TOKEN，或用 --token 参数传入。');
  console.error('Token 需具备 repo 权限：https://github.com/settings/tokens');
  process.exit(1);
}

const headers = {
  Authorization: `Bearer ${TOKEN}`,
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'User-Agent': 'jifen-push-script',
};

async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  if (!res.ok) {
    const err = new Error(data?.message || `HTTP ${res.status}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

/* ── 收集待上传文件（复用 git 的忽略规则）── */
function collectFiles() {
  // git ls-files -z 输出原始字节，避免中文名被转义
  const raw = execSync('git ls-files -z', { cwd: ROOT, encoding: 'buffer' });
  return raw.toString('utf8').split('\0').filter(Boolean).map((f) => ({
    path: f,
    abs: path.join(ROOT, f),
  }));
}

/* ── 上传单个文件 ── */
async function uploadFile(file) {
  const content = fs.readFileSync(file.abs);
  const body = {
    message: `chore: 更新 ${file.path}`,
    content: content.toString('base64'),
    branch: BRANCH,
  };

  // 先尝试 PUT（创建或更新）
  try {
    const res = await api('PUT', `${API}/${encodeURI(file.path)}`, body);
    return { ok: true, action: res.content?.sha ? 'updated' : 'created' };
  } catch (e) {
    if (e.status === 422) {
      // 已存在则删除后重建（Contents API 不支持直接改内容，删除重建最可靠）
      const existing = await api('GET', `${API}/${encodeURI(file.path)}?ref=${BRANCH}`);
      await api('DELETE', `${API}/${encodeURI(file.path)}`, {
        message: 'chore: 重建文件', sha: existing.sha, branch: BRANCH,
      });
      const res2 = await api('PUT', `${API}/${encodeURI(file.path)}`, body);
      return { ok: true, action: 'recreated' };
    }
    throw e;
  }
}
/* ── 确保分支存在 ── */
async function ensureBranch() {
  try {
    const ref = await api('GET', `https://api.github.com/repos/${REPO}/git/ref/heads/${BRANCH}`);
    console.log(`分支 ${BRANCH} 已存在: ${ref.object.sha.slice(0, 8)}\n`);
    return true;
  } catch (e) {
    if (e.status !== 404) throw e;
    console.log(`分支 ${BRANCH} 不存在，尝试基于默认分支创建…`);
    try {
      const repo = await api('GET', `https://api.github.com/repos/${REPO}`);
      const baseRef = await api('GET', `https://api.github.com/repos/${REPO}/git/ref/heads/${repo.default_branch}`);
      await api('POST', `https://api.github.com/repos/${REPO}/git/refs`, {
        ref: `refs/heads/${BRANCH}`,
        sha: baseRef.object.sha,
      });
      console.log(`  ✓ 已创建分支 ${BRANCH}\n`);
      return true;
    } catch (e2) {
      console.log(`  ✗ 创建分支失败: ${e2.message}`);
      return false;
    }
  }
}

/* ── 主流程 ── */
async function main() {
  console.log(`仓库: ${REPO}  分支: ${BRANCH}\n`);

  // 校验身份
  const user = await api('GET', 'https://api.github.com/user');
  console.log(`认证身份: ${user.login}\n`);

  // 确认对目标仓库有写权限
  const repo = await api('GET', `https://api.github.com/repos/${REPO}`);
  const canPush = repo.permissions?.push;
  console.log(`仓库权限: push=${canPush ? '✓' : '✗ 无权限'}\n`);
  if (!canPush) {
    console.error('当前 Token 对该仓库无 push 权限，请检查 Token 的 repo scope 与仓库归属。');
    process.exit(1);
  }

  await ensureBranch();

  // 获取当前分支的 commit（用于 DELETE 操作）
  const files = collectFiles();
  console.log(`待上传文件: ${files.length} 个\n`);

  let ok = 0, fail = 0;
  for (const f of files) {
    try {
      const r = await uploadFile(f);
      ok++;
      console.log(`  ✓ ${f.path}  (${r.action})`);
    } catch (e) {
      fail++;
      console.log(`  ✗ ${f.path}  → ${e.message}`);
      if (fail === 1) {
        console.log('\n首个失败详情:', String(JSON.stringify(e.data) || e.message).slice(0, 300));
      }
    }
  }

  console.log(`\n完成: 成功 ${ok}，失败 ${fail}`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error('\n失败:', e.message);
  if (e.data) console.error('详情:', String(JSON.stringify(e.data) || e.message).slice(0, 500));
  process.exit(1);
});
