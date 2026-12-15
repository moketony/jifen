#!/usr/bin/env python3
"""
家庭积分任务管理 CLI

通过 HTTP API 操作积分服务。所有子命令均支持 --json 输出原始 JSON。

环境变量：
  JIFEN_API    API 基地址，默认 http://localhost:5178
  JIFEN_TENANT 租户 ID，默认 1
"""
import os
import sys
import json
import argparse
import urllib.request
import urllib.error
from urllib.parse import urlencode

API = os.environ.get('JIFEN_API', 'http://localhost:5178').rstrip('/')
TENANT = os.environ.get('JIFEN_TENANT', '1')


class ApiError(Exception):
    def __init__(self, message, payload=None):
        super().__init__(message)
        self.payload = payload


def request(method, path, body=None, params=None):
    """发起 API 请求并返回解析后的 JSON"""
    url = f"{API}{path}"
    if params:
        url += '?' + urlencode({k: v for k, v in params.items() if v is not None})

    data = json.dumps(body).encode('utf-8') if body is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header('Content-Type', 'application/json')
    req.add_header('Accept', 'application/json')
    # 线上部署需带 sharecode
    sharecode = os.environ.get('JIFEN_SHARECODE')
    if sharecode:
        req.add_header('X-Share-Code', sharecode)

    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            text = resp.read().decode('utf-8')
            return json.loads(text) if text else None
    except urllib.error.HTTPError as e:
        raw = e.read().decode('utf-8', errors='replace')
        try:
            payload = json.loads(raw)
        except Exception:
            payload = {'raw': raw}
        msg = payload.get('message') or payload.get('error') or f'HTTP {e.code}'
        raise ApiError(msg, payload)
    except urllib.error.URLError as e:
        raise ApiError(
            f'无法连接 {API}（{e.reason}）。请确认服务已启动，或设置 JIFEN_API 环境变量'
        )


def out(data, as_json=False, formatter=None):
    if as_json:
        print(json.dumps(data, ensure_ascii=False, indent=2))
    elif formatter:
        formatter(data)
    else:
        print(json.dumps(data, ensure_ascii=False, indent=2))


# ══════════════ 格式化器 ══════════════

def fmt_children(d):
    for m in d:
        b = m.get('balance') or {}
        lv = (m.get('level') or {}).get('current') or {}
        if b:
            print(f"  {m['avatar']} {m['name']} (id={m['id']})  {b.get('available', 0)} 分"
                  f"  [存 {b.get('fixed', 0)}]  {lv.get('icon','')} {lv.get('title','')}")
        else:
            print(f"  {m['avatar']} {m['name']} (id={m['id']})  {m.get('relation','')}  "
                  f"{'管理员' if m.get('role')=='admin' else '家长'}")


def fmt_ledger(d):
    bal = d.get('balance', {})
    lv = (d.get('level') or {}).get('current') or {}
    print(f"  可用 {bal.get('available',0)} 分   存款 {bal.get('fixed',0)}   "
          f"累计 {d.get('cumulative',0)}   {lv.get('icon','')} {lv.get('title','')}")
    print()
    for r in d.get('rows', [])[:20]:
        mark = ' [已冲正]' if r.get('is_reversed') else ''
        op = f"  by {r['operator_name']}" if r.get('operator_name') else ''
        print(f"  {r['occurred_at'][:16]}  {r['amount']:>6}  {r['reason']}{mark}{op}")


def fmt_pending(d):
    if not d:
        print('  （无待审核）')
        return
    for s in d:
        print(f"  id={s['id']}  {s.get('child_name','')}  {s.get('icon','')} {s.get('task_title','')}"
              f"  (+{s.get('points',0)})  {s.get('submitted_at','')[:16]}")
        if s.get('note'):
            print(f"      说明：{s['note']}")


