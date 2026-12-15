import React, { useState, useEffect } from 'react';
import { api, useStore } from '../lib/store.jsx';
import { toast, Sheet, Field, Empty, Delta, CATEGORIES } from '../components/ui.jsx';

/** 按出生年份判断儿童端档位（PRD 5.11） */
export function ageTier(birthYear) {
  if (!birthYear) return 'mid';
  const age = new Date().getFullYear() - birthYear;
  if (age <= 8) return 'little';   // 极简语音版
  if (age <= 12) return 'mid';     // 图文完整版
  return 'teen';                    // 隐私自主版
}

/* ═══════════════ 孩子端·今日 ═══════════════ */
export function KidToday({ childId, go }) {
  const { unit } = useStore();
  const [tasks, setTasks] = useState([]);
  const [ledger, setLedger] = useState(null);
  const [submit, setSubmit] = useState(null);
  const [form, setForm] = useState({ note: '', images: [] });

  const load = async () => {
    const [t, l] = await Promise.all([
      api.get(`/children/${childId}/tasks`),
      api.get(`/children/${childId}/ledger?limit=5`),
    ]);
    setTasks(t); setLedger(l);
  };
  useEffect(() => { if (childId) load(); }, [childId]);

  const doSubmit = async () => {
    try {
      await api.post(`/tasks/${submit.id}/submissions`, {
        childId, note: form.note, proofImages: form.images,
      });
      toast('已提交！等家长审核', 'ok');
      setSubmit(null); setForm({ note: '', images: [] });
      load();
    } catch (e) { toast(e.message, 'err'); }
  };

  const available = tasks.filter((t) => t.available);
  const doneToday = available.filter((t) => t.submittedStatus);
  const todo = available.filter((t) => !t.submittedStatus);

  return (
    <div className="page">
      <div className="card hl" style={{ textAlign: 'center', padding: '22px 16px' }}>
        <div className="tiny muted">我的积分</div>
        <div className={`big ${ledger?.balance.available < 0 ? 'down' : 'up'}`} style={{ margin: '4px 0' }}>
          {ledger?.balance.available ?? '—'}
        </div>
        {ledger?.balance.fixed > 0 && (
          <div className="tiny" style={{ color: 'var(--blue)' }}>另有定期存款 {ledger.balance.fixed} {unit}</div>
        )}
        <div className="row" style={{ justifyContent: 'center', gap: 8, marginTop: 12 }}>
          {ledger?.level?.current && (
            <span className="tag ac">{ledger.level.current.icon} {ledger.level.current.title}</span>
          )}
          {ledger?.streaks && null}
        </div>
      </div>

      <h2 className="sec">今天要做的 ({todo.length})</h2>
      {todo.length === 0 && available.length === 0 && <Empty icon="🎉" text="今天没有安排任务，好好休息" />}
      {todo.map((t) => (
        <div key={t.id} className="card">
          <div className="row" style={{ gap: 12 }}>
            <div style={{ fontSize: 30 }}>{t.icon}</div>
            <div className="grow">
              <div style={{ fontWeight: 650, fontSize: 16 }}>{t.title}</div>
              <div className="tiny muted">
                +{t.points} {unit}
                {t.proof_required === 1 && ' · 需要拍照或写说明'}
                {t.streaks.current > 0 && (
                  <span style={{ color: 'var(--up)' }}> · 已连续 {t.streaks.current} 天 🔥</span>
                )}
              </div>
            </div>
            <button className="btn" onClick={() => { setSubmit(t); setForm({ note: '', images: [] }); }}>提交</button>
          </div>
        </div>
      ))}

      {doneToday.length > 0 && (
        <>
          <h2 className="sec">今天已完成 ({doneToday.length})</h2>
          {doneToday.map((t) => (
            <div key={t.id} className="card tight" style={{ opacity: .72 }}>
              <div className="row" style={{ gap: 12 }}>
                <div style={{ fontSize: 26, filter: 'grayscale(.3)' }}>{t.icon}</div>
                <div className="grow">
                  <div style={{ fontWeight: 550 }}>{t.title}</div>
                  <div className="tiny muted">+{t.points} {unit}</div>
                </div>
                <span className={`tag ${t.submittedStatus === 'approved' ? 'green' : 'amber'}`}>
                  {t.submittedStatus === 'approved' ? '已通过' : '等待审核'}
                </span>
              </div>
            </div>
          ))}
        </>
      )}

      <h2 className="sec">最近记录</h2>
      <div className="card">
        {(ledger?.rows || []).slice(0, 5).map((r) => (
          <div key={r.id} className="row between" style={{ padding: '8px 0', borderBottom: '1px solid var(--line)' }}>
            <div style={{ fontSize: 14, opacity: r.is_reversed ? .5 : 1 }}>
              {r.is_reversed ? '（已冲正）' : ''}{r.reason}
              <div className="tiny muted">{r.occurred_at.slice(5, 16)}</div>
            </div>
            <Delta v={r.amount} />
          </div>
        ))}
        {(!ledger?.rows || ledger.rows.length === 0) && <div className="tiny muted">还没有记录</div>}
        <button className="btn sec sm block" style={{ marginTop: 10 }} onClick={() => go({ tab: 'growth' })}>查看全部记录</button>
      </div>

      <Sheet open={!!submit} title={`提交：${submit?.title || ''}`} onClose={() => setSubmit(null)}
        footer={submit && <button className="btn block lg" onClick={doSubmit}>提交给家长审核</button>}>
        {submit && (
          <>
            {submit.proof_required === 1 && (
              <div className="card hl tight" style={{ marginBottom: 14 }}>
                <div className="tiny">这个任务需要证明你完成了哦</div>
              </div>
            )}
            <Field label="写点什么（文字和图片至少填一个）">
              <textarea value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })}
                placeholder="如：今天读了《小王子》，最喜欢的一页是……" />
            </Field>
            <Field label="拍照举证（可选）">
              <div className="chips">
                {['📷 拍照上传', '🖼️ 从相册选择'].map((x) => (
                  <button key={x} className="chip" onClick={() => {
                    setForm({ ...form, images: [...form.images, 'demo-placeholder.jpg'] });
                    toast('演示版：已添加一张示例图片');
                  }}>{x}</button>
                ))}
              </div>
              {form.images.length > 0 && (
                <div className="row wrap" style={{ gap: 6, marginTop: 8 }}>
                  {form.images.map((im, i) => (
                    <span key={i} className="tag blue" style={{ padding: '5px 10px' }}>
                      图片{i + 1} ✕
                    </span>
                  ))}
                </div>
              )}
            </Field>
          </>
        )}
      </Sheet>
    </div>
  );
}

