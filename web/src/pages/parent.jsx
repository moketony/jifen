import React, { useState, useEffect } from 'react';
import { api, useStore } from '../lib/store.jsx';
import { toast, Sheet, Field, Empty, AvatarPicker, WEEKDAYS } from '../components/ui.jsx';

/* ═══════════════ 家长·商城管理 ═══════════════ */
export function ParentShop({ sub }) {
  const { tenantId, unit, actingMember } = useStore();
  const [rewards, setRewards] = useState([]);
  const [redemptions, setRedemptions] = useState([]);
  const [windows, setWindows] = useState([]);
  const [status, setStatus] = useState({ ok: true });
  const [tab, setTab] = useState('rewards');
  const [edit, setEdit] = useState(null);
  const [winEdit, setWinEdit] = useState(null);
  const { confirm, confirmNode } = useConfirm2();

  const load = async () => {
    const [r, rd, w, s] = await Promise.all([
      api.get(`/tenants/${tenantId}/rewards`),
      api.get(`/tenants/${tenantId}/redemptions`),
      api.get(`/tenants/${tenantId}/redeem-windows`),
      api.get(`/tenants/${tenantId}/redeem-status`),
    ]);
    setRewards(r); setRedemptions(rd); setWindows(w); setStatus(s);
  };
  useEffect(() => { if (tenantId) load(); }, [tenantId, sub]);
  useEffect(() => { if (sub === 'window') setTab('window'); }, [sub]);

  const saveReward = async () => {
    if (!edit.title || edit.points == null) return toast('请填写名称与积分', 'err');
    try {
      if (edit.id) {
        const body = { ...edit };
        if (body.raiseConfirm) {
          const ok = await confirm({
            title: '确认提高兑换积分',
            message: `「${edit.title}」将从 ${edit.oldPoints} 分上调至 ${edit.points} 分。孩子可能正在攒分，请谨慎操作。`,
            okText: '确认调整', danger: true,
          });
          if (!ok) { setEdit({ ...edit, raiseConfirm: false }); return; }
          body.confirm = true;
          delete body.raiseConfirm; delete body.oldPoints;
        }
        await api.patch(`/rewards/${edit.id}`, body);
        toast('已更新', 'ok');
      } else {
        await api.post(`/tenants/${tenantId}/rewards`, { ...edit, operatorId: actingMember?.id });
        toast('已上架', 'ok');
      }
      setEdit(null); load();
    } catch (e) {
      if (e.code === 'NEED_CONFIRM') {
        setEdit({ ...edit, raiseConfirm: true, oldPoints: e.payload?.message?.match(/从 (\d+)/)?.[1] });
        return;
      }
      toast(e.message, 'err');
    }
  };

  const saveWindow = async () => {
    try {
      if (winEdit.id) await api.patch(`/redeem-windows/${winEdit.id}`, winEdit);
      else await api.post(`/tenants/${tenantId}/redeem-windows`, winEdit);
      toast('已保存', 'ok'); setWinEdit(null); load();
    } catch (e) { toast(e.message, 'err'); }
  };

  const emptyReward = {
    title: '', description: '', image: '🎁', type: 'physical',
    points: 100, stock: null, perPersonLimit: null, validityDays: null, status: 'online',
  };

  return (
    <div className="page">
      <h1 className="pg">积分商城</h1>
      <div className="sub">上架奖励、设置兑换时段、处理核销</div>

      <div className="chips" style={{ margin: '14px 0' }}>
        {[['rewards', '奖励管理'], ['window', '兑换时段'], ['orders', '核销记录']].map(([k, n]) => (
          <button key={k} className={`chip ${tab === k ? 'on' : ''}`} onClick={() => setTab(k)}>{n}</button>
        ))}
      </div>

      {tab === 'rewards' && (
        <>
          {!status.ok && (
            <div className="card warn tight">
              <div className="tiny">当前兑换状态：<strong>{status.message}</strong></div>
            </div>
          )}
          {status.open && windows.length === 0 && (
            <div className="card tight">
              <div className="tiny muted">未设置兑换时段 → 任何时间都可兑换</div>
            </div>
          )}

          <button className="btn block" style={{ marginBottom: 14 }}
            onClick={() => setEdit({ ...emptyReward })}>+ 上架新奖励</button>

          {rewards.map((rw) => (
            <div key={rw.id} className="card tight">
              <div className="row" style={{ gap: 11 }}>
                <div style={{ fontSize: 27 }}>{rw.image}</div>
                <div className="grow" style={{ minWidth: 0 }}>
                  <div className="row" style={{ gap: 6 }}>
                    <span style={{ fontWeight: 600 }}>{rw.title}</span>
                    {rw.status !== 'online' && <span className="tag gray">已下架</span>}
                    {rw.origin_points !== rw.points && <span className="tag amber">已调价</span>}
                  </div>
                  <div className="tiny muted">
                    <span className="up">{rw.points} {unit}</span>
                    {rw.origin_points !== rw.points && ` (原价 ${rw.origin_points})`}
                    {' · '}{rw.type === 'physical' ? '实物' : rw.type === 'privilege' ? '特权' : '即时'}
                    {rw.stock != null && ` · 库存 ${Math.max(0, rw.stock - rw.redeemed_count)}`}
                    {` · 已兑 ${rw.redeemed_count}`}
                  </div>
                </div>
                <button className="btn sec sm" onClick={() => setEdit({
                  id: rw.id, title: rw.title, description: rw.description, image: rw.image,
                  type: rw.type, points: rw.points, stock: rw.stock, perPersonLimit: rw.per_person_limit,
                  validityDays: rw.validity_days, status: rw.status,
                })}>编辑</button>
              </div>
            </div>
          ))}
        </>
      )}

      {tab === 'window' && (
        <>
          <div className="card hl tight">
            <div className="tiny">
              <strong>兑换时段</strong>：仅在设定时段内孩子可发起兑换，家长代兑同样受限。
              时段外商城仍可浏览，只禁用兑换按钮。
            </div>
          </div>

          <button className="btn block" style={{ margin: '14px 0' }}
            onClick={() => setWinEdit({ name: '', mode: 'daily', startTime: '19:00', endTime: '21:00', weekdays: [1, 2, 3, 4, 5], enabled: 1 })}>
            + 添加时段
          </button>

          {windows.length === 0 && <Empty icon="🕐" text="未设置时段，当前不限制兑换时间" />}

          {windows.map((w) => (
            <div key={w.id} className="card tight">
              <div className="row between">
                <div className="grow">
                  <div className="row" style={{ gap: 7 }}>
                    <span style={{ fontWeight: 600 }}>{w.name || '未命名时段'}</span>
                    <span className={`tag ${w.enabled ? 'green' : 'gray'}`}>{w.enabled ? '启用' : '停用'}</span>
                  </div>
                  <div className="tiny muted" style={{ marginTop: 3 }}>
                    {w.mode === 'daily' && `每天 ${w.start_time} - ${w.end_time}`}
                    {w.mode === 'weekly' && `每周${w.weekdays.map((d) => WEEKDAYS[d - 1]).join('')} ${w.start_time} - ${w.end_time}`}
                    {w.mode === 'custom' && `${w.start_date} 至 ${w.end_date}`}
                  </div>
                </div>
                <div className="row" style={{ gap: 6 }}>
                  <button className="btn sec sm" onClick={async () => {
                    await api.patch(`/redeem-windows/${w.id}`, { enabled: w.enabled ? 0 : 1 }); load();
                  }}>{w.enabled ? '停用' : '启用'}</button>
                  <button className="btn sec sm" onClick={() => setWinEdit({ ...w })}>编辑</button>
                  <button className="btn sec sm" onClick={async () => {
                    const ok = await confirm({ title: '删除时段', message: '确认删除该时段？', danger: true, okText: '删除' });
                    if (!ok) return;
                    await api.del(`/redeem-windows/${w.id}`); load();
                  }}>删</button>
                </div>
              </div>
            </div>
          ))}
        </>
      )}

      {tab === 'orders' && (
        <>
          {redemptions.length === 0 && <Empty icon="📦" text="还没有兑换记录" />}
          {redemptions.map((rd) => (
            <div key={rd.id} className="card tight">
              <div className="row" style={{ gap: 11 }}>
                <div style={{ fontSize: 26 }}>{rd.image}</div>
                <div className="grow" style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600 }}>{rd.title}</div>
                  <div className="tiny muted">
                    {rd.avatar} {rd.child_name} · {rd.points_snapshot} {unit} · {rd.created_at.slice(5, 16)}
                    {rd.credential_code && <span className="tag blue" style={{ marginLeft: 5 }}>凭证 {rd.credential_code}</span>}
                  </div>
                </div>
                <span className={`tag ${rd.status === 'fulfilled' ? 'green' : rd.status === 'used' ? 'gray' : 'amber'}`}>
                  {rd.status === 'pending_fulfill' ? '待交付' : rd.status === 'fulfilled' ? '已交付' : '已使用'}
                </span>
              </div>
              {rd.status === 'pending_fulfill' && (
                <div className="row" style={{ gap: 8, marginTop: 9 }}>
                  <button className="btn sm" onClick={async () => {
                    await api.post(`/redemptions/${rd.id}/fulfill`, { operatorId: actingMember?.id });
                    toast('已标记交付', 'ok'); load();
                  }}>标记已交付</button>
                  {rd.type === 'privilege' && (
                    <button className="btn sec sm" onClick={async () => {
                      await api.post(`/redemptions/${rd.id}/fulfill`, { operatorId: actingMember?.id, markUsed: true });
                      toast('已标记使用', 'ok'); load();
                    }}>标记已使用</button>
                  )}
                </div>
              )}
            </div>
          ))}
        </>
      )}

      {/* 奖励编辑 */}
      <Sheet open={!!edit} title={edit?.id ? '编辑奖励' : '上架奖励'} onClose={() => setEdit(null)}
        footer={edit && <button className="btn block" onClick={saveReward}>保存</button>}>
        {edit && (
          <>
            {edit.raiseConfirm && (
              <div className="card warn tight" style={{ marginBottom: 12 }}>
                <div className="tiny">
                  ⚠️ 正在提高兑换积分：{edit.oldPoints} → {edit.points}。
                  孩子可能正在为此攒分，提高门槛会打击积极性，请确认。
                </div>
              </div>
            )}
            <Field label="奖励名称">
              <input value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} placeholder="如：周末电影夜" />
            </Field>
            <Field label="图标">
              <input value={edit.image} onChange={(e) => setEdit({ ...edit, image: e.target.value })}
                style={{ fontSize: 26, textAlign: 'center' }} />
            </Field>
            <Field label="类型" hint="实物需家长核销，特权自动生成凭证，即时下单即完成">
              <div className="row" style={{ gap: 7 }}>
                {[['physical', '实物'], ['privilege', '特权/时长'], ['instant', '即时完成']].map(([v, n]) => (
                  <button key={v} className={`chip ${edit.type === v ? 'on' : ''}`} style={{ flex: 1, justifyContent: 'center' }}
                    onClick={() => setEdit({ ...edit, type: v })}>{n}</button>
                ))}
              </div>
            </Field>
            <Field label={`兑换所需积分（${unit}）`} hint={edit.id ? '修改后已生成的订单仍按下单时的价格执行，不补差价' : ''}>
              <input type="number" value={edit.points}
                onChange={(e) => setEdit({ ...edit, points: Number(e.target.value), raiseConfirm: false })} />
            </Field>
            <Field label="库存（留空表示不限量）">
              <input type="number" value={edit.stock ?? ''} placeholder="不限"
                onChange={(e) => setEdit({ ...edit, stock: e.target.value ? Number(e.target.value) : null })} />
            </Field>
            <Field label="每人限兑次数">
              <input type="number" value={edit.perPersonLimit ?? ''} placeholder="不限"
                onChange={(e) => setEdit({ ...edit, perPersonLimit: e.target.value ? Number(e.target.value) : null })} />
            </Field>
            {edit.type === 'privilege' && (
              <Field label="凭证有效期（天）">
                <input type="number" value={edit.validityDays ?? 30}
                  onChange={(e) => setEdit({ ...edit, validityDays: Number(e.target.value) })} />
              </Field>
            )}
            <Field label="使用条件说明">
              <textarea value={edit.description || ''} onChange={(e) => setEdit({ ...edit, description: e.target.value })}
                placeholder="可选，如：需提前一天兑换" />
            </Field>
          </>
        )}
      </Sheet>

      {/* 时段编辑 */}
      <Sheet open={!!winEdit} title={winEdit?.id ? '编辑时段' : '添加时段'} onClose={() => setWinEdit(null)}
        footer={winEdit && <button className="btn block" onClick={saveWindow}>保存</button>}>
        {winEdit && (
          <>
            <Field label="时段名称">
              <input value={winEdit.name} onChange={(e) => setWinEdit({ ...winEdit, name: e.target.value })} placeholder="如：工作日晚间" />
            </Field>
            <Field label="模式">
              <div className="row" style={{ gap: 7 }}>
                {[['daily', '每日'], ['weekly', '按星期'], ['custom', '日期区间']].map(([v, n]) => (
                  <button key={v} className={`chip ${winEdit.mode === v ? 'on' : ''}`} style={{ flex: 1, justifyContent: 'center' }}
                    onClick={() => setWinEdit({ ...winEdit, mode: v })}>{n}</button>
                ))}
              </div>
            </Field>
            {winEdit.mode === 'weekly' && (
              <Field label="选择星期">
                <div className="row" style={{ gap: 5 }}>
                  {WEEKDAYS.map((d, i) => (
                    <button key={d} style={{ flex: 1, padding: '8px 0', borderRadius: 8, fontSize: 13 }}
                      className={winEdit.weekdays?.includes(i + 1) ? 'chip on' : 'chip'}
                      onClick={() => setWinEdit({
                        ...winEdit,
                        weekdays: winEdit.weekdays.includes(i + 1)
                          ? winEdit.weekdays.filter((x) => x !== i + 1)
                          : [...winEdit.weekdays, i + 1],
                      })}>{d}</button>
                  ))}
                </div>
              </Field>
            )}
            {winEdit.mode !== 'custom' && (
              <Field label="时间范围">
                <div className="row" style={{ gap: 8 }}>
                  <input type="time" value={winEdit.startTime || ''} onChange={(e) => setWinEdit({ ...winEdit, startTime: e.target.value })} />
                  <span className="muted">至</span>
                  <input type="time" value={winEdit.endTime || ''} onChange={(e) => setWinEdit({ ...winEdit, endTime: e.target.value })} />
                </div>
              </Field>
            )}
            {winEdit.mode === 'custom' && (
              <Field label="日期区间">
                <div className="row" style={{ gap: 8 }}>
                  <input type="date" value={winEdit.startDate || ''} onChange={(e) => setWinEdit({ ...winEdit, startDate: e.target.value })} />
                  <span className="muted">至</span>
                  <input type="date" value={winEdit.endDate || ''} onChange={(e) => setWinEdit({ ...winEdit, endDate: e.target.value })} />
                </div>
              </Field>
            )}
          </>
        )}
      </Sheet>
      {confirmNode}
    </div>
  );
}

