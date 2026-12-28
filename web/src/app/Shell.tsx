import { useEffect, useState, type ReactElement } from 'react';
import { Link, Navigate, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import type { AppModule, NavItem } from './types';
import { useStore } from './store';
import { useMe } from './me';
import { useSignOut } from './session';
import { Button, Select } from '@/ui';
import { ThemeToggle } from './theme';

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
        {everyone.slice(0, admin.length ? 4 : 5).map((item) => (
          <NavLink key={item.to} to={`/stores/${storeId}/${item.to}`} className={({ isActive }) => (isActive ? 'active' : '')}>
            <span className="icon" aria-hidden>{item.icon ?? '•'}</span>{item.label}
          </NavLink>
        ))}
        {admin.length > 0 && <ManageTab items={admin} link={link} />}
      </nav>
    </div>
  );
}

/** The phone tab that opens the admin pages (the sidebar's Manage section, which phones don't show). */
function ManageTab({ items, link }: { items: NavItem[]; link: (item: NavItem) => ReactElement }) {
  const { storeId } = useStore();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const here = items.some((item) => pathname.startsWith(`/stores/${storeId}/${item.to}`));
  useEffect(() => setOpen(false), [pathname]); // picking a page closes it
  useEffect(() => {
    if (!open) return;
    const close = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [open]);
  return (
    <>
      <button type="button" className={`tab ${here ? 'active' : ''}`} aria-expanded={open} aria-controls="manage-sheet" onClick={() => setOpen(!open)}>
        <span className="icon" aria-hidden>☰</span>Manage
      </button>
      {open && <>
        <div className="sheet-backdrop" aria-hidden onClick={() => setOpen(false)} />
        <nav id="manage-sheet" className="manage-sheet" aria-label="Manage">{items.map(link)}</nav>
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
