import React, { useState, useEffect } from 'react';
import ReactDOM from 'react-dom/client';
import { api, StoreProvider, useStore } from './lib/store.jsx';
import { toast, Sheet, Field, Empty, AvatarPicker } from './components/ui.jsx';
import { ParentHome, QuickScore, TaskManage } from './pages/parent-home.jsx';
import { ParentShop, ParentBoard, ParentFamily, ParentAI } from './pages/parent.jsx';
import { KidToday, KidShop, KidGrowth, ageTier } from './pages/kid.jsx';
import { Screen } from './pages/screen.jsx';
import './styles.css';

/* ═══════════════ 家庭选择 / 创建 ═══════════════ */
function TenantGate() {
  const { tenantId, useTenant } = useStore();
  const [joinCode, setJoinCode] = useState('');
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [role, setRole] = useState('parent');

  const join = async () => {
    try {
      const t = await api.get(`/tenants/by-code/${joinCode.toUpperCase()}`);
      if (!t) return toast('邀请码无效', 'err');
      useTenant(t.id);
      toast('已加入家庭', 'ok');
    } catch (e) { toast(e.message, 'err'); }
  };

  const create = async () => {
    if (!name.trim()) return toast('请输入家庭名称', 'err');
    try {
      const t = await api.post('/tenants', { name: name.trim() });
      await api.post(`/tenants/${t.id}/members`, {
        role: role === 'child' ? 'child' : 'admin', name: role === 'child' ? '孩子' : '家长',
        avatar: role === 'child' ? '🧒' : '👨', relation: role === 'child' ? '' : '爸爸',
        birthYear: role === 'child' ? new Date().getFullYear() - 8 : null,
      });
      useTenant(t.id);
      toast('家庭创建成功', 'ok');
    } catch (e) { toast(e.message, 'err'); }
  };

  return (
    <div className="page" style={{ paddingTop: 60 }}>
      <div style={{ textAlign: 'center', marginBottom: 30 }}>
        <div style={{ fontSize: 54 }}>🏆</div>
        <h1 style={{ fontSize: 25, fontWeight: 650, margin: '8px 0 6px' }}>积分任务管理</h1>
        <div className="sub">让家庭约定变得可视、可查、可复盘</div>
      </div>

      {creating ? (
        <div className="card">
          <h2 className="sec" style={{ marginTop: 0 }}>创建新家庭</h2>
          <Field label="家庭名称">
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="如：我们家" />
          </Field>
          <Field label="你的身份">
            <div className="row" style={{ gap: 8 }}>
              <button className={`chip ${role === 'parent' ? 'on' : ''}`} style={{ flex: 1, justifyContent: 'center' }}
                onClick={() => setRole('parent')}>我是家长</button>
              <button className={`chip ${role === 'child' ? 'on' : ''}`} style={{ flex: 1, justifyContent: 'center' }}
                onClick={() => setRole('child')}>我是孩子</button>
            </div>
          </Field>
          <button className="btn block" onClick={create}>创建</button>
          <button className="btn sec block" style={{ marginTop: 8 }} onClick={() => setCreating(false)}>返回</button>
        </div>
      ) : (
        <>
          <div className="card">
            <h2 className="sec" style={{ marginTop: 0 }}>加入已有家庭</h2>
            <Field label="家庭邀请码">
              <input value={joinCode} onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                placeholder="6 位邀请码" maxLength={6}
                style={{ letterSpacing: 5, fontSize: 19, textAlign: 'center', fontWeight: 700 }} />
            </Field>
            <button className="btn block" onClick={join}>加入</button>
          </div>
          <button className="btn sec block" onClick={() => setCreating(true)}>创建新家庭</button>
        </>
      )}
    </div>
  );
}