/* ═══════════════ 家长·榜单 ═══════════════ */
export function ParentBoard() {
  const { tenantId, kids, unit } = useStore();
  const [period, setPeriod] = useState('total');
  const [taskId, setTaskId] = useState('');
  const [category, setCategory] = useState('');
  const [tasks, setTasks] = useState([]);
  const [board, setBoard] = useState(null);

  useEffect(() => { if (tenantId) api.get(`/tenants/${tenantId}/tasks`).then((t) => setTasks(t.filter((x) => x.type === 'daily'))); }, [tenantId]);
  useEffect(() => {
    if (!tenantId) return;
    const qs = new URLSearchParams({ period });
    if (period === 'task' && taskId) qs.set('taskId', taskId);
    if (period === 'category' && category) qs.set('category', category);
    api.get(`/tenants/${tenantId}/leaderboard?${qs}`).then(setBoard);
  }, [tenantId, period, taskId, category]);

  return (
    <div className="page">
      <h1 className="pg">积分排行榜</h1>
      <div className="chips" style={{ margin: '14px 0 12px' }}>
        {[['total', '总榜'], ['week', '周榜'], ['month', '月榜'], ['task', '单任务榜'], ['category', '分类榜']].map(([k, n]) => (
          <button key={k} className={`chip ${period === k ? 'on' : ''}`} onClick={() => setPeriod(k)}>{n}</button>
        ))}
      </div>

      {period === 'task' && (
        <div className="chips" style={{ marginBottom: 12 }}>
          {tasks.map((t) => (
            <button key={t.id} className={`chip ${String(taskId) === String(t.id) ? 'on' : ''}`}
              onClick={() => setTaskId(String(t.id))}>{t.icon} {t.title}</button>
          ))}
        </div>
      )}
      {period === 'category' && (
        <div className="chips" style={{ marginBottom: 12 }}>
          {[['study', '学习'], ['reading', '阅读'], ['chore', '家务'], ['sport', '运动'], ['habit', '习惯'], ['manners', '礼貌']].map(([k, n]) => (
            <button key={k} className={`chip ${category === k ? 'on' : ''}`} onClick={() => setCategory(k)}>{n}</button>
          ))}
        </div>
      )}

      {board?.list?.length === 0 && <Empty icon="🏆" text="暂无数据" />}

      <div className="card">
        {(board?.list || []).map((k) => (
          <div key={k.id} className="lb-row">
            <div className={`lb-rank ${k.rank === 1 ? 'top1' : k.rank === 2 ? 'top2' : k.rank === 3 ? 'top3' : ''}`}>
              {k.rank}
            </div>
            <div className="avatar">{k.avatar}</div>
            <div className="grow" style={{ minWidth: 0 }}>
              <div className="row" style={{ gap: 6 }}>
                <span style={{ fontWeight: 600 }}>{k.name}</span>
                {k.trend !== 0 && (
                  <span className={`tiny ${k.trend > 0 ? 'up' : 'down'}`}>
                    {k.trend > 0 ? '↑' : '↓'}{Math.abs(k.trend)}
                  </span>
                )}
              </div>
              <div className="tiny muted">
                完成率 {k.completionRate}% · 本周完成 {k.tasksDone} 项
                {k.balance.fixed > 0 && ` · 存款 ${k.balance.fixed}`}
              </div>
            </div>
            <div style={{ textAlign: 'right' }}>
              <div className={`mid ${k.balance.available < 0 ? 'down' : 'up'}`}>{k.balance.available}</div>
              <div className="tiny muted">{unit}</div>
            </div>
          </div>
        ))}
      </div>

      <div className="card tight">
        <div className="tiny muted">
          💡 榜单除积分外还展示完成率与名次涨跌，避免"一次大奖刷分"或"低分高效率"的孩子被误判
        </div>
      </div>
    </div>
  );
}

