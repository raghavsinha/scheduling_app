/**
 * Covers and swaps: answering a request sent to you, claiming an open one, managing your own
 * (send to someone else, open to everyone, cancel), swaps, and admin approval.
 * Stories: EM-19 to EM-30, EM-26a, AD-46, AD-47, AD-46a (USER_STORIES.md). Data: the seed (Bob and David
 * are qualified Teamakers, Carol isn't) plus a published week in March 2030: Bob on Monday,
 * David on Tuesday.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { startApp } from '@/test/flow';
import { IDS, seedState } from '@/test/backend/seed';
import { addCoverRequest, addPeriod, addSchedule, addSubmission } from '@/test/backend/scenarios';

type User = ReturnType<typeof startApp>['user'];
const covers = `/stores/${IDS.teaShop}/covers`;
const tab = async (user: User, name: RegExp) => user.click(await screen.findByRole('tab', { name }));
const card = (name: RegExp) => screen.findByRole('listitem', { name });

function setup() {
  const state = seedState();
  const s = addSchedule(state, IDS.teaShop, ['2030-03-04'], { status: 'PUBLISHED', people: [IDS.bob, IDS.david] });
  const bobs = s.weeks[0].days[0].assignments[0], davids = s.weeks[0].days[1].assignments[0];
  const ownerOf = (id: string) => [s.weeks, state.released[s.id]].map((weeks) => weeks.flatMap((w) => w.days.flatMap((d) => d.assignments)).find((a) => a.id === id)!.userId);
  return { state, s, bobs, davids, ownerOf };
}

describe('a request sent to me (EM-23, EM-25)', () => {
  it('shows on My shifts, and accepting moves the shift to me at once', async () => {
    const { state, bobs, ownerOf } = setup();
    const r = addCoverRequest(state, IDS.teaShop, bobs.id, IDS.bob, { to: IDS.david });
    const { user } = startApp({ state, signedInAs: 'david@example.com', path: `/stores/${IDS.teaShop}/shifts` });
    await user.click(await screen.findByRole('link', { name: /Bob asked you to cover Mon 4 Mar/ }));
    expect(await screen.findByRole('tab', { name: 'For you · 1' })).toHaveAttribute('aria-selected', 'true');
    const ask = await card(/^Bob asks you to cover: Monday 4 Mar/);
    expect(ask).toHaveTextContent('Mon 4 Mar · 10:00 – 14:00');
    expect(ask).toHaveTextContent('Morning · Teamaker');
    expect(ask).toHaveTextContent('Expires at the end of Monday 4 Mar.');
    await user.click(within(ask).getByRole('button', { name: 'Accept' }));
    expect(await screen.findByText('Nobody has asked you to cover or swap right now.')).toBeInTheDocument();
    expect(r.status).toBe('ACCEPTED');
    expect(ownerOf(bobs.id)).toEqual([IDS.david, IDS.david]); // working copy and what employees see

    await user.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'My shifts' }));
    expect(await screen.findByRole('listitem', { name: 'Monday 4 Mar, 10:00 – 14:00' })).toBeInTheDocument();
  });

  it('declines, and the requester sends it to someone else instead', async () => {
    const { state, bobs } = setup();
    const r = addCoverRequest(state, IDS.teaShop, bobs.id, IDS.bob, { to: IDS.david, status: 'DECLINED' });
    const { user } = startApp({ state, signedInAs: 'bob@example.com', path: covers });
    await tab(user, /^Mine/);
    const mine = await card(/^Monday 4 Mar/);
    expect(mine).toHaveTextContent('Declined');
    expect(mine).toHaveTextContent('David declined. Send it to someone else, open it to everyone, or cancel it.');
    await user.click(within(mine).getByRole('button', { name: 'Send to someone else' }));
    const to = within(mine).getByRole('combobox', { name: 'Send to' });
    await waitFor(() => expect(within(to).getAllByRole('option').map((o) => o.textContent)).toEqual(['Choose someone', 'Alice Chen'])); // not David again, not Carol
    await user.selectOptions(to, 'Alice Chen');
    await waitFor(() => expect(within(mine).getByRole('button', { name: 'Send' })).toBeEnabled());
    await user.click(within(mine).getByRole('button', { name: 'Send' }));
    expect(await within(await card(/^Monday 4 Mar/)).findByText('Waiting for Alice to answer.')).toBeInTheDocument();
    expect(r).toMatchObject({ status: 'PENDING_USER', coveringUserId: IDS.alice });
    expect(r.events.map((e) => e.eventType)).toEqual(['CREATED', 'REDIRECTED']);
  });

  it("only offers people who can take it when sending it on (EM-26a), and says when nobody else can", async () => {
    const { state, s: schedule, bobs } = setup();
    // Alice works that Monday too, so she can't take Bob's shift outright.
    const monday = schedule.weeks[0].days[0];
    monday.assignments.push({ ...structuredClone(bobs), id: 'a5519999-0000-4000-8000-000000000003', userId: IDS.alice, startTime: '16:00', endTime: '20:00' });
    state.released[schedule.id] = structuredClone(schedule.weeks);
    addCoverRequest(state, IDS.teaShop, bobs.id, IDS.bob, { to: IDS.david, status: 'DECLINED' });
    const { user } = startApp({ state, signedInAs: 'bob@example.com', path: covers });
    await tab(user, /^Mine/);
    const mine = await card(/^Monday 4 Mar/);
    await user.click(within(mine).getByRole('button', { name: 'Send to someone else' }));
    expect(await within(mine).findByText(/Nobody else is free to take it that week/)).toBeInTheDocument();
    expect(within(within(mine).getByRole('combobox', { name: 'Send to' })).getAllByRole('option').map((o) => o.textContent)).toEqual(['Choose someone']);
  });

  it('swaps instead, as its own choice, with any qualified coworker for one of their shifts (EM-26a)', async () => {
    const { state, bobs, davids } = setup();
    const r = addCoverRequest(state, IDS.teaShop, bobs.id, IDS.bob, { to: IDS.david, status: 'DECLINED' });
    const { user } = startApp({ state, signedInAs: 'bob@example.com', path: covers });
    await tab(user, /^Mine/);
    const mine = await card(/^Monday 4 Mar/);
    await user.click(within(mine).getByRole('button', { name: 'Swap instead' }));
    const swap = within(within(mine).getByRole('group', { name: 'Swap instead' }));
    const withWho = swap.getByRole('combobox', { name: 'Swap with' });
    expect(within(withWho).getAllByRole('option').map((o) => o.textContent)).toEqual(['Choose someone', 'Alice Chen', 'David Kim']); // David too: a swap may suit him; not Carol
    await user.selectOptions(withWho, IDS.david);
    await user.selectOptions(swap.getByRole('combobox', { name: 'For their shift' }), 'Tue 5 Mar · 10:00 – 14:00 · Morning · Teamaker');
    await waitFor(() => expect(swap.getByRole('button', { name: 'Send' })).toBeEnabled());
    await user.click(swap.getByRole('button', { name: 'Send' }));
    expect(await within(await card(/^Monday 4 Mar/)).findByText(/Waiting for David to answer/)).toBeInTheDocument();
    expect(r).toMatchObject({ status: 'PENDING_USER', requestType: 'SWAP', coveringUserId: IDS.david, swapAssignmentId: davids.id });
  });

  it('declining leaves the shift where it was', async () => {
    const { state, bobs, ownerOf } = setup();
    const r = addCoverRequest(state, IDS.teaShop, bobs.id, IDS.bob, { to: IDS.david });
    const { user } = startApp({ state, signedInAs: 'david@example.com', path: covers });
    await user.click(within(await card(/^Bob asks you to cover/)).getByRole('button', { name: 'Decline' }));
    await waitFor(() => expect(r.status).toBe('DECLINED'));
    expect(ownerOf(bobs.id)).toEqual([IDS.bob, IDS.bob]);
  });
});

describe('managing my own requests (EM-19, EM-21, EM-27, EM-28)', () => {
  it('opens a directed request to everyone, then cancels it, with the history kept', async () => {
    const { state, bobs } = setup();
    const r = addCoverRequest(state, IDS.teaShop, bobs.id, IDS.bob, { to: IDS.david });
    const { user } = startApp({ state, signedInAs: 'bob@example.com', path: covers });
    await tab(user, /^Mine · 1/);
    await user.click(within(await card(/^Monday 4 Mar/)).getByRole('button', { name: 'Open to everyone' }));
    expect(await within(await card(/^Monday 4 Mar/)).findByText('Anyone qualified and free that day can take it.')).toBeInTheDocument();
    expect(r).toMatchObject({ status: 'OPEN', coveringUserId: null });
    await user.click(within(await card(/^Monday 4 Mar/)).getByRole('button', { name: 'Cancel request' }));
    expect(await within(await card(/^Monday 4 Mar/)).findByText('Cancelled.')).toBeInTheDocument();
    expect(await screen.findByRole('tab', { name: 'Mine' })).toBeInTheDocument(); // nothing unresolved now
    const history = within(await card(/^Monday 4 Mar/)).getByText('History').closest('details')!;
    expect(history).toHaveTextContent(/Asked by Bob.*Opened to everyone by Bob.*Cancelled by Bob/);
  });
});

describe('open requests (EM-20, EM-22, EM-30)', () => {
  it('lets a qualified coworker take one; first come, first served', async () => {
    const { state, bobs, ownerOf } = setup();
    addCoverRequest(state, IDS.teaShop, bobs.id, IDS.bob);
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path: covers });
    await tab(user, /^Open · 1/);
    await user.click(within(await card(/^Bob offers this shift/)).getByRole('button', { name: 'Take it' }));
    expect(await screen.findByText('No open shifts to pick up right now.')).toBeInTheDocument();
    expect(ownerOf(bobs.id)).toEqual([IDS.alice, IDS.alice]);
  });

  it("isn't shown to someone not qualified for it, or already working that day (availability doesn't matter)", async () => {
    const { state, s: schedule, bobs } = setup();
    addCoverRequest(state, IDS.teaShop, bobs.id, IDS.bob);
    let app = startApp({ state, signedInAs: 'carol@example.com', path: covers }); // Carol isn't a Teamaker
    await tab(app.user, /^Open/);
    expect(await screen.findByText('No open shifts to pick up right now.')).toBeInTheDocument();
    cleanup();

    const monday = schedule.weeks[0].days[0];
    monday.assignments.push({ ...structuredClone(bobs), id: 'a5519999-0000-4000-8000-000000000002', userId: IDS.david, startTime: '16:00', endTime: '20:00' });
    state.released[schedule.id] = structuredClone(schedule.weeks);
    app = startApp({ state, signedInAs: 'david@example.com', path: covers }); // David now works that Monday
    await tab(app.user, /^Open/);
    expect(await screen.findByText('No open shifts to pick up right now.')).toBeInTheDocument();
    cleanup();

    // Alice is qualified and free that day; saying she can't work then doesn't hide it.
    const p = addPeriod(state, IDS.teaShop, '2030-03-04', '2030-03-10');
    addSubmission(state, p.id, IDS.alice, { unavailableDates: ['2030-03-04'] });
    app = startApp({ state, signedInAs: 'alice@example.com', path: covers });
    await tab(app.user, /^Open/);
    expect(await card(/^Bob offers this shift/)).toBeInTheDocument();
  });
});

describe('swaps (EM-24)', () => {
  it('exchanges both shifts when the coworker accepts', async () => {
    const { state, bobs, davids, ownerOf } = setup();
    addCoverRequest(state, IDS.teaShop, bobs.id, IDS.bob, { to: IDS.david, swapAssignmentId: davids.id });
    const { user } = startApp({ state, signedInAs: 'david@example.com', path: covers });
    const ask = await card(/^Bob wants to swap with you/);
    expect(ask).toHaveTextContent('In exchange for your Tue 5 Mar · 10:00 – 14:00 · Morning · Teamaker');
    await user.click(within(ask).getByRole('button', { name: 'Accept' }));
    await waitFor(() => expect([ownerOf(bobs.id), ownerOf(davids.id)]).toEqual([[IDS.david, IDS.david], [IDS.bob, IDS.bob]]));
  });
});

describe('admin approval (AD-46, AD-46a, AD-47)', () => {
  it('holds an accepted cover until an admin approves it', async () => {
    const { state, bobs, ownerOf } = setup();
    state.stores[0].coverApprovalRequired = true;
    const r = addCoverRequest(state, IDS.teaShop, bobs.id, IDS.bob, { to: IDS.david });
    const david = startApp({ state, signedInAs: 'david@example.com', path: covers });
    await david.user.click(within(await card(/^Bob asks you to cover/)).getByRole('button', { name: 'Accept' }));
    await waitFor(() => expect(r.status).toBe('PENDING_ADMIN'));
    expect(ownerOf(bobs.id)).toEqual([IDS.bob, IDS.bob]); // not yet
    cleanup();

    const alice = startApp({ state, signedInAs: 'alice@example.com', path: covers });
    await tab(alice.user, /^All · 1/);
    const waiting = await card(/^Bob Martinez → David Kim · cover/);
    expect(waiting).toHaveTextContent('Waiting for admin');
    expect(waiting).toHaveTextContent('David accepted. The shift moves once you approve.');
    await alice.user.click(within(waiting).getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(r.status).toBe('ACCEPTED'));
    expect(ownerOf(bobs.id)).toEqual([IDS.david, IDS.david]);
  });

  it('a rejection counts as declined, so the requester can try again', async () => {
    const { state, bobs } = setup();
    state.stores[0].coverApprovalRequired = true;
    const r = addCoverRequest(state, IDS.teaShop, bobs.id, IDS.bob, { to: IDS.david, status: 'PENDING_ADMIN' });
    const alice = startApp({ state, signedInAs: 'alice@example.com', path: covers });
    await tab(alice.user, /^All/);
    await alice.user.click(within(await card(/^Bob Martinez → David Kim/)).getByRole('button', { name: 'Reject' }));
    await waitFor(() => expect(r.status).toBe('DECLINED'));
    cleanup();

    const bob = startApp({ state, signedInAs: 'bob@example.com', path: covers });
    await tab(bob.user, /^Mine/);
    expect(await within(await card(/^Monday 4 Mar/)).findByText(/^An admin rejected it\./)).toBeInTheDocument();
  });

  it("isn't offered to employees", async () => {
    startApp({ signedInAs: 'bob@example.com', path: covers });
    expect(await screen.findByRole('tab', { name: /^Open/ })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /^All/ })).not.toBeInTheDocument();
  });
});
