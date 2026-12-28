/**
 * The admin's Availability periods page: creating, editing, opening and closing periods, seeing who
 * has answered, reminding the rest and filling in for someone.
 * Stories: AD-21 to AD-27, AD-49, AD-49a (USER_STORIES.md). Data: the seed (Alice admin; Bob, Carol,
 * David employees; Morning runs 10:00–14:00 every day).
 */
import { screen, waitFor, within } from '@testing-library/react';
import { startApp } from '@/test/flow';
import { IDS, seedState } from '@/test/backend/seed';
import { addPeriod, addSubmission } from '@/test/backend/scenarios';

const page = `/stores/${IDS.teaShop}/availability-periods`;
type User = ReturnType<typeof startApp>['user'];
const press = async (user: User, name: string) => user.click(await screen.findByRole('button', { name }));
const periodRow = async (range: string) => (await screen.findByRole('cell', { name: range })).closest('tr') as HTMLElement;
async function createPeriod(user: User, from: string, to: string, mode: 'Shifts per weekday' | 'Time ranges per date' = 'Shifts per weekday') {
  await user.type(await screen.findByLabelText('From'), from);
  await user.type(screen.getByLabelText('To'), to);
  await user.click(screen.getByRole('radio', { name: mode }));
  await press(user, 'Create period');
}

describe('creating periods (AD-21, AD-22, AD-49)', () => {
  it('opens a new period for everyone straight away', async () => {
    const { user, state } = startApp({ signedInAs: 'alice@example.com', path: page });
    expect(await screen.findByRole('heading', { name: 'Availability periods' })).toBeInTheDocument();
    expect(await screen.findByText('No periods yet.')).toBeInTheDocument();

    await createPeriod(user, '2027-01-04', '2027-01-31');
    const row = await periodRow('4 Jan – 31 Jan');
    expect(within(row).getByText('Open')).toBeInTheDocument();
    expect(within(row).getByText('Shifts per weekday')).toBeInTheDocument();
    await waitFor(() => expect(within(row).getByText('0 of 4')).toBeInTheDocument());
    // Everyone but Alice is asked for their availability.
    expect(state.notifications.map((n) => [n.recipientUserId, n.title]).sort()).toEqual(
      [IDS.bob, IDS.carol, IDS.david].map((u) => [u, 'Availability requested: 2027-01-04 to 2027-01-31']).sort());
  });

  it('refuses a period that overlaps another', async () => {
    const state = seedState();
    addPeriod(state, IDS.teaShop, '2027-01-04', '2027-01-31');
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path: page });
    await createPeriod(user, '2027-01-25', '2027-02-07', 'Time ranges per date');
    expect(await screen.findByRole('alert')).toHaveTextContent('Availability period overlaps an existing period for this store.');
  });
});

describe('changing a period (AD-23, AD-24, AD-25)', () => {
  it('edits and deletes a period nobody has answered yet', async () => {
    const state = seedState();
    addPeriod(state, IDS.teaShop, '2027-01-04', '2027-01-31');
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path: page });
    await press(user, 'Edit 4 Jan – 31 Jan');
    const to = screen.getAllByLabelText('To')[1];
    await user.clear(to);
    await user.type(to, '2027-01-17');
    await user.click(screen.getAllByRole('radio', { name: 'Time ranges per date' })[1]);
    await press(user, 'Save');
    expect(within(await periodRow('4 Jan – 17 Jan')).getByText('Time ranges per date')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('heading', { name: /^Edit / })).not.toBeInTheDocument()); // saving closes it

    await press(user, 'Edit 4 Jan – 17 Jan');
    expect(await screen.findByRole('heading', { name: 'Edit 4 Jan – 17 Jan' })).toBeInTheDocument();
    await press(user, 'Cancel');
    await waitFor(() => expect(screen.queryByRole('heading', { name: /^Edit / })).not.toBeInTheDocument()); // and so does Cancel

    await press(user, 'Delete 4 Jan – 17 Jan');
    expect(await screen.findByText('No periods yet.')).toBeInTheDocument();
  });

  it("locks dates once someone has answered, and closes and reopens (reopening asks everyone again)", async () => {
    const state = seedState();
    const p = addPeriod(state, IDS.teaShop, '2027-01-04', '2027-01-31');
    addSubmission(state, p.id, IDS.bob, { preferredMinShifts: 3, preferredMaxShifts: 3 });
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path: page });
    const row = await periodRow('4 Jan – 31 Jan');
    await waitFor(() => expect(within(row).getByText('1 of 4')).toBeInTheDocument());
    expect(within(row).queryByRole('button', { name: /^Edit/ })).not.toBeInTheDocument();
    expect(within(row).queryByRole('button', { name: /^Delete/ })).not.toBeInTheDocument();

    await press(user, 'Close 4 Jan – 31 Jan');
    await waitFor(() => expect(within(row).getByText('Closed')).toBeInTheDocument());
    expect(state.submissions).toHaveLength(1); // closing keeps answers
    await press(user, 'Reopen 4 Jan – 31 Jan');
    await waitFor(() => expect(within(row).getByText('Open')).toBeInTheDocument());
    expect(state.notifications.filter((n) => n.type === 'AVAILABILITY_REQUESTED')).toHaveLength(3);
  });
});

