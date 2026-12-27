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
  it("is an employee's home, and says when nothing is open", async () => {
    startApp({ signedInAs: 'bob@example.com', path: `/stores/${IDS.teaShop}` });
    expect(await screen.findByText(/No availability period is open right now/)).toBeInTheDocument();
  });

  it('shows a closed period read-only, with what was sent', async () => {
    const state = seedState();
    const p = addPeriod(state, IDS.teaShop, '2026-12-01', '2026-12-31', 'SHIFT', false);
    addSubmission(state, p.id, IDS.bob, { preferredNumShifts: 2, preferredShifts: [{ dayOfWeek: 'MONDAY', shiftTypeId: IDS.morning }] });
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
    expect(screen.getByRole('status', { name: "Shifts I'd like per week" })).toHaveTextContent('No preference');
    for (let i = 0; i < 3; i++) await press(user, 'More shifts');
    await press(user, 'Save availability');
    expect(await screen.findByText('Availability saved.')).toBeInTheDocument();
    expect(mine(state)).toMatchObject({ preferredNumShifts: 3, preferredShifts: [{ dayOfWeek: 'MONDAY', shiftTypeId: IDS.morning }, { dayOfWeek: 'WEDNESDAY', shiftTypeId: IDS.morning }] });

    // Changing it replaces the whole answer.
    await user.click(await morning('Monday'));
    await press(user, 'No preference');
    await press(user, 'Save availability');
    await waitFor(() => expect(mine(state)).toMatchObject({ preferredNumShifts: null, preferredShifts: [{ dayOfWeek: 'WEDNESDAY', shiftTypeId: IDS.morning }] }));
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
