import React, { useState, useEffect, useMemo } from 'react';
import { api, useStore } from '../lib/store.jsx';
import {
  toast, Sheet, Field, Empty, Delta, AvatarPicker, useConfirm,
  CATEGORIES, WEEKDAYS, TYPE_LABEL,
} from '../components/ui.jsx';

/* ═══════════════ 家长首页：待办中心 ═══════════════ */
export function ParentHome({ go }) {
  const { tenantId, parents, kids, unit, actingMember, switchRole } = useStore();
  const [pending, setPending] = useState([]);
  const [redemptions, setRedemptions] = useState([]);
  const [appeals, setAppeals] = useState([]);
  const [freeze, setFreeze] = useState(null);

  const load = async () => {
    const [p, r, a, f] = await Promise.all([
      api.get(`/tenants/${tenantId}/submissions?status=pending`),
      api.get(`/tenants/${tenantId}/redemptions?status=pending_fulfill`),
      api.get(`/tenants/${tenantId}/appeals?status=pending`),
      api.get(`/tenants/${tenantId}/freezes`),
    ]);
    setPending(p); setRedemptions(r); setAppeals(a);
    setFreeze(f.find((x) => x.status === 'active') || null);
  };
  useEffect(() => { if (tenantId) load(); }, [tenantId]);

  const approve = async (id) => {
    try {
      await api.post(`/submissions/${id}/review`, { approve: true, reviewerId: actingMember?.id });
      toast('已通过并入账', 'ok'); load();
    } catch (e) { toast(e.message, 'err'); }
  };

  const review = (s) => go({ tab: 'review', subId: s.id });

  const stats = useMemo(() => {
    const totalBal = kids.reduce((s, k) => s + (k.balance?.available || 0), 0);
    const negative = kids.filter((k) => (k.balance?.available || 0) < 0);
    return { totalBal, negative };
  }, [kids]);

  return (
    <div className="page">
      <div className="row between" style={{ marginBottom: 14 }}>
        <div>
          <h1 className="pg">家长中心</h1>
          <div className="sub">
            {actingMember ? `当前身份：${actingMember.name}` : `${parents.length} 位家长 · ${kids.length} 个孩子`}
          </div>
        </div>
        <button className="btn sec sm" onClick={() => go({ tab: 'family' })}>家庭设置</button>
      </div>

      {freeze && (
        <div className="card warn tight">
          <div className="row between">
            <div className="row" style={{ gap: 8 }}>
              <span style={{ fontSize: 20 }}>🔒</span>
              <div>
                <div style={{ fontWeight: 600, fontSize: 14 }}>商城已冻结</div>
                <div className="tiny muted">{freeze.reason}{freeze.end_at ? ` · ${freeze.end_at.slice(0, 16)} 解冻` : ' · 需手动解冻'}</div>
              </div>
            </div>
            <button className="btn sm" onClick={async () => {
              await api.post(`/freezes/${freeze.id}/release`, { operatorId: actingMember?.id });
              toast('已解冻', 'ok'); load();
            }}>解冻</button>
          </div>
        </div>
      )}

      {stats.negative.length > 0 && (
        <div className="card tight">
          <div className="tiny" style={{ color: 'var(--up)', fontWeight: 600, marginBottom: 6 }}>⚠️ 欠分提醒</div>
          <div className="tiny muted">
            {stats.negative.map((k) => `${k.name} ${k.balance.available}`).join('、')} {unit}，
            当前处于欠分状态，后续赚分将自动补平。
          </div>
        </div>
      )}

      <h2 className="sec">待办事项</h2>

      <div className="card">
        <div className="row between" style={{ marginBottom: pending.length ? 10 : 0 }}>
          <div className="row" style={{ gap: 8 }}>
            <span style={{ fontSize: 18 }}>📋</span>
            <span style={{ fontWeight: 600 }}>任务待审核</span>
            {pending.length > 0 && <span className="tag red">{pending.length}</span>}
          </div>
        </div>
        {pending.length === 0 ? <div className="tiny muted">暂无待审核的任务提交</div> : (
          <div className="col" style={{ gap: 9 }}>
            {pending.slice(0, 5).map((s) => (
              <div key={s.id} className="row between" style={{ gap: 8 }}>
                <div className="row grow" style={{ gap: 8, minWidth: 0 }}>
                  <span>{s.child_avatar}</span>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 14, fontWeight: 550, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {s.child_name} · {s.task_title}
                    </div>
                    {s.note && <div className="tiny muted" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.note}</div>}
                    <div className="tiny muted">{s.submitted_at.slice(5, 16)}</div>
                  </div>
                </div>
                <div className="row" style={{ gap: 5 }}>
                  <button className="btn sm" onClick={() => approve(s.id)}>通过</button>
                  <button className="btn sec sm" onClick={() => review(s)}>详情</button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card">
        <div className="row" style={{ gap: 8, marginBottom: redemptions.length ? 10 : 0 }}>
          <span style={{ fontSize: 18 }}>📦</span>
          <span style={{ fontWeight: 600 }}>实物待核销</span>
          {redemptions.length > 0 && <span className="tag red">{redemptions.length}</span>}
        </div>
        {redemptions.length === 0 ? <div className="tiny muted">暂无待交付的实物奖励</div> : (
          <div className="col" style={{ gap: 9 }}>
            {redemptions.slice(0, 5).map((rd) => (
              <div key={rd.id} className="row between" style={{ gap: 8 }}>
                <div className="grow" style={{ fontSize: 14, minWidth: 0 }}>
                  {rd.avatar} {rd.child_name} 兑换了「{rd.title}」
                  <div className="tiny muted">{rd.created_at.slice(5, 16)}</div>
                </div>
                <button className="btn sm" onClick={async () => {
                  await api.post(`/redemptions/${rd.id}/fulfill`, { operatorId: actingMember?.id });
                  toast('已标记交付', 'ok'); load();
                }}>已交付</button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card">
        <div className="row" style={{ gap: 8, marginBottom: appeals.length ? 10 : 0 }}>
          <span style={{ fontSize: 18 }}>⚖️</span>
          <span style={{ fontWeight: 600 }}>扣分申诉待处理</span>
          {appeals.length > 0 && <span className="tag red">{appeals.length}</span>}
        </div>
        {appeals.length === 0 ? <div className="tiny muted">暂无待处理的申诉</div> : (
          <div className="col" style={{ gap: 9 }}>
            {appeals.slice(0, 5).map((a) => (
              <div key={a.id} className="grow" style={{ fontSize: 14 }}>
                {a.avatar} {a.child_name} 对「{a.orig_reason}」提出申诉
                <div className="tiny muted" style={{ marginBottom: 6 }}>{a.reason}</div>
                <button className="btn sm sec" onClick={() => go({ tab: 'appeals' })}>去处理</button>
              </div>
            ))}
          </div>
        )}
      </div>

      <h2 className="sec">快捷操作</h2>
      <div className="grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        <button className="card tight" style={{ textAlign: 'left' }} onClick={() => go({ tab: 'quick' })}>
          <div style={{ fontSize: 22 }}>⚡</div>
          <div style={{ fontWeight: 600, fontSize: 14 }}>快速记分</div>
          <div className="tiny muted">加分或扣分</div>
        </button>
        <button className="card tight" style={{ textAlign: 'left' }} onClick={() => go({ tab: 'rules' })}>
          <div style={{ fontSize: 22 }}>📕</div>
          <div style={{ fontWeight: 600, fontSize: 14 }}>惩罚规则库</div>
          <div className="tiny muted">一键扣分</div>
        </button>
        <button className="card tight" style={{ textAlign: 'left' }} onClick={() => go({ tab: 'freeze' })}>
          <div style={{ fontSize: 22 }}>🔒</div>
          <div style={{ fontWeight: 600, fontSize: 14 }}>冻结商城</div>
          <div className="tiny muted">暂停兑换</div>
        </button>
        <button className="card tight" style={{ textAlign: 'left' }} onClick={() => go({ tab: 'ai' })}>
          <div style={{ fontSize: 22 }}>🤖</div>
          <div style={{ fontWeight: 600, fontSize: 14 }}>AI 周报</div>
          <div className="tiny muted">数据分析建议</div>
        </button>
      </div>

      <h2 className="sec">家庭总览</h2>
      <div className="card">
        {kids.map((k) => (
          <div key={k.id} className="row" style={{ gap: 11, padding: '9px 0' }}>
            <div className="avatar">{k.avatar}</div>
            <div className="grow">
              <div style={{ fontWeight: 600 }}>{k.name}</div>
              <div className="tiny muted">
                {k.level?.current?.icon} {k.level?.current?.title}
                {k.balance?.fixed > 0 && ` · 存 ${k.balance.fixed}`}
              </div>
            </div>
            <div style={{ textAlign: 'right' }}>
              <div className={`mid ${k.balance?.available < 0 ? 'down' : 'up'}`}>{k.balance?.available}</div>
              <div className="tiny muted">{unit}</div>
            </div>
          </div>
        ))}
        {kids.length === 0 && <div className="tiny muted">还没有添加孩子</div>}
      </div>
    </div>
  );
}

/* ═══════════════ 快速记分 ═══════════════ */
export function QuickScore() {
  const { tenantId, kids, unit, actingMember } = useStore();
  const [kind, setKind] = useState('add');
  const [childId, setChildId] = useState(kids[0]?.id);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [rules, setRules] = useState([]);
  const { confirm, confirmNode } = useConfirm();

  useEffect(() => { if (!childId && kids[0]) setChildId(kids[0].id); }, [kids, childId]);
  useEffect(() => {
    api.get(`/tenants/${tenantId}/penalty-rules`).then(rs => setRules(rs.filter((r) => r.enabled)));
  }, [tenantId]);

  const submit = async () => {
    const amt = Number(amount);
    if (!amt || !reason.trim()) return toast('请填写分值与原因', 'err');
    try {
      await api.post('/ledger/adjust', {
        childId, amount: kind === 'add' ? amt : -Math.abs(amt),
        reason: reason.trim(), type: kind === 'add' ? 'reward' : 'penalty',
        operatorId: actingMember?.id,
      });
      toast('已记录', 'ok'); setAmount(''); setReason('');
    } catch (e) { toast(e.message, 'err'); }
  };

  const applyRule = async (rule, rChildId) => {
    const ok = await confirm({
      title: '确认执行规则',
      message: `对 ${kids.find((k) => k.id === rChildId)?.name} 执行「${rule.title}」：扣 ${rule.points} ${unit}${rule.freeze_mall ? `，并冻结商城 ${rule.freeze_days} 天` : ''}。`,
      danger: true, okText: '执行',
    });
    if (!ok) return;
    try {
      await api.post('/ledger/adjust', {
        childId: rChildId, amount: -Math.abs(rule.points),
        reason: rule.default_reason || rule.title, type: 'penalty',
        operatorId: actingMember?.id,
      });
      if (rule.freeze_mall && rule.freeze_days > 0) {
        await api.post(`/tenants/${tenantId}/freezes`, {
          scope: 'single_child', targetChildIds: [rChildId], days: rule.freeze_days,
          reason: `触发惩罚规则：${rule.title}`, operatorId: actingMember?.id,
        });
      }
      toast('已执行', 'ok');
    } catch (e) { toast(e.message, 'err'); }
  };

  return (
    <div className="page">
      <h1 className="pg">快速记分</h1>
      <div className="sub">每一笔都会写入不可删除的账本</div>

      <div className="card" style={{ marginTop: 14 }}>
        <div className="row" style={{ gap: 8, marginBottom: 14 }}>
          <button className={`chip ${kind === 'add' ? 'on' : ''}`} style={{ flex: 1, justifyContent: 'center' }}
            onClick={() => setKind('add')}>🎉 加分</button>
          <button className={`chip ${kind === 'cut' ? 'on' : ''}`} style={{ flex: 1, justifyContent: 'center' }}
            onClick={() => setKind('cut')}>⚠️ 扣分</button>
        </div>

        <Field label="选择孩子">
          <div className="chips">
            {kids.map((k) => (
              <button key={k.id} className={`chip ${childId === k.id ? 'on' : ''}`} onClick={() => setChildId(k.id)}>
                {k.avatar} {k.name}
              </button>
            ))}
          </div>
        </Field>

        <Field label={`分值（${unit}）`}>
          <div className="row" style={{ gap: 7 }}>
            <input type="number" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)}
              placeholder="输入数字" style={{ flex: 1 }} />
            {[5, 10, 20, 50].map((n) => (
              <button key={n} className="btn sec sm" onClick={() => setAmount(String(n))}>{n}</button>
            ))}
          </div>
        </Field>

        <Field label={kind === 'add' ? '事由（必填）' : '原因（必填，不可留空）'}>
          <input value={reason} onChange={(e) => setReason(e.target.value)}
            placeholder={kind === 'add' ? '如：主动做家务' : '如：作业未按时完成'} />
        </Field>

        <button className="btn block" onClick={submit}>确认{kind === 'add' ? '加分' : '扣分'}</button>
      </div>

      <h2 className="sec">一键执行惩罚规则</h2>
      {rules.length === 0 ? <Empty icon="📕" text="还没有设置惩罚规则" /> : (
        rules.map((r) => (
          <div key={r.id} className="card tight">
            <div className="row between">
              <div className="grow">
                <div style={{ fontWeight: 600, fontSize: 14.5 }}>
                  {r.title} <span className="down">−{r.points}</span>
                </div>
                <div className="tiny muted">
                  {r.default_reason}
                  {r.freeze_mall > 0 && ` · 附带冻结商城 ${r.freeze_days} 天`}
                  {r.appealable === 0 && ' · 不可申诉'}
                </div>
              </div>
            </div>
            <div className="chips" style={{ marginTop: 9 }}>
              {kids.map((k) => (
                <button key={k.id} className="chip" onClick={() => applyRule(r, k.id)}>
                  对 {k.name} 执行
                </button>
              ))}
            </div>
          </div>
        ))
      )}
      {confirmNode}
    </div>
  );
}

/* ═══════════════ 任务管理 ═══════════════ */
export function TaskManage({ initialEdit }) {
  const { tenantId, actingMember } = useStore();
  const [tasks, setTasks] = useState([]);
  const [open, setOpen] = useState(!!initialEdit);
  const [form, setForm] = useState(null);
  const { confirm, confirmNode } = useConfirm();

  const load = async () => setTasks(await api.get(`/tenants/${tenantId}/tasks`));
  useEffect(() => { if (tenantId) load(); }, [tenantId]);
  useEffect(() => { if (initialEdit) setForm(initialEdit); }, [initialEdit]);

  const emptyForm = {
    type: 'daily', category: 'habit', title: '', icon: '⭐', points: 10,
    cycle: 'daily', weekdays: [], deductOnFail: 0, proofRequired: 0,
    evidencePolicy: 'text', maxScorePerWeek: null, description: '',
  };

  const save = async () => {
    if (!form.title.trim() || !form.points) return toast('请填写名称与分值', 'err');
    try {
      if (form.id) {
        await api.patch(`/tasks/${form.id}`, form);
        toast('已更新', 'ok');
      } else {
        await api.post(`/tenants/${tenantId}/tasks`, { ...form, operatorId: actingMember?.id });
        toast('已创建', 'ok');
      }
      setOpen(false); setForm(null); load();
    } catch (e) { toast(e.message, 'err'); }
  };

  return (
    <div className="page">
      <div className="row between" style={{ marginBottom: 12 }}>
        <div>
          <h1 className="pg">任务管理</h1>
          <div className="sub">共 {tasks.length} 个任务</div>
        </div>
        <button className="btn sm" onClick={() => { setForm(emptyForm); setOpen(true); }}>+ 新建</button>
      </div>

      {tasks.map((t) => (
        <div key={t.id} className="card tight">
          <div className="row" style={{ gap: 11 }}>
            <div style={{ fontSize: 24 }}>{t.icon}</div>
            <div className="grow" style={{ minWidth: 0 }}>
              <div className="row" style={{ gap: 6 }}>
                <span style={{ fontWeight: 600 }}>{t.title}</span>
                <span className="up tiny">+{t.points}</span>
                {t.source === 'ai' && <span className="tag blue">AI</span>}
                {t.status !== 'active' && <span className="tag gray">已停用</span>}
              </div>
              <div className="tiny muted">
                {t.type === 'special' ? '单次任务' :
                  t.cycle === 'weekly' ? `每周${(t.weekdays || []).map((d) => WEEKDAYS[d - 1]).join('') || '每日'}` :
                    t.cycle === 'monthly' ? '每月' : '每日'}
                {' · '}{CATEGORIES.find((c) => c.v === t.category)?.n}
                {t.deduct_on_fail > 0 && ` · 未完成扣 ${t.deduct_on_fail}`}
                {t.proof_required === 1 && ' · 需举证'}
                {t.max_score_per_week && ` · 每周最多${t.max_score_per_week}次`}
              </div>
            </div>
            <button className="btn sec sm" onClick={() => { setForm({ ...t, weekdays: t.weekdays || [] }); setOpen(true); }}>编辑</button>
          </div>
          <div className="row" style={{ gap: 8, marginTop: 9 }}>
            <button className="btn sec sm" onClick={async () => {
              const ok = await confirm({ title: '停用任务', message: `停用后孩子端将不再看到「${t.title}」`, danger: true, okText: '停用' });
              if (!ok) return;
              await api.patch(`/tasks/${t.id}`, { status: t.status === 'active' ? 'paused' : 'active' });
              toast('已更新', 'ok'); load();
            }}>{t.status === 'active' ? '停用' : '启用'}</button>
            <button className="btn sec sm" onClick={async () => {
              const ok = await confirm({ title: '删除任务', message: `确认删除「${t.title}」？历史提交记录会保留。`, danger: true, okText: '删除' });
              if (!ok) return;
              await api.del(`/tasks/${t.id}`); toast('已删除', 'ok'); load();
            }}>删除</button>
          </div>
        </div>
      ))}
      {tasks.length === 0 && <Empty icon="📋" text="还没有任务" />}

      <Sheet open={open} title={form?.id ? '编辑任务' : '新建任务'} onClose={() => setOpen(false)}
        footer={form && <div className="row" style={{ gap: 10 }}>
          <button className="btn sec grow" onClick={() => setOpen(false)}>取消</button>
          <button className="btn grow" onClick={save}>保存</button>
        </div>}>
        {form && (
          <>
            <Field label="任务类型">
              <div className="row" style={{ gap: 8 }}>
                <button className={`chip ${form.type === 'daily' ? 'on' : ''}`} onClick={() => setForm({ ...form, type: 'daily' })}>日常任务</button>
                <button className={`chip ${form.type === 'special' ? 'on' : ''}`} onClick={() => setForm({ ...form, type: 'special' })}>单次特殊</button>
              </div>
            </Field>

            <Field label="任务名称">
              <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="如：20 分钟阅读" />
            </Field>

            <Field label="图标与分值">
              <div className="row" style={{ gap: 8 }}>
                <input value={form.icon} onChange={(e) => setForm({ ...form, icon: e.target.value })}
                  style={{ width: 68, textAlign: 'center', fontSize: 21 }} />
                <input type="number" value={form.points} onChange={(e) => setForm({ ...form, points: Number(e.target.value) })} />
              </div>
            </Field>

            <Field label="任务分类">
              <div className="chips">
                {CATEGORIES.map((c) => (
                  <button key={c.v} className={`chip ${form.category === c.v ? 'on' : ''}`}
                    onClick={() => setForm({ ...form, category: c.v, icon: c.i })}>{c.i} {c.n}</button>
                ))}
              </div>
            </Field>

            {form.type === 'daily' && (
              <>
                <Field label="重复周期">
                  <div className="row" style={{ gap: 8 }}>
                    {[['daily', '每日'], ['weekly', '每周'], ['monthly', '每月']].map(([v, n]) => (
                      <button key={v} className={`chip ${form.cycle === v ? 'on' : ''}`}
                        onClick={() => setForm({ ...form, cycle: v })}>{n}</button>
                    ))}
                  </div>
                </Field>

                {form.cycle === 'weekly' && (
                  <Field label="每周哪几天">
                    <div className="row" style={{ gap: 5 }}>
                      {WEEKDAYS.map((w, i) => (
                        <button key={w}
                          className={`chip ${form.weekdays.includes(i + 1) ? 'on' : ''}`}
                          style={{ flex: 1, justifyContent: 'center', padding: '6px 0' }}
                          onClick={() => setForm({
                            ...form,
                            weekdays: form.weekdays.includes(i + 1)
                              ? form.weekdays.filter((d) => d !== i + 1)
                              : [...form.weekdays, i + 1],
                          })}>{w}</button>
                      ))}
                    </div>
                  </Field>
                )}

                <Field label="未完成如何处理">
                  <div className="row" style={{ gap: 8 }}>
                    <button className={`chip ${!form.deductOnFail ? 'on' : ''}`} onClick={() => setForm({ ...form, deductOnFail: 0 })}>不扣分</button>
                    <button className={`chip ${form.deductOnFail > 0 ? 'on' : ''}`} onClick={() => setForm({ ...form, deductOnFail: form.deductOnFail || 5 })}>扣分</button>
                    {form.deductOnFail > 0 && (
                      <input type="number" value={form.deductOnFail} style={{ width: 82 }}
                        onChange={(e) => setForm({ ...form, deductOnFail: Number(e.target.value) })} />
                    )}
                  </div>
                </Field>

                <Field label="举证要求">
                  <div className="row" style={{ gap: 8 }}>
                    <button className={`chip ${!form.proofRequired ? 'on' : ''}`} onClick={() => setForm({ ...form, proofRequired: 0 })}>文字说明</button>
                    <button className={`chip ${form.proofRequired ? 'on' : ''}`} onClick={() => setForm({ ...form, proofRequired: form.proofRequired ? 0 : 1 })}>必须传图</button>
                  </div>
                </Field>

                <Field label="每周最多计分次数" hint="留空表示不限制，用于防止拆分任务刷分">
                  <input type="number" value={form.maxScorePerWeek || ''} placeholder="不限"
                    onChange={(e) => setForm({ ...form, maxScorePerWeek: e.target.value ? Number(e.target.value) : null })} />
                </Field>
              </>
            )}

            <Field label="任务说明">
              <textarea value={form.description || ''} onChange={(e) => setForm({ ...form, description: e.target.value })}
                placeholder="可选，向孩子说明具体要求" />
            </Field>
          </>
        )}
      </Sheet>
      {confirmNode}
    </div>
  );
}

export default ParentHome;