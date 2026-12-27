/**
 * The Schedules list: starting a schedule from a template, a copied week or empty days, the list's
 * details, deleting drafts and archiving old schedules.
 * Stories: AD-28–AD-33, AD-30a, AD-30b (USER_STORIES.md). Data: the seed (Alice admin; Bob and David
 * qualified Teamakers, Carol not; Morning 10:00–14:00 daily), plus the templates and schedules each
 * flow adds. New schedules use 2030 dates and old ones 2026, so "today" never changes the outcome.
 */
import { screen, waitFor, within } from '@testing-library/react';
import { startApp } from '@/test/flow';
import { IDS, seedState } from '@/test/backend/seed';
import { addPeriod, addSchedule, addSubmission, addTemplate } from '@/test/backend/scenarios';

const page = `/stores/${IDS.teaShop}/schedules`;
type User = ReturnType<typeof startApp>['user'];
const press = async (user: User, name: string) => user.click(await screen.findByRole('button', { name }));
const row = async (range: string) => (await screen.findByRole('cell', { name: range })).closest('tr') as HTMLElement;
async function setMonday(user: User, date: string) {
  const input = await screen.findByLabelText('First Monday');
  await user.clear(input);
  await user.type(input, date);
}

describe('starting a schedule (AD-28, AD-29, AD-30a)', () => {
  it("is an admin's home, and starts a draft from the default template", async () => {
    const state = seedState();
    addTemplate(state, IDS.teaShop, 'Standard week', 2);
    addTemplate(state, IDS.teaShop, 'Quiet week', 1);
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path: `/stores/${IDS.teaShop}` });
    expect(await screen.findByRole('heading', { name: 'Schedules' })).toBeInTheDocument();
    expect(await screen.findByText('No schedules yet. Start one with New schedule.')).toBeInTheDocument();

    await press(user, 'New schedule');
    await setMonday(user, '2030-01-07');
    await user.selectOptions(screen.getByLabelText('Weeks'), '2');
    expect(screen.getByLabelText('Template')).toHaveDisplayValue('Standard week (default)');
    await press(user, 'Create draft');

    // Lands on the new draft: two weeks of two empty Morning slots a day.
    expect(await screen.findByRole('heading', { name: '7 Jan – 20 Jan' })).toBeInTheDocument();
    expect(screen.getByText('Draft · 2 weeks · 28 unfilled')).toBeInTheDocument();
    expect(state.schedules[0].weeks.map((w) => w.weekStartDate)).toEqual(['2030-01-07', '2030-01-14']);
    await user.click(screen.getByRole('link', { name: '← Schedules' }));
    expect(within(await row('7 Jan – 20 Jan')).getByText('Draft')).toBeInTheDocument();
  });

  it('only accepts a Monday, and suggests the one after the newest schedule', async () => {
    const state = seedState();
    addSchedule(state, IDS.teaShop, ['2030-01-07', '2030-01-14']);
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path: page });
    await press(user, 'New schedule');
    expect(await screen.findByLabelText('First Monday')).toHaveValue('2030-01-21');
    await setMonday(user, '2030-01-22');
    expect(screen.getByText('Pick a Monday.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create draft' })).toBeDisabled();
  });

  it('copies a week with its people, leaving out anyone no longer qualified', async () => {
    const state = seedState();
    // Last published: Bob on Monday, Carol on Tuesday (Carol isn't a Teamaker, so she can't come across).
    addSchedule(state, IDS.teaShop, ['2029-12-24', '2029-12-31'], { status: 'PUBLISHED', people: [IDS.bob, IDS.carol] });
    const { user, state: after } = startApp({ state, signedInAs: 'alice@example.com', path: page });
    await press(user, 'New schedule');
    await setMonday(user, '2030-01-07');
    await user.selectOptions(screen.getByLabelText('Weeks'), '1');
    await user.click(screen.getByRole('radio', { name: /Copy an existing week/ }));
    expect(screen.getByLabelText('Schedule')).toHaveDisplayValue('24 Dec 2029 – 6 Jan 2030 · last published');
    expect(screen.getByLabelText('Week')).toHaveDisplayValue('31 Dec 2029 – 6 Jan 2030');
    await press(user, 'Create draft');
    await screen.findByText('Draft · 1 week · 6 unfilled');
    const days = after.schedules.find((s) => s.status === 'DRAFT')!.weeks[0].days;
    expect(days.map((d) => d.assignments[0].userId)).toEqual([IDS.bob, null, null, null, null, null, null]);
  });

  it('starts from empty days', async () => {
    const state = seedState();
    addTemplate(state, IDS.teaShop, 'Standard week');
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path: page });
    await press(user, 'New schedule');
    await setMonday(user, '2030-01-07');
    await user.click(screen.getByRole('radio', { name: /Empty days/ }));
    await press(user, 'Create draft');
    expect(await screen.findByText('Draft · 4 weeks · 0 unfilled')).toBeInTheDocument();
    expect(state.schedules[0].weeks.flatMap((w) => w.days)).toHaveLength(28);
  });
});

