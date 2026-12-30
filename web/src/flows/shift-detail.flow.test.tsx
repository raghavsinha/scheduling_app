/**
 * One shift: its details and who else is on, then asking for a cover (open or to one person) or a swap,
 * with the preflight's refusals and warnings shown before sending.
 * Stories: EM-11, EM-13 to EM-18, EM-15a (USER_STORIES.md). Data: the seed (Bob and David are qualified
 * Teamakers, Carol isn't; Morning runs 10:00–14:00), plus a published schedule in March 2030.
 */
import { screen, waitFor, within } from '@testing-library/react';
import { startApp } from '@/test/flow';
import { IDS, seedState } from '@/test/backend/seed';
import { addPeriod, addSchedule, addSubmission } from '@/test/backend/scenarios';

type User = ReturnType<typeof startApp>['user'];
const press = async (user: User, name: string) => user.click(await screen.findByRole('button', { name }));

/** Bob works Monday 4 Mar; David works Tuesday 5 Mar (and, with `davidMonday`, a second Monday slot). */
function setup(options: { davidMonday?: boolean } = {}) {
  const state = seedState();
  const s = addSchedule(state, IDS.teaShop, ['2030-03-04'], { status: 'PUBLISHED', people: [IDS.bob, IDS.david] });
  if (options.davidMonday) {
    const monday = s.weeks[0].days[0];
    monday.assignments.push({ ...structuredClone(monday.assignments[0]), id: 'a5519999-0000-4000-8000-000000000001', userId: IDS.david });
    state.released[s.id] = structuredClone(s.weeks);
  }
  const mine = s.weeks[0].days[0].assignments[0];
  const davids = s.weeks[0].days[1].assignments[0];
  return { state, s, mine, davids };
}
const open = async (user: User) => user.click(await screen.findByRole('link', { name: /10:00 – 14:00/ }));

describe('a shift in detail (EM-11)', () => {
  it('opens from My shifts with its hours, length and who else is on', async () => {
    const { state } = setup({ davidMonday: true });
    const { user } = startApp({ state, signedInAs: 'bob@example.com', path: `/stores/${IDS.teaShop}/shifts` });
    await open(user);
    expect(await screen.findByRole('heading', { name: 'Monday 4 Mar' })).toBeInTheDocument();
    const summary = screen.getByRole('region', { name: 'Shift' });
    expect(summary).toHaveTextContent('10:00 – 14:00');
    expect(summary).toHaveTextContent('Morning · Teamaker · 4 hours');
    expect(summary).toHaveTextContent('Also on: David (Teamaker)');
  });

  it("says so for a shift that isn't mine", async () => {
    const { state, davids } = setup();
    startApp({ state, signedInAs: 'bob@example.com', path: `/stores/${IDS.teaShop}/shifts/${davids.id}` });
    expect(await screen.findByText(/This isn't one of your upcoming shifts/)).toBeInTheDocument();
  });
});

describe('asking for a cover (EM-13, EM-15, EM-16)', () => {
  it('opens it to everyone qualified, and shows it on My shifts', async () => {
    const { state, mine } = setup();
    const { user } = startApp({ state, signedInAs: 'bob@example.com', path: `/stores/${IDS.teaShop}/shifts/${mine.id}` });
    expect(await screen.findByRole('combobox', { name: 'Ask' })).toHaveDisplayValue('Anyone qualified and free that day (open request)');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send request' })).toBeEnabled());
    await press(user, 'Send request');
    expect(await screen.findByText('Open to everyone qualified and free that day. The first to accept takes it.')).toBeInTheDocument();
    expect(state.coverRequests).toEqual([expect.objectContaining({ shiftAssignmentId: mine.id, status: 'OPEN', requestType: 'COVER', coveringUserId: null })]);
    await user.click(screen.getByRole('link', { name: '← My shifts' }));
    expect(await screen.findByText('Cover asked')).toBeInTheDocument();
  });

  it('sends it to one qualified coworker', async () => {
    const { state, mine } = setup();
    const { user } = startApp({ state, signedInAs: 'bob@example.com', path: `/stores/${IDS.teaShop}/shifts/${mine.id}` });
    const ask = await screen.findByRole('combobox', { name: 'Ask' });
    await waitFor(() => expect(within(ask).getAllByRole('option').map((o) => o.textContent)).toEqual(['Anyone qualified and free that day (open request)', 'Alice Chen', 'David Kim'])); // not Carol
    await user.selectOptions(ask, 'David Kim');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send request' })).toBeEnabled());
    await press(user, 'Send request');
    expect(await screen.findByText('Waiting for David to answer.')).toBeInTheDocument();
    expect(state.coverRequests[0]).toMatchObject({ status: 'PENDING_USER', coveringUserId: IDS.david });
  });

  it("leaves out a coworker who said they can't work then; a swap with them still works, with a heads-up", async () => {
    const { state, mine } = setup();
    const p = addPeriod(state, IDS.teaShop, '2030-03-04', '2030-03-10');
    addSubmission(state, p.id, IDS.david, { preferredShifts: [{ dayOfWeek: 'TUESDAY', shiftTypeId: IDS.morning }] }); // Tuesdays only
    const { user } = startApp({ state, signedInAs: 'bob@example.com', path: `/stores/${IDS.teaShop}/shifts/${mine.id}` });
    const ask = await screen.findByRole('combobox', { name: 'Ask' });
    await waitFor(() => expect(within(ask).getAllByRole('option').map((o) => o.textContent)).toEqual(['Anyone qualified and free that day (open request)', 'Alice Chen']));
    await user.click(screen.getByRole('radio', { name: /Swap it/ }));
    await user.selectOptions(ask, IDS.david);
    await user.selectOptions(screen.getByRole('combobox', { name: 'For their shift' }), 'Tue 5 Mar · 10:00 – 14:00 · Morning · Teamaker');
    expect(await screen.findByText(/David didn't pick this shift/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send request' })).toBeEnabled());
  });

  it("explains a shift with unreleased changes, and won't send", async () => {
    const { state, mine } = setup();
    mine.endTime = '15:00'; // an admin's edit, not published yet
    startApp({ state, signedInAs: 'bob@example.com', path: `/stores/${IDS.teaShop}/shifts/${mine.id}` });
    expect(await screen.findByText('This shift has changes that are not released yet.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send request' })).toBeDisabled();
  });
});

describe('who can take it, and who is suggested (EM-15a)', () => {
  /** That week's availability: Alice only does Tuesdays; David does Monday and Tuesday mornings and wants `davidWants` shifts. */
  function answered(davidWants: { preferredMinShifts?: number | null; preferredMaxShifts?: number | null }) {
    const setupResult = setup();
    const p = addPeriod(setupResult.state, IDS.teaShop, '2030-03-04', '2030-03-10');
    addSubmission(setupResult.state, p.id, IDS.alice, { preferredShifts: [{ dayOfWeek: 'TUESDAY', shiftTypeId: IDS.morning }] });
    addSubmission(setupResult.state, p.id, IDS.david, { ...davidWants, preferredShifts: ['MONDAY', 'TUESDAY'].map((dayOfWeek) => ({ dayOfWeek: dayOfWeek as 'MONDAY', shiftTypeId: IDS.morning })) });
    return setupResult;
  }

  it("lists only who can take it, shows who's suggested on its own, and tapping a suggestion asks them", async () => {
    const { state, mine } = answered({ preferredMinShifts: 3 }); // David has 1 shift that week: 2 short
    const { user } = startApp({ state, signedInAs: 'bob@example.com', path: `/stores/${IDS.teaShop}/shifts/${mine.id}` });
    const panel = await screen.findByRole('region', { name: 'Suggested' });
    expect(within(panel).getAllByRole('button').map((b) => b.textContent)).toEqual(['David Kim']);
    // Alice only does Tuesdays, so she isn't offered at all.
    const ask = screen.getByRole('combobox', { name: 'Ask' });
    expect(within(ask).getAllByRole('option').map((o) => o.textContent)).toEqual(['Anyone qualified and free that day (open request)', '★ David Kim (suggested)']);
    expect(screen.queryByText(/Alice/)).not.toBeInTheDocument();

    await user.click(within(panel).getByRole('button', { name: 'David Kim' }));
    expect(within(panel).getByRole('button', { name: 'David Kim' })).toHaveAttribute('aria-pressed', 'true');
    expect(ask).toHaveValue(IDS.david);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send request' })).toBeEnabled());
    await press(user, 'Send request');
    expect(await screen.findByText('Waiting for David to answer.')).toBeInTheDocument();
  });

  it('says when nobody is free, leaving the open request', async () => {
    const { state, mine } = answered({ preferredMaxShifts: 1 }); // David already has his 1
    startApp({ state, signedInAs: 'bob@example.com', path: `/stores/${IDS.teaShop}/shifts/${mine.id}` });
    expect(await screen.findByText(/Nobody is free to take it that week/)).toBeInTheDocument();
    expect(within(screen.getByRole('combobox', { name: 'Ask' })).getAllByRole('option').map((o) => o.textContent)).toEqual(['Anyone qualified and free that day (open request)']);
    expect(screen.queryByRole('region', { name: 'Suggested' })).not.toBeInTheDocument();
  });

  it("isn't shown for a swap", async () => {
    const { state, mine } = answered({ preferredMinShifts: 3 });
    const { user } = startApp({ state, signedInAs: 'bob@example.com', path: `/stores/${IDS.teaShop}/shifts/${mine.id}` });
    expect(await screen.findByRole('region', { name: 'Suggested' })).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: /Swap it/ }));
    expect(screen.queryByRole('region', { name: 'Suggested' })).not.toBeInTheDocument();
  });
});

describe('swapping (EM-17, EM-18)', () => {
  it("swaps with a coworker who works that day (they can't be given it outright, so a cover doesn't list them)", async () => {
    const { state, mine } = setup({ davidMonday: true });
    const { user } = startApp({ state, signedInAs: 'bob@example.com', path: `/stores/${IDS.teaShop}/shifts/${mine.id}` });
    const ask = await screen.findByRole('combobox', { name: 'Ask' });
    await waitFor(() => expect(within(ask).getAllByRole('option').map((o) => o.textContent)).toEqual(['Anyone qualified and free that day (open request)', 'Alice Chen']));
    await user.click(screen.getByRole('radio', { name: /Swap it/ }));
    await user.selectOptions(ask, IDS.david);
    await user.selectOptions(screen.getByRole('combobox', { name: 'For their shift' }), 'Mon 4 Mar · 10:00 – 14:00 · Morning · Teamaker');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send request' })).toBeEnabled());
    await press(user, 'Send request');
    expect(await screen.findByText('You asked for a swap')).toBeInTheDocument();
    expect(state.coverRequests[0]).toMatchObject({ requestType: 'SWAP', coveringUserId: IDS.david, swapAssignmentId: 'a5519999-0000-4000-8000-000000000001' });
  });

  it("trades for a coworker's shift on another day", async () => {
    const { state, mine, davids } = setup();
    const { user } = startApp({ state, signedInAs: 'bob@example.com', path: `/stores/${IDS.teaShop}/shifts/${mine.id}` });
    await user.click(await screen.findByRole('radio', { name: /Swap it/ }));
    expect(screen.queryByRole('option', { name: 'Anyone qualified and free that day (open request)' })).not.toBeInTheDocument();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Ask' }), 'David Kim');
    expect(screen.getByRole('button', { name: 'Send request' })).toBeDisabled(); // no shift picked yet
    await user.selectOptions(screen.getByRole('combobox', { name: 'For their shift' }), 'Tue 5 Mar · 10:00 – 14:00 · Morning · Teamaker');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send request' })).toBeEnabled());
    await press(user, 'Send request');
    await screen.findByText('Waiting for David to answer.');
    expect(state.coverRequests[0]).toMatchObject({ requestType: 'SWAP', swapAssignmentId: davids.id, status: 'PENDING_USER' });
  });
});
