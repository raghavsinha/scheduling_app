/**
 * My shifts: your own upcoming shifts, the whole store's week, and the nudge to send availability.
 * Stories: EM-08, EM-09, EM-10 (USER_STORIES.md). Data: the seed (Bob and David are employees,
 * Morning runs 10:00–14:00), plus schedules in 2030 so they're always upcoming.
 */
import { screen, within } from '@testing-library/react';
import { startApp } from '@/test/flow';
import { IDS, seedState } from '@/test/backend/seed';
import { addPeriod, addSchedule, addSubmission } from '@/test/backend/scenarios';

const page = `/stores/${IDS.teaShop}/shifts`;
const week1 = '2030-03-04';
const week2 = '2030-03-11';

describe('my upcoming shifts (EM-09)', () => {
  it("is an employee's home, with each shift's day, hours, shift and role, week by week", async () => {
    const state = seedState();
    addSchedule(state, IDS.teaShop, [week1, week2], { status: 'PUBLISHED', people: [IDS.bob, IDS.david, null, IDS.bob] });
    startApp({ state, signedInAs: 'bob@example.com', path: `/stores/${IDS.teaShop}` });
    const first = await screen.findByRole('region', { name: '4 Mar – 10 Mar' });
    const cards = within(first).getAllByRole('listitem');
    expect(cards.map((c) => c.getAttribute('aria-label'))).toEqual(['Monday 4 Mar, 10:00 – 14:00', 'Thursday 7 Mar, 10:00 – 14:00']);
    expect(cards[0]).toHaveTextContent('MON4');
    expect(cards[0]).toHaveTextContent('Morning · Teamaker');
    expect(within(screen.getByRole('region', { name: '11 Mar – 17 Mar' })).getAllByRole('listitem')).toHaveLength(2);
  });

  it('shows only what was published, never drafts or later edits', async () => {
    const state = seedState();
    const live = addSchedule(state, IDS.teaShop, [week1], { status: 'PUBLISHED', people: [IDS.bob] });
    live.weeks[0].days[1].assignments[0].userId = IDS.bob; // an admin's edit, not published yet
    addSchedule(state, IDS.teaShop, [week2], { people: [IDS.bob] }); // a draft
    startApp({ state, signedInAs: 'bob@example.com', path: page });
    const week = await screen.findByRole('region', { name: '4 Mar – 10 Mar' });
    expect(within(week).getAllByRole('listitem')).toHaveLength(1);
    expect(screen.queryByRole('region', { name: '11 Mar – 17 Mar' })).not.toBeInTheDocument();
  });

  it('says so when nothing is coming up', async () => {
    startApp({ signedInAs: 'bob@example.com', path: page });
    expect(await screen.findByText(/No upcoming shifts/)).toBeInTheDocument();
  });
});

describe("the whole store's week (EM-08, EM-10)", () => {
  it('tells my shifts apart from coworkers and empty slots, and switches weeks', async () => {
    const state = seedState();
    addSchedule(state, IDS.teaShop, [week1, week2], { status: 'PUBLISHED', people: [IDS.bob, IDS.david] });
    const { user } = startApp({ state, signedInAs: 'bob@example.com', path: page });
    await user.click(await screen.findByRole('tab', { name: 'Whole store' }));
    const line = async (day: string) => within(await screen.findByRole('region', { name: day })).getByRole('listitem');
    expect(await line('Monday 4 Mar')).toHaveTextContent('10:00 – 14:00YouMorning · Teamaker');
    expect(await line('Tuesday 5 Mar')).toHaveTextContent('David Kim');
    expect(await line('Wednesday 6 Mar')).toHaveTextContent('Empty slot');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Week' }), '11 Mar – 17 Mar');
    expect(await screen.findByRole('region', { name: 'Monday 11 Mar' })).toBeInTheDocument();
  });

  it('shows admins the published version too, not their unreleased edits', async () => {
    const state = seedState();
    const live = addSchedule(state, IDS.teaShop, [week1], { status: 'PUBLISHED', people: [IDS.bob] });
    live.weeks[0].days[0].assignments[0].userId = IDS.david;
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path: page });
    await user.click(await screen.findByRole('tab', { name: 'Whole store' }));
    expect(within(await screen.findByRole('region', { name: 'Monday 4 Mar' })).getByRole('listitem')).toHaveTextContent('Bob Martinez');
  });
});

describe('the availability nudge (EM-01)', () => {
  it("shows while an open period is unanswered, and leads to it", async () => {
    const state = seedState();
    const p = addPeriod(state, IDS.teaShop, '2030-03-04', '2030-03-31');
    const { user } = startApp({ state, signedInAs: 'bob@example.com', path: page });
    await user.click(await screen.findByRole('link', { name: /Availability is open for 4 Mar – 31 Mar/ }));
    expect(await screen.findByRole('heading', { name: 'Availability' })).toBeInTheDocument();
    expect(window.location.search).toBe(`?period=${p.id}`);
  });

  it('is gone once I have answered', async () => {
    const state = seedState();
    const p = addPeriod(state, IDS.teaShop, '2030-03-04', '2030-03-31');
    addSubmission(state, p.id, IDS.bob, { preferredMinShifts: 2, preferredMaxShifts: 2 });
    startApp({ state, signedInAs: 'bob@example.com', path: page });
    await screen.findByText(/No upcoming shifts/);
    expect(screen.queryByRole('link', { name: /Availability is open/ })).not.toBeInTheDocument();
  });
});
