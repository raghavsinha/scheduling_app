/**
 * Store settings: the name (owner only) and time zone, cover approval, archiving old schedules
 * before a date, and deleting an unused store.
 * Stories: AD-01a, AD-30a, AD-02, SH-08 (USER_STORIES.md). Data: the seed (Alice owns the store
 * and is its only admin), plus schedules added per test.
 */
import { screen, waitFor, within } from '@testing-library/react';
import { startApp, topBar } from '@/test/flow';
import { IDS, SEED_STORE, seedState } from '@/test/backend/seed';
import { addSchedule, addStore } from '@/test/backend/scenarios';

const settings = `/stores/${IDS.teaShop}/settings`;
const card = (name: string) => screen.findByRole('heading', { name }).then((h) => within(h.closest('.card') as HTMLElement));

describe('the store (AD-01a, SH-08)', () => {
  it('lets the owner rename the store and change its time zone', async () => {
    const { user, state } = startApp({ signedInAs: 'alice@example.com', path: settings });
    const store = await card('Store');
    const name = store.getByRole('textbox', { name: 'Name' });
    expect(store.getByRole('button', { name: 'Save' })).toBeDisabled(); // nothing changed yet
    await user.clear(name);
    await user.type(name, 'Leaf & Cup');
    await user.selectOptions(store.getByRole('combobox', { name: /Time zone/ }), 'America/Chicago');
    await user.click(store.getByRole('button', { name: 'Save' }));
    expect(await store.findByText('Saved.')).toBeInTheDocument();
    expect(state.stores[0]).toMatchObject({ name: 'Leaf & Cup', timeZone: 'America/Chicago' });
    expect(await (await topBar()).findByText('Leaf & Cup')).toBeInTheDocument();
  });

  it("lets another admin change the time zone but not the name", async () => {
    const state = seedState();
    state.memberships.find((m) => m.userId === IDS.bob)!.userType = 'ADMIN';
    const { user } = startApp({ state, signedInAs: 'bob@example.com', path: settings });
    const store = await card('Store');
    expect(store.getByRole('textbox', { name: /^Name/ })).toBeDisabled();
    expect(await store.findByText("Only the store's owner, Alice Chen, can rename it.")).toBeInTheDocument();
    await user.selectOptions(store.getByRole('combobox', { name: /Time zone/ }), 'Europe/London');
    await user.click(store.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(state.stores[0]).toMatchObject({ name: SEED_STORE, timeZone: 'Europe/London' }));
  });

  it("isn't open to employees", async () => {
    startApp({ signedInAs: 'bob@example.com', path: settings });
    expect(await screen.findByText('Only store admins can open this page.')).toBeInTheDocument();
    expect(within(screen.getByRole('navigation', { name: 'Main' })).queryByRole('link', { name: 'Settings' })).not.toBeInTheDocument();
  });
});

describe('cover approval (AD-01a, AD-46a)', () => {
  it('turns on and off', async () => {
    const { user, state } = startApp({ signedInAs: 'alice@example.com', path: settings });
    const box = (await card('Covers and swaps')).getByRole('checkbox', { name: 'Admins approve covers and swaps' });
    expect(box).not.toBeChecked();
    await user.click(box);
    await waitFor(() => expect(state.stores[0].coverApprovalRequired).toBe(true));
    await waitFor(() => expect(box).toBeChecked());
    await user.click(box);
    await waitFor(() => expect(state.stores[0].coverApprovalRequired).toBe(false));
  });
});

describe('archiving old schedules (AD-30a)', () => {
  it('archives the published schedules that end before a date, never drafts, after asking', async () => {
    const state = seedState();
    const january = addSchedule(state, IDS.teaShop, ['2030-01-07'], { status: 'PUBLISHED' });
    const draft = addSchedule(state, IDS.teaShop, ['2030-01-14']);
    const march = addSchedule(state, IDS.teaShop, ['2030-03-04'], { status: 'PUBLISHED' });
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path: settings });
    const archive = await card('Archive old schedules');
    expect(archive.getByRole('button', { name: 'Archive' })).toBeDisabled();
    await user.type(archive.getByLabelText('Archive schedules ending before'), '2030-02-01');
    await user.click(await archive.findByRole('button', { name: 'Archive 1 schedule' }));
    const ask = await screen.findByRole('alertdialog', { name: 'Archive schedules?' });
    expect(ask).toHaveTextContent('Archive 1 schedule ending before Friday 1 Feb?');
    await user.click(within(ask).getByRole('button', { name: 'Archive' }));
    expect(await archive.findByText('Archived 1 schedule.')).toBeInTheDocument();
    expect([january.status, draft.status, march.status]).toEqual(['ARCHIVED', 'DRAFT', 'PUBLISHED']);
    expect(archive.getByRole('button', { name: 'Archive 0 schedules' })).toBeDisabled();
  });
});

describe('deleting the store (AD-02)', () => {
  it('refuses a store in use and says why', async () => {
    const { user, state } = startApp({ signedInAs: 'alice@example.com', path: settings });
    await user.click((await card('Delete store')).getByRole('button', { name: 'Delete this store' }));
    await user.click(within(await screen.findByRole('alertdialog', { name: 'Delete this store?' })).getByRole('button', { name: 'Delete store' }));
    expect(await screen.findByText('Cannot delete a store containing configuration, staff, or historical records.')).toBeInTheDocument();
    expect(state.stores).toHaveLength(1);
  });

  it('deletes an empty store and goes back to the stores', async () => {
    const state = seedState();
    const popUp = addStore(state, 'Pop-up', [[IDS.alice, 'ADMIN']]);
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path: `/stores/${popUp.id}/settings` });
    await user.click((await card('Delete store')).getByRole('button', { name: 'Delete this store' }));
    const ask = await screen.findByRole('alertdialog', { name: 'Delete this store?' });
    expect(ask).toHaveTextContent('Delete Pop-up?');
    await user.click(within(ask).getByRole('button', { name: 'Delete store' }));
    await waitFor(() => expect(state.stores.map((s) => s.name)).toEqual([SEED_STORE]));
    expect(await (await topBar()).findByText(SEED_STORE)).toBeInTheDocument(); // one store left, so straight in
  });

  it("isn't offered to admins who don't own the store", async () => {
    const state = seedState();
    state.memberships.find((m) => m.userId === IDS.bob)!.userType = 'ADMIN';
    startApp({ state, signedInAs: 'bob@example.com', path: settings });
    await card('Delete store');
    expect(screen.queryByRole('button', { name: 'Delete this store' })).not.toBeInTheDocument();
  });
});