/* ═══════════════ 家长·家庭设置 ═══════════════ */
export function ParentFamily() {
  const { tenantId, tenant, parents, kids, unit, refreshMembers, actingMember } = useStore();
  const [edit, setEdit] = useState(null);
  const [screenCode, setScreenCode] = useState(null);
  const [rates, setRates] = useState([]);
  const { confirm, confirmNode } = useConfirm2();

  const loadRates = async () => {
    if (tenantId) setRates(await api.get(`/tenants/${tenantId}/deposit-rates`));
  };
  useEffect(() => { loadRates(); }, [tenantId]);

  const saveMember = async () => {
    try {
      if (edit.id) await api.patch(`/members/${edit.id}`, edit);
      else await api.post(`/tenants/${tenantId}/members`, edit);
      toast('已保存', 'ok'); setEdit(null); refreshMembers();
    } catch (e) { toast(e.message, 'err'); }
  };

  const saveRates = async () => {
    try {
      await api.put(`/tenants/${tenantId}/deposit-rates`, { rates });
      toast('利率已保存', 'ok'); loadRates();
    } catch (e) { toast(e.message, 'err'); }
  };

  return (
    <div className="page">
      <h1 className="pg">家庭设置</h1>
      <div className="sub">{tenant?.name} · 邀请码 {tenant?.invite_code}</div>

      <h2 className="sec">家庭成员</h2>
      {parents.map((p) => (
        <div key={p.id} className="card tight">
          <div className="row" style={{ gap: 11 }}>
            <div className="avatar">{p.avatar}</div>
            <div className="grow">
              <div className="row" style={{ gap: 6 }}>
                <span style={{ fontWeight: 600 }}>{p.name}</span>
                <span className="tag gray">{p.role === 'admin' ? '管理员' : '家长'}</span>
              </div>
              <div className="tiny muted">{p.relation}{p.motto && ` · ${p.motto}`}</div>
            </div>
            <button className="btn sec sm" onClick={() => setEdit({ ...p })}>编辑</button>
          </div>
        </div>
      ))}
      <button className="btn sec block" style={{ marginBottom: 10 }}
        onClick={() => setEdit({ role: 'parent', name: '', avatar: '🙂', relation: '', motto: '' })}>
        + 添加家长</button>

      {kids.map((k) => (
        <div key={k.id} className="card tight">
          <div className="row" style={{ gap: 11 }}>
            <div className="avatar">{k.avatar}</div>
            <div className="grow">
              <div className="row" style={{ gap: 6 }}>
                <span style={{ fontWeight: 600 }}>{k.name}</span>
                <span className="tag ac">{k.level?.current?.icon} {k.level?.current?.title}</span>
              </div>
              <div className="tiny muted">
                {k.birth_year ? `${new Date().getFullYear() - k.birth_year} 岁 · ${ageLabel(k.birth_year)}` : '未设置年龄'}
                {k.group_name && ` · ${k.group_name}`}
                {' · 可用 '}{k.balance?.available} {unit}
              </div>
            </div>
            <button className="btn sec sm" onClick={() => setEdit({ ...k })}>编辑</button>
          </div>
        </div>
      ))}
      <button className="btn sec block" style={{ marginBottom: 10 }}
        onClick={() => setEdit({ role: 'child', name: '', avatar: '🧒', birthYear: new Date().getFullYear() - 8, group_name: '小学生组' })}>
        + 添加孩子</button>

      <h2 className="sec">积分商城时段与冻结</h2>
      <div className="card">
        <FreezePanel />
      </div>

      <h2 className="sec">存储利率设置</h2>
      <div className="card">
        <div className="tiny muted" style={{ marginBottom: 10 }}>
          利率为家长自定的虚拟数值，存得越久利率越高。利息会独立写入孩子账本。
          这是模拟利息，不会产生真实收益，请向孩子说明这一点。
        </div>
        {rates.map((r, i) => (
          <div key={r.months} className="row" style={{ gap: 8, marginBottom: 8 }}>
            <div style={{ flex: 1, fontSize: 14 }}>{r.label}</div>
            <input type="number" value={r.rate} style={{ width: 88 }}
              onChange={(e) => {
                const next = [...rates];
                next[i] = { ...r, rate: Number(e.target.value) };
                setRates(next);
              }} />
            <span className="muted" style={{ width: 26 }}>%</span>
          </div>
        ))}
        <button className="btn block" style={{ marginTop: 8 }} onClick={saveRates}>保存利率</button>
      </div>

      <h2 className="sec">客厅大屏</h2>
      <div className="card">
        <div className="tiny muted" style={{ marginBottom: 10 }}>
          在电视浏览器打开本页地址并输入配对码，即可显示只读家庭看板。
        </div>
        <button className="btn sec block" onClick={async () => {
          const r = await api.post('/screen/pair', { tenantId });
          setScreenCode(r);
        }}>获取配对码</button>
        {screenCode && (
          <div className="card hl" style={{ marginTop: 12, textAlign: 'center' }}>
            <div style={{ fontSize: 11, color: 'var(--t2)' }}>配对码（24 小时有效）</div>
            <div style={{ fontSize: 34, fontWeight: 700, letterSpacing: 7, margin: '6px 0' }}>{screenCode.code}</div>
            <div className="tiny muted">到期：{screenCode.expireAt?.slice(0, 16)}</div>
          </div>
        )}
      </div>

      <h2 className="sec">数据管理</h2>
      <div className="card">
        <a className="btn sec block" href={`/api/tenants/${tenantId}/export.csv`} download>
          📥 导出积分账本 CSV
        </a>
        <div className="tiny muted" style={{ marginTop: 10 }}>
          账本记录不可删除，只能通过冲正修正。导出的 CSV 含完整历史。
        </div>
      </div>

      <Sheet open={!!edit} title={edit?.id ? '编辑成员' : '添加成员'} onClose={() => setEdit(null)}
        footer={edit && <button className="btn block" onClick={saveMember}>保存</button>}>
        {edit && (
          <>
            <Field label="名称">
              <input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })}
                placeholder={edit.role === 'child' ? '如：小明' : '如：爷爷'} />
            </Field>
            <Field label="头像">
              <AvatarPicker value={edit.avatar} onChange={(a) => setEdit({ ...edit, avatar: a })} />
            </Field>
            {edit.role !== 'child' && (
              <>
                <Field label="关系标签">
                  <input value={edit.relation || ''} onChange={(e) => setEdit({ ...edit, relation: e.target.value })}
                    placeholder="如：爸爸 / 爷爷 / 外婆" />
                </Field>
                <Field label="口头禅（大屏展示用）">
                  <input value={edit.motto || ''} onChange={(e) => setEdit({ ...edit, motto: e.target.value })}
                    placeholder="如：说到做到" />
                </Field>
              </>
            )}
            {edit.role === 'child' && (
              <>
                <Field label="出生年份" hint="决定孩子端界面：≤8岁 极简语音版，≤12岁 图文版，>12岁 隐私自主版">
                  <input type="number" value={edit.birth_year || ''}
                    onChange={(e) => setEdit({ ...edit, birthYear: Number(e.target.value) })} />
                </Field>
                <Field label="分组">
                  <input value={edit.group_name || ''} onChange={(e) => setEdit({ ...edit, group_name: e.target.value })}
                    placeholder="如：小学生组" />
                </Field>
              </>
            )}
            {edit.id && (
              <button className="btn danger block" style={{ marginTop: 8 }} onClick={async () => {
                const ok = await confirm({ title: '移除成员', message: `确认移除 ${edit.name}？历史记录会保留。`, danger: true, okText: '移除' });
                if (!ok) return;
                await api.del(`/members/${edit.id}`); toast('已移除', 'ok'); setEdit(null); refreshMembers();
              }}>移除该成员</button>
            )}
          </>
        )}
      </Sheet>
      {confirmNode}
    </div>
  );
}

