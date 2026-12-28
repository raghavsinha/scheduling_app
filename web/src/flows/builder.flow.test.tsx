/**
 * The schedule builder (screen 11) and the Review tab (12): assigning from the slot panel, saving
 * rule breaks on purpose, issues shown on the way to Review and to publishing (never a block),
 * editing slots, revision notes and publishing.
 * Stories: AD-34–AD-43a. Data: the seed (Alice admin; Bob and David Teamakers, Carol not; Morning
 * 10:00–14:00 daily) plus a draft with one empty Morning Teamaker slot per day, week of 4 Jan 2027.
 */
import { screen, waitFor, within } from '@testing-library/react';
import { startApp } from '@/test/flow';
import { IDS, seedState } from '@/test/backend/seed';
import { addPeriod, addSchedule, addSubmission } from '@/test/backend/scenarios';

type User = ReturnType<typeof startApp>['user'];
const press = async (user: User, name: string) => user.click(await screen.findByRole('button', { name }));
const slot = (name: string | RegExp) => screen.findByRole('button', { name });
const panel = () => screen.findByRole('region', { name: 'Selected slot' });

function draft(options: Parameters<typeof addSchedule>[3] = {}) {
  const state = seedState();
  const schedule = addSchedule(state, IDS.teaShop, ['2027-01-04'], options);
  return { state, schedule, path: `/stores/${IDS.teaShop}/schedules/${schedule.id}` };
}
const mondaySlot = (s: ReturnType<typeof draft>['schedule']) => s.weeks[0].days[0].assignments[0];

describe('filling slots (AD-34, AD-35, AD-36)', () => {
  it('shows who can take a slot and assigns one of them', async () => {
    const { state, schedule, path } = draft();
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path });
    expect(await screen.findByText('Draft · 1 week · 7 unfilled')).toBeInTheDocument();
    await user.click(await slot('Monday Morning Teamaker: empty (has issues)'));
    const side = await panel();
    expect(within(side).getByRole('heading', { name: 'Mon 4 Jan · Morning · Teamaker' })).toBeInTheDocument();
    const can = await within(side).findByRole('region', { name: 'Can take it' });
    expect(within(can).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Assign Alice Chen', 'Assign Bob Martinez', 'Assign David Kim']);
    expect(within(side).getByRole('region', { name: "Can't take it" })).toHaveTextContent('Carol PatelAssign anywayNot qualified for this role');

    await user.click(within(can).getByRole('button', { name: 'Assign Bob Martinez' }));
    expect(await slot('Monday Morning Teamaker: Bob Martinez')).toBeInTheDocument();
    await waitFor(() => expect(mondaySlot(schedule).userId).toBe(IDS.bob)); // the tile changes at once; the save follows
    expect(await within(side).findByText('Bob Martinez')).toBeInTheDocument();
    expect(await screen.findByText(/Saved \d.* · autosave on/)).toBeInTheDocument();
    expect(await screen.findByText('Draft · 1 week · 6 unfilled')).toBeInTheDocument();
  });

  it('stars the best fits from availability', async () => {
    const { state, path } = draft();
    const period = addPeriod(state, IDS.teaShop, '2027-01-04', '2027-01-10');
    addSubmission(state, period.id, IDS.david, { preferredMinShifts: 2, preferredMaxShifts: 3, preferredShifts: [{ dayOfWeek: 'MONDAY', shiftTypeId: IDS.morning }] });
    addSubmission(state, period.id, IDS.bob, { unavailableDates: ['2027-01-04'] });
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path });
    await user.click(await slot(/^Monday Morning Teamaker: empty/));
    const can = await within(await panel()).findByRole('region', { name: 'Can take it' });
    const items = within(can).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('★★ David Kim'); // picked Monday Morning, under the most (3) shifts asked for
    expect(within(can).getByText(/Bob Martinez/).closest('li')).toHaveTextContent("Said they can't work then");
    // Workload: the shifts a week each person asked for, or that they didn't give a number.
    expect(items[0]).toHaveTextContent('Prefers 2–3 shifts a week');
    expect(within(can).getByText(/Bob Martinez/).closest('li')).toHaveTextContent('No preferred number of shifts');
    const cannot = within(await panel()).getByRole('region', { name: "Can't take it" });
    expect(within(cannot).getByText(/Carol Patel/).closest('li')).toHaveTextContent('No preferred number of shifts');
  });

  it('lets the admin break a rule on purpose, and flags it', async () => {
    const { state, schedule, path } = draft();
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path });
    await user.click(await slot(/^Monday Morning Teamaker: empty/));
    await user.click(await within(await panel()).findByRole('button', { name: 'Assign Carol Patel anyway' }));
    expect(await slot('Monday Morning Teamaker: Carol Patel (has issues)')).toBeInTheDocument();
    await waitFor(() => expect(mondaySlot(schedule).userId).toBe(IDS.carol)); // the earlier issue can still be showing before the save lands
    expect(await within(await panel()).findByRole('list', { name: 'Issues with this slot' })).toHaveTextContent("Carol Patel isn't qualified as a Teamaker.");
  });
});

describe('changing slots (AD-37, AD-38)', () => {
  it('adds a slot, changes its hours and deletes it', async () => {
    const { state, schedule, path } = draft();
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path });
    await press(user, 'Add a slot to Tuesday Morning');
    const side = await panel();
    await waitFor(() => expect(schedule.weeks[0].days[1].assignments).toHaveLength(2)); // saved a moment later
    expect(within(side).getByText(/10:00 – 14:00/)).toBeInTheDocument(); // hours only in the panel, not on the tile
    await user.click(within(side).getByRole('button', { name: 'Edit hours' }));
    const start = within(side).getByLabelText('Start');
    await user.clear(start);
    await user.type(start, '09:00');
    await user.click(within(side).getByRole('button', { name: 'Save hours' }));
    await waitFor(() => expect(schedule.weeks[0].days[1].assignments[1].startTime).toBe('09:00'));
    await user.click(within(side).getByRole('button', { name: 'Delete slot' }));
    await waitFor(() => expect(schedule.weeks[0].days[1].assignments).toHaveLength(1));
    expect(screen.queryByRole('region', { name: 'Selected slot' })).not.toBeInTheDocument();
  });

  it('adds a week from the default template', async () => {
    const { state, schedule, path } = draft();
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path });
    await press(user, 'Add a week');
    expect(await screen.findByRole('button', { name: 'Week of 11 Jan – 17 Jan' })).toHaveAttribute('aria-pressed', 'true');
    expect(schedule.weeks.map((w) => w.weekStartDate)).toEqual(['2027-01-04', '2027-01-11']);
    expect(await screen.findByRole('columnheader', { name: 'Mon 11 Jan' })).toBeInTheDocument();
  });
});

describe('issues on the way to Review and publishing (AD-39, AD-40, AD-41)', () => {
  it('shows issues before Review, without blocking it', async () => {
    const { state, path } = draft({ people: [IDS.bob, IDS.carol, IDS.bob, IDS.david, IDS.bob, IDS.david, null] });
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path });
    await user.click(await screen.findByRole('tab', { name: 'Review' }));
    const gate = await screen.findByRole('alertdialog', { name: 'Before you go on' });
    expect(within(gate).getByRole('region', { name: 'Errors' })).toHaveTextContent("Tue 5 Jan · Morning · Teamaker Carol Patel isn't qualified as a Teamaker.");
    expect(within(gate).getByRole('region', { name: 'Errors' })).toHaveTextContent('Sun 10 Jan · Morning · Teamaker Nobody is assigned.');

    // Jumping to an issue opens that slot on the Build tab.
    await user.click(within(gate).getByRole('button', { name: 'Tue 5 Jan · Morning · Teamaker' }));
    expect(within(await panel()).getByRole('heading', { name: 'Tue 5 Jan · Morning · Teamaker' })).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Review' }));
    await user.click(await screen.findByRole('button', { name: 'Go to Review anyway' }));
    const monday = await screen.findByRole('region', { name: 'Monday 4 Jan' });
    expect(within(monday).getByRole('heading', { level: 3 })).toHaveTextContent('Morning:');
    expect(within(monday).getByText('Bob Martinez - 10:00 AM to 2:00 PM')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Sunday 10 Jan' })).getByText('Empty - 10:00 AM to 2:00 PM')).toBeInTheDocument();
  });

  it('goes straight to Review when there are no issues', async () => {
    const { state, path } = draft({ people: [IDS.bob, IDS.david, IDS.bob, IDS.david, IDS.bob, IDS.david, IDS.alice] });
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path });
    await user.click(await screen.findByRole('tab', { name: 'Review' }));
    expect(within(await screen.findByRole('region', { name: 'Sunday 10 Jan' })).getByText('Alice Chen - 10:00 AM to 2:00 PM')).toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('publishes anyway with issues, keeping the revision note', async () => {
    const { state, schedule, path } = draft();
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path });
    await user.type(await screen.findByLabelText('Notes for revision 1'), 'First cut.');
    await waitFor(() => expect(schedule.draftNote).toBe('First cut.'), { timeout: 3000 }); // autosaved
    await press(user, 'Publish revision 1');
    const gate = await screen.findByRole('alertdialog', { name: 'Before you go on' });
    expect(within(gate).getByRole('heading', { name: 'Publish with these issues?' })).toBeInTheDocument();
    await user.click(within(gate).getByRole('button', { name: 'Keep editing' }));
    expect(schedule.status).toBe('DRAFT');

    await press(user, 'Publish revision 1');
    await press(user, 'Publish anyway');
    expect((await screen.findByText('Revision 1 published.')).parentElement).toBeInTheDocument();
    expect(schedule).toMatchObject({ status: 'PUBLISHED', revision: { number: 1, note: 'First cut.' }, draftNote: null });
    expect(await screen.findByText('First cut.')).toBeInTheDocument();
    expect(screen.getByLabelText('Notes for revision 2')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Publish revision 2' })).toBeInTheDocument();
  });

  it('says which revision is live while edits wait to be published', async () => {
    const { state, path } = draft({ status: 'PUBLISHED', revision: 2, people: [IDS.bob, IDS.david, IDS.bob, IDS.david, IDS.bob, IDS.david, IDS.alice] });
    state.schedules[0].hasUnpublishedChanges = true;
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path });
    expect((await screen.findByText('Revision 2 is live.')).parentElement).toHaveTextContent('Employees keep seeing it until you publish revision 3.');
    await press(user, 'Publish revision 3');
    expect((await screen.findByText('Revision 3 published.')).parentElement).toBeInTheDocument(); // no issues: no stop
  });
});

it('is read-only once archived', async () => {
  const { state, path } = draft({ status: 'ARCHIVED' });
  startApp({ state, signedInAs: 'alice@example.com', path });
  expect(await screen.findByText(/Archived schedules are read-only/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /^Publish/ })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /^Add a slot/ })).not.toBeInTheDocument();
});

describe('editing the week as text (AD-43b)', () => {
  async function review(people: Array<string | null>, weeks = ['2027-01-04']) {
    const state = seedState();
    const schedule = addSchedule(state, IDS.teaShop, weeks, { people });
    const app = startApp({ state, signedInAs: 'alice@example.com', path: `/stores/${IDS.teaShop}/schedules/${schedule.id}` });
    await app.user.click(await screen.findByRole('tab', { name: 'Review' }));
    const go = screen.queryByRole('button', { name: 'Go to Review anyway' }) ?? await screen.findByRole('button', { name: 'Go to Review anyway' }).catch(() => null);
    if (go) await app.user.click(go);
    await screen.findByRole('region', { name: 'Monday 4 Jan' });
    return { ...app, state, schedule, monday: () => schedule.weeks[0].days[0].assignments };
  }
  const full = [IDS.bob, IDS.david, IDS.bob, IDS.david, IDS.bob, IDS.david, IDS.alice];

  it('lays each day out as its own block, by shift and person', async () => {
    await review([IDS.bob, null, IDS.bob, IDS.david, IDS.bob, IDS.david, IDS.alice]);
    const tuesday = screen.getByRole('region', { name: 'Tuesday 5 Jan' });
    expect(within(tuesday).getByRole('heading', { level: 2 })).toHaveTextContent('Tuesday 5 Jan:');
    expect(within(tuesday).getByRole('heading', { level: 3 })).toHaveTextContent('Morning:');
    expect(within(tuesday).getByText('Empty - 10:00 AM to 2:00 PM')).toHaveClass('muted');
    expect(within(tuesday).getByText('Teamaker')).toBeInTheDocument();
  });

  it('adds a person outside the shifts by editing a day as text', async () => {
    const { user, monday } = await review(full);
    await user.click(screen.getByRole('button', { name: 'Edit Monday 4 Jan as text' }));
    const text = screen.getByRole('textbox', { name: 'Monday 4 Jan as text' });
    expect(text).toHaveValue('Morning:\n    Bob Martinez - 10:00 AM to 2:00 PM (Teamaker)');
    await user.type(text, '{Enter}Extra:{Enter}    David - 3 PM to 6 PM');
    const preview = screen.getByRole('region', { name: 'Apply will' });
    expect(preview).toHaveTextContent('Add David to Extra, 3:00 PM to 6:00 PM (new slot, outside the shifts)');
    await press(user, 'Apply');
    const day = await screen.findByRole('region', { name: 'Monday 4 Jan' });
    expect(await within(day).findByText('David Kim - 3:00 PM to 6:00 PM')).toBeInTheDocument();
    expect(within(day).getByText('Outside template')).toBeInTheDocument();
    await waitFor(() => expect(monday()).toHaveLength(2));
    expect(monday()[1]).toMatchObject({ userId: IDS.david, shiftType: null, startTime: '15:00', endTime: '18:00' });
  });

  it("keeps a removed person's slot as an empty one", async () => {
    const { user, monday } = await review(full);
    await user.click(screen.getByRole('button', { name: 'Edit Monday 4 Jan as text' }));
    const text = screen.getByRole('textbox', { name: 'Monday 4 Jan as text' });
    await user.clear(text);
    await user.type(text, 'Morning:');
    expect(screen.getByRole('region', { name: 'Apply will' })).toHaveTextContent('Take Bob off Morning (the slot stays, empty)');
    await press(user, 'Apply');
    await waitFor(() => expect(monday()).toEqual([expect.objectContaining({ userId: null })]));
  });

  it("flags what it can't read, and warns about rule breaks without blocking", async () => {
    const { user, monday } = await review(full);
    await user.click(screen.getByRole('button', { name: 'Edit Monday 4 Jan as text' }));
    const text = screen.getByRole('textbox', { name: 'Monday 4 Jan as text' });
    await user.type(text, '{Enter}    Zed - 3 PM to 6 PM');
    expect(screen.getByRole('region', { name: 'Apply will' })).toHaveTextContent('Fix these first:Line 3: nobody on the team is called "Zed".');
    expect(screen.getByRole('button', { name: 'Apply' })).toBeDisabled();

    await user.clear(text);
    await user.type(text, 'Morning:{Enter}    Carol - 10 AM to 2 PM');
    const preview = screen.getByRole('region', { name: 'Apply will' });
    expect(preview).toHaveTextContent('Put Carol on Morning instead of Bob');
    expect(preview).toHaveTextContent("Warn: Carol isn't qualified as a Teamaker");
    await press(user, 'Apply');
    await waitFor(() => expect(monday()[0].userId).toBe(IDS.carol));
  });

  it('edits a single line', async () => {
    const { user, monday } = await review(full);
    const mondayCard = screen.getByRole('region', { name: 'Monday 4 Jan' });
    await user.click(within(mondayCard).getByRole('button', { name: 'Edit Bob Martinez - 10:00 AM to 2:00 PM' }));
    const line = within(mondayCard).getByRole('textbox', { name: 'Edit Bob Martinez - 10:00 AM to 2:00 PM' });
    await user.clear(line);
    await user.type(line, 'Bob Martinez - 9:00 AM to 2:00 PM (Teamaker)');
    await user.click(within(mondayCard).getByRole('button', { name: 'Save' }));
    const day = screen.getByRole('region', { name: 'Monday 4 Jan' });
    expect(await within(day).findByText('Bob Martinez - 9:00 AM to 2:00 PM')).toBeInTheDocument();
    expect(within(day).getByText('Outside template')).toBeInTheDocument(); // hours differ from Morning's
    await waitFor(() => expect(monday()[0].startTime).toBe('09:00'));
  });

  it('adds a person from the day, hides days, and switches weeks', async () => {
    const { user, schedule } = await review(full, ['2027-01-04', '2027-01-11']);
    await user.click(screen.getByRole('button', { name: 'Add a person or a shift to Tuesday 5 Jan' }));
    const text = screen.getByRole('textbox', { name: 'Tuesday 5 Jan as text' });
    expect(text).toHaveFocus();
    await user.type(text, 'Alice - 4 PM to 8 PM');
    await press(user, 'Apply');
    await waitFor(() => expect(schedule.weeks[0].days[1].assignments).toHaveLength(2));

    await user.click(screen.getByRole('button', { name: 'Hide Wednesday 6 Jan' }));
    const wednesday = screen.getByRole('region', { name: 'Wednesday 6 Jan' });
    expect(wednesday).toHaveTextContent('Wednesday 6 Jan: 1 person');
    await user.click(within(wednesday).getByRole('button', { name: 'Show Wednesday 6 Jan' }));

    await user.selectOptions(screen.getByRole('combobox', { name: 'Week' }), '11 Jan – 17 Jan');
    expect(await screen.findByRole('region', { name: 'Monday 11 Jan' })).toBeInTheDocument();
  });
});

describe('editing fast: undo, the keyboard, several slots, weeks (AD-34, AD-37, AD-38)', () => {
  const tiles = (day: string) => screen.findAllByRole('button', { name: new RegExp(`^${day} Morning Teamaker`) });

  it('shows issues in a popup over the Build tab, to go on to Review or keep editing', async () => {
    const { state, path } = draft();
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path });
    await user.click(await screen.findByRole('tab', { name: 'Review' }));
    const gate = await screen.findByRole('alertdialog', { name: 'Before you go on' });
    expect(gate).toHaveAttribute('aria-modal', 'true');
    expect(within(gate).getByRole('button', { name: 'Go to Review anyway' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Build' })).toHaveAttribute('aria-selected', 'true');
    await user.click(screen.getByRole('tab', { name: 'Review' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Go to Review anyway' }));
    expect(screen.getByRole('tab', { name: 'Review' })).toHaveAttribute('aria-selected', 'true');
  });

  it('undoes and redoes, with the buttons and with Ctrl+Z / Ctrl+Shift+Z', async () => {
    const { state, schedule, path } = draft();
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path });
    expect(await screen.findByRole('button', { name: 'Undo' })).toBeDisabled();
    await user.click((await tiles('Monday'))[0]);
    await user.click(within(await panel()).getByRole('button', { name: 'Assign Bob Martinez' }));
    expect(await slot('Monday Morning Teamaker: Bob Martinez')).toBeInTheDocument(); // at once, before saving
    await waitFor(() => expect(mondaySlot(schedule).userId).toBe(IDS.bob));
    expect(screen.getByRole('button', { name: 'Undo' })).toHaveAttribute('title', 'Undo: Assign Bob Martinez to Mon 4 Jan · Morning · Teamaker (Ctrl+Z)');

    await press(user, 'Undo');
    await waitFor(() => expect(mondaySlot(schedule).userId).toBeNull());
    await press(user, 'Redo');
    await waitFor(() => expect(mondaySlot(schedule).userId).toBe(IDS.bob));
    await user.keyboard('{Control>}z{/Control}');
    await waitFor(() => expect(mondaySlot(schedule).userId).toBeNull());
    await user.keyboard('{Control>}{Shift>}z{/Shift}{/Control}');
    await waitFor(() => expect(mondaySlot(schedule).userId).toBe(IDS.bob));
  });

  it("copies one slot's person onto another, keeping that slot's role", async () => {
    const { state, schedule, path } = draft({ people: [IDS.bob] });
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path });
    await user.click(await slot(/^Monday Morning Teamaker: Bob Martinez/));
    await user.keyboard('{Control>}c{/Control}');
    expect(await screen.findByText('Copied Bob Martinez')).toBeInTheDocument();
    await user.click((await tiles('Tuesday'))[0]);
    await user.keyboard('{Control>}v{/Control}');
    expect(await slot(/^Tuesday Morning Teamaker: Bob Martinez/)).toBeInTheDocument();
    await waitFor(() => expect(schedule.weeks[0].days[1].assignments[0]).toMatchObject({ userId: IDS.bob, workType: { name: 'Teamaker' } }));
  });

  it('picks several slots with Shift+arrows and Ctrl+click, and Backspace empties them', async () => {
    const { state, schedule, path } = draft({ people: [IDS.bob, IDS.david] });
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path });
    await press(user, 'Add a slot to Monday Morning');
    await user.click(await within(await panel()).findByRole('button', { name: 'Assign David Kim' })); // once the new slot is saved
    await user.click(await slot(/^Monday Morning Teamaker: Bob Martinez/));
    await user.keyboard('{Shift>}{ArrowDown}{/Shift}');
    const picked = await screen.findByRole('region', { name: 'Selected slots' });
    expect(picked).toHaveTextContent('Selected 2 slots on Monday 4 Jan');
    expect(screen.queryByRole('region', { name: 'Selected slot' })).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Issues' })).toBeInTheDocument(); // still shown

    await user.keyboard('{Shift>}{ArrowUp}{/Shift}'); // back the other way: one again
    expect(await panel()).toHaveTextContent('Assigned: Bob Martinez');

    await user.keyboard('{Control>}');
    await user.click(await slot(/^Tuesday Morning Teamaker: David Kim/));
    await user.keyboard('{/Control}');
    expect(await screen.findByRole('region', { name: 'Selected slots' })).toHaveTextContent('Selected 2 slots on Monday 4 Jan, Tuesday 5 Jan');
    await user.keyboard('{Backspace}');
    await waitFor(() => expect([schedule.weeks[0].days[0].assignments[0].userId, schedule.weeks[0].days[1].assignments[0].userId]).toEqual([null, null]));
    expect(schedule.weeks[0].days[0].assignments).toHaveLength(2); // the slots stay
    expect(schedule.weeks[0].days[0].assignments[1].userId).toBe(IDS.david); // not picked

    await user.keyboard('{Control>}');
    await user.click(await slot(/^Tuesday Morning Teamaker: empty/));
    await user.keyboard('{/Control}');
    expect(await panel()).toHaveTextContent('Mon 4 Jan · Morning · Teamaker'); // Ctrl+click dropped Tuesday
  });

  it('removes a week, but never the last one', async () => {
    const state = seedState();
    const schedule = addSchedule(state, IDS.teaShop, ['2027-01-04', '2027-01-11']);
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path: `/stores/${IDS.teaShop}/schedules/${schedule.id}` });
    await press(user, 'Remove week of 11 Jan – 17 Jan');
    const confirm = await screen.findByRole('alertdialog', { name: 'Remove this week?' });
    expect(confirm).toHaveTextContent('Its 7 slots go with it.');
    await user.click(within(confirm).getByRole('button', { name: 'Remove week' }));
    await waitFor(() => expect(schedule.weeks.map((w) => w.weekStartDate)).toEqual(['2027-01-04']));
    expect(await screen.findByText('Draft · 1 week · 7 unfilled')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Remove week of/ })).not.toBeInTheDocument();
  });
});
