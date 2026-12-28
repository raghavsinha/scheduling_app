import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from './App';
import { AdminOnly } from './store';
import { visibleNav } from './Shell';
import type { AppModule } from './types';
import { storesModule } from '@/modules/stores';
import { fakeServices, me, STORE } from '@/test/fakes';

const page = (text: string) => () => <p>{text}</p>;
const Shifts = page('Shifts page'), Team = page('Team page');
const testModules: AppModule[] = [
  storesModule,
  { id: 'shifts', nav: [{ to: 'shifts', label: 'Shifts', audience: 'everyone', order: 100 }], storeRoutes: [{ path: 'shifts', element: <Shifts /> }] },
  { id: 'team', nav: [{ to: 'team', label: 'Team', audience: 'admin', order: 10 }], storeRoutes: [{ path: 'team', element: <AdminOnly><Team /></AdminOnly> }] },
];

const start = (path: string, routes: Parameters<typeof fakeServices>[0], options?: { signedIn?: boolean }) => {
  window.history.pushState({}, '', path);
  const fake = fakeServices(routes, options);
  render(<App services={fake.services} modules={testModules} />);
  return fake;
};

describe('module registry', () => {
  it('shows admins every item and employees only the everyone items, in order', () => {
    expect(visibleNav(testModules, true).map((n) => n.label)).toEqual(['Team', 'Shifts']);
    expect(visibleNav(testModules, false).map((n) => n.label)).toEqual(['Shifts']);
  });
});

describe('app shell', () => {
  it('shows the sign-in screen until signed in, then the store list (even with one), then the store at its home page', async () => {
    start('/', { 'GET /me': me('EMPLOYEE') }, { signedIn: false });
    await userEvent.click(await screen.findByRole('button', { name: 'Fake sign in' }));
    await userEvent.click(await screen.findByRole('link', { name: /Employee$/ }));
    expect(await screen.findByText('Shifts page')).toBeInTheDocument();
    expect(window.location.pathname).toBe(`/stores/${STORE}/shifts`);
    expect(screen.queryByRole('link', { name: 'Team' })).not.toBeInTheDocument();
  });

  it('lands admins on their first admin page, with both sections in the sidebar', async () => {
    start(`/stores/${STORE}`, { 'GET /me': me('ADMIN') });
    expect(await screen.findByText('Team page')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Shifts' }).length).toBeGreaterThan(0);
  });

  it('keeps employees out of admin pages', async () => {
    start(`/stores/${STORE}/team`, { 'GET /me': me('EMPLOYEE') });
    expect(await screen.findByText('Only store admins can open this page.')).toBeInTheDocument();
  });

  it('lists stores to pick from when there are several, and sends unknown stores back to the picker', async () => {
    start('/stores/99999999-9999-4999-8999-999999999999/shifts', { 'GET /me': me('EMPLOYEE', [{ id: STORE, name: 'Tea Shop' }, { id: 'other', name: 'Coffee Bar' }]) });
    expect(await screen.findByRole('link', { name: /Coffee Bar/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Tea Shop/ })).toBeInTheDocument();
  });
});