function ageLabel(by) {
  const a = new Date().getFullYear() - by;
  return a <= 8 ? '极简语音版' : a <= 12 ? '图文完整版' : '隐私自主版';
}

/* ═══════════════ 冻结面板 ═══════════════ */
function FreezePanel() {
  const { tenantId, kids, actingMember } = useStore();
  const [freezes, setFreezes] = useState([]);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ scope: 'family', reason: '', days: 7, targetChildIds: [] });

  const load = async () => {
    if (tenantId) setFreezes(await api.get(`/tenants/${tenantId}/freezes`));
  };
  useEffect(() => { load(); }, [tenantId]);
  const active = freezes.find((f) => f.status === 'active');

  return (
    <>
      {active ? (
        <div className="card warn tight" style={{ margin: 0 }}>
          <div className="row between">
            <div>
              <div style={{ fontWeight: 600, fontSize: 14 }}>🔒 当前已冻结</div>
              <div className="tiny muted">
                {active.scope === 'family' ? '全家庭' : kids.filter((k) => active.target_child_ids.includes(k.id)).map((k) => k.name).join('、')}
                {' · '}{active.reason}
                {active.end_at ? ` · ${active.end_at.slice(0, 16)} 到期` : ' · 需手动解冻'}
              </div>
            </div>
            <button className="btn sm" onClick={async () => {
              await api.post(`/freezes/${active.id}/release`, { operatorId: actingMember?.id });
              toast('已解冻', 'ok'); load();
            }}>解冻</button>
          </div>
          <div className="tiny" style={{ color: 'var(--down)', marginTop: 6 }}>
            冻结期间孩子仍可赚取积分，只是不能兑换
          </div>
        </div>
      ) : (
        <div className="row between">
          <div className="tiny muted">当前未冻结，孩子可正常兑换</div>
          <button className="btn sec sm" onClick={() => setOpen(true)}>冻结商城</button>
        </div>
      )}

      <Sheet open={open} title="冻结商城" onClose={() => setOpen(false)}
        footer={<button className="btn danger block" onClick={async () => {
          if (!form.reason) return toast('请填写冻结原因', 'err');
          await api.post(`/tenants/${tenantId}/freezes`, { ...form, operatorId: actingMember?.id });
          toast('已冻结', 'ok'); setOpen(false); load();
        }}>确认冻结</button>}>
        <Field label="冻结范围">
          <div className="row" style={{ gap: 8 }}>
            <button className={`chip ${form.scope === 'family' ? 'on' : ''}`} style={{ flex: 1, justifyContent: 'center' }}
              onClick={() => setForm({ ...form, scope: 'family' })}>全家庭</button>
            <button className={`chip ${form.scope === 'single_child' ? 'on' : ''}`} style={{ flex: 1, justifyContent: 'center' }}
              onClick={() => setForm({ ...form, scope: 'single_child' })}>指定孩子</button>
          </div>
        </Field>
        {form.scope === 'single_child' && (
          <Field label="选择孩子">
            <div className="chips">
              {kids.map((k) => (
                <button key={k.id}
                  className={`chip ${form.targetChildIds.includes(k.id) ? 'on' : ''}`}
                  onClick={() => setForm({
                    ...form,
                    targetChildIds: form.targetChildIds.includes(k.id)
                      ? form.targetChildIds.filter((x) => x !== k.id)
                      : [...form.targetChildIds, k.id],
                  })}>{k.avatar} {k.name}</button>
              ))}
            </div>
          </Field>
        )}
        <Field label="冻结时长">
          <div className="row" style={{ gap: 7 }}>
            {[1, 3, 7, 30].map((d) => (
              <button key={d} className={`chip ${form.days === d ? 'on' : ''}`} style={{ flex: 1, justifyContent: 'center' }}
                onClick={() => setForm({ ...form, days: d })}>{d}天</button>
            ))}
          </div>
          <div className="tiny muted" style={{ marginTop: 6 }}>
            建议：低龄孩子不超过 7 天，高龄孩子不超过 3 天。过长会让孩子彻底放弃努力
          </div>
        </Field>
        <Field label="冻结原因">
          <textarea value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })}
            placeholder="孩子会看到这条原因，请写得让孩子能理解" />
        </Field>
      </Sheet>
    </>
  );
}

