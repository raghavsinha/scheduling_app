/**
 * My shifts: your own upcoming shifts, the whole store's week, and the nudge to send availability.
 * Stories: EM-08, EM-09, EM-10, EM-10a (USER_STORIES.md). Data: the seed (Bob and David are employees,
 * Morning runs 10:00–14:00), plus schedules in 2030 so they're always upcoming.
 */
import { screen, within } from '@testing-library/react';
import { startApp } from '@/test/flow';
import { IDS, PALETTE, seedState } from '@/test/backend/seed';
import { addPeriod, addSchedule, addSubmission } from '@/test/backend/scenarios';
import { addDays, formatRange, today, weekdayOf } from '@/lib/dates';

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

describe('the week in the old spreadsheet layout (EM-10a)', () => {
  // Built around the real current week, since the popup opens on it.
  const thisMonday = addDays(today(), -['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'].indexOf(weekdayOf(today())));
  const twoAgo = addDays(thisMonday, -14);
  const range = (monday: string) => formatRange(monday, addDays(monday, 6));

  it("opens on this week, by day and person in each person's colour, with half-hour rows", async () => {
    const state = seedState();
    const sched = addSchedule(state, IDS.teaShop, [thisMonday], { status: 'PUBLISHED', people: [IDS.bob, IDS.david, null] });
    const monday = state.released[sched.id][0].days[0];
    monday.assignments.push({ ...monday.assignments[0], id: 'a5510000-0000-4000-8000-00000000ffff', userId: IDS.david, startTime: '12:00', endTime: '16:00' });
    monday.employeeNotes = 'D3, N3';
    const { user } = startApp({ state, signedInAs: 'bob@example.com', path: page });
    await user.click(await screen.findByRole('tab', { name: 'Whole store' }));
    await user.click(await screen.findByRole('button', { name: 'View this week' }));
    const popup = within(await screen.findByRole('dialog', { name: 'Week in the spreadsheet layout' }));
    expect(popup.getByRole('heading', { name: `This week · ${range(thisMonday)}` })).toBeInTheDocument();

    // A column per person every day (names in order), plus one for empty slots; each says its hours.
    const head = async (label: string) => popup.findByRole('columnheader', { name: label });
    const day = (i: number) => new Intl.DateTimeFormat('en-GB', { weekday: 'long', timeZone: 'UTC' }).format(new Date(`${addDays(thisMonday, i)}T00:00:00Z`));
    expect(await head(`Bob Martinez, ${day(0)}: 10:00–14:00 Teamaker`)).toHaveClass('lg-me'); // me
    expect(await head(`David Kim, ${day(0)}: 12:00–16:00 Teamaker`)).toBeInTheDocument();
    expect(await head(`Bob Martinez, ${day(1)}: off`)).toBeInTheDocument();
    expect(await head(`Empty slots, ${day(2)}: 10:00–14:00 Teamaker`)).toHaveClass('lg-open');
    // Their colours are the ones stored for them in this store (the seed hands out the palette in order).
    const bobColour = state.memberships.find((m) => m.userId === IDS.bob)!.color;
    expect(bobColour).toBe(PALETTE[1]);
    expect(await head(`Bob Martinez, ${day(0)}: 10:00–14:00 Teamaker`)).toHaveStyle({ background: bobColour });

    // Half-hour rows from the earliest start to the latest finish; worked half-hours are filled in.
    const rows = popup.getAllByRole('rowheader').map((r) => r.textContent);
    expect(rows[0]).toBe('10–10:30');
    expect(rows).toContain('3:30–4');
    expect(rows).not.toContain('4–4:30');
    const mondayCells = (time: string) => [...popup.getByRole('rowheader', { name: time }).closest('tr')!.querySelectorAll('td')].slice(0, 3); // Bob, David, empty
    expect(mondayCells('12–12:30').map((c) => c.hasAttribute('data-on'))).toEqual([true, true, false]);
    expect(mondayCells('2–2:30').map((c) => c.hasAttribute('data-on'))).toEqual([false, true, false]);
    expect(mondayCells('12–12:30')[0]).toHaveStyle({ background: bobColour });
    expect(popup.getByRole('rowheader', { name: 'Notes' }).closest('tr')).toHaveTextContent('D3, N3');

    await user.click(popup.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('steps back a week at a time to the oldest published schedule, with the buttons or the arrow keys', async () => {
    const state = seedState();
    addSchedule(state, IDS.teaShop, [twoAgo], { status: 'PUBLISHED', people: [IDS.david] });
    addSchedule(state, IDS.teaShop, [thisMonday], { status: 'PUBLISHED', people: [IDS.bob] });
    const { user } = startApp({ state, signedInAs: 'bob@example.com', path: page });
    await user.click(await screen.findByRole('tab', { name: 'Whole store' }));
    await user.click(await screen.findByRole('button', { name: 'View this week' }));
    const popup = within(await screen.findByRole('dialog', { name: 'Week in the spreadsheet layout' }));
    expect(popup.getByRole('button', { name: 'Next week' })).toBeDisabled(); // nothing later is published

    await user.click(popup.getByRole('button', { name: 'Previous week' }));
    expect(popup.getByRole('heading', { name: range(addDays(thisMonday, -7)) })).toBeInTheDocument();
    expect(popup.getByText('Nothing published for this week.')).toBeInTheDocument(); // a gap between schedules
    await user.keyboard('{ArrowLeft}');
    expect(popup.getByRole('heading', { name: range(twoAgo) })).toBeInTheDocument();
    expect(await popup.findByRole('columnheader', { name: /^David Kim, Monday: 10:00–14:00/ })).toBeInTheDocument();
    expect(popup.getByRole('button', { name: 'Previous week' })).toBeDisabled(); // the oldest

    await user.keyboard('{ArrowRight}{ArrowRight}');
    expect(popup.getByRole('heading', { name: `This week · ${range(thisMonday)}` })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('puts every published schedule for the week on the one sheet', async () => {
    const state = seedState();
    addSchedule(state, IDS.teaShop, [thisMonday], { status: 'PUBLISHED', people: [IDS.bob] });
    addSchedule(state, IDS.teaShop, [thisMonday], { status: 'PUBLISHED', people: [IDS.david] }); // a second one, for the same week
    const { user } = startApp({ state, signedInAs: 'bob@example.com', path: page });
    await user.click(await screen.findByRole('tab', { name: 'Whole store' }));
    await user.click(await screen.findByRole('button', { name: 'View this week' }));
    const popup = within(await screen.findByRole('dialog', { name: 'Week in the spreadsheet layout' }));
    expect(await popup.findByRole('columnheader', { name: /^Bob Martinez, Monday: 10:00–14:00/ })).toBeInTheDocument();
    expect(popup.getByRole('columnheader', { name: /^David Kim, Monday: 10:00–14:00/ })).toBeInTheDocument();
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