def fmt_board(d):
    print(f"  [{d.get('period','')}] 榜单")
    for k in d.get('list', []):
        trend = ''
        if k.get('trend'):
            trend = f"  {'↑' if k['trend'] > 0 else '↓'}{abs(k['trend'])}"
        print(f"  {k['rank']}. {k.get('avatar','')} {k['name']}  {k.get('value',0)} 分{trend}"
              f"  完成率 {k.get('completionRate',0)}%")


def fmt_shop(d):
    for w in d:
        st = {'pending_fulfill': '待交付', 'fulfilled': '已交付', 'used': '已使用'}.get(w['status'], w['status'])
        print(f"  id={w['id']}  {w.get('image','')} {w['title']}  {w['points_snapshot']} 分"
              f"  [{w.get('type','')}]  {st}  {w.get('child_name','')}")


def fmt_report(d):
    ov = d.get('overview', {})
    print(f"  周期 {d.get('weekStart')} ~ {d.get('weekEnd')}")
    print(f"  获得 {ov.get('totalEarned',0)} 分   扣分 {ov.get('totalPenalty',0)} 次   "
          f"提交 {ov.get('totalSubmit',0)}   兑换 {ov.get('totalRedeem',0)}")
    print()
    print('  洞察：')
    for i in d.get('insights', []):
        icon = {'alert': '⚠️', 'warn': '📌', 'good': '🎉'}.get(i.get('severity'), '·')
        print(f"    {icon} {i.get('text','')}")
    if d.get('suggestions'):
        print()
        print('  任务建议：')
        for i, s in enumerate(d.get('suggestions', [])):
            print(f"    [{i}] {s.get('title')}  +{s.get('points')} 分  ({s.get('reason','')})")


# ══════════════ 子命令 ══════════════

def cmd_health(a):
    d = request('GET', '/api/health')
    print(f"  服务在线  {d.get('ts')}")
    print(f"  API 地址  {API}")
    print(f"  租户 ID  {TENANT}")


def cmd_children(a):
    out(request('GET', f'/api/tenants/{TENANT}/members'), a.json, fmt_children)


def cmd_score(a):
    child = resolve_child(a.child)
    body = {'childId': child, 'amount': a.points, 'reason': a.reason}
    if a.operator:
        body['operatorId'] = a.operator
    d = request('POST', '/api/ledger/adjust', body)
    bal = request('GET', f'/api/children/{child}/ledger', params={'limit': 1})['balance']
    print(f"  ✓ 已记录 {a.points:+d} 分")
    print(f"  当前余额 {bal.get('available',0)} 分")


def cmd_reverse(a):
    body = {'reason': a.reason}
    if a.operator:
        body['operatorId'] = a.operator
    request('POST', f'/api/ledger/{a.ledger_id}/reverse', body)
    print(f"  ✓ 已冲正记录 #{a.ledger_id}（原记录保留并标记作废）")


def cmd_ledger(a):
    child = resolve_child(a.child)
    out(request('GET', f'/api/children/{child}/ledger', params={'type': a.type, 'limit': a.limit}),
        a.json, fmt_ledger)


def cmd_add_task(a):
    body = {
        'title': a.title, 'points': a.points,
        'type': 'special' if a.type == 'special' else 'daily',
        'cycle': a.cycle, 'category': a.category,
        'icon': a.icon, 'description': a.description,
        'weekdays': [int(x) for x in a.weekdays.split(',')] if a.weekdays else [],
        'deductOnFail': a.deduct or 0,
        'proofRequired': 1 if a.proof else 0,
        'maxScorePerWeek': a.max_per_week,
    }
    if a.operator:
        body['operatorId'] = a.operator
    d = request('POST', f'/api/tenants/{TENANT}/tasks', body)
    print(f"  ✓ 已创建任务 #{d['id']}  {d['icon']} {d['title']}  +{d['points']} 分")