/* ═══════════════ 家长·AI 报告 ═══════════════ */
export function ParentAI() {
  const { tenantId } = useStore();
  const [reports, setReports] = useState([]);
  const [cur, setCur] = useState(null);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    if (tenantId) setReports(await api.get(`/tenants/${tenantId}/reports`));
  };
  useEffect(() => { load(); }, [tenantId]);

  const gen = async () => {
    setLoading(true);
    try {
      const r = await api.post(`/tenants/${tenantId}/reports/generate`, {});
      setCur(r); load();
    } catch (e) { toast(e.message, 'err'); } finally { setLoading(false); }
  };

  const view = async (id) => setCur(await api.get(`/reports/${id}`));

  return (
    <div className="page">
      <h1 className="pg">AI 育儿周报</h1>
      <div className="sub">基于真实积分数据分析，AI 只提建议，任务上线需家长二次确认</div>

      <button className="btn block" style={{ margin: '14px 0' }} onClick={gen} disabled={loading}>
        {loading ? '分析中…' : '生成本周报告'}
      </button>

      {reports.length > 0 && !cur && (
        <>
          <h2 className="sec">历史报告</h2>
          {reports.slice(0, 6).map((r) => (
            <div key={r.id} className="card tight" onClick={() => view(r.id)} style={{ cursor: 'pointer' }}>
              <div className="row between">
                <div>
                  <div style={{ fontWeight: 600, fontSize: 14 }}>{r.week_start} ~ {r.week_end}</div>
                  <div className="tiny muted">{r.insight.length} 条洞察 · {r.suggestions.length} 条建议</div>
                </div>
                <span className="tag gray">{r.status === 'new' ? '未查看' : '已查看'}</span>
              </div>
            </div>
          ))}
        </>
      )}

      {cur && (
        <>
          <h2 className="sec">本周概览</h2>
          <div className="card">
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2,1fr)', gap: 12 }}>
              {[['获得积分', cur.overview.totalEarned, 'up'], ['扣分次数', cur.overview.totalPenalty, 'down'],
              ['任务提交', cur.overview.totalSubmit, ''], ['通过率', `${cur.overview.totalSubmit ? Math.round(cur.overview.totalApproved / cur.overview.totalSubmit * 100) : 0}%`, ''],
              ['兑换次数', cur.overview.totalRedeem, '']].map(([n, v, c]) => (
                <div key={n}>
                  <div className="tiny muted">{n}</div>
                  <div className={`mid ${c}`}>{v}</div>
                </div>
              ))}
            </div>
          </div>

          {cur.insights.length > 0 && (
            <>
              <h2 className="sec">数据洞察</h2>
              {cur.insights.map((it, i) => (
                <div key={i} className={`card tight ${it.severity === 'alert' ? 'warn' : ''}`}>
                  <div className="row" style={{ gap: 8, alignItems: 'flex-start' }}>
                    <span>{it.severity === 'alert' ? '⚠️' : it.severity === 'good' ? '🎉' : '📌'}</span>
                    <div className="tiny" style={{ lineHeight: 1.65 }}>{it.text}</div>
                  </div>
                </div>
              ))}
            </>
          )}

          {cur.suggestions?.length > 0 && (
            <>
              <h2 className="sec">任务建议（{cur.suggestions.length}）</h2>
              {cur.suggestions.map((s, i) => (
                <SuggestionCard key={i} reportId={cur.id} s={s} index={i} onDone={gen} />
              ))}
            </>
          )}
        </>
      )}
    </div>
  );
}

