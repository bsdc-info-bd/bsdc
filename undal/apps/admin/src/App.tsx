import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError, fetchOverview, fetchTower, openSession, signIn, verifyMfa, type PendingSession, type Session } from './lib/api';
import type { Overview, Tower } from './lib/contracts';

const firebaseKey = () => import.meta.env.VITE_FIREBASE_API_KEY as string | undefined;
type Page = 'overview' | 'tower';
type Load<T> = { status: 'loading' } | { status: 'error'; kind: string } | { status: 'ready'; data: T };
const money = (poisha: number) => `৳${new Intl.NumberFormat('en-BD', { minimumFractionDigits: poisha % 100 ? 2 : 0, maximumFractionDigits: 2 }).format(poisha / 100)}`;
const instant = (value: string) => new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Dhaka' }).format(new Date(value));
const label = (value: string) => value.replaceAll('_', ' ');
function message(error: unknown): string {
  const kind = error instanceof ApiError ? error.kind : 'unavailable';
  const messages: Record<string, string> = {
    config: 'Sign-in is not configured for this build. An administrator must configure the public Firebase API key.',
    credentials: 'Sign-in was not accepted. Check your credentials or contact an administrator.',
    denied: 'This account does not have access to this preview, or its staff session has expired.',
    expired: 'Your session expired. Sign in again.',
    mfa: 'This account has no issued second factor. Contact an administrator before using this preview.',
    code: 'The code was not accepted. Check the code and try again.',
    invalid: 'The service returned an unexpected response. No data has been displayed.',
    unavailable: 'The service is unavailable. Please try again.',
  };
  return messages[kind] ?? messages.unavailable!;
}
function Mark() { return <span className="mark" aria-hidden="true">u<span>•</span></span>; }
function SignIn({ error, busy, pending, configured, onSubmit, onVerify, onCancel }: { error: string; busy: boolean; pending: boolean; configured: boolean; onSubmit: (email: string, password: string) => void; onVerify: (code: string) => void; onCancel: () => void }) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const email = String(data.get('email') ?? '');
    const password = String(data.get('password') ?? '');
    form.reset();
    onSubmit(email, password);
  }
  function submitCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const code = String(new FormData(form).get('code') ?? '');
    form.reset();
    onVerify(code);
  }
  return <div className="login"><div className="login__top"><div className="wordmark"><Mark /> undal<span>.</span><small>OPERATIONS</small></div><span className="pill">READ-ONLY PREVIEW</span></div>
    <main className="login__main"><div className="login__intro"><p className="eyebrow">UNDAL / OPERATIONS</p><h1>A clearer view of the day.</h1><p>One place to understand what is happening across your operations.</p><div className="login__rule" /><p className="login__small">A limited, read-only preview. Use the existing panel for operational actions.</p></div>
      <div className="login__card"><div className="card-symbol" aria-hidden="true">✳</div><h2>{pending ? 'Verify your identity' : 'Welcome back'}</h2><p>{pending ? 'Enter the six-digit code from your authenticator.' : 'Sign in with your staff account to continue.'}</p>
        {!configured && <p role="status" className="form-error">Sign-in is not configured for this build. Do not enter credentials.</p>}
        {pending ? <form onSubmit={submitCode}><label htmlFor="code">Authenticator code</label><input id="code" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required disabled={busy} />{error && <p role="alert" className="form-error">{error}</p>}<button className="primary" type="submit" disabled={busy}>{busy ? 'Checking…' : 'Verify code'} <span aria-hidden="true">→</span></button><button className="refresh" type="button" onClick={onCancel}>Cancel sign-in</button></form> : <form onSubmit={submit}><label htmlFor="email">Email address</label><input id="email" name="email" type="email" autoComplete="username" required disabled={busy || !configured} /><label htmlFor="password">Password</label><input id="password" name="password" type="password" autoComplete="current-password" required disabled={busy || !configured} />
          {error && <p role="alert" className="form-error">{error}</p>}<button className="primary" type="submit" disabled={busy || !configured}>{busy ? 'Signing in…' : 'Sign in securely'} <span aria-hidden="true">→</span></button></form>}
        <p className="login__foot">Access is restricted to approved staff accounts. Your session stays in this tab's memory.</p></div></main>
    <footer className="login__footer"><span>UNDAL · OPERATIONS</span><span>READ-ONLY PREVIEW</span></footer></div>;
}
function Stat({ name, value, note }: { name: string; value: string | number; note: string }) { return <article className="stat"><div className="stat__name">{name}<span aria-hidden="true">↗</span></div><strong>{value}</strong><small>{note}</small></article>; }
function OverviewView({ data }: { data: Overview }) {
  const k = data.kpis;
  return <><div className="section-label"><div><p className="eyebrow">TODAY AT A GLANCE</p><h2>Operational overview</h2><p>Since {instant(data.windowStart)} · {data.timeZone}</p></div><span className="date-label">As of {instant(data.generatedAt)} Dhaka</span></div>
    <div className="stats"><Stat name="Orders today" value={k.ordersToday} note="Orders placed in this window" /><Stat name="Gross order value" value={money(k.gmvTodayPoisha)} note="Excludes cancelled orders" /><Stat name="Delivered" value={k.deliveredToday} note={`${k.onTimeToday} on time`} /><Stat name="Exceptions" value={k.exceptions} note="Needs operator attention" /></div>
    <div className="columns"><section className="panel"><div className="panel__head"><div><p className="eyebrow">REQUIRES ATTENTION</p><h3>Exception queue</h3></div><span className="count">{data.exceptionQueue.length}</span></div>
      {data.exceptionQueue.length === 0 ? <p className="empty">No exceptions returned for this snapshot.</p> : <ul className="rows">{data.exceptionQueue.map((item) => <li key={item.order_id}><div><strong>{item.order_number}</strong><small>{item.store_name} · {label(item.reason)}</small></div><span className="tag">{item.minutes_waiting} min</span></li>)}</ul>}</section>
      <section className="panel"><div className="panel__head"><div><p className="eyebrow">PLATFORM PULSE</p><h3>Open work</h3></div><span className="panel__icon">✳</span></div><dl className="metrics"><div><dt>Stores awaiting review</dt><dd>{k.pendingStores}</dd></div><div><dt>KYC awaiting review</dt><dd>{k.pendingKyc}</dd></div><div><dt>Open disputes</dt><dd>{k.openDisputes}</dd></div><div><dt>Riders on shift</dt><dd>{k.ridersOnShift}</dd></div></dl><p className="panel__note">Snapshot only. Open the existing panel to investigate or act.</p></section></div>
    <section className="panel status-panel"><div><p className="eyebrow">LIVE ORDERS</p><h3>By status</h3></div><div className="status-list">{Object.entries(k.liveByStatus).map(([status, count]) => <span key={status}>{label(status)} <b>{count}</b></span>)}</div></section></>;
}
function TowerView({ data }: { data: Tower }) {
  return <><div className="section-label"><div><p className="eyebrow">ORDER MONITOR</p><h2>Live tower</h2><p>Oldest unchanged orders first · maximum 200 returned</p></div><span className="date-label">As of {instant(data.generatedAt)} Dhaka</span></div>
    <section className="panel"><div className="panel__head"><div><p className="eyebrow">ACTIVE ORDERS</p><h3>Orders in progress</h3></div><span className="count">{data.orders.length}</span></div>
      {data.orders.length === 0 ? <p className="empty">No active orders returned for this snapshot.</p> : <div className="table-wrap"><table><thead><tr><th>Order</th><th>Kitchen</th><th>Status</th><th>Unchanged</th><th>Total</th></tr></thead><tbody>{data.orders.map((order) => <tr key={order.id}><td><strong>{order.orderNumber}</strong>{order.overdueAccept && <small className="overdue">Acceptance overdue</small>}</td><td>{order.storeName || '—'}</td><td><span className="tag">{label(order.status)}</span></td><td>{order.minutesStill} min</td><td>{money(order.totalPoisha)}</td></tr>)}</tbody></table></div>}
      <p className="panel__note">This is a manual snapshot, not a real-time feed. No customer address is shown here.</p></section></>;
}
export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [pending, setPending] = useState<PendingSession | null>(null);
  const [loginError, setLoginError] = useState('');
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState<Page>('overview');
  const [refresh, setRefresh] = useState(0);
  const [overview, setOverview] = useState<Load<Overview>>({ status: 'loading' });
  const [tower, setTower] = useState<Load<Tower>>({ status: 'loading' });
  const authAttempt = useRef<AbortController | null>(null);
  useEffect(() => () => { authAttempt.current?.abort(); }, []);
  function logout(reason = '') {
    authAttempt.current?.abort(); authAttempt.current = null;
    setSession(null); setPending(null); setOverview({ status: 'loading' }); setTower({ status: 'loading' }); setPage('overview'); setBusy(false); setLoginError(reason);
  }
  async function login(email: string, password: string) {
    if (authAttempt.current) return;
    const controller = new AbortController(); authAttempt.current = controller; setBusy(true); setLoginError('');
    try {
      const firebase = await signIn(firebaseKey() ?? '', email, password, controller.signal);
      const verified = await openSession(firebase.token, firebase.expiresAt, controller.signal);
      if (!controller.signal.aborted) setPending(verified);
    } catch (error) { if (!controller.signal.aborted) setLoginError(message(error)); }
    finally { if (authAttempt.current === controller) { authAttempt.current = null; setBusy(false); } }
  }
  async function verify(code: string) {
    if (!pending || authAttempt.current) return;
    if (pending.expiresAt <= Date.now()) { logout(message(new ApiError('expired'))); return; }
    const controller = new AbortController(); authAttempt.current = controller; setBusy(true); setLoginError('');
    try {
      const verified = await verifyMfa(pending, code, controller.signal);
      if (!controller.signal.aborted && pending.expiresAt > Date.now()) { setSession(verified); setPending(null); }
      else if (!controller.signal.aborted) logout(message(new ApiError('expired')));
    } catch (error) {
      if (!controller.signal.aborted) {
        if (error instanceof ApiError && error.kind === 'expired') logout(message(error));
        else setLoginError(message(error));
      }
    } finally { if (authAttempt.current === controller) { authAttempt.current = null; setBusy(false); } }
  }
  useEffect(() => {
    const active = session ?? pending;
    if (!active) return;
    const remaining = active.expiresAt - Date.now();
    if (remaining <= 0) { logout(message(new ApiError('expired'))); return; }
    const timer = window.setTimeout(() => logout(message(new ApiError('expired'))), remaining);
    return () => window.clearTimeout(timer);
  }, [session, pending]);
  useEffect(() => {
    if (!session) return;
    const controller = new AbortController();
    const reject = (error: unknown) => {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && (error.kind === 'expired' || error.kind === 'denied')) { logout(message(error)); return; }
      if (page === 'overview') setOverview({ status: 'error', kind: message(error) });
      else setTower({ status: 'error', kind: message(error) });
    };
    if (page === 'overview') { setOverview({ status: 'loading' }); fetchOverview(session.token, controller.signal).then((data) => { if (!controller.signal.aborted) setOverview({ status: 'ready', data }); }).catch(reject); }
    else { setTower({ status: 'loading' }); fetchTower(session.token, controller.signal).then((data) => { if (!controller.signal.aborted) setTower({ status: 'ready', data }); }).catch(reject); }
    return () => controller.abort();
  }, [session, page, refresh]);
  if (!session) return <SignIn error={loginError} busy={busy} pending={pending !== null} configured={Boolean(firebaseKey()) && !firebaseKey()!.includes('__')} onSubmit={login} onVerify={verify} onCancel={() => logout()} />;
  const state = page === 'overview' ? overview : tower;
  return <div className="layout"><a className="skip" href="#main">Skip to content</a><aside className="sidebar"><div className="wordmark"><Mark /> undal<span>.</span><small>OPERATIONS</small></div><p className="sidebar__label">WORKSPACE</p><nav aria-label="Operations navigation"><button aria-current={page === 'overview' ? 'page' : undefined} onClick={() => setPage('overview')}><span>▦</span> Overview</button><button aria-current={page === 'tower' ? 'page' : undefined} onClick={() => setPage('tower')}><span>◉</span> Live tower</button></nav><div className="sidebar__bottom"><span className="sidebar__dot" /> Read-only preview<br /><small>Manual snapshots only</small></div></aside>
    <div className="workspace"><header className="topbar"><span>OPERATIONS <span className="slash">/</span> {page === 'overview' ? 'OVERVIEW' : 'LIVE TOWER'}</span><div className="account"><span className="avatar">{session.name.slice(0, 1).toUpperCase()}</span><span className="account__name">{session.name}<small>{session.role}</small></span><button onClick={() => logout()}>Sign out</button></div></header><main id="main" tabIndex={-1} className="content"><div className="welcome"><div><p className="eyebrow">YOUR WORKSPACE</p><h1>{page === 'overview' ? 'Good to see you.' : 'Keep a closer watch.'}</h1><p>A read-only view of your operations.</p></div><button className="refresh" onClick={() => setRefresh((v) => v + 1)}>↻ &nbsp; Refresh snapshot</button></div><div className="preview-banner"><strong>Preview only.</strong> This is not a replacement for the existing operations panel. No actions can be taken here.</div>
      {state.status === 'loading' && <div className="state" role="status">Loading snapshot…</div>}
      {state.status === 'error' && <div className="state" role="alert"><p>{state.kind}</p><button className="refresh" onClick={() => setRefresh((v) => v + 1)}>Try again</button></div>}
      {page === 'overview' && overview.status === 'ready' && <OverviewView data={overview.data} />}{page === 'tower' && tower.status === 'ready' && <TowerView data={tower.data} />}
    </main><footer className="workspace__footer">UNDAL OPERATIONS <span>READ-ONLY · MANUAL REFRESH</span></footer></div></div>;
}