def cmd_tasks(a):
    out(request('GET', f'/api/tenants/{TENANT}/tasks'), a.json,
        lambda d: [print(f"  id={t['id']}  {t['icon']} {t['title']}  +{t['points']}"
                         f"  {t.get('cycle','')}") for t in d])


def cmd_pending(a):
    out(request('GET', f'/api/tenants/{TENANT}/submissions', params={'status': 'pending'}),
        a.json, fmt_pending)


def cmd_review(a):
    body = {'approve': not a.reject}
    if a.note:
        body['reviewNote'] = a.note
    if a.operator:
        body['reviewerId'] = a.operator
    if a.deduct:
        body['deductPoints'] = a.deduct
    request('POST', f'/api/submissions/{a.submission_id}/review', body)
    print(f"  ✓ 已{'驳回' if a.reject else '通过'}提交 #{a.submission_id}"
          f"{'（扣 ' + str(a.deduct) + ' 分）' if a.deduct else ''}")


def cmd_shop(a):
    out(request('GET', f'/api/tenants/{TENANT}/rewards'), a.json,
        lambda d: [print(f"  id={w['id']}  {w['image']} {w['title']}  {w['points']} 分"
                         f"  [{w['type']}]  库存 {w['stock'] if w['stock'] is not None else '∞'}"
                         f"  已兑 {w['redeemed_count']}") for w in d])


def cmd_add_reward(a):
    body = {'title': a.title, 'points': a.points, 'type': a.type, 'image': a.image,
            'description': a.description, 'stock': a.stock,
            'perPersonLimit': a.limit, 'validityDays': a.validity}
    if a.operator:
        body['operatorId'] = a.operator
    d = request('POST', f'/api/tenants/{TENANT}/rewards', body)
    print(f"  ✓ 已上架奖励 #{d['id']}  {d['image']} {d['title']}  {d['points']} 分")


def cmd_edit_reward(a):
    body = {'points': a.points}
    if a.title:
        body['title'] = a.title
    if a.stock is not None:
        body['stock'] = a.stock
    if a.confirm:
        body['confirm'] = True
    try:
        d = request('PATCH', f'/api/rewards/{a.reward_id}', body)
        print(f"  ✓ 已更新奖励 #{d['id']}  现价 {d['points']} 分")
        if d.get('affectedOrders'):
            print(f"  ℹ️ 已有 {d['affectedOrders']} 笔订单仍按下单时价格执行（不追溯）")
    except ApiError as e:
        if e.payload and e.payload.get('error') == 'NEED_CONFIRM':
            print(f"  ⚠️ {e.payload.get('message')}")
            print("     调高兑换积分需二次确认，请加 --confirm 重新执行")
            sys.exit(2)
        raise


def cmd_redeem(a):
    child = resolve_child(a.child)
    body = {'childId': child}
    if a.operator:
        body['operatorId'] = a.operator
        body['isByProxy'] = 1
    d = request('POST', f'/api/rewards/{a.reward_id}/redeem', body)
    print(f"  ✓ 兑换成功，消耗 {d.get('points')} 分")
    if d.get('code'):
        print(f"  凭证码 {d['code']}")


def cmd_fulfill(a):
    body = {}
    if a.operator:
        body['operatorId'] = a.operator
    if a.mark_used:
        body['markUsed'] = True
    request('POST', f'/api/redemptions/{a.order_id}/fulfill', body)
    print(f"  ✓ 订单 #{a.order_id} 已{'标记使用' if a.mark_used else '标记交付'}")


def cmd_orders(a):
    out(request('GET', f'/api/tenants/{TENANT}/redemptions', params={'status': a.status}),
        a.json, fmt_shop)


def cmd_add_window(a):
    body = {'name': a.name, 'mode': a.mode,
            'startTime': a.start, 'endTime': a.end,
            'weekdays': [int(x) for x in a.days.split(',')] if a.days else []}
    d = request('POST', f'/api/tenants/{TENANT}/redeem-windows', body)
    print(f"  ✓ 已添加兑换时段 #{d['id']}  {a.start}-{a.end}")