function SuggestionCard({ reportId, s, index, onDone }) {
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ title: s.title, points: s.points || 10, cycle: s.cycle || 'weekly', icon: '🤖' });
  const { confirm, confirmNode } = useConfirm2();

  const adopt = async () => {
    const ok = await confirm({
      title: '确认上线该任务',
      message: `将以家长确认后的版本创建任务：「${form.title}」+${form.points}分。AI 不能直接上线，必须经你确认。`,
      okText: '确认上线',
    });
    if (!ok) return;
    try {
      await api.post(`/reports/${reportId}/adopt`, { index, operatorId: null, edited: form });
      toast('任务已上线并推送给孩子', 'ok'); setEditing(false); onDone();
    } catch (e) { toast(e.message, 'err'); }
  };

  return (
    <div className="card">
      <div className="row between">
        <div className="grow">
          <div className="row" style={{ gap: 6 }}>
            <span style={{ fontSize: 19 }}>{form.icon}</span>
            <span style={{ fontWeight: 600 }}>{form.title}</span>
            <span className="tag blue">+{form.points}</span>
          </div>
          <div className="tiny muted" style={{ marginTop: 5 }}>{s.reason}</div>
          {s.basis && (
            <div className="tiny" style={{ marginTop: 5, color: 'var(--t3)' }}>
              依据：{Object.entries(s.basis).map(([k, v]) => `${k}=${v}`).join('，')}
            </div>
          )}
        </div>
      </div>
      <div className="row" style={{ gap: 8, marginTop: 11 }}>
        <button className="btn sm" onClick={() => setEditing(!editing)}>{editing ? '收起' : '编辑后采纳'}</button>
        <button className="btn sec sm" onClick={adopt}>直接采纳</button>
      </div>
      {editing && (
        <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--line)' }}>
          <Field label="任务名称"><input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
          <Field label="分值"><input type="number" value={form.points} onChange={(e) => setForm({ ...form, points: Number(e.target.value) })} /></Field>
          <Field label="周期">
            <div className="row" style={{ gap: 7 }}>
              {[['daily', '每日'], ['weekly', '每周']].map(([v, n]) => (
                <button key={v} className={`chip ${form.cycle === v ? 'on' : ''}`} onClick={() => setForm({ ...form, cycle: v })}>{n}</button>
              ))}
            </div>
          </Field>
          <button className="btn block" onClick={adopt}>确认上线任务</button>
        </div>
      )}
      {confirmNode}
    </div>
  );
}

/* 本文件内的确认弹窗（避免循环导入） */
function useConfirm2() {
  const [state, setState] = useState(null);
  const confirm = (opts) => new Promise((resolve) => setState({ ...opts, resolve }));
  const close = () => { state?.resolve(false); setState(null); };
  const ok = () => { state?.resolve(true); setState(null); };
  const confirmNode = state ? (
    <Sheet open title={state.title || '确认'} onClose={close}>
      <p className="muted" style={{ marginBottom: 16 }}>{state.message}</p>
      <div className="row" style={{ gap: 10 }}>
        <button className="btn sec grow" onClick={close}>取消</button>
        <button className={`btn grow ${state.danger ? 'danger' : ''}`} onClick={ok}>{state.okText || '确定'}</button>
      </div>
    </Sheet>
  ) : null;
  return { confirm, confirmNode };
}

export default ParentShop;