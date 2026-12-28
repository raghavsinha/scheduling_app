/**
 * Sending your own availability: shifts per weekday or time ranges per date, how many shifts you'd
 * like, changing and withdrawing it, and closed periods.
 * Stories: EM-01 to EM-07 (USER_STORIES.md). Data: the seed (Bob is an employee; Morning runs
 * 10:00–14:00 every day), plus the periods each flow adds.
 */
import { screen, waitFor, within } from '@testing-library/react';
import { startApp } from '@/test/flow';
import { IDS, seedState } from '@/test/backend/seed';
import { addPeriod, addSubmission } from '@/test/backend/scenarios';

const page = `/stores/${IDS.teaShop}/availability`;
type User = ReturnType<typeof startApp>['user'];
const press = async (user: User, name: string) => user.click(await screen.findByRole('button', { name }));
const morning = (day: string) => screen.findByRole('button', { name: `Morning on ${day}, 10:00 to 14:00` });
const mine = (state: ReturnType<typeof seedState>) => state.submissions.find((s) => s.userId === IDS.bob);

describe('seeing periods (EM-01)', () => {
  it('says when nothing is open', async () => {
    startApp({ signedInAs: 'bob@example.com', path: page });
    expect(await screen.findByText(/No availability period is open right now/)).toBeInTheDocument();
  });

  it('shows a closed period read-only, with what was sent', async () => {
    const state = seedState();
    const p = addPeriod(state, IDS.teaShop, '2026-12-01', '2026-12-31', 'SHIFT', false);
    addSubmission(state, p.id, IDS.bob, { preferredMinShifts: 2, preferredMaxShifts: 2, preferredShifts: [{ dayOfWeek: 'MONDAY', shiftTypeId: IDS.morning }] });
    startApp({ state, signedInAs: 'bob@example.com', path: page });
    expect(await screen.findByText(/This period is closed. Here's what was sent./)).toBeInTheDocument();
    expect(await morning('Monday')).toHaveAttribute('aria-pressed', 'true');
    expect(await morning('Monday')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Save availability' })).not.toBeInTheDocument();
  });
});

describe('shift mode (EM-03, EM-04, EM-05, EM-06)', () => {
  it('picks shifts by weekday and how many a week, and keeps them', async () => {
    const state = seedState();
    addPeriod(state, IDS.teaShop, '2027-01-04', '2027-01-31');
    const { user } = startApp({ state, signedInAs: 'bob@example.com', path: page });
    expect(await screen.findByText('4 Jan – 31 Jan · open until an admin closes it')).toBeInTheDocument();
    await user.click(await morning('Monday'));
    await user.click(await morning('Wednesday'));
    const range = () => screen.getByRole('status', { name: "Shifts I'd like per week" });
    expect(range()).toHaveTextContent('No preference');
    for (let i = 0; i < 2; i++) await press(user, 'At least: more');
    expect(range()).toHaveTextContent('At least 2 shifts a week');
    await press(user, 'At most: more'); // starts at the fewest
    expect(range()).toHaveTextContent('2 shifts a week');
    for (let i = 0; i < 2; i++) await press(user, 'At most: more');
    expect(range()).toHaveTextContent('2–4 shifts a week');
    await press(user, 'Save availability');
    expect(await screen.findByText('Availability saved.')).toBeInTheDocument();
    expect(mine(state)).toMatchObject({ preferredMinShifts: 2, preferredMaxShifts: 4, preferredShifts: [{ dayOfWeek: 'MONDAY', shiftTypeId: IDS.morning }, { dayOfWeek: 'WEDNESDAY', shiftTypeId: IDS.morning }] });

    // Changing it replaces the whole answer.
    await user.click(await morning('Monday'));
    await press(user, 'No preference');
    await press(user, 'Save availability');
    await waitFor(() => expect(mine(state)).toMatchObject({ preferredMinShifts: null, preferredMaxShifts: null, preferredShifts: [{ dayOfWeek: 'WEDNESDAY', shiftTypeId: IDS.morning }] }));
  });

  it('keeps the range the right way round, and leaves either end open', async () => {
    const state = seedState();
    const p = addPeriod(state, IDS.teaShop, '2027-01-04', '2027-01-31');
    addSubmission(state, p.id, IDS.bob, { preferredMinShifts: 2, preferredMaxShifts: 3 });
    const { user } = startApp({ state, signedInAs: 'bob@example.com', path: page });
    const range = async () => screen.findByRole('status', { name: "Shifts I'd like per week" });
    expect(await range()).toHaveTextContent('2–3 shifts a week'); // the saved answer
    for (let i = 0; i < 2; i++) await press(user, 'At least: more'); // past the most: it comes along
    expect(await range()).toHaveTextContent('4 shifts a week');
    await press(user, 'At most: fewer'); // under the fewest: that comes along too
    expect(await range()).toHaveTextContent('3 shifts a week');
    await press(user, 'Clear at least');
    expect(await range()).toHaveTextContent('At most 3 shifts a week');
    await press(user, 'Save availability');
    await waitFor(() => expect(mine(state)).toMatchObject({ preferredMinShifts: null, preferredMaxShifts: 3 }));
  });

  it("only offers shifts on the days they run", async () => {
    const state = seedState();
    state.shiftTypes[0].dayTimes = state.shiftTypes[0].dayTimes.filter((d) => d.dayOfWeek !== 'SUNDAY');
    addPeriod(state, IDS.teaShop, '2027-01-04', '2027-01-31');
    startApp({ state, signedInAs: 'bob@example.com', path: page });
    expect(within(await screen.findByRole('group', { name: 'Sunday' })).getByText('No shifts')).toBeInTheDocument();
  });
});

describe('time mode (EM-02, EM-07)', () => {
  it('adds times per date, refuses overlapping ones, and withdraws the answer', async () => {
    const state = seedState();
    addPeriod(state, IDS.teaShop, '2027-01-04', '2027-01-10', 'TIME');
    const { user } = startApp({ state, signedInAs: 'bob@example.com', path: page });
    const monday = await screen.findByRole('group', { name: 'Mon 4 Jan' });
    await user.click(within(monday).getByRole('button', { name: 'Add a time on Mon 4 Jan' }));
    await user.type(within(monday).getByLabelText('Mon 4 Jan from'), '09:00');
    await user.type(within(monday).getByLabelText('Mon 4 Jan to'), '15:00');
    await user.click(within(monday).getByRole('button', { name: 'Add a time on Mon 4 Jan' }));
    await user.type(within(monday).getAllByLabelText('Mon 4 Jan from')[1], '14:00');
    await user.type(within(monday).getAllByLabelText('Mon 4 Jan to')[1], '18:00');
    await press(user, 'Save availability');
    expect(await screen.findByRole('alert')).toHaveTextContent('Availability ranges cannot overlap on the same date.');

    await user.click(within(monday).getAllByRole('button', { name: 'Remove a time on Mon 4 Jan' })[1]);
    const friday = screen.getByRole('group', { name: 'Fri 8 Jan' });
    await user.click(within(friday).getByRole('button', { name: 'Add a time on Fri 8 Jan' }));
    await user.type(within(friday).getByLabelText('Fri 8 Jan from'), '17:00');
    await user.type(within(friday).getByLabelText('Fri 8 Jan to'), '22:00');
    await press(user, 'Save availability');
    await screen.findByText('Availability saved.');
    expect(mine(state)?.days).toEqual([
      { date: '2027-01-04', ranges: [{ startTime: '09:00', endTime: '15:00' }] },
      { date: '2027-01-08', ranges: [{ startTime: '17:00', endTime: '22:00' }] },
    ]);

    await press(user, 'Withdraw');
    expect(await screen.findByText('Availability withdrawn.')).toBeInTheDocument();
    expect(mine(state)).toBeUndefined();
  });
});

describe('privacy (EM-05)', () => {
  it("ignores an attempt to open someone else's availability", async () => {
    const state = seedState();
    const p = addPeriod(state, IDS.teaShop, '2027-01-04', '2027-01-31');
    addSubmission(state, p.id, IDS.carol, { preferredShifts: [{ dayOfWeek: 'MONDAY', shiftTypeId: IDS.morning }] });
    const { user } = startApp({ state, signedInAs: 'bob@example.com', path: `${page}?for=${IDS.carol}` });
    expect(await morning('Monday')).toHaveAttribute('aria-pressed', 'false'); // Bob sees his own (empty) answer
    expect(screen.queryByText(/filling this in for/)).not.toBeInTheDocument();
    await user.click(await morning('Friday'));
    await press(user, 'Save availability');
    await waitFor(() => expect(mine(state)?.preferredShifts).toEqual([{ dayOfWeek: 'FRIDAY', shiftTypeId: IDS.morning }]));
    expect(state.submissions.find((s) => s.userId === IDS.carol)?.preferredShifts).toEqual([{ dayOfWeek: 'MONDAY', shiftTypeId: IDS.morning }]);
  });
});

describe("days I can't work (EM-02a)", () => {
  it('marks days off on month calendars, greying out days outside the period', async () => {
    const state = seedState();
    addPeriod(state, IDS.teaShop, '2027-01-25', '2027-02-07');
    const { user } = startApp({ state, signedInAs: 'bob@example.com', path: page });
    const january = await screen.findByRole('table', { name: 'January 2027' });
    expect(screen.getByRole('table', { name: 'February 2027' })).toBeInTheDocument();
    expect(within(january).getByRole('button', { name: "Can't work Sun 24 Jan" })).toBeDisabled(); // before the period
    expect(within(january).getByRole('button', { name: "Can't work Mon 25 Jan" })).toBeEnabled();

    await user.click(within(january).getByRole('button', { name: "Can't work Fri 29 Jan" }));
    await user.click(screen.getByRole('button', { name: "Can't work Tue 2 Feb" }));
    await user.click(screen.getByRole('button', { name: "Can't work Wed 3 Feb" }));
    await user.click(screen.getByRole('button', { name: "Can't work Wed 3 Feb" })); // changed my mind
    expect(screen.getByRole('button', { name: "Can't work Fri 29 Jan" })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/2 days marked/)).toBeInTheDocument();
    await press(user, 'Save availability');
    await screen.findByText('Availability saved.');
    expect(mine(state)?.unavailableDates).toEqual(['2027-01-29', '2027-02-02']);
  });

  it('pages through the months of a long period', async () => {
    const state = seedState();
    addPeriod(state, IDS.teaShop, '2027-01-01', '2027-12-31');
    const { user } = startApp({ state, signedInAs: 'bob@example.com', path: page });
    expect(await screen.findByText('January 2027 – March 2027 · 12 months')).toBeInTheDocument();
    expect(screen.getAllByRole('table')).toHaveLength(3);
    expect(screen.getByRole('button', { name: '← Earlier months' })).toBeDisabled();
    for (let i = 0; i < 3; i++) await press(user, 'Later months →');
    expect(screen.getByRole('table', { name: 'December 2027' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Later months →' })).toBeDisabled();
  });

  it("clears a date's times when it's marked as a day off", async () => {
    const state = seedState();
    addPeriod(state, IDS.teaShop, '2027-01-04', '2027-01-10', 'TIME');
    const { user } = startApp({ state, signedInAs: 'bob@example.com', path: page });
    const monday = await screen.findByRole('group', { name: 'Mon 4 Jan' });
    await user.click(within(monday).getByRole('button', { name: 'Add a time on Mon 4 Jan' }));
    await user.type(within(monday).getByLabelText('Mon 4 Jan from'), '09:00');
    await user.type(within(monday).getByLabelText('Mon 4 Jan to'), '15:00');
    await user.click(screen.getByRole('button', { name: "Can't work Mon 4 Jan" }));
    expect(within(monday).getByText('Day off')).toBeInTheDocument();
    expect(within(monday).queryByRole('button', { name: 'Add a time on Mon 4 Jan' })).not.toBeInTheDocument();
    await press(user, 'Save availability');
    await screen.findByText('Availability saved.');
    expect(mine(state)).toMatchObject({ days: [], unavailableDates: ['2027-01-04'] });
  });
});

describe('only shifts I can work, earliest first (AD-13a)', () => {
  function withOpening() {
    const state = seedState();
    const cashier = 'ca5e0000-0000-4000-8000-000000000001';
    state.workTypes.push({ id: cashier, storeId: IDS.teaShop, name: 'Cashier', description: null, displayOrder: 1, archived: false });
    state.qualifications.push({ storeId: IDS.teaShop, userId: IDS.carol, workTypeId: cashier });
    // Opening runs before Morning and takes Teamakers or Cashiers; Morning is Teamakers only.
    state.shiftTypes.push({ id: '0be00000-0000-4000-8000-000000000001', storeId: IDS.teaShop, name: 'Opening', description: null, archived: false,
      dayTimes: [{ dayOfWeek: 'MONDAY', startTime: '07:00', endTime: '10:00' }], workTypeIds: [IDS.teamaker, cashier] });
    addPeriod(state, IDS.teaShop, '2027-01-04', '2027-01-31');
    return state;
  }

  it("lists each day's shifts by start time", async () => {
    startApp({ state: withOpening(), signedInAs: 'bob@example.com', path: page });
    const monday = await screen.findByRole('group', { name: 'Monday' });
    expect(within(monday).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
      'Opening on Monday, 07:00 to 10:00', 'Morning on Monday, 10:00 to 14:00']);
  });

  it("hides shifts that need a role I'm not qualified for", async () => {
    const state = withOpening();
    const { user } = startApp({ state, signedInAs: 'carol@example.com', path: page });
    expect(await screen.findByRole('button', { name: 'Opening on Monday, 07:00 to 10:00' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Morning/ })).not.toBeInTheDocument();
    expect(screen.getByText("Shifts that need a role you're not qualified for aren't shown.")).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Opening on Monday, 07:00 to 10:00' }));
    await press(user, 'Save availability');
    await screen.findByText('Availability saved.');
  });

  it("says so when there's nothing I'm qualified to work", async () => {
    const state = seedState();
    addPeriod(state, IDS.teaShop, '2027-01-04', '2027-01-31');
    startApp({ state, signedInAs: 'carol@example.com', path: page }); // Carol isn't a Teamaker
    expect(await screen.findByText(/There are no shifts you're qualified to work yet/)).toBeInTheDocument();
  });
});