/* ═══════════════ 身份切换 ═══════════════ */
function IdentityBar({ mode, setMode }) {
  const { parents, kids, actingMember, switchRole, tenant } = useStore();
  const [open, setOpen] = useState(false);

  return (
    <>
      <div className="row" style={{
        gap: 8, padding: '9px 16px', background: 'rgba(255,255,255,.94)',
        borderBottom: '1px solid var(--line)', position: 'sticky', top: 0, zIndex: 40,
        backdropFilter: 'blur(12px)',
      }}>
        <button className="row grow" style={{ gap: 7, minWidth: 0 }} onClick={() => setOpen(true)}>
          <span style={{ fontSize: 19 }}>{actingMember?.avatar || '🏠'}</span>
          <span style={{ fontWeight: 600, fontSize: 14 }}>{actingMember?.name || tenant?.name}</span>
          <span className="tiny muted">{actingMember ? (actingMember.role === 'child' ? '孩子端' : '家长端') : '选择身份'}</span>
          <span className="muted" style={{ fontSize: 11 }}>▼</span>
        </button>
        {mode === 'parent' && (
          <div className="row" style={{ gap: 5 }}>
            <button className="btn sec sm" onClick={() => setMode('screen')}>📺 大屏</button>
          </div>
        )}
      </div>

      <Sheet open={open} title="切换身份" onClose={() => setOpen(false)}>
        <div className="tiny muted" style={{ marginBottom: 12 }}>
          家长可代孩子操作，系统会记录为「代录」并在明细中标注
        </div>
        <h3 style={{ fontSize: 14, color: 'var(--t2)', margin: '10px 0 8px' }}>家长</h3>
        <div className="col" style={{ gap: 8 }}>
          {parents.map((p) => (
            <button key={p.id} className="card tight" style={{
              textAlign: 'left', display: 'flex', alignItems: 'center', gap: 10, margin: 0,
              borderColor: actingMember?.id === p.id ? 'var(--ac)' : undefined,
            }} onClick={async () => { await switchRole(p.id); setOpen(false); }}>
              <div className="avatar sm">{p.avatar}</div>
              <div className="grow">
                <div style={{ fontWeight: 600, fontSize: 14.5 }}>{p.name}</div>
                <div className="tiny muted">{p.relation}</div>
              </div>
              {actingMember?.id === p.id && <span className="tag ac">当前</span>}
            </button>
          ))}
        </div>

        <h3 style={{ fontSize: 14, color: 'var(--t2)', margin: '16px 0 8px' }}>孩子</h3>
        <div className="col" style={{ gap: 8 }}>
          {kids.map((k) => (
            <button key={k.id} className="card tight" style={{
              textAlign: 'left', display: 'flex', alignItems: 'center', gap: 10, margin: 0,
              borderColor: actingMember?.id === k.id ? 'var(--ac)' : undefined,
            }} onClick={async () => { await switchRole(k.id); setOpen(false); }}>
              <div className="avatar sm">{k.avatar}</div>
              <div className="grow">
                <div style={{ fontWeight: 600, fontSize: 14.5 }}>{k.name}</div>
                <div className="tiny muted">
                  {k.birth_year ? `${new Date().getFullYear() - k.birth_year} 岁 · ` : ''}
                  {k.balance?.available ?? 0} 分
                </div>
              </div>
              {actingMember?.id === k.id && <span className="tag ac">当前</span>}
            </button>
          ))}
          {kids.length === 0 && <div className="tiny muted">还没有孩子账号</div>}
        </div>
      </Sheet>
    </>
  );
}

/* ═══════════════ 家长端路由 ═══════════════ */
function ParentApp() {
  const { actingMember, actingAs, switchRole } = useStore();
  // tab 持久化：家长刷新后仍停留在原页面
  const [tab, setTabState] = useState(() => localStorage.getItem('parentTab') || 'home');
  const [param, setParam] = useState(null);
  const setTab = (k) => { setTabState(k); localStorage.setItem('parentTab', k); };

  const go = (o) => { setTab(o.tab); setParam(o.sub || o.subId || null); };

  const TABS = [
    { k: 'home', n: '首页', i: '🏠' },
    { k: 'task', n: '任务', i: '📋' },
    { k: 'shop', n: '商城', i: '🎁' },
    { k: 'board', n: '榜单', i: '🏆' },
    { k: 'family', n: '家庭', i: '👪' },
  ];

  // 未选择身份时，默认第一位家长
  useEffect(() => {
    if (!actingAs) {
      const first = useStoreSafe();
      if (first?.parents?.[0]) switchRole(first.parents[0].id);
    }
  }, [actingAs]);

  let content;
  switch (tab) {
    case 'task': content = <TaskManage />; break;
    case 'shop': content = <ParentShop sub={param} />; break;
    case 'board': content = <ParentBoard />; break;
    case 'family': content = <ParentFamily />; break;
    case 'quick': content = <QuickScore />; break;
    case 'rules': content = <QuickScore />; break;
    case 'freeze': content = <ParentFamily />; break;
    case 'appeals': content = <ParentHome go={go} />; break;
    case 'ai': content = <ParentAI />; break;
    default: content = <ParentHome go={go} />;
  }

  return (
    <>
      {content}
      <div className="tabbar">
        {TABS.map((t) => (
          <button key={t.k} className={tab === t.k ? 'on' : ''}
            onClick={() => { setTab(t.k); setParam(null); }}>
            <span className="ic">{t.i}</span>
            {t.n}
          </button>
        ))}
      </div>
    </>
  );
}

