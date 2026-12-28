import { useEffect, useRef, useState, type ReactElement } from 'react';
import { Link, Navigate, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import type { AppModule, NavItem } from './types';
import { useStore } from './store';
import { useMe } from './me';
import { useSignOut } from './session';
import { Button, Select } from '@/ui';
import { ThemeToggle } from './theme';
import { TabIcon } from './TabIcon';

/** Nav items the caller may see, in order. Admin-only items come after a divider in the sidebar. */
export function visibleNav(modules: AppModule[], isAdmin: boolean): NavItem[] {
  return modules.flatMap((m) => m.nav ?? [])
    .filter((item) => item.audience === 'everyone' || (item.audience === 'admin') === isAdmin)
    .sort((a, b) => a.order - b.order);
}

/**
 * The store's frame: top bar (store switcher, module widgets, sign out), a sidebar on wide screens
 * and bottom tabs on phones, both built from the modules' nav items.
 */
export function Shell({ modules }: { modules: AppModule[] }) {
  const { storeId, isAdmin } = useStore();
  const nav = visibleNav(modules, isAdmin);
  const admin = nav.filter((n) => n.audience === 'admin');
  const everyone = nav.filter((n) => n.audience !== 'admin');
  // Phones: everyone's pages as tabs (Settings is the gear in the top bar). Admins' fifth tab is Manage;
  // anyone else gets five tabs, with More only if there are ever more pages than that.
  const phone = everyone.filter((n) => n.to !== 'settings');
  const room = admin.length || phone.length > 5 ? 4 : 5;
  const tabs = phone.slice(0, room);
  const more = [...admin, ...phone.slice(room)];
  const link = (item: NavItem) => (
    <NavLink key={item.to} to={`/stores/${storeId}/${item.to}`} className={({ isActive }) => `navlink ${isActive ? 'active' : ''}`}>{item.label}</NavLink>
  );
  return (
    <div className="shell">
      <TopBar modules={modules} />
      <nav className="sidebar" aria-label="Main">
        {admin.length > 0 && <><div className="section">Manage</div>{admin.map(link)}<div className="section">Me</div></>}
        {everyone.map(link)}
      </nav>
      <main className="main"><div className="page"><Outlet /></div></main>
      {/* Phones get the everyone items as tabs; admins also get Manage, which opens the admin pages. */}
      <nav className="tabbar" aria-label="Tabs">
        {tabs.map((item) => <Tab key={item.to} item={item} />)}
        {more.length === 1 && <Tab item={more[0]} />}
        {more.length > 1 && <ManageTab label={admin.length ? 'Manage' : 'More'} items={more} link={link} />}
      </nav>
    </div>
  );
}

/** The phone tab that opens the admin pages (the sidebar's Manage section, which phones don't show). */
/** A phone tab; its icon animates each time it's tapped. */
function Tab({ item }: { item: NavItem }) {
  const { storeId } = useStore();
  const [taps, setTaps] = useState(0);
  return (
    <NavLink to={`/stores/${storeId}/${item.to}`} className={({ isActive }) => (isActive ? 'active' : '')} onClick={() => setTaps((n) => n + 1)}>
      {item.icon ? <TabIcon name={item.icon} play={taps} /> : <span className="icon" aria-hidden>•</span>}
      {item.label}
    </NavLink>
  );
}

/** How long the Manage panel takes to slide away (keep in step with styles.css); it stays on screen until then. */
export const SHEET_CLOSE_MS = 160;

function ManageTab({ label, items, link }: { label: string; items: NavItem[]; link: (item: NavItem) => ReactElement }) {
  const { storeId } = useStore();
  const { pathname } = useLocation();
  const [state, setState] = useState<'closed' | 'open' | 'closing'>('closed');
  const timer = useRef<number>(undefined);
  const open = state === 'open';
  const here = items.some((item) => pathname.startsWith(`/stores/${storeId}/${item.to}`));
  const close = () => {
    setState((s) => (s === 'open' ? 'closing' : s));
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState((s) => (s === 'closing' ? 'closed' : s)), SHEET_CLOSE_MS);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(close, [pathname]); // picking a page closes it
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  return (
    <>
      <button type="button" className={`tab ${here ? 'active' : ''}`} aria-expanded={open} aria-controls="manage-sheet"
        onClick={() => (open ? close() : setState('open'))}>
        {/* Three bars that fold into an X while the panel is open. */}
        <svg className="icon manage-icon" viewBox="0 0 24 24" width="20" height="20" aria-hidden>
          <g stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <line className="bar top" x1="4" y1="6" x2="20" y2="6" />
            <line className="bar mid" x1="4" y1="12" x2="20" y2="12" />
            <line className="bar bot" x1="4" y1="18" x2="20" y2="18" />
          </g>
        </svg>
        {label}
      </button>
      {state !== 'closed' && <>
        <div className={`sheet-backdrop ${state}`} aria-hidden onClick={close} />
        <nav id="manage-sheet" className={`manage-sheet ${state}`} aria-label={label}>{items.map(link)}</nav>
      </>}
    </>
  );
}

const NEW_STORE = 'new';

function TopBar({ modules }: { modules: AppModule[] }) {
  const { storeId, store } = useStore();
  const me = useMe();
  const navigate = useNavigate();
  const signOut = useSignOut();
  const stores = me.data?.memberships ?? [];
  return (
    <header className="topbar">
      <Link className="brand" to="/stores">Scheduling</Link>
      {/* Which store this is, the switcher to the others, and a way to make a new one. */}
      <Select aria-label="Store" value={storeId} style={{ width: 'auto' }} onChange={(e) => navigate(e.target.value === NEW_STORE ? '/stores' : `/stores/${e.target.value}`)}>
        {(stores.length ? stores : [{ store }]).map((m) => <option key={m.store.id} value={m.store.id}>{m.store.name}</option>)}
        <option value={NEW_STORE}>＋ Create a store…</option>
      </Select>
      {modules.flatMap((m) => m.topBar ?? []).map((Widget, i) => <Widget key={i} />)}
      <ThemeToggle />
      {/* Phones have no sidebar and no room for a Settings tab, so it's a gear here. */}
      <NavLink to={`/stores/${storeId}/settings`} className="theme-toggle settings-link" aria-label="Settings" title="Settings"><TabIcon name="settings" play={0} /></NavLink>
      <Button variant="link" onClick={signOut}>Sign out</Button>
    </header>
  );
}

/** /stores/:storeId lands on the first page the caller can see. */
export function StoreHome({ modules }: { modules: AppModule[] }) {
  const { storeId, isAdmin } = useStore();
  const first = visibleNav(modules, isAdmin)[0];
  return first ? <Navigate to={`/stores/${storeId}/${first.to}`} replace /> : <p className="muted">Nothing to show yet.</p>;
}