def cmd_windows(a):
    out(request('GET', f'/api/tenants/{TENANT}/redeem-windows'), a.json,
        lambda d: [print(f"  id={w['id']}  {w['name'] or '(未命名)'}  {w['mode']}  "
                         f"{w.get('start_time','')}-{w.get('end_time','')}  "
                         f"{'启用' if w['enabled'] else '停用'}") for w in d])


def cmd_status(a):
    child = resolve_child(a.child) if a.child else None
    d = request('GET', f'/api/tenants/{TENANT}/redeem-status', params={'childId': child})
    if d.get('ok'):
        print("  ✓ 兑换开放")
    else:
        print(f"  ✗ {d.get('message','')}")
        if d.get('nextOpen'):
            print(f"     下次开放：{d['nextOpen']}")


def cmd_freeze(a):
    body = {'scope': a.scope, 'reason': a.reason, 'days': a.days}
    if a.child:
        body['targetChildIds'] = [resolve_child(a.child)]
    if a.operator:
        body['operatorId'] = a.operator
    request('POST', f'/api/tenants/{TENANT}/freezes', body)
    print(f"  ✓ 商城已冻结（{a.reason}）")


def cmd_unfreeze(a):
    freezes = request('GET', f'/api/tenants/{TENANT}/freezes')
    active = [f for f in freezes if f['status'] == 'active']
    if not active:
        print("  当前未冻结")
        return
    request('POST', f"/api/freezes/{active[0]['id']}/release",
            {'operatorId': a.operator} if a.operator else {})
    print("  ✓ 商城已解冻")


def cmd_freezes(a):
    out(request('GET', f'/api/tenants/{TENANT}/freezes'), a.json,
        lambda d: [print(f"  id={f['id']}  {f['status']}  {f['scope']}  {f['reason']}"
                         f"  {f.get('end_at') or '需手动解冻'}") for f in d])


def cmd_rules(a):
    out(request('GET', f'/api/tenants/{TENANT}/penalty-rules'), a.json,
        lambda d: [print(f"  id={r['id']}  {r['title']}  -{r['points']} 分"
                         f"{'  [附带冻结商城 ' + str(r['freeze_days']) + ' 天]' if r['freeze_mall'] else ''}"
                         f"{'  [不可申诉]' if not r['appealable'] else ''}"
                         f"{'' if r['enabled'] else '  [已停用]'}") for r in d])


def cmd_add_rule(a):
    body = {'title': a.title, 'points': a.points, 'category': a.category,
            'defaultReason': a.reason, 'freezeMall': 1 if a.freeze else 0,
            'freezeDays': a.freeze_days, 'appealable': 0 if a.no_appeal else 1,
            'needProof': 1 if a.proof else 0}
    d = request('POST', f'/api/tenants/{TENANT}/penalty-rules', body)
    print(f"  ✓ 已创建规则 #{d['id']}  {d['title']}  -{d['points']} 分")


def cmd_apply_rule(a):
    child = resolve_child(a.child)
    rules = request('GET', f'/api/tenants/{TENANT}/penalty-rules')
    rule = next((r for r in rules if str(r['id']) == str(a.rule_id)), None)
    if not rule:
        print(f"  ✗ 规则 #{a.rule_id} 不存在")
        sys.exit(1)
    body = {'childId': child, 'amount': -abs(rule['points']),
            'reason': rule['default_reason'] or rule['title'], 'type': 'penalty'}
    if a.operator:
        body['operatorId'] = a.operator
    request('POST', '/api/ledger/adjust', body)
    print(f"  ✓ 已对 {a.child} 执行「{rule['title']}」：-{rule['points']} 分")
    if rule['freeze_mall'] and rule['freeze_days']:
        fbody = {'scope': 'single_child', 'targetChildIds': [child],
                 'reason': f"触发惩罚规则：{rule['title']}", 'days': rule['freeze_days']}
        if a.operator:
            fbody['operatorId'] = a.operator
        request('POST', f'/api/tenants/{TENANT}/freezes', fbody)
        print(f"  ✓ 商城已冻结 {rule['freeze_days']} 天")


