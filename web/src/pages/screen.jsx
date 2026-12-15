import React, { useState, useEffect } from 'react';
import { api } from '../lib/store.jsx';

/**
 * 客厅大屏看板（PRD 5.9）
 * 只读、免登录、扫码即连。核心目的：把手机里的私密数据变成客厅里的公共共识。
 */
export function Screen() {
  const [tenantId, setTenantId] = useState(() => Number(localStorage.getItem('screenTenant')) || null);
  const [code, setCode] = useState('');
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [page, setPage] = useState(0);

  const pair = async (c) => {
    setErr('');
    try {
      const r = await api.post('/screen/pair', { code: c || code });
      localStorage.setItem('screenTenant', String(r.tenantId));
      setTenantId(r.tenantId);
    } catch (e) { setErr(e.message); }
  };

  useEffect(() => {
    if (!tenantId) return;
    const load = async () => {
      try { setData(await api.get(`/screen/${tenantId}`)); } catch (e) { setErr(e.message); }
    };
    load();
    const t = setInterval(load, 20000); // 20 秒刷新
    return () => clearInterval(t);
  }, [tenantId]);

  // 轮播
  useEffect(() => {
    if (!data) return;
    const t = setInterval(() => setPage((p) => p + 1), 30000);
    return () => clearInterval(t);
  }, [data]);

  if (!tenantId || !data) {
    return (
      <div className="screen" style={{ display: 'grid', placeItems: 'center' }}>
        <div style={{ textAlign: 'center', maxWidth: 400 }}>
          <div style={{ fontSize: 54 }}>📺</div>
          <h1 style={{ fontSize: 27, fontWeight: 650, margin: '10px 0 6px' }}>家庭积分大屏</h1>
          <p style={{ color: 'rgba(241,239,232,.66)', marginBottom: 26 }}>
            在家长端「家庭设置 → 客厅大屏」获取 6 位配对码
          </p>
          <input
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="输入 6 位配对码"
            style={{
              textAlign: 'center', fontSize: 26, letterSpacing: 8, fontWeight: 700,
              padding: '15px 10px', background: 'rgba(255,255,255,.1)',
              border: '1px solid rgba(255,255,255,.2)', color: '#fff', borderRadius: 14,
              marginBottom: 14,
            }}
            maxLength={6}
          />
          {err && <div style={{ color: '#f09595', fontSize: 14, marginBottom: 10 }}>{err}</div>}
          <button className="btn lg" style={{ width: '100%' }} onClick={() => pair()}>连接大屏</button>
        </div>
      </div>
    );
  }

  const { tenant, board, todayStar, pending, todayTasks, maturing, recentAchievements, messages, freeze } = data;
  const unit = tenant.unitName;

  const PAGES = ['榜单', '成长曲线', '成就墙', '待办与提醒'];
  const cur = page % PAGES.length;

  return (
    <div className="screen">
      <div className="row between" style={{ marginBottom: 22, flexWrap: 'wrap', gap: 12 }}>
        <div className="row" style={{ gap: 12 }}>
          <span style={{ fontSize: 30 }}>🏠</span>
          <div>
            <h1 style={{ fontSize: 26, fontWeight: 650 }}>{tenant.name}</h1>
            <div style={{ color: 'rgba(241,239,232,.6)', fontSize: 14 }}>{data.serverTime}</div>
          </div>
        </div>
        <div className="row" style={{ gap: 8 }}>
          {freeze && <span className="tag" style={{ background: 'rgba(250,199,117,.22)', color: '#fac775', fontSize: 14, padding: '6px 14px' }}>🔒 商城冻结中</span>}
          {PAGES.map((p, i) => (
            <button key={p} onClick={() => setPage(i)}
              style={{
                padding: '7px 15px', borderRadius: 999, fontSize: 14,
                background: i === cur ? 'rgba(255,255,255,.2)' : 'transparent',
                color: i === cur ? '#fff' : 'rgba(241,239,232,.6)',
                border: i === cur ? '1px solid rgba(255,255,255,.3)' : '1px solid transparent',
              }}>{p}</button>
          ))}
        </div>
      </div>

      {cur === 0 && (
        <>
          <div className="grid g2">
            <div className="s-card">
              <h2 style={{ fontSize: 19, fontWeight: 600, marginBottom: 16, color: 'rgba(241,239,232,.85)' }}>
                本周积分榜
              </h2>
              {board.map((k) => (
                <div key={k.id} className="row" style={{
                  gap: 15, padding: '13px 0',
                  borderBottom: k.rank === board.length ? 'none' : '1px solid rgba(255,255,255,.08)',
                }}>
                  <div style={{
                    width: 40, height: 40, borderRadius: 12, fontSize: 20, fontWeight: 700,
                    display: 'grid', placeItems: 'center', flexShrink: 0,
                    background: k.rank === 1 ? 'linear-gradient(135deg,#d4a017,#f0c674)'
                      : k.rank === 2 ? 'linear-gradient(135deg,#8b93a3,#c5cbd6)'
                        : k.rank === 3 ? 'linear-gradient(135deg,#a8712a,#d4a373)'
                          : 'rgba(255,255,255,.09)',
                    color: k.rank <= 3 ? '#2c2c2a' : 'rgba(241,239,232,.7)',
                  }}>{k.rank}</div>
                  <div style={{ fontSize: 24 }}>{k.avatar}</div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 18 }}>{k.name}</div>
                    <div style={{ fontSize: 13, color: 'rgba(241,239,232,.6)' }}>
                      {k.level.icon} {k.level.title}
                      {k.fixed > 0 && ` · 存 ${k.fixed} ${unit}`}
                    </div>
                    {k.streaks?.length > 0 && (
                      <div style={{ fontSize: 13, color: '#f0997b', marginTop: 2 }}>
                        🔥 {k.streaks.map((s) => `${s.title} ${s.current}天`).join(' / ')}
                      </div>
                    )}
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontSize: 27, fontWeight: 700, color: '#e24b4a' }}>{k.balance}</div>
                    <div style={{ fontSize: 12, color: 'rgba(241,239,232,.5)' }}>{unit}</div>
                  </div>
                </div>
              ))}
            </div>

            <div className="col" style={{ gap: 16 }}>
              {todayStar && (
                <div className="s-card" style={{ textAlign: 'center', background: 'rgba(226,75,74,.14)', borderColor: 'rgba(226,75,74,.3)' }}>
                  <div style={{ fontSize: 13, color: 'rgba(241,239,232,.7)' }}>🌟 今日之星</div>
                  <div style={{ fontSize: 46, margin: '6px 0' }}>{todayStar.avatar}</div>
                  <div style={{ fontSize: 21, fontWeight: 650 }}>{todayStar.name}</div>
                  <div style={{ color: '#f09595', marginTop: 4 }}>今天赚了 {todayStar.value} {unit}</div>
                </div>
              )}

              <div className="s-card">
                <h3 style={{ fontSize: 17, fontWeight: 600, marginBottom: 12, color: 'rgba(241,239,232,.85)' }}>
                  待办提醒
                </h3>
                <div className="row" style={{ gap: 10 }}>
                  <div style={{
                    flex: 1, textAlign: 'center', padding: '15px 10px', borderRadius: 14,
                    background: pending.reviews > 0 ? 'rgba(250,199,117,.15)' : 'rgba(255,255,255,.06)',
                  }}>
                    <div style={{ fontSize: 30, fontWeight: 700, color: pending.reviews > 0 ? '#fac775' : 'rgba(241,239,232,.5)' }}>
                      {pending.reviews}
                    </div>
                    <div style={{ fontSize: 13, color: 'rgba(241,239,232,.65)' }}>待审核任务</div>
                  </div>
                  <div style={{
                    flex: 1, textAlign: 'center', padding: '15px 10px', borderRadius: 14,
                    background: pending.fulfillments > 0 ? 'rgba(250,199,117,.15)' : 'rgba(255,255,255,.06)',
                  }}>
                    <div style={{ fontSize: 30, fontWeight: 700, color: pending.fulfillments > 0 ? '#fac775' : 'rgba(241,239,232,.5)' }}>
                      {pending.fulfillments}
                    </div>
                    <div style={{ fontSize: 13, color: 'rgba(241,239,232,.65)' }}>待交付奖励</div>
                  </div>
                </div>
              </div>

              {messages?.length > 0 && (
                <div className="s-card">
                  <h3 style={{ fontSize: 17, fontWeight: 600, marginBottom: 10, color: 'rgba(241,239,232,.85)' }}>家庭留言</h3>
                  {messages.map((m) => (
                    <div key={m.id} style={{ fontSize: 15, marginBottom: 8 }}>
                      「{m.content}」
                      {m.name && <span style={{ color: 'rgba(241,239,232,.5)', fontSize: 13 }}> —— {m.name}</span>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {freeze && (
            <div className="s-card" style={{ marginTop: 16, textAlign: 'center', background: 'rgba(250,199,117,.13)' }}>
              <div style={{ fontSize: 15 }}>
                🔒 商城当前冻结中{freeze.reason ? `：${freeze.reason}` : ''}
                {freeze.endAt ? `，${freeze.endAt.slice(0, 16)} 解冻` : '，等待家长解冻'}
                —— 继续加油，冻结期间也能攒分哦
              </div>
            </div>
          )}
        </>
      )}

      {cur === 1 && (
        <>
          <div className="grid g3">
            {board.map((k) => (
              <div key={k.id} className="s-card">
                <div className="row between" style={{ marginBottom: 12 }}>
                  <div className="row" style={{ gap: 9 }}>
                    <span style={{ fontSize: 26 }}>{k.avatar}</span>
                    <span style={{ fontWeight: 600, fontSize: 17 }}>{k.name}</span>
                  </div>
                  <span style={{ color: '#9fe1cb', fontSize: 14 }}>今日 +{k.todayEarn}</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'flex-end', gap: 3, height: 130 }}>
                  {[85, 72, 90, 60, 78, 95, 68].map((h, i) => (
                    <div key={i} style={{
                      flex: 1, borderRadius: '4px 4px 0 0',
                      background: i === 6 ? 'linear-gradient(180deg,#f09595,#e24b4a)' : 'rgba(255,255,255,.14)',
                      height: `${i === 6 ? 100 : h}%`,
                    }} />
                  ))}
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 6, fontSize: 11, color: 'rgba(241,239,232,.5)' }}>
                  <span>本周</span><span>今天</span>
                </div>
                <div className="row between" style={{ marginTop: 12, fontSize: 14 }}>
                  <span style={{ color: 'rgba(241,239,232,.65)' }}>总资产</span>
                  <span style={{ fontWeight: 650, color: '#9fe1cb' }}>{k.total} {unit}</span>
                </div>
              </div>
            ))}
          </div>
          <div className="s-card" style={{ marginTop: 16 }}>
            <h3 style={{ fontSize: 17, fontWeight: 600, marginBottom: 10, color: 'rgba(241,239,232,.85)' }}>家庭积分构成</h3>
            <div className="row wrap" style={{ gap: 20 }}>
              {board.map((k) => (
                <div key={k.id} className="row" style={{ gap: 8 }}>
                  <span style={{ fontSize: 20 }}>{k.avatar}</span>
                  <div>
                    <div style={{ fontSize: 19, fontWeight: 700, color: '#e24b4a' }}>{k.balance}</div>
                    <div style={{ fontSize: 12, color: 'rgba(241,239,232,.55)' }}>可用 {unit}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {cur === 2 && (
        <>
          <div className="grid g2">
            <div className="s-card">
              <h3 style={{ fontSize: 19, fontWeight: 600, marginBottom: 16, color: 'rgba(241,239,232,.85)' }}>
                最新成就
              </h3>
              {recentAchievements.length === 0 && (
                <div style={{ color: 'rgba(241,239,232,.5)', fontSize: 15 }}>还没有解锁成就</div>
              )}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2,1fr)', gap: 12 }}>
                {recentAchievements.map((a) => (
                  <div key={a.id} style={{
                    background: 'rgba(255,255,255,.07)', borderRadius: 16, padding: '18px 14px', textAlign: 'center',
                    border: '1px solid rgba(255,255,255,.12)',
                  }}>
                    <div style={{ fontSize: 42 }}>{a.icon}</div>
                    <div style={{ fontWeight: 600, fontSize: 15, marginTop: 6 }}>{a.title}</div>
                    <div style={{ fontSize: 12, color: 'rgba(241,239,232,.55)', marginTop: 3 }}>{a.name}</div>
                  </div>
                ))}
              </div>
            </div>

            <div className="s-card">
              <h3 style={{ fontSize: 19, fontWeight: 600, marginBottom: 16, color: 'rgba(241,239,232,.85)' }}>
                🏦 即将到期的存款
              </h3>
              {maturing.length === 0 && (
                <div style={{ color: 'rgba(241,239,232,.5)', fontSize: 15 }}>暂无定期存款</div>
              )}
              {maturing.map((d) => (
                <div key={d.id} className="row between" style={{
                  padding: '12px 0', borderBottom: '1px solid rgba(255,255,255,.08)',
                }}>
                  <div className="row" style={{ gap: 9 }}>
                    <span style={{ fontSize: 22 }}>{d.avatar}</span>
                    <div>
                      <div style={{ fontWeight: 600 }}>{d.name}</div>
                      <div style={{ fontSize: 13, color: 'rgba(241,239,232,.55)' }}>
                        {d.term_months} 个月定期 · {d.rate}% · {d.mature_at?.slice(0, 10)} 到期
                      </div>
                    </div>
                  </div>
                  <div style={{ fontWeight: 650, color: '#9fe1cb' }}>{d.principal}</div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {cur === 3 && (
        <div className="s-card">
          <h3 style={{ fontSize: 19, fontWeight: 600, marginBottom: 18, color: 'rgba(241,239,232,.85)' }}>
            今天还没完成的任务
          </h3>
          {todayTasks.length === 0 && (
            <div style={{ fontSize: 17, textAlign: 'center', padding: 26, color: '#9fe1cb' }}>
              🎉 今天的任务都完成啦，太棒了！
            </div>
          )}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2,1fr)', gap: 12 }}>
            {todayTasks.map((t) => (
              <div key={t.id} className="row" style={{
                gap: 12, padding: '14px 16px', borderRadius: 14,
                background: 'rgba(255,255,255,.06)', border: '1px solid rgba(255,255,255,.1)',
              }}>
                <span style={{ fontSize: 26 }}>{t.icon}</span>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 600, fontSize: 16 }}>{t.title}</div>
                  <div style={{ fontSize: 13, color: 'rgba(241,239,232,.55)' }}>+{t.points} {unit}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export default Screen;