describe('the list (AD-31, AD-32, AD-33, AD-30b)', () => {
  function threeSchedules() {
    const state = seedState();
    const draft = addSchedule(state, IDS.teaShop, ['2030-01-07'], { people: [IDS.bob] });
    addSchedule(state, IDS.teaShop, ['2029-12-31'], { status: 'PUBLISHED', revision: 2, publishedAt: '2029-12-20T09:00:00.000Z', people: [IDS.bob, IDS.david, IDS.bob, IDS.david, IDS.bob, IDS.david, IDS.bob] });
    addSchedule(state, IDS.teaShop, ['2026-08-03'], { status: 'PUBLISHED', people: Array(7).fill(IDS.david) });
    return { state, draft };
  }

  it('shows each schedule with what needs doing, newest first', async () => {
    const state = threeSchedules().state;
    const p = addPeriod(state, IDS.teaShop, '2030-01-07', '2030-02-03');
    addSubmission(state, p.id, IDS.bob, {});
    startApp({ state, signedInAs: 'alice@example.com', path: page });
    const rows = (await screen.findAllByRole('row')).slice(1);
    expect(rows.map((r) => (r as HTMLTableRowElement).cells[0].textContent)).toEqual(['7 Jan – 13 Jan', '31 Dec 2029 – 6 Jan 2030', '3 Aug – 9 Aug']);
    expect(rows[0]).toHaveTextContent('1 week · 6 unfilled');
    expect(rows[1]).toHaveTextContent('Revision 2 live · published 20 Dec by Alice Chen');
    expect((await screen.findByText('Unfilled slots in drafts')).nextSibling).toHaveTextContent('6');
    expect((await screen.findByText('Availability answers in')).nextSibling).toHaveTextContent('1 of 4');
  });

  it('deletes a draft after confirming; published schedules have no Delete', async () => {
    const { state } = threeSchedules();
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path: page });
    expect(within(await row('31 Dec 2029 – 6 Jan 2030')).queryByRole('button', { name: /^Delete/ })).not.toBeInTheDocument();
    await press(user, 'Delete 7 Jan – 13 Jan');
    await user.click(within(await row('7 Jan – 13 Jan')).getByRole('button', { name: 'Keep' }));
    await press(user, 'Delete 7 Jan – 13 Jan');
    await press(user, 'Yes, delete');
    await waitFor(() => expect(screen.queryByRole('cell', { name: '7 Jan – 13 Jan' })).not.toBeInTheDocument());
    expect(state.schedules).toHaveLength(2);
  });

  it('archives a schedule that has ended, and brings it back', async () => {
    const { state } = threeSchedules();
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path: page });
    // Only the one that has already ended can be archived.
    expect(within(await row('31 Dec 2029 – 6 Jan 2030')).queryByRole('button', { name: /^Archive/ })).not.toBeInTheDocument();
    await press(user, 'Archive 3 Aug – 9 Aug');
    await waitFor(() => expect(screen.queryByRole('cell', { name: '3 Aug – 9 Aug' })).not.toBeInTheDocument());

    await user.click(screen.getByRole('checkbox', { name: 'Show archived' }));
    await press(user, 'Unarchive 3 Aug – 9 Aug');
    await user.click(screen.getByRole('checkbox', { name: 'Show archived' }));
    expect(within(await row('3 Aug – 9 Aug')).getByText('Published')).toBeInTheDocument();
  });

  it('copes with a schedule whose weeks were all removed', async () => {
    const { state } = threeSchedules();
    addSchedule(state, IDS.teaShop, [], { status: 'PUBLISHED' });
    startApp({ state, signedInAs: 'alice@example.com', path: page });
    expect(within(await row('No weeks')).getByRole('button', { name: 'Archive No weeks' })).toBeInTheDocument();
  });

  it("isn't open to employees", async () => {
    startApp({ signedInAs: 'bob@example.com', path: page });
    expect(await screen.findByText('Only store admins can open this page.')).toBeInTheDocument();
  });
});
