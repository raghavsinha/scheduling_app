/**
 * The notifications page and the top-bar bell.
 * Stories: SH-13 (and the alerts behind it: AD-43, AD-49, EM-31 to EM-33). Data: the seed, plus notifications
 * written the way the backend's alert code writes them.
 */
import { screen, waitFor, within } from '@testing-library/react';
import { startApp, topBar } from '@/test/flow';
import { IDS, SEED_STORE, seedState } from '@/test/backend/seed';
import { addStore, notify } from '@/test/backend/scenarios';

const page = `/stores/${IDS.teaShop}/notifications`;
const bell = async (unread: number) => (await topBar()).findByRole('link', { name: unread ? `Notifications, ${unread} unread` : 'Notifications' });
const item = (title: string) => screen.findByRole('button', { name: new RegExp(`^${title}`) });

/** Bob's week: a schedule went out, someone asked him to cover, and availability opened. */
function bobsWeek() {
  const state = seedState();
  notify(state, IDS.teaShop, IDS.bob, 'Availability requested: 4 Jan to 10 Jan', 'Send your availability for 4 Jan to 10 Jan (by time).', { type: 'AVAILABILITY_REQUESTED', minutesAgo: 60 });
  notify(state, IDS.teaShop, IDS.bob, 'Cover request: Monday 29 Dec, 10:00 AM to 2:00 PM (Teamaker)', 'David asked you to cover Monday 29 Dec.', { type: 'COVER_REQUEST_SENT', minutesAgo: 30 });
  notify(state, IDS.teaShop, IDS.bob, 'Schedule published (revision 1)', 'Your shifts:\nMonday 29 Dec: 10:00 AM to 2:00 PM (Teamaker)', { type: 'SCHEDULE_PUBLISHED', minutesAgo: 5 });
  return state;
}

describe('the bell (SH-13)', () => {
  it('shows how many unread notifications I have, from any page in the store', async () => {
    startApp({ state: bobsWeek(), signedInAs: 'bob@example.com', path: `/stores/${IDS.teaShop}` });
    expect(await bell(3)).toBeInTheDocument();
  });

  it('takes me to my notifications, newest first', async () => {
    const { user } = startApp({ state: bobsWeek(), signedInAs: 'bob@example.com', path: `/stores/${IDS.teaShop}` });
    await user.click(await bell(3));
    await screen.findByRole('heading', { name: 'Notifications' });
    const titles = (await screen.findAllByRole('button', { expanded: false })).map((b) => b.textContent);
    expect(titles[0]).toMatch(/^Schedule published/);
    expect(titles[2]).toMatch(/^Availability requested/);
  });
});

describe('reading and clearing notifications (SH-13)', () => {
  it('opening one shows the full message and marks it read, and the bell counts down', async () => {
    const { user, state } = startApp({ state: bobsWeek(), signedInAs: 'bob@example.com', path: page });
    await user.click(await item('Schedule published'));
    expect(await screen.findByText(/Monday 29 Dec: 10:00 AM to 2:00 PM/)).toBeInTheDocument();
    expect(await bell(2)).toBeInTheDocument();
    expect(state.notifications.find((n) => n.title.startsWith('Schedule published'))!.state).toBe('READ');
  });

  it('mark all read empties the Unread tab and clears the bell, but All still lists them', async () => {
    const { user } = startApp({ state: bobsWeek(), signedInAs: 'bob@example.com', path: page });
    await item('Schedule published');
    await user.click(screen.getByRole('button', { name: 'Mark all read' }));
    expect(await screen.findByText('No unread notifications.')).toBeInTheDocument();
    expect(await bell(0)).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'All' }));
    expect(await item('Cover request')).toBeInTheDocument();
  });

  it('dismissing one removes it for good', async () => {
    const { user, state } = startApp({ state: bobsWeek(), signedInAs: 'bob@example.com', path: page });
    await user.click(await screen.findByRole('button', { name: /^Dismiss Availability requested/ }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Availability requested/ })).not.toBeInTheDocument());
    expect(await bell(2)).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'All' }));
    await item('Schedule published');
    expect(screen.queryByRole('button', { name: /^Availability requested/ })).not.toBeInTheDocument();
    expect(state.notifications.find((n) => n.type === 'AVAILABILITY_REQUESTED')!.state).toBe('DISMISSED');
  });
});

describe('whose notifications (SH-13)', () => {
  it("shows only my own: Alice doesn't see Bob's", async () => {
    startApp({ state: bobsWeek(), signedInAs: 'alice@example.com', path: page });
    expect(await screen.findByText('No unread notifications.')).toBeInTheDocument();
    expect(await bell(0)).toBeInTheDocument();
  });

  it("keeps each store's notifications to that store, and switching store switches them", async () => {
    const state = bobsWeek();
    const bobs = addStore(state, "Bob's Bubble Tea", [[IDS.bob, 'ADMIN']]);
    notify(state, bobs.id, IDS.bob, 'Message: supplier visit Friday', 'The supplier comes at 9.');
    const { user } = startApp({ state, signedInAs: 'bob@example.com', path: page });

    expect(await item('Schedule published')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Message: supplier visit/ })).not.toBeInTheDocument();

    await user.selectOptions((await topBar()).getByRole('combobox', { name: 'Store' }), "Bob's Bubble Tea");
    expect(await bell(1)).toBeInTheDocument();
  });
});

describe("an employee catching up after a few days away (SH-13, EM-31, EM-32, EM-33)", () => {
  it('reads the schedule, deals with the rest, and ends with a clean slate', async () => {
    const { user, state } = startApp({ state: bobsWeek(), signedInAs: 'bob@example.com', path: `/stores/${IDS.teaShop}` });
    expect((await topBar()).getByText(SEED_STORE)).toBeInTheDocument();

    await user.click(await bell(3));
    await user.click(await item('Schedule published'));
    expect(await screen.findByText(/Your shifts:/)).toBeInTheDocument();

    await user.click(await item('Cover request'));
    expect(await screen.findByText('David asked you to cover Monday 29 Dec.')).toBeInTheDocument();
    expect(await bell(1)).toBeInTheDocument();
    // Both stay on the Unread tab while being read, instead of vanishing mid-read.
    expect(within(screen.getByRole('list')).getAllByRole('listitem')).toHaveLength(3);

    await user.click(screen.getByRole('button', { name: /^Dismiss Availability requested/ }));
    await user.click(screen.getByRole('button', { name: 'Mark all read' }));
    expect(await bell(0)).toBeInTheDocument();
    expect(state.notifications.map((n) => n.state).sort()).toEqual(['DISMISSED', 'READ', 'READ']);
  });
});