/* ═══════════════ 孩子端·兑换 ═══════════════ */
export function KidShop({ childId, go }) {
  const { unit, actingMember } = useStore();
  const [rewards, setRewards] = useState([]);
  const [status, setStatus] = useState({ ok: true });
  const [bal, setBal] = useState(null);
  const [deposits, setDeposits] = useState(null);
  const [rates, setRates] = useState([]);
  const [detail, setDetail] = useState(null);
  const [depOpen, setDepOpen] = useState(false);
  const [depForm, setDepForm] = useState({ principal: '', termMonths: 3, goalId: '' });

  const load = async () => {
    const [r, s, l, d, rt] = await Promise.all([
      api.get(`/tenants/${balTenant}/rewards`),
      api.get(`/tenants/${balTenant}/redeem-status?childId=${childId}`),
      api.get(`/children/${childId}/ledger?limit=1`),
      api.get(`/children/${childId}/deposits`),
      api.get(`/tenants/${balTenant}/deposit-rates`),
    ]);
    setRewards(r.filter((x) => x.status === 'online'));
    setStatus(s); setBal(l.balance); setDeposits(d); setRates(rt);
  };

  const balTenant = useStore().tenantId;
  useEffect(() => { if (childId && balTenant) load(); }, [childId, balTenant]);

  const redeem = async (rw) => {
    try {
      const res = await api.post(`/rewards/${rw.id}/redeem`, {
        childId, operatorId: actingMember?.id, isByProxy: actingMember ? 1 : 0,
      });
      toast(res.code ? `兑换成功！凭证码 ${res.code}` : '兑换成功！', 'ok');
      setDetail(null); load();
    } catch (e) { toast(e.message, 'err'); }
  };

  const placeDeposit = async () => {
    const p = Number(depForm.principal);
    if (!p || p <= 0) return toast('请输入金额', 'err');
    const rate = rates.find((r) => r.months === Number(depForm.termMonths));
    try {
      await api.post(`/children/${childId}/deposits`, {
        principal: p, termMonths: Number(depForm.termMonths), rate: rate?.rate || 0,
        goalId: depForm.goalId || null,
      });
      toast('已存入定期', 'ok'); setDepOpen(false); setDepForm({ principal: '', termMonths: 3, goalId: '' }); load();
    } catch (e) { toast(e.message, 'err'); }
  };

  const activeGoals = deposits?.goals?.filter((g) => g.status === 'active') || [];

  return (
    <div className="page">
      {/* 时段与冻结状态前置提示 —— 不隐藏商城，只禁用按钮 */}
      {!status.ok && (
        <div className={`card ${status.code === 'FROZEN' ? 'warn' : 'tight'}`}>
          <div className="row" style={{ gap: 9, alignItems: 'flex-start' }}>
            <span style={{ fontSize: 21 }}>{status.code === 'FROZEN' ? '🔒' : '🕐'}</span>
            <div className="grow">
              <div style={{ fontWeight: 600, fontSize: 14.5 }}>
                {status.code === 'FROZEN' ? '兑换暂时关闭' : '现在还不能兑换'}
              </div>
              <div className="tiny muted" style={{ marginTop: 2 }}>{status.message}</div>
              {status.code === 'FROZEN' && (
                <div className="tiny" style={{ color: 'var(--down)', marginTop: 4 }}>
                  💪 继续加油攒分，冻结期间也能赚积分哦
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="row between" style={{ margin: status.ok ? '0 0 4px' : '14px 0 4px' }}>
        <div>
          <h1 className="pg">积分商城</h1>
          <div className="sub">
            可用 {bal?.available ?? 0} {unit}
            {bal?.fixed > 0 && ` · 存款 ${bal.fixed}`}
          </div>
        </div>
        <button className="btn sec sm" onClick={() => setDepOpen(true)}>🏦 存起来</button>
      </div>

      {rewards.length === 0 && <Empty icon="🎁" text="还没有上架奖励" />}

      {rewards.map((rw) => {
        const price = rw.discount_points && rw.discount_until && rw.discount_until > new Date().toLocaleString('sv-SE').replace('T', ' ')
          ? rw.discount_points : rw.points;
        const afford = (bal?.available || 0) >= price;
        return (
          <div key={rw.id} className="card">
            <div className="row" style={{ gap: 12, alignItems: 'flex-start' }}>
              <div style={{ fontSize: 32 }}>{rw.image}</div>
              <div className="grow">
                <div style={{ fontWeight: 650, fontSize: 15.5 }}>{rw.title}</div>
                <div className="row wrap" style={{ gap: 5, marginTop: 4 }}>
                  <span className={`up`} style={{ fontWeight: 650 }}>{price} {unit}</span>
                  {price !== rw.points && <span className="tiny muted" style={{ textDecoration: 'line-through' }}>{rw.points}</span>}
                  <span className="tag gray">
                    {rw.type === 'physical' ? '实物' : rw.type === 'privilege' ? '特权' : '即时'}
                  </span>
                </div>
                <div className="tiny muted" style={{ marginTop: 3 }}>
                  {rw.stock != null && `剩余 ${Math.max(0, rw.stock - rw.redeemed_count)} 份`}
                  {rw.per_person_limit && ` · 限兑 ${rw.per_person_limit} 次`}
                  {!afford && ` · 还差 ${price - (bal?.available || 0)} ${unit}`}
                </div>
              </div>
              <button
                className={status.ok ? 'btn' : 'btn sec'}
                disabled={!status.ok}
                onClick={() => setDetail({ rw, price, afford })}
                style={{ flexShrink: 0 }}
              >{status.ok ? '兑换' : '暂停'}</button>
            </div>
          </div>
        );
      })}

      <h2 className="sec">我的存钱罐</h2>
      {activeGoals.length === 0 && (
        <div className="card tight"><div className="tiny muted">还没有储蓄目标</div></div>
      )}
      {activeGoals.map((g) => {
        const pct = Math.min(100, Math.round((g.saved_points / g.target_points) * 100));
        return (
          <div key={g.id} className="card">
            <div className="row between">
              <div className="row" style={{ gap: 9 }}>
                <span style={{ fontSize: 24 }}>{g.image}</span>
                <div>
                  <div style={{ fontWeight: 600 }}>{g.title}</div>
                  <div className="tiny muted">目标 {g.target_points} {unit}</div>
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div className="mid">{pct}%</div>
                <div className="tiny muted">{g.saved_points}/{g.target_points}</div>
              </div>
            </div>
            <div className="prog" style={{ marginTop: 10 }}><i style={{ width: pct + '%' }} /></div>
          </div>
        );
      })}

      <h2 className="sec">我的存款</h2>
      <div className="card">
        {(deposits?.deposits || []).filter((d) => d.status === 'active').length === 0 && (
          <div className="tiny muted">还没有定期存款</div>
        )}
        {(deposits?.deposits || []).filter((d) => d.status === 'active').map((d) => (
          <div key={d.id} className="row between" style={{ padding: '9px 0', borderBottom: '1px solid var(--line)' }}>
            <div>
              <div style={{ fontWeight: 550, fontSize: 14 }}>
                {d.type === 'fixed' ? `定期 ${d.term_months} 个月` : '活期'}
                <span className="tag blue" style={{ marginLeft: 6 }}>{d.rate}%</span>
              </div>
              <div className="tiny muted">
                {d.type === 'fixed' && d.mature_at ? `到期 ${d.mature_at.slice(0, 10)}` : '随时可取'}
                {d.auto_renew ? ' · 自动续存' : ''}
              </div>
            </div>
            <div className="row" style={{ gap: 8 }}>
              <div className="mid up">{d.principal}</div>
              {d.type === 'fixed' && (
                <button className="btn sec sm" onClick={async () => {
                  const ok = confirm(`提前支取将损失利息，确定吗？`);
                  if (!ok) return;
                  await api.post(`/deposits/${d.id}/withdraw`, {});
                  toast('已支取本金，利息作废', 'ok'); load();
                }}>取出</button>
              )}
            </div>
          </div>
        ))}
      </div>

      <Sheet open={!!detail} title={detail?.rw.title} onClose={() => setDetail(null)}>
        {detail && (
          <>
            <div style={{ textAlign: 'center', fontSize: 62, margin: '10px 0' }}>{detail.rw.image}</div>
            {detail.rw.description && <p className="tiny muted" style={{ textAlign: 'center' }}>{detail.rw.description}</p>}
            <div className="card tight" style={{ margin: '14px 0' }}>
              <div className="row between">
                <span className="muted">需要积分</span>
                <span className="up mid">{detail.price} {unit}</span>
              </div>
              <div className="row between" style={{ marginTop: 6 }}>
                <span className="muted">兑换后余额</span>
                <span className={`mid ${detail.price > (bal?.available || 0) ? 'down' : 'up'}`}>
                  {(bal?.available || 0) - detail.price} {unit}
                </span>
              </div>
              {detail.price > (bal?.available || 0) && (
                <div className="tiny" style={{ color: 'var(--down)', marginTop: 8 }}>
                  余额不足也可以兑换，会先欠着，下周攒回来自动补平
                </div>
              )}
            </div>
            {detail.rw.type === 'privilege' && (
              <div className="card hl tight" style={{ marginBottom: 12 }}>
                <div className="tiny">兑换成功后会生成一张凭证，可使用 {detail.rw.validity_days || 30} 天</div>
              </div>
            )}
            {detail.rw.type === 'physical' && (
              <div className="card tight" style={{ marginBottom: 12 }}>
                <div className="tiny muted">实物类奖励需要家长采购并交付，交付后会通知你</div>
              </div>
            )}
            <button className="btn block lg" onClick={() => redeem(detail.rw)}>确认兑换</button>
          </>
        )}
      </Sheet>

      <Sheet open={depOpen} title="存进定期" onClose={() => setDepOpen(false)}
        footer={<button className="btn block" onClick={placeDeposit}>确认存入</button>}>
        <Field label="存入金额" hint={`当前可用 ${bal?.available ?? 0} ${unit}`}>
          <input type="number" inputMode="decimal" value={depForm.principal}
            onChange={(e) => setDepForm({ ...depForm, principal: e.target.value })} placeholder="输入积分" />
        </Field>
        <Field label="选择存期" hint="存得越久，利率越高。到期自动转回活期并发放利息。">
          <div className="col" style={{ gap: 7 }}>
            {rates.map((r) => {
              const p = Number(depForm.principal) || 0;
              const interest = Math.floor(p * (r.rate / 100) * (r.months / 12));
              return (
                <button key={r.months} className={`chip ${Number(depForm.termMonths) === r.months ? 'on' : ''}`}
                  style={{ width: '100%', textAlign: 'left', padding: '10px 12px', borderRadius: 10 }}
                  onClick={() => setDepForm({ ...depForm, termMonths: r.months })}>
                  <div className="row between">
                    <span style={{ fontWeight: 550 }}>{r.label}</span>
                    <span className={r.rate > 0 ? 'up' : 'muted'}>{r.rate > 0 ? `${r.rate}%` : '随时可取'}</span>
                  </div>
                  {p > 0 && r.rate > 0 && (
                    <div className="tiny muted" style={{ textAlign: 'left', marginTop: 2 }}>
                      存 {p} → 到期约 {p + interest}（利息 +{interest}）
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </Field>
        {activeGoals.length > 0 && (
          <Field label="关联储蓄目标（可选）">
            <select value={depForm.goalId} onChange={(e) => setDepForm({ ...depForm, goalId: e.target.value })}>
              <option value="">不关联</option>
              {activeGoals.map((g) => <option key={g.id} value={g.id}>{g.image} {g.title}</option>)}
            </select>
          </Field>
        )}
        <div className="card hl tight">
          <div className="tiny">💡 提前支取会损失全部利息，这是"破坏长期计划有代价"的真实体验。</div>
        </div>
      </Sheet>
    </div>
  );
}

/* ═══════════════ 孩子端·成长 ═══════════════ */
export function KidGrowth({ childId }) {
  const { unit, tenantId } = useStore();
  const [data, setData] = useState(null);

  useEffect(() => {
    if (childId && tenantId) api.get(`/tenants/${tenantId}/growth/${childId}`).then(setData);
  }, [childId, tenantId]);

  if (!data) return <div className="page"><div className="empty">加载中…</div></div>;

  const maxTrend = Math.max(...data.trend.map((t) => t.earned), 1);

  return (
    <div className="page">
      <h1 className="pg">我的成长</h1>

      <div className="card hl">
        <div className="row between">
          <div className="row" style={{ gap: 12 }}>
            <div style={{ fontSize: 38 }}>{data.level.current.icon}</div>
            <div>
              <div style={{ fontWeight: 650, fontSize: 17 }}>{data.level.current.title}</div>
              <div className="tiny muted">累计获得 {data.level.cumulative} {unit}</div>
            </div>
          </div>
        </div>
        <div className="prog" style={{ marginTop: 12 }}><i style={{ width: data.level.progress + '%' }} /></div>
        <div className="tiny muted" style={{ marginTop: 5 }}>
          {data.level.next
            ? `距离「${data.level.next.title}」还差 ${data.level.next.min_cumulative_points - data.level.cumulative} ${unit}`
            : '已达最高等级 🎉'}
        </div>
      </div>

      {data.streaks.length > 0 && (
        <>
          <h2 className="sec">连续打卡 🔥</h2>
          <div className="card">
            {data.streaks.map((s) => (
              <div key={s.id} className="row between" style={{ padding: '8px 0' }}>
                <div className="row" style={{ gap: 8 }}>
                  <span style={{ fontSize: 20 }}>{s.icon}</span>
                  <span style={{ fontSize: 14.5 }}>{s.title}</span>
                </div>
                <span className="up" style={{ fontWeight: 650 }}>{s.current} 天</span>
              </div>
            ))}
          </div>
        </>
      )}

      <h2 className="sec">成就墙 ({data.achievements.length})</h2>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 10 }}>
        {data.achievements.map((a) => (
          <div key={a.id} className="card tight" style={{ textAlign: 'center', margin: 0, padding: '13px 6px' }}>
            <div style={{ fontSize: 30 }}>{a.icon}</div>
            <div style={{ fontSize: 12, fontWeight: 600, marginTop: 4 }}>{a.title}</div>
            <div className="tiny muted" style={{ fontSize: 10.5 }}>{a.description}</div>
          </div>
        ))}
        {data.achievements.length === 0 && (
          <div className="card" style={{ gridColumn: '1/-1' }}><div className="tiny muted">还没有解锁成就</div></div>
        )}
      </div>

      <h2 className="sec">近 30 天趋势</h2>
      <div className="card">
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 2, height: 110 }}>
          {data.trend.map((t) => (
            <div key={t.d} title={`${t.d}: +${t.earned}`} style={{
              flex: 1, background: 'var(--up)', borderRadius: '2px 2px 0 0',
              height: Math.max(2, (t.earned / maxTrend) * 100),
              opacity: .75,
            }} />
          ))}
        </div>
        <div className="row between tiny muted" style={{ marginTop: 6 }}>
          <span>30 天前</span><span>今天</span>
        </div>
      </div>
    </div>
  );
}

export default KidToday;