def cmd_appeals(a):
    out(request('GET', f'/api/tenants/{TENANT}/appeals', params={'status': a.status}),
        a.json,
        lambda d: [print(f"  id={x['id']}  {x.get('child_name','')}  申诉「{x.get('orig_reason','')}」"
                         f"  理由：{x.get('reason','')}  [{x['status']}]") for x in d])


def cmd_resolve_appeal(a):
    body = {'resolution': a.note}
    if a.upheld:
        body['decision'] = 'upheld'
    elif a.partial:
        body['decision'] = 'partial'
        body['resolutionPoints'] = a.partial
    else:
        body['decision'] = 'rejected'
    if a.operator:
        body['reviewerId'] = a.operator
    request('POST', f'/api/appeals/{a.appeal_id}/resolve', body)
    print(f"  ✓ 申诉 #{a.appeal_id} 已处理")


def cmd_leaderboard(a):
    params = {'period': a.period}
    if a.task_id:
        params['taskId'] = a.task_id
    if a.category:
        params['category'] = a.category
    out(request('GET', f'/api/tenants/{TENANT}/leaderboard', params=params), a.json, fmt_board)


def cmd_growth(a):
    child = resolve_child(a.child)
    d = request('GET', f'/api/tenants/{TENANT}/growth/{child}')
    lv = d.get('level', {})
    cur, nxt = lv.get('current', {}), lv.get('next')
    print(f"  {cur.get('icon','')} {cur.get('title','')}  累计 {lv.get('cumulative',0)} 分  "
          f"进度 {lv.get('progress',0)}%")
    if nxt:
        print(f"  距离「{nxt['title']}」还差 {nxt['min_cumulative_points'] - lv.get('cumulative',0)} 分")
    if d.get('streaks'):
        print('  连续打卡：')
        for s in d['streaks']:
            print(f"    {s.get('icon','')} {s.get('title','')}  {s.get('current',0)} 天")
    if d.get('achievements'):
        print(f"  成就 {len(d['achievements'])} 个："
              + ' '.join(a['icon'] for a in d['achievements'][:12]))


def cmd_weekly_report(a):
    d = request('POST', f'/api/tenants/{TENANT}/reports/generate', {})
    out(d, a.json, fmt_report)


def cmd_reports(a):
    out(request('GET', f'/api/tenants/{TENANT}/reports'), a.json,
        lambda d: [print(f"  id={r['id']}  {r['week_start']} ~ {r['week_end']}  "
                         f"{len(r['insight'])} 条洞察  {len(r['suggestions'])} 条建议") for r in d])


def cmd_deposit(a):
    child = resolve_child(a.child)
    body = {'principal': a.principal, 'termMonths': a.months, 'rate': a.rate}
    if a.goal_id:
        body['goalId'] = a.goal_id
    request('POST', f'/api/children/{child}/deposits', body)
    interest = int(a.principal * (a.rate / 100) * (a.months / 12))
    print(f"  ✓ 已存入定期 {a.principal} 分（{a.months} 个月 {a.rate}%）")
    print(f"  到期预计利息 {interest} 分")


def cmd_deposits(a):
    child = resolve_child(a.child)
    d = request('GET', f'/api/children/{child}/deposits')
    for dep in d.get('deposits', []):
        if dep['status'] == 'active':
            print(f"  id={dep['id']}  {dep['type']}  {dep['principal']} 分  {dep['rate']}%  "
                  f"到期 {dep.get('mature_at') or '—'}")
    if d.get('goals'):
        print('  储蓄目标：')
        for g in d['goals']:
            pct = min(100, int(g['saved_points'] / g['target_points'] * 100)) if g['target_points'] else 0
            print(f"    {g['image']} {g['title']}  {g['saved_points']}/{g['target_points']} ({pct}%)")


def cmd_withdraw_deposit(a):
    d = request('POST', f'/api/deposits/{a.deposit_id}/withdraw', {})
    print(f"  ✓ 已支取本金 {d.get('principal')} 分，利息作废")


def cmd_export(a):
    url = f"{API}/api/tenants/{TENANT}/export.csv"
    req = urllib.request.Request(url)
    sharecode = os.environ.get('JIFEN_SHARECODE')
    if sharecode:
        req.add_header('X-Share-Code', sharecode)
    with urllib.request.urlopen(req, timeout=30) as resp:
        content = resp.read().decode('utf-8-sig')
    if a.output:
        with open(a.output, 'w', encoding='utf-8-sig') as f:
            f.write(content)
        print(f"  ✓ 已导出到 {a.output}（{len(content.splitlines()) - 1} 行）")
    else:
        print(content)


def cmd_screen_code(a):
    body = {'tenantId': TENANT} if a.new else {}
    d = request('POST', '/api/screen/pair', body)
    print(f"  大屏配对码：{d.get('code')}   有效期至 {d.get('expireAt') or '—'}")


def cmd_gift(a):
    body = {'toChildId': resolve_child(a.to_child), 'amount': a.amount, 'reason': a.reason}
    if a.operator:
        body['operatorId'] = a.operator
    request('POST', f"/api/children/{resolve_child(a.child)}/gift", body)
    print(f"  ✓ 已赠送 {a.amount} 分给 {a.to_child}")


# ══════════════ 辅助 ══════════════

def resolve_child(name_or_id):
    """接受孩子名称或 id，返回 id"""
    s = str(name_or_id)
    if s.isdigit():
        return int(s)
    members = request('GET', f'/api/tenants/{TENANT}/members')
    for m in members:
        if m['name'] == s:
            return m['id']
    raise ApiError(f'未找到名为「{name_or_id}」的孩子。可用：'
                   + '、'.join(m['name'] for m in members if m['role'] == 'child'))


# ══════════════ 参数解析 ══════════════

