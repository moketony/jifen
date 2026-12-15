/**
 * API 客户端与全局状态
 * 采用极简的 Context + localStorage，不引入额外状态库
 */
import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';

const API = '/api';

async function req(url, opts = {}) {
  const res = await fetch(API + url, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  if (!res.ok) {
    const err = new Error(data?.message || data?.error || `请求失败(${res.status})`);
    err.code = data?.error;
    err.status = res.status;
    err.payload = data;
    throw err;
  }
  return data;
}

export const api = {
  get: (u) => req(u),
  post: (u, body) => req(u, { method: 'POST', body }),
  patch: (u, body) => req(u, { method: 'PATCH', body }),
  del: (u) => req(u, { method: 'DELETE' }),
};

/* ═══════════ 全局 Store ═══════════ */

const Ctx = createContext(null);

export function StoreProvider({ children }) {
  const [tenantId, setTenantId] = useState(() => Number(localStorage.getItem('tenantId')) || null);
  const [tenant, setTenant] = useState(null);
  const [members, setMembers] = useState([]);
  const [actingAs, setActingAs] = useState(() => Number(localStorage.getItem('actingAs')) || null);
  const [loading, setLoading] = useState(false);

  const refreshMembers = useCallback(async () => {
    if (!tenantId) return;
    const ms = await api.get(`/tenants/${tenantId}/members`);
    setMembers(ms);
    return ms;
  }, [tenantId]);

  useEffect(() => {
    if (!tenantId) { setTenant(null); setMembers([]); return; }
    api.get(`/tenants/${tenantId}`).then(setTenant).catch(() => {
      localStorage.removeItem('tenantId');
      setTenantId(null);
    });
    refreshMembers();
  }, [tenantId, refreshMembers]);

  const useTenant = useCallback((id) => {
    setTenantId(id);
    setActingAs(null);
    localStorage.setItem('tenantId', String(id));
    localStorage.removeItem('actingAs');
  }, []);

  const switchRole = useCallback(async (memberId) => {
    if (memberId) localStorage.setItem('actingAs', String(memberId));
    else localStorage.removeItem('actingAs');
    setActingAs(memberId);
    await refreshMembers();
  }, [refreshMembers]);

  const actingMember = actingAs ? members.find((m) => m.id === actingAs) : null;
  const parents = members.filter((m) => m.role !== 'child');
  const kids = members.filter((m) => m.role === 'child');

  const value = {
    tenantId, tenant, members, parents, kids,
    actingAs, actingMember, unit: tenant?.unit_name || '分',
    useTenant, switchRole, refreshMembers,
    setTenantId,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore() {
  const v = useContext(Ctx);
  if (!v) throw new Error('StoreProvider 缺失');
  return v;
}