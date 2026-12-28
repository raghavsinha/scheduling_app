/**
 * Signing in, finding your store, creating one, and signing out.
 * Stories: SH-01, SH-03, SH-05, SH-07, SH-08, SH-09 (USER_STORIES.md). Data: the seed, plus what each flow adds.
 */
import { screen, waitFor, within } from '@testing-library/react';
import { signIn, signInTo, startApp, storeLink, topBar } from '@/test/flow';
import { IDS, SEED_STORE, seedState } from '@/test/backend/seed';
import { addStore, addUser } from '@/test/backend/scenarios';

const inStore = (storeId: string) => waitFor(() => expect(window.location.pathname).toMatch(new RegExp(`^/stores/${storeId}`)));

describe('signing in (SH-01, SH-07)', () => {
  it('shows the sign-in screen to a visitor, and nothing from any store', async () => {
    startApp();
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.queryByText(SEED_STORE)).not.toBeInTheDocument();
  });

  it('shows the store list after signing in even with one store, then opens it', async () => {
    const { user } = startApp();
    await signIn(user, 'bob@example.com');
    expect(await screen.findByRole('heading', { name: 'Your stores' })).toBeInTheDocument();
    await user.click(await storeLink(SEED_STORE, 'Employee'));
    await inStore(IDS.teaShop);
    expect((await topBar()).getByRole('combobox', { name: 'Store' })).toHaveDisplayValue(SEED_STORE);
    expect((await topBar()).getByRole('button', { name: 'Dark mode' })).toBeInTheDocument();
  });

  it('creates a new store from the top bar, from any account', async () => {
    const { user, state } = startApp({ signedInAs: 'bob@example.com', path: `/stores/${IDS.teaShop}` });
    await user.selectOptions(await (await topBar()).findByRole('combobox', { name: 'Store' }), '＋ Create a store…');
    await user.type(await screen.findByLabelText(/Store name/), "Bob's Bubble Tea");
    await user.click(screen.getByRole('button', { name: 'Create store' }));
    await waitFor(() => expect(state.stores.some((s) => s.name === "Bob's Bubble Tea")).toBe(true));
    const bobs = state.stores.find((s) => s.name === "Bob's Bubble Tea")!;
    await inStore(bobs.id);
    expect(state.memberships.find((m) => m.storeId === bobs.id)).toMatchObject({ userId: IDS.bob, userType: 'ADMIN' });
  });

  it('lets someone in several stores pick one, with their role in each, and switch from the top bar', async () => {
    const state = seedState();
    const bobs = addStore(state, "Bob's Bubble Tea", [[IDS.bob, 'ADMIN']]);
    const { user } = startApp({ state, signedInAs: 'bob@example.com' });

    expect(await screen.findByRole('heading', { name: 'Your stores' })).toBeInTheDocument();
    expect(await storeLink(SEED_STORE, 'Employee')).toBeInTheDocument();
    await user.click(await storeLink("Bob's Bubble Tea", 'Admin'));
    await inStore(bobs.id);
    // An admin there: lands on Schedules, with the admin pages in the menu.
    await waitFor(() => expect(window.location.pathname).toBe(`/stores/${bobs.id}/schedules`));
    const main = () => within(screen.getByRole('navigation', { name: 'Main' }));
    expect(main().getByRole('link', { name: 'Team' })).toBeInTheDocument();

    await user.selectOptions(await (await topBar()).findByRole('combobox', { name: 'Store' }), SEED_STORE);
    await inStore(IDS.teaShop);
    // An employee here: lands on My shifts, and the admin pages are gone.
    await waitFor(() => expect(window.location.pathname).toBe(`/stores/${IDS.teaShop}/shifts`));
    expect(main().queryByRole('link', { name: 'Team' })).not.toBeInTheDocument();
    expect(main().queryByRole('link', { name: 'Schedules' })).not.toBeInTheDocument();
  });
});

describe('on a phone', () => {
  it('gives admins a Manage tab that opens the admin pages; employees have none', async () => {
    const { user } = startApp({ signedInAs: 'alice@example.com', path: `/stores/${IDS.teaShop}/shifts` });
    const tabs = within(await screen.findByRole('navigation', { name: 'Tabs' }));
    expect(tabs.getByRole('button', { name: 'Manage' })).toHaveAttribute('aria-expanded', 'false'); // the bars
    await user.click(tabs.getByRole('button', { name: 'Manage' }));
    expect(tabs.getByRole('button', { name: 'Manage' })).toHaveAttribute('aria-expanded', 'true'); // the X
    const sheet = within(screen.getByRole('navigation', { name: 'Manage' }));
    expect(sheet.getAllByRole('link').map((l) => l.textContent)).toEqual(['Schedules', 'Availability', 'Team', 'Setup', 'Messages', 'Settings']);
    await user.click(sheet.getByRole('link', { name: 'Team' }));
    await waitFor(() => expect(window.location.pathname).toBe(`/stores/${IDS.teaShop}/team`));
    await waitFor(() => expect(screen.queryByRole('navigation', { name: 'Manage' })).not.toBeInTheDocument()); // slides away after picking
    expect(tabs.getByRole('button', { name: 'Manage' })).toHaveClass('active'); // you're in Manage
    await user.click(tabs.getByRole('button', { name: 'Manage' }));
    await user.keyboard('{Escape}');
    expect(tabs.getByRole('button', { name: 'Manage' })).toHaveAttribute('aria-expanded', 'false');
    await waitFor(() => expect(screen.queryByRole('navigation', { name: 'Manage' })).not.toBeInTheDocument());
  });

  it("doesn't give employees a Manage tab", async () => {
    const { user } = startApp({ signedInAs: 'bob@example.com', path: `/stores/${IDS.teaShop}/shifts` });
    const tabs = within(await screen.findByRole('navigation', { name: 'Tabs' }));
    expect(tabs.queryByRole('button', { name: 'Manage' })).not.toBeInTheDocument();
    expect(tabs.getAllByRole('link').map((l) => l.textContent)).toEqual(['My shifts', 'Covers', 'My availability', 'Notifications', 'Staff']);
    expect(tabs.queryByRole('button', { name: 'More' })).not.toBeInTheDocument();
    // Settings is the gear in the top bar (shown on phones, where there's no sidebar).
    await user.click((await topBar()).getByRole('link', { name: 'Settings' }));
    expect(await screen.findByRole('heading', { name: 'Settings' })).toBeInTheDocument();
  });

  it('plays a tab icon when it is tapped, and again on every tap', async () => {
    const { user } = startApp({ signedInAs: 'bob@example.com', path: `/stores/${IDS.teaShop}/shifts` });
    const tabs = within(await screen.findByRole('navigation', { name: 'Tabs' }));
    const icon = (name: string) => tabs.getByRole('link', { name }).querySelector('svg')!;
    expect(icon('Notifications')).not.toHaveClass('play'); // resting until tapped
    await user.click(tabs.getByRole('link', { name: 'Notifications' }));
    const first = icon('Notifications');
    expect(first).toHaveClass('tab-icon', 'notifications', 'play');
    expect(icon('Covers')).not.toHaveClass('play'); // only the one tapped
    await user.click(tabs.getByRole('link', { name: 'Notifications' }));
    expect(icon('Notifications')).not.toBe(first); // a fresh element, so the animation starts over
  });
});

describe('store access (SH-08)', () => {
  it("sends someone back to their own stores when they open a link to a store they aren't in", async () => {
    const state = seedState();
    const other = addStore(state, 'Coffee Corner', [[IDS.alice, 'ADMIN']]);
    startApp({ state, signedInAs: 'carol@example.com', path: `/stores/${other.id}` });
    expect(await storeLink(SEED_STORE, 'Employee')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/');
    expect(screen.queryByText('Coffee Corner')).not.toBeInTheDocument();
  });
});

describe('a new person and their own store (SH-03, SH-09)', () => {
  it("tells someone who isn't in any store how to get in, and lets them create one", async () => {
    const state = seedState();
    addUser(state, 'Erin Walsh', 'erin@example.com');
    const { user } = startApp({ state, signedInAs: 'erin@example.com' });

    expect(await screen.findByText(/You aren't in any store yet/)).toBeInTheDocument();
    const create = screen.getByRole('button', { name: 'Create store' });
    expect(create).toBeDisabled(); // a name is required

    await user.type(screen.getByLabelText(/Store name/), "  Erin's Cafe  ");
    await user.click(create);
    const created = await waitFor(() => { const s = state.stores.find((x) => x.name === "Erin's Cafe"); expect(s).toBeDefined(); return s!; });
    await inStore(created.id);
    expect(created.ownerUserId).toBe(state.users.find((u) => u.email === 'erin@example.com')!.id); // name trimmed, Erin owns it
    expect((await topBar()).getByText("Erin's Cafe")).toBeInTheDocument();
  });

  it('lets an employee of one store create their own and be its admin, keeping both', async () => {
    const { user, state } = startApp({ signedInAs: 'david@example.com', path: '/stores' });
    await user.type(await screen.findByLabelText(/Store name/), "David's Deli");
    await user.click(screen.getByRole('button', { name: 'Create store' }));
    await waitFor(() => expect(state.stores.some((s) => s.name === "David's Deli")).toBe(true));

    await user.click((await topBar()).getByRole('link', { name: 'Scheduling' })); // back to the picker
    expect(await storeLink("David's Deli", 'Admin')).toBeInTheDocument();
    expect(await storeLink(SEED_STORE, 'Employee')).toBeInTheDocument();
  });
});

describe('signing out (SH-05)', () => {
  it("returns to the sign-in screen, and the next person sees none of the last person's stores", async () => {
    const state = seedState();
    addStore(state, "Bob's Bubble Tea", [[IDS.bob, 'ADMIN']]);
    const { user } = startApp({ state, signedInAs: 'bob@example.com', path: `/stores/${IDS.teaShop}` });

    await user.click(await (await topBar()).findByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument();
    expect(window.location.pathname).toBe('/');

    await signInTo(user, 'carol@example.com');
    await inStore(IDS.teaShop);
    expect(screen.queryByText("Bob's Bubble Tea")).not.toBeInTheDocument();
  });
});

describe('a new owner from first visit to their own store (SH-01, SH-03, SH-09, SH-05, SH-07)', () => {
  it('signs in, creates a store, signs out, and the store is still theirs next time', async () => {
    const state = seedState();
    addUser(state, 'Erin Walsh', 'erin@example.com');
    const { user } = startApp({ state });

    await signIn(user, 'erin@example.com');
    await user.type(await screen.findByLabelText(/Store name/), "Erin's Cafe");
    await user.click(screen.getByRole('button', { name: 'Create store' }));
    expect(await (await topBar()).findByText("Erin's Cafe")).toBeInTheDocument();

    await user.click((await topBar()).getByRole('button', { name: 'Sign out' }));
    await signInTo(user, 'erin@example.com', "Erin's Cafe"); // her one store, from the list
    expect(await (await topBar()).findByText("Erin's Cafe")).toBeInTheDocument();

    await user.click((await topBar()).getByRole('button', { name: 'Sign out' }));
    await signInTo(user, 'alice@example.com');
    expect(await (await topBar()).findByText(SEED_STORE)).toBeInTheDocument();
    expect(screen.queryByText("Erin's Cafe")).not.toBeInTheDocument();
  });
});