def build_parser():
    p = argparse.ArgumentParser(description='家庭积分任务管理 CLI')
    p.add_argument('--json', action='store_true', help='输出原始 JSON')
    sub = p.add_subparsers(dest='cmd', required=True)

    def add(name, fn, help_):
        sp = sub.add_parser(name, help=help_)
        sp.set_defaults(fn=fn)
        return sp

    add('health', cmd_health, '检查服务状态')

    sp = add('children', cmd_children, '列出家庭成员')
    sp.add_argument('--json', action='store_true')

    sp = add('score', cmd_score, '记分（正数加分，负数扣分）')
    sp.add_argument('--child', required=True, help='孩子名称或 id')
    sp.add_argument('--points', type=int, required=True)
    sp.add_argument('--reason', required=True, help='原因（必填）')
    sp.add_argument('--operator', type=int, help='操作家长 id')

    sp = add('reverse', cmd_reverse, '冲正一条账本记录')
    sp.add_argument('ledger_id', type=int)
    sp.add_argument('--reason', required=True)
    sp.add_argument('--operator', type=int)

    sp = add('ledger', cmd_ledger, '查看孩子积分明细')
    sp.add_argument('--child', required=True)
    sp.add_argument('--type', help='按类型筛选')
    sp.add_argument('--limit', type=int, default=20)
    sp.add_argument('--json', action='store_true')

    sp = add('add-task', cmd_add_task, '创建任务')
    sp.add_argument('--title', required=True)
    sp.add_argument('--points', type=int, required=True)
    sp.add_argument('--type', default='daily', choices=['daily', 'special'])
    sp.add_argument('--cycle', default='daily', choices=['daily', 'weekly', 'monthly'])
    sp.add_argument('--weekdays', help='1=周一,7=周日，如 3,5,7')
    sp.add_argument('--category', default='habit')
    sp.add_argument('--icon', default='⭐')
    sp.add_argument('--description', default='')
    sp.add_argument('--deduct', type=int, help='未完成扣分值')
    sp.add_argument('--proof', action='store_true', help='必须传图举证')
    sp.add_argument('--max-per-week', type=int, help='每周最多计分次数')
    sp.add_argument('--operator', type=int)

    sp = add('tasks', cmd_tasks, '列出任务')
    sp.add_argument('--json', action='store_true')

    sp = add('pending', cmd_pending, '查看待审核提交')
    sp.add_argument('--json', action='store_true')

    sp = add('review', cmd_review, '审核任务提交')
    sp.add_argument('submission_id', type=int)
    sp.add_argument('--approve', action='store_true')
    sp.add_argument('--reject', action='store_true')
    sp.add_argument('--note', help='理由（驳回时必填）')
    sp.add_argument('--deduct', type=int, help='驳回时同时扣分')
    sp.add_argument('--operator', type=int)

    sp = add('shop', cmd_shop, '列出商城奖励')
    sp.add_argument('--json', action='store_true')

    sp = add('add-reward', cmd_add_reward, '上架奖励')
    sp.add_argument('--title', required=True)
    sp.add_argument('--points', type=int, required=True)
    sp.add_argument('--type', default='physical', choices=['physical', 'privilege', 'instant'])
    sp.add_argument('--image', default='🎁')
    sp.add_argument('--description', default='')
    sp.add_argument('--stock', type=int)
    sp.add_argument('--limit', type=int, help='每人限兑次数')
    sp.add_argument('--validity', type=int, help='特权凭证有效期（天）')
    sp.add_argument('--operator', type=int)

    sp = add('edit-reward', cmd_edit_reward, '修改已上架奖励')
    sp.add_argument('reward_id', type=int)
    sp.add_argument('--points', type=int)
    sp.add_argument('--title')
    sp.add_argument('--stock', type=int)
    sp.add_argument('--confirm', action='store_true', help='调高积分需二次确认')

    sp = add('redeem', cmd_redeem, '兑换奖励')
    sp.add_argument('--reward', type=int, required=True)
    sp.add_argument('--child', required=True)
    sp.add_argument('--operator', type=int, help='代兑时提供家长 id')

    sp = add('fulfill', cmd_fulfill, '核销订单')
    sp.add_argument('order_id', type=int)
    sp.add_argument('--mark-used', action='store_true')
    sp.add_argument('--operator', type=int)

    sp = add('orders', cmd_orders, '列出兑换订单')
    sp.add_argument('--status', help='pending_fulfill / fulfilled / used')
    sp.add_argument('--json', action='store_true')

    sp = add('add-window', cmd_add_window, '添加兑换时段')
    sp.add_argument('--start', required=True, help='如 19:00')
    sp.add_argument('--end', required=True, help='如 21:00')
    sp.add_argument('--days', help='1=周一,7=周日，留空表示每日')
    sp.add_argument('--mode', default='daily', choices=['daily', 'weekly', 'custom'])
    sp.add_argument('--name', default='')

    sp = add('windows', cmd_windows, '列出兑换时段')
    sp.add_argument('--json', action='store_true')

    sp = add('status', cmd_status, '查看当前兑换状态')
    sp.add_argument('--child')

    sp = add('freeze', cmd_freeze, '冻结商城')
    sp.add_argument('--reason', required=True)
    sp.add_argument('--days', type=int, help='冻结天数，留空为永久')
    sp.add_argument('--scope', default='family', choices=['family', 'single_child'])
    sp.add_argument('--child', help='scope=single_child 时指定')
    sp.add_argument('--operator', type=int)

    sp = add('unfreeze', cmd_unfreeze, '解冻商城')
    sp.add_argument('--operator', type=int)

    sp = add('freezes', cmd_freezes, '列出冻结记录')
    sp.add_argument('--json', action='store_true')

    sp = add('rules', cmd_rules, '列出惩罚规则')
    sp.add_argument('--json', action='store_true')

    sp = add('add-rule', cmd_add_rule, '创建惩罚规则')
    sp.add_argument('--title', required=True)
    sp.add_argument('--points', type=int, required=True)
    sp.add_argument('--reason', default='')
    sp.add_argument('--category', default='habit')
    sp.add_argument('--freeze', action='store_true', help='附带冻结商城')
    sp.add_argument('--freeze-days', type=int, default=3)
    sp.add_argument('--no-appeal', action='store_true')
    sp.add_argument('--proof', action='store_true')

    sp = add('apply-rule', cmd_apply_rule, '执行惩罚规则')
    sp.add_argument('rule_id', type=int)
    sp.add_argument('--child', required=True)
    sp.add_argument('--operator', type=int)

    sp = add('appeals', cmd_appeals, '列出申诉')
    sp.add_argument('--status', default='pending')
    sp.add_argument('--json', action='store_true')

    sp = add('resolve-appeal', cmd_resolve_appeal, '处理申诉')
    sp.add_argument('appeal_id', type=int)
    sp.add_argument('--upheld', action='store_true', help='申诉成立，生成冲正')
    sp.add_argument('--partial', type=int, help='部分抵扣的分值')
    sp.add_argument('--note', default='')
    sp.add_argument('--operator', type=int)

    sp = add('leaderboard', cmd_leaderboard, '查看排行榜')
    sp.add_argument('--period', default='total',
                    choices=['total', 'week', 'month', 'task', 'category'])
    sp.add_argument('--task-id', type=int)
    sp.add_argument('--category')
    sp.add_argument('--json', action='store_true')

    sp = add('growth', cmd_growth, '查看孩子成长情况')
    sp.add_argument('--child', required=True)

    sp = add('weekly-report', cmd_weekly_report, '生成家庭 AI 周报')
    sp.add_argument('--json', action='store_true')

    sp = add('reports', cmd_reports, '列出历史周报')
    sp.add_argument('--json', action='store_true')

    sp = add('deposit', cmd_deposit, '存入定期')
    sp.add_argument('--child', required=True)
    sp.add_argument('--principal', type=int, required=True)
    sp.add_argument('--months', type=int, default=3)
    sp.add_argument('--rate', type=float, required=True)
    sp.add_argument('--goal-id', type=int)

    sp = add('deposits', cmd_deposits, '查看存款与储蓄目标')
    sp.add_argument('--child', required=True)

    sp = add('withdraw-deposit', cmd_withdraw_deposit, '提前支取定期')
    sp.add_argument('deposit_id', type=int)

    sp = add('export', cmd_export, '导出积分账本 CSV')
    sp.add_argument('--output', help='输出文件路径，留空则打印')

    sp = add('screen-code', cmd_screen_code, '获取大屏配对码')
    sp.add_argument('--new', action='store_true', help='生成新码')

    sp = add('gift', cmd_gift, '孩子间赠送积分')
    sp.add_argument('--child', required=True, help='赠送方')
    sp.add_argument('--to-child', required=True, dest='to_child')
    sp.add_argument('--amount', type=int, required=True)
    sp.add_argument('--reason', default='分享成果')
    sp.add_argument('--operator', type=int)

    return p


def main():
    args = build_parser().parse_args()
    try:
        args.fn(args)
    except ApiError as e:
        print(f"  ✗ {e}")
        sys.exit(1)
    except Exception as e:
        print(f"  ✗ 异常：{e}")
        sys.exit(1)


if __name__ == '__main__':
    main()