describe('who has answered (AD-26, AD-27, AD-49a)', () => {
  function bobAnswered() {
    const state = seedState();
    const p = addPeriod(state, IDS.teaShop, '2027-01-04', '2027-01-31');
    addSubmission(state, p.id, IDS.bob, { preferredMinShifts: 2, preferredMaxShifts: 4, preferredShifts: [{ dayOfWeek: 'MONDAY', shiftTypeId: IDS.morning }, { dayOfWeek: 'FRIDAY', shiftTypeId: IDS.morning }] });
    return { state, p };
  }

  it("lists answers with what each person asked for, and who hasn't answered", async () => {
    startApp({ state: bobAnswered().state, signedInAs: 'alice@example.com', path: page });
    const submitted = await screen.findByRole('region', { name: 'Submitted' });
    expect(await within(submitted).findByText('Bob Martinez')).toBeInTheDocument();
    expect(within(submitted).getByText(/wants 2–4 shifts a week · 2 shifts picked/)).toBeInTheDocument();
    const notYet = screen.getByRole('region', { name: 'Not yet' });
    expect(within(notYet).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      expect.stringMatching(/^Alice Chen/), expect.stringMatching(/^Carol Patel/), expect.stringMatching(/^David Kim/)]);
  });

  it("reminds only the people who haven't answered, never the admin sending it", async () => {
    const { state } = bobAnswered();
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path: page });
    await press(user, 'Send a reminder to 2 people');
    expect(await screen.findByText('Reminder sent to 2 people.')).toBeInTheDocument();
    expect(state.notifications.filter((n) => n.type === 'AVAILABILITY_REMINDER').map((n) => n.recipientUserId).sort()).toEqual([IDS.carol, IDS.david].sort());
  });

  it("fills in for someone who hasn't answered", async () => {
    const { state, p } = bobAnswered();
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path: page });
    await user.click(await screen.findByRole('link', { name: 'Fill in for David Kim' }));
    expect(await screen.findByText("You're filling this in for David Kim.")).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Morning on Tuesday, 10:00 to 14:00' }));
    await press(user, 'Save availability');
    await screen.findByText('Availability saved.');
    expect(state.submissions.find((s) => s.availabilityPeriodId === p.id && s.userId === IDS.david)?.preferredShifts).toEqual([{ dayOfWeek: 'TUESDAY', shiftTypeId: IDS.morning }]);

    await user.click(screen.getByRole('link', { name: 'Back to availability periods' }));
    expect(await within(await screen.findByRole('region', { name: 'Submitted' })).findByText('David Kim')).toBeInTheDocument();
  });

  it("shows another period's answers when its row is clicked, bringing them into sight", async () => {
    const state = seedState();
    addPeriod(state, IDS.teaShop, '2027-02-01', '2027-02-28');
    const old = addPeriod(state, IDS.teaShop, '2026-12-01', '2026-12-31', 'SHIFT', false);
    addSubmission(state, old.id, IDS.bob, { preferredMinShifts: 2, unavailableDates: ['2026-12-24', '2026-12-25'] });
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this); };
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path: page });
    expect(await screen.findByRole('heading', { name: '1 Feb – 28 Feb · who has answered' })).toBeInTheDocument(); // the open one by default

    expect(within(await periodRow('1 Dec – 31 Dec')).queryByRole('button', { name: /^View/ })).not.toBeInTheDocument(); // the row does it
    await user.click(within(await periodRow('1 Dec – 31 Dec')).getByText('Shifts per weekday'));
    const answers = await screen.findByRole('region', { name: '1 Dec – 31 Dec · who has answered' });
    expect(answers).toHaveFocus();
    expect(scrolled).toContain(answers);
    expect(within(answers).getByText(/wants at least 2 shifts a week · nothing picked · 2 days off/)).toBeInTheDocument();
    expect(await periodRow('1 Dec – 31 Dec')).toHaveAttribute('aria-selected', 'true');
  });

  it("lays out everyone's shift picks side by side, under who has answered", async () => {
    const state = seedState();
    const p = addPeriod(state, IDS.teaShop, '2027-01-04', '2027-01-17');
    addSubmission(state, p.id, IDS.bob, { preferredMinShifts: 2, preferredMaxShifts: 3, unavailableDates: ['2027-01-08', '2027-01-05'], preferredShifts: [{ dayOfWeek: 'MONDAY', shiftTypeId: IDS.morning }] });
    addSubmission(state, p.id, IDS.carol, {});
    startApp({ state, signedInAs: 'alice@example.com', path: page });
    const table = await screen.findByRole('region', { name: "4 Jan – 17 Jan · everyone's availability" });
    await within(table).findByRole('row', { name: 'Bob Martinez' });
    expect(screen.getByRole('region', { name: '4 Jan – 17 Jan · who has answered' }).nextElementSibling).toBe(table); // right under it
    expect(within(table).getByLabelText('Availability table, scrolls sideways')).toBeInTheDocument();

    const bob = within(within(table).getByRole('row', { name: 'Bob Martinez' }));
    const monday = within(bob.getByRole('group', { name: 'Monday' }));
    expect(monday.getByText('Morning')).toHaveClass('mini-tile', 'on'); // picked, labelled with the shift's name
    expect(within(bob.getByRole('group', { name: 'Tuesday' })).getByText('Morning')).not.toHaveClass('on');
    expect(bob.getByText('2–3 shifts a week')).toBeInTheDocument();
    expect(bob.getByText('Tue 5 Jan, Fri 8 Jan')).toBeInTheDocument(); // the days they can't work, in order
    // Every shift type shows, even for someone not qualified to work it.
    const carol = within(within(table).getByRole('row', { name: 'Carol Patel' }));
    expect(within(carol.getByRole('group', { name: 'Monday' })).getByText('Morning')).not.toHaveClass('on');
    expect(carol.getByText('No preference')).toBeInTheDocument();
    expect(carol.getByText('None')).toBeInTheDocument();
    expect(within(within(table).getByRole('row', { name: 'David Kim' })).getByText('No answer yet')).toBeInTheDocument();
  });

  it('shows time-range answers as hours', async () => {
    const state = seedState();
    const p = addPeriod(state, IDS.teaShop, '2027-01-04', '2027-01-17', 'TIME');
    addSubmission(state, p.id, IDS.bob, { preferredMaxShifts: 2, days: [{ date: '2027-01-05', ranges: [{ startTime: '17:00', endTime: '21:00' }] }, { date: '2027-01-04', ranges: [{ startTime: '09:00', endTime: '13:00' }, { startTime: '15:00', endTime: '18:00' }] }] });
    startApp({ state, signedInAs: 'alice@example.com', path: page });
    const table = await screen.findByRole('region', { name: "4 Jan – 17 Jan · everyone's availability" });
    const bob = within(await within(table).findByRole('row', { name: 'Bob Martinez' }));
    expect(bob.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Mon 4 Jan: 09:00–13:00, 15:00–18:00', 'Tue 5 Jan: 17:00–21:00']);
    expect(bob.getByText('at most 2 shifts a week')).toBeInTheDocument();
    expect(within(table).queryByRole('group', { name: 'Monday' })).not.toBeInTheDocument();
  });

  it("isn't open to employees", async () => {
    startApp({ signedInAs: 'bob@example.com', path: page });
    expect(await screen.findByText('Only store admins can open this page.')).toBeInTheDocument();
  });
});