function useStoreSafe() {
  try { return useStore(); } catch { return null; }
}

/**
 * 全局兑换状态提示
 * 冻结是家庭层面的状态，孩子无论在哪个页面都应知晓，
 * 否则切到"今日"页就看不到冻结提示，会误以为是自己记错了。
 */
function GlobalRedeemNotice() {
  const { tenantId, actingMember } = useStore();
  const [status, setStatus] = useState(null);

  useEffect(() => {
    if (!tenantId || !actingMember) return;
    let alive = true;
    const load = async () => {
      try {
        const s = await api.get(`/tenants/${tenantId}/redeem-status?childId=${actingMember.id}`);
        if (alive) setStatus(s);
      } catch { /* 忽略 */ }
    };
    load();
    const t = setInterval(load, 30000);
    return () => { alive = false; clearInterval(t); };
  }, [tenantId, actingMember]);

  if (!status || status.ok) return null;

  const isFreeze = status.code === 'FROZEN';
  return (
    <div style={{
      position: 'sticky', top: 0, zIndex: 30,
      background: isFreeze ? '#faeeda' : '#f5f5f4',
      borderBottom: `1px solid ${isFreeze ? '#fac775' : 'var(--line)'}`,
      padding: '9px 16px',
    }}>
      <div className="row" style={{ gap: 8, alignItems: 'flex-start' }}>
        <span style={{ fontSize: 16 }}>{isFreeze ? '🔒' : '🕐'}</span>
        <div className="grow">
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--t1)' }}>
            {isFreeze ? '兑换暂时关闭' : '现在还不能兑换'}
          </div>
          <div className="tiny" style={{ color: 'var(--t2)', lineHeight: 1.45 }}>{status.message}</div>
          {isFreeze && (
            <div className="tiny" style={{ color: 'var(--down)' }}>💪 继续加油攒分，冻结期间也能赚积分</div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ═══════════════ 孩子端路由 ═══════════════ */
function KidApp() {
  const { actingMember } = useStore();
  // tab 持久化：刷新后停留在原页面，避免家长查看数据时被打回首页
  const [tab, setTabState] = useState(() => localStorage.getItem('kidTab') || 'today');
  const setTab = (k) => { setTabState(k); localStorage.setItem('kidTab', k); };
  const tier = ageTier(actingMember?.birth_year);

  const TABS = [
    { k: 'today', n: '今日', i: '⭐' },
    { k: 'shop', n: '兑换', i: '🎁' },
    { k: 'growth', n: '成长', i: '🌟' },
  ];

  let content;
  if (tab === 'shop') content = <KidShop childId={actingMember.id} go={({ tab: t }) => setTab(t)} />;
  else if (tab === 'growth') content = <KidGrowth childId={actingMember.id} />;
  else content = <KidToday childId={actingMember.id} go={({ tab: t }) => setTab(t)} />;

  return (
    <>
      {content}
      <GlobalRedeemNotice />
      <div className="tabbar">
        {TABS.map((t) => (
          <button key={t.k} className={tab === t.k ? 'on' : ''} onClick={() => setTab(t.k)}>
            <span className="ic">{t.i}</span>
            {t.n}
          </button>
        ))}
      </div>
      {tier === 'little' && tab === 'today' && (
        <div style={{
          position: 'fixed', left: 0, right: 0, bottom: 62, textAlign: 'center',
          fontSize: 12, color: 'var(--t3)', pointerEvents: 'none',
        }}>极简模式 · 已按 8 岁以下适配</div>
      )}
    </>
  );
}

/* ═══════════════ 主应用 ═══════════════ */
function App() {
  const { tenantId, actingMember, parents } = useStore();
  const [mode, setMode] = useState(() => localStorage.getItem('mode') || 'auto');

  useEffect(() => { localStorage.setItem('mode', mode); }, [mode]);

  // 大屏模式独立全屏
  if (mode === 'screen') return <Screen />;

  if (!tenantId) return <TenantGate />;

  const isChild = actingMember?.role === 'child';

  return (
    <div className="app">
      <IdentityBar mode={mode} setMode={setMode} />
      {isChild ? <KidApp /> : <ParentApp />}
    </div>
  );
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <StoreProvider><App /></StoreProvider>
);