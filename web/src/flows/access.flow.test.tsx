/**
 * Signing in, finding your store, creating one, and signing out.
 * Stories: SH-01, SH-03, SH-05, SH-07, SH-08, SH-09 (USER_STORIES.md). Data: the seed, plus what each flow adds.
 */
import { screen, waitFor } from '@testing-library/react';
import { signIn, startApp, storeLink, topBar } from '@/test/flow';
import { IDS, SEED_STORE, seedState } from '@/test/backend/seed';
import { addStore, addUser } from '@/test/backend/scenarios';

const inStore = (storeId: string) => waitFor(() => expect(window.location.pathname).toMatch(new RegExp(`^/stores/${storeId}`)));

describe('signing in (SH-01, SH-07)', () => {
  it('shows the sign-in screen to a visitor, and nothing from any store', async () => {
    startApp();
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.queryByText(SEED_STORE)).not.toBeInTheDocument();
  });

  it('takes an employee with one store straight into it after signing in', async () => {
    const { user } = startApp();
    await signIn(user, 'bob@example.com');
    await inStore(IDS.teaShop);
    expect((await topBar()).getByText(SEED_STORE)).toBeInTheDocument();
  });

  it('lets someone in several stores pick one, with their role in each, and switch from the top bar', async () => {
    const state = seedState();
    const bobs = addStore(state, "Bob's Bubble Tea", [[IDS.bob, 'ADMIN']]);
    const { user } = startApp({ state, signedInAs: 'bob@example.com' });

    expect(await screen.findByRole('heading', { name: 'Your stores' })).toBeInTheDocument();
    expect(await storeLink(SEED_STORE, 'Employee')).toBeInTheDocument();
    await user.click(await storeLink("Bob's Bubble Tea", 'Admin'));
    await inStore(bobs.id);

    await user.selectOptions(await (await topBar()).findByRole('combobox', { name: 'Store' }), SEED_STORE);
    await inStore(IDS.teaShop);
  });
});

describe('store access (SH-08)', () => {
  it("sends someone back to their own store when they open a link to a store they aren't in", async () => {
    const state = seedState();
    const other = addStore(state, 'Coffee Corner', [[IDS.alice, 'ADMIN']]);
    startApp({ state, signedInAs: 'carol@example.com', path: `/stores/${other.id}` });
    await inStore(IDS.teaShop);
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

    await signIn(user, 'carol@example.com');
    await inStore(IDS.teaShop);
    expect(screen.queryByText("Bob's Bubble Tea")).not.toBeInTheDocument();
    expect((await topBar()).queryByRole('combobox', { name: 'Store' })).not.toBeInTheDocument(); // Carol has one store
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
    await signIn(user, 'erin@example.com');
    expect(await (await topBar()).findByText("Erin's Cafe")).toBeInTheDocument(); // one store: straight in

    await user.click((await topBar()).getByRole('button', { name: 'Sign out' }));
    await signIn(user, 'alice@example.com');
    expect(await (await topBar()).findByText(SEED_STORE)).toBeInTheDocument();
    expect(screen.queryByText("Erin's Cafe")).not.toBeInTheDocument();
  });
});
