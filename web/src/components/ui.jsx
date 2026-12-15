import React, { useState, useCallback, useEffect } from 'react';

let toastTimer = null;

/** 全局轻提示 */
export function toast(msg, kind = '') {
  let el = document.querySelector('.toast');
  if (!el) {
    el = document.createElement('div');
    document.body.appendChild(el);
  }
  el.className = 'toast ' + kind;
  el.textContent = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.remove(), 2600);
}

/** 底部弹层 */
export function Sheet({ open, title, onClose, children, footer }) {
  if (!open) return null;
  return (
    <div className="mask" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="row between" style={{ marginBottom: 12 }}>
          <h3 style={{ margin: 0 }}>{title}</h3>
          <button className="btn sec sm" onClick={onClose}>关闭</button>
        </div>
        {children}
        {footer && <div style={{ marginTop: 16 }}>{footer}</div>}
      </div>
    </div>
  );
}

/** 确认弹窗 */
export function useConfirm() {
  const [state, setState] = useState(null);
  const confirm = useCallback((opts) => new Promise((resolve) => {
    setState({ ...opts, resolve });
  }), []);
  const close = () => { state?.resolve(false); setState(null); };
  const ok = () => { state?.resolve(true); setState(null); };

  const node = state ? (
    <Sheet open title={state.title || '确认'} onClose={close}>
      <p className="muted" style={{ marginBottom: 16 }}>{state.message}</p>
      <div className="row" style={{ gap: 10 }}>
        <button className="btn sec grow" onClick={close}>{state.cancelText || '取消'}</button>
        <button className={`btn grow ${state.danger ? 'danger' : ''}`} onClick={ok}>
          {state.okText || '确定'}
        </button>
      </div>
    </Sheet>
  ) : null;

  return { confirm, confirmNode: node };
}

/** 表单字段 */
export function Field({ label, children, hint }) {
  return (
    <div style={{ marginBottom: 13 }}>
      {label && <div className="tiny" style={{ color: 'var(--t2)', marginBottom: 5, fontWeight: 500 }}>{label}</div>}
      {children}
      {hint && <div className="tiny muted" style={{ marginTop: 4 }}>{hint}</div>}
    </div>
  );
}

/** 空状态 */
export function Empty({ icon = '📭', text, action }) {
  return (
    <div className="empty">
      <div className="e">{icon}</div>
      <div>{text}</div>
      {action && <div style={{ marginTop: 14 }}>{action}</div>}
    </div>
  );
}

/** 分数显示（涨红跌绿） */
export function Delta({ v, suffix = '' }) {
  if (v == null) return <span className="muted">—</span>;
  return (
    <span className={v > 0 ? 'up' : v < 0 ? 'down' : 'muted'}>
      {v > 0 ? '+' : ''}{v}{suffix}
    </span>
  );
}

/** 头像选择器 */
const AVATARS = ['🧒', '👦', '👧', '👨', '👩', '👵', '👴', '🙂', '😀', '🦊', '🐻', '🐼',
  '🦁', '🐯', '🐨', '🐵', '🚀', '⚽', '🎨', '🎸', '🐉', '🦄', '⭐', '🌟'];

export function AvatarPicker({ value, onChange }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(8,1fr)', gap: 6 }}>
      {AVATARS.map((a) => (
        <button
          key={a}
          onClick={() => onChange(a)}
          style={{
            fontSize: 21, padding: 5, borderRadius: 9,
            background: value === a ? 'var(--ac-s)' : '#f5f5f4',
            border: value === a ? '1.5px solid var(--ac)' : '1px solid transparent',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}
        >{a}</button>
      ))}
    </div>
  );
}

export const CATEGORIES = [
  { v: 'study', n: '学习', i: '📚' },
  { v: 'reading', n: '阅读', i: '📖' },
  { v: 'chore', n: '家务', i: '🧹' },
  { v: 'sport', n: '运动', i: '⚽' },
  { v: 'habit', n: '习惯', i: '🌟' },
  { v: 'manners', n: '礼貌', i: '🤝' },
  { v: 'skill', n: '技能', i: '🎹' },
];

export const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];

export const TYPE_LABEL = {
  task: '任务加分', reward: '家长奖励', penalty: '惩罚扣分', redeem: '商城兑换',
  gift: '积分赠送', storage: '存储划转', interest: '利息收入',
  reversal: '冲正', ai_bonus: 'AI 采纳',
};