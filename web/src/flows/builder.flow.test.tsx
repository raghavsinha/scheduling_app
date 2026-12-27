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
const panel = () => screen.findByRole('complementary', { name: 'Selected slot' });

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
    expect(within(can).getAllByRole('listitem').map((li) => li.textContent?.replace('Assign', '').trim())).toEqual(['Alice Chen', 'Bob Martinez', 'David Kim']);
    expect(within(side).getByRole('region', { name: "Can't take it" })).toHaveTextContent('Carol Patel · Not qualified for this role');

    await user.click(within(can).getByRole('button', { name: 'Assign Bob Martinez' }));
    expect(await slot('Monday Morning Teamaker: Bob Martinez')).toBeInTheDocument();
    expect(mondaySlot(schedule).userId).toBe(IDS.bob);
    expect(await within(side).findByText('Bob Martinez')).toBeInTheDocument();
    expect(screen.getByText(/^Saved \d/)).toBeInTheDocument();
    expect(await screen.findByText('Draft · 1 week · 6 unfilled')).toBeInTheDocument();
  });

  it('stars the best fits from availability', async () => {
    const { state, path } = draft();
    const period = addPeriod(state, IDS.teaShop, '2027-01-04', '2027-01-10');
    addSubmission(state, period.id, IDS.david, { preferredNumShifts: 3, preferredShifts: [{ dayOfWeek: 'MONDAY', shiftTypeId: IDS.morning }] });
    addSubmission(state, period.id, IDS.bob, { unavailableDates: ['2027-01-04'] });
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path });
    await user.click(await slot(/^Monday Morning Teamaker: empty/));
    const can = await within(await panel()).findByRole('region', { name: 'Can take it' });
    const items = within(can).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('★★ David Kim'); // picked Monday Morning, under the 3 shifts asked for
    expect(within(can).getByText(/Bob Martinez/).closest('li')).toHaveTextContent("Said they can't work then");
  });

  it('lets the admin break a rule on purpose, and flags it', async () => {
    const { state, schedule, path } = draft();
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path });
    await user.click(await slot(/^Monday Morning Teamaker: empty/));
    await user.click(await within(await panel()).findByRole('button', { name: 'Assign Carol Patel anyway' }));
    expect(await slot('Monday Morning Teamaker: Carol Patel (has issues)')).toBeInTheDocument();
    expect(mondaySlot(schedule).userId).toBe(IDS.carol);
    expect(await within(await panel()).findByRole('list', { name: 'Issues with this slot' })).toHaveTextContent("Carol Patel isn't qualified as a Teamaker.");
  });
});

describe('changing slots (AD-37, AD-38)', () => {
  it('adds a slot, changes its hours and deletes it', async () => {
    const { state, schedule, path } = draft();
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path });
    await press(user, 'Add a slot to Tuesday Morning');
    const side = await panel();
    expect(schedule.weeks[0].days[1].assignments).toHaveLength(2);
    const start = within(side).getByLabelText('Start');
    await user.clear(start);
    await user.type(start, '09:00');
    await user.click(within(side).getByRole('button', { name: 'Save hours' }));
    await waitFor(() => expect(schedule.weeks[0].days[1].assignments[1].startTime).toBe('09:00'));
    await user.click(within(side).getByRole('button', { name: 'Delete slot' }));
    await waitFor(() => expect(schedule.weeks[0].days[1].assignments).toHaveLength(1));
    expect(screen.queryByRole('complementary', { name: 'Selected slot' })).not.toBeInTheDocument();
  });

  it('adds a week from the default template', async () => {
    const { state, schedule, path } = draft();
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path });
    await press(user, '+ Add a week');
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
    expect(monday).toHaveTextContent('Monday 4 Jan:Morning:Bob Martinez - 10:00 AM to 2:00 PM (Teamaker)');
    expect(screen.getByRole('region', { name: 'Sunday 10 Jan' })).toHaveTextContent('Empty slot - 10:00 AM to 2:00 PM (Teamaker)');
  });

  it('goes straight to Review when there are no issues', async () => {
    const { state, path } = draft({ people: [IDS.bob, IDS.david, IDS.bob, IDS.david, IDS.bob, IDS.david, IDS.alice] });
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path });
    await user.click(await screen.findByRole('tab', { name: 'Review' }));
    expect(await screen.findByRole('region', { name: 'Sunday 10 Jan' })).toHaveTextContent('Alice Chen - 10:00 AM to 2:00 PM');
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
    expect(await screen.findByText('Revision 1 published. Employees now see it.')).toBeInTheDocument();
    expect(schedule).toMatchObject({ status: 'PUBLISHED', revision: { number: 1, note: 'First cut.' }, draftNote: null });
    expect(await screen.findByText('First cut.')).toBeInTheDocument();
    expect(screen.getByLabelText('Notes for revision 2')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Publish revision 2' })).toBeInTheDocument();
  });

  it('says which revision is live while edits wait to be published', async () => {
    const { state, path } = draft({ status: 'PUBLISHED', revision: 2, people: [IDS.bob, IDS.david, IDS.bob, IDS.david, IDS.bob, IDS.david, IDS.alice] });
    state.schedules[0].hasUnpublishedChanges = true;
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path });
    expect(await screen.findByText(/Revision 2 is live. Employees keep seeing it until you publish revision 3./)).toBeInTheDocument();
    await press(user, 'Publish revision 3');
    expect(await screen.findByText('Revision 3 published. Employees now see it.')).toBeInTheDocument(); // no issues: no stop
  });
});

it('is read-only once archived', async () => {
  const { state, path } = draft({ status: 'ARCHIVED' });
  startApp({ state, signedInAs: 'alice@example.com', path });
  expect(await screen.findByText(/Archived schedules are read-only/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /^Publish/ })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /^Add a slot/ })).not.toBeInTheDocument();
});
