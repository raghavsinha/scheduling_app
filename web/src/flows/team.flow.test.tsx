/**
 * The Team page: the roster, inviting by email, roles, qualifications and removing someone.
 * Stories: AD-03 to AD-08, AD-08a (USER_STORIES.md). Data: the seed (Alice owns Sample Tea Shop; Bob, Carol
 * and David are employees; everyone but Carol is qualified as a Teamaker).
 */
import { screen, waitFor, within } from '@testing-library/react';
import { signInTo, startApp } from '@/test/flow';
import { IDS, PALETTE, seedState, SEED_STORE } from '@/test/backend/seed';
import { addUser } from '@/test/backend/scenarios';

const team = `/stores/${IDS.teaShop}/team`;
const row = async (name: string) => (await screen.findByText(name)).closest('tr') as HTMLElement;
type User = ReturnType<typeof startApp>['user'];
const edit = async (user: User, name: string) => user.click(await screen.findByRole('button', { name: `Edit ${name}` }));

describe('the roster (AD-05, AD-08)', () => {
  it("shows everyone's role and qualifications", async () => {
    startApp({ signedInAs: 'alice@example.com', path: team });
    expect(await screen.findByRole('heading', { name: 'Team' })).toBeInTheDocument();
    expect(screen.getByText('4 active members')).toBeInTheDocument();
    expect(within(await row('Alice Chen')).getByText(/owner/)).toBeInTheDocument();
    expect(within(await row('Alice Chen')).getByText('Admin')).toBeInTheDocument();
    expect(within(await row('Bob Martinez')).getByText('Teamaker')).toBeInTheDocument();
    expect(within(await row('Carol Patel')).getByText('None yet')).toBeInTheDocument();
  });

  it("isn't open to employees, who don't see admin pages in the menu", async () => {
    startApp({ signedInAs: 'bob@example.com', path: team });
    expect(await screen.findByText('Only store admins can open this page.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Team' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Notifications' }).length).toBeGreaterThan(0);
  });
});

describe('inviting (AD-03, AD-04)', () => {
  it('shows who has not joined yet, and resends their invite, but not twice in a row (AD-04)', async () => {
    const state = seedState();
    const erin = addUser(state, 'Erin Walsh', 'erin@example.com'); // invited last week; the email got lost
    state.memberships.push({ storeId: IDS.teaShop, userId: erin.id, userType: 'EMPLOYEE', joinedAt: '2026-12-20T10:00:00.000Z', archivedAt: null, color: '#808080' });
    state.invited.push(erin.id);
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path: team });

    const erinRow = await row('Erin Walsh');
    expect(within(erinRow).getByText('Invited')).toBeInTheDocument();
    expect(within(await row('Bob Martinez')).queryByRole('button', { name: /Resend invite/ })).not.toBeInTheDocument(); // already joined
    await user.click(within(erinRow).getByRole('button', { name: 'Resend invite to Erin Walsh' }));
    expect(await within(erinRow).findByRole('status')).toHaveTextContent('Invite sent');
    expect(state.notifications.filter((n) => n.recipientUserId === erin.id && n.type === 'MEMBER_ADDED')).toHaveLength(1);
  });

  it('refuses to resend an invite that just went out', async () => {
    const { user, state } = startApp({ signedInAs: 'alice@example.com', path: team });
    await user.type(await screen.findByLabelText('Email'), 'erin@example.com');
    await user.click(screen.getByRole('button', { name: 'Invite' }));
    const erinRow = await row('erin');
    await user.click(within(erinRow).getByRole('button', { name: 'Resend invite to erin' }));
    expect(await within(erinRow).findByRole('alert')).toHaveTextContent('An invite went to them in the last 5 minutes.');
    expect(state.notifications.filter((n) => n.type === 'MEMBER_ADDED')).toHaveLength(1);
  });

  it('adds someone who has never signed in, by email and an optional name', async () => {
    const { user, state } = startApp({ signedInAs: 'alice@example.com', path: team });
    await user.type(await screen.findByLabelText('Email'), '  Erin@Example.com ');
    await user.type(screen.getByLabelText(/^Name/), 'Erin Walsh');
    await user.click(screen.getByRole('button', { name: 'Invite' }));

    expect(await screen.findByText(/erin@example.com was added, and we've emailed them an invite/)).toBeInTheDocument();
    expect(within(await row('Erin Walsh')).getByText('Employee')).toBeInTheDocument();
    expect(screen.getByText('5 active members')).toBeInTheDocument();
    expect(state.users.find((u) => u.email === 'erin@example.com')?.name).toBe('Erin Walsh');
    const erin = state.users.find((u) => u.email === 'erin@example.com')!;
    expect(state.notifications.filter((n) => n.recipientUserId === erin.id)).toEqual([expect.objectContaining({
      type: 'MEMBER_ADDED', title: `You're invited to ${SEED_STORE}`, body: expect.stringMatching(/^Alice Chen added you to .* as a team member\./) })]);
  });

  it('adds an admin, and refuses someone who is already a member', async () => {
    const { user } = startApp({ signedInAs: 'alice@example.com', path: team });
    await user.type(await screen.findByLabelText('Email'), 'frank@example.com');
    await user.selectOptions(screen.getByLabelText('Role'), 'Admin');
    await user.click(screen.getByRole('button', { name: 'Invite' }));
    expect(within(await row('frank')).getByText('Admin')).toBeInTheDocument(); // named from the email until he signs in

    await user.type(screen.getByLabelText('Email'), 'bob@example.com');
    await user.click(screen.getByRole('button', { name: 'Invite' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('User is already a member of this store.');
  });
});

describe('editing a member (AD-05, AD-06, AD-07, AD-08)', () => {
  it('sets what someone is qualified for', async () => {
    const { user, state } = startApp({ signedInAs: 'alice@example.com', path: team });
    await edit(user, 'Carol Patel');
    await user.click(screen.getByRole('checkbox', { name: 'Teamaker' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect(within(await row('Carol Patel')).getByText('Teamaker')).toBeInTheDocument());
    expect(state.qualifications.some((q) => q.userId === IDS.carol && q.workTypeId === IDS.teamaker)).toBe(true);

    await user.click(screen.getByRole('checkbox', { name: 'Teamaker' })); // and clears it again
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect(within(await row('Carol Patel')).getByText('None yet')).toBeInTheDocument());
  });

  it('makes an employee an admin and back; the owner always stays an admin', async () => {
    const { user } = startApp({ signedInAs: 'alice@example.com', path: team });
    await edit(user, 'Bob Martinez');
    await user.click(screen.getByRole('button', { name: 'Make admin' }));
    await waitFor(async () => expect(within(await row('Bob Martinez')).getByText('Admin')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Make employee' }));
    await waitFor(async () => expect(within(await row('Bob Martinez')).getByText('Employee')).toBeInTheDocument());

    await edit(user, 'Alice Chen');
    expect(screen.getByText("The owner always stays an admin and can't be removed.")).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Make employee' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove from store' })).not.toBeInTheDocument();
  });

  it('removes someone after asking, keeping them in history', async () => {
    const { user, state } = startApp({ signedInAs: 'alice@example.com', path: team });
    await edit(user, 'David Kim');
    await user.click(screen.getByRole('button', { name: 'Remove from store' }));
    expect(screen.getByText('Remove David Kim from Sample Tea Shop?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Yes, remove' }));

    await waitFor(() => expect(screen.queryByText('David Kim')).not.toBeInTheDocument());
    expect(screen.getByText('3 active members · 1 removed')).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Show removed members' }));
    expect(within(await row('David Kim')).getByText('Removed')).toBeInTheDocument();
    expect(state.memberships.find((m) => m.userId === IDS.david)?.archivedAt).not.toBeNull();
  });

  it('restores a removed member with their old role and qualifications, and tells them', async () => {
    const state = seedState();
    state.memberships.find((m) => m.userId === IDS.david)!.archivedAt = '2026-12-01T10:00:00.000Z';
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path: team });
    await user.click(await screen.findByRole('checkbox', { name: 'Show removed members' }));
    await user.click(within(await row('David Kim')).getByRole('button', { name: 'Restore David Kim' }));

    await waitFor(() => expect(screen.getByText('4 active members')).toBeInTheDocument());
    const davidRow = await row('David Kim');
    expect(within(davidRow).getByText('Employee')).toBeInTheDocument();
    expect(within(davidRow).getByText('Teamaker')).toBeInTheDocument(); // qualifications kept
    expect(state.notifications.filter((n) => n.recipientUserId === IDS.david).map((n) => n.title)).toEqual([`Welcome back to ${SEED_STORE}`]);
  });

  it('brings a removed member back when their email is invited again: the same person, so their history stays theirs', async () => {
    const state = seedState();
    state.memberships.find((m) => m.userId === IDS.david)!.archivedAt = '2026-12-01T10:00:00.000Z';
    const people = state.users.length;
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path: team });
    await user.type(await screen.findByLabelText('Email'), 'david@example.com');
    await user.selectOptions(screen.getByLabelText('Role'), 'ADMIN');
    await user.click(screen.getByRole('button', { name: 'Invite' }));

    expect(await screen.findByText(/david@example.com was added/)).toBeInTheDocument();
    expect(within(await row('David Kim')).getByText('Admin')).toBeInTheDocument();
    expect(state.users).toHaveLength(people); // no second account
    expect(state.memberships.filter((m) => m.userId === IDS.david)).toEqual([expect.objectContaining({ archivedAt: null, userType: 'ADMIN' })]);
  });
});

describe("each person's colour (AD-08a)", () => {
  const field = (popup: ReturnType<typeof within>, name: string) => popup.getByRole('textbox', { name }) as HTMLInputElement;
  const values = (popup: ReturnType<typeof within>) => ['Red', 'Green', 'Blue', 'Hue', 'Saturation %', 'Lightness %', 'Hex'].map((n) => field(popup, n).value);
  const open = async (user: User, name: string) => {
    await user.click(await screen.findByRole('button', { name: new RegExp(`^Colour for ${name}: `) }));
    return within(await screen.findByRole('dialog', { name: `Colour for ${name}` }));
  };

  it('shows a swatch with their colour; RGB, HSL and hex all follow each other; saving keeps it', async () => {
    const state = seedState();
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path: team });
    const swatch = await screen.findByRole('button', { name: `Colour for Bob Martinez: ${PALETTE[1]}` });
    expect(swatch).toHaveStyle({ background: PALETTE[1] });

    const popup = await open(user, 'Bob Martinez');
    expect(values(popup)).toEqual(['0', '0', '102', '240', '100', '20', '#000066']); // starts on their colour

    // Hex: every other field follows, and so does the bar.
    await user.clear(field(popup, 'Hex'));
    await user.type(field(popup, 'Hex'), '#1f6feb');
    expect(values(popup)).toEqual(['31', '111', '235', '216', '84', '52', '#1f6feb']);
    expect(popup.getByRole('img', { name: 'Chosen colour #1f6feb' })).toHaveStyle({ background: '#1f6feb' });

    // RGB: HSL and hex follow.
    await user.clear(field(popup, 'Red'));
    await user.type(field(popup, 'Red'), '255');
    await user.clear(field(popup, 'Green'));
    await user.type(field(popup, 'Green'), '0');
    await user.clear(field(popup, 'Blue'));
    await user.type(field(popup, 'Blue'), '0');
    await user.tab();
    expect(values(popup)).toEqual(['255', '0', '0', '0', '100', '50', '#ff0000']);

    // HSL: RGB and hex follow.
    await user.clear(field(popup, 'Hue'));
    await user.type(field(popup, 'Hue'), '120');
    await user.clear(field(popup, 'Lightness %'));
    await user.type(field(popup, 'Lightness %'), '25');
    await user.tab();
    expect(values(popup)).toEqual(['0', '128', '0', '120', '100', '25', '#008000']);

    // The square (hue across, brightness down) and its saturation slider follow too, and move the rest.
    const square = popup.getByRole('slider', { name: 'Hue and brightness' });
    expect(square).toHaveAttribute('aria-valuetext', 'Hue 120, lightness 25%');
    square.focus();
    await user.keyboard('{Shift>}{ArrowRight}{/Shift}{ArrowUp}');
    expect(values(popup)).toEqual(['0', '133', '22', '130', '100', '26', '#008516']);
    expect(popup.getByRole('slider', { name: 'Saturation' })).toHaveValue('100');

    await user.click(popup.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(state.memberships.find((m) => m.userId === IDS.bob)!.color).toBe('#008516');
    expect(await screen.findByRole('button', { name: 'Colour for Bob Martinez: #008516' })).toHaveStyle({ background: '#008516' });
  });

  it('cancelling leaves the colour as it was', async () => {
    const state = seedState();
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path: team });
    const popup = await open(user, 'Carol Patel');
    await user.clear(field(popup, 'Hex'));
    await user.type(field(popup, 'Hex'), '#123456');
    await user.click(popup.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(state.memberships.find((m) => m.userId === IDS.carol)!.color).toBe(PALETTE[2]);
    expect(screen.getByRole('button', { name: `Colour for Carol Patel: ${PALETTE[2]}` })).toBeInTheDocument();
  });

  it("isn't something employees can change: they have no Team page and no swatches", async () => {
    startApp({ signedInAs: 'bob@example.com', path: `/stores/${IDS.teaShop}/staff` });
    expect(await screen.findByRole('heading', { name: 'Staff' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Colour for/ })).not.toBeInTheDocument();
  });
});

describe('a new hire, start to finish (AD-04, AD-08, SH-02)', () => {
  it('is invited and qualified by the owner, then signs in and lands in the store', async () => {
    const state = seedState();
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path: team });
    await user.type(await screen.findByLabelText('Email'), 'erin@example.com');
    await user.type(screen.getByLabelText(/^Name/), 'Erin Walsh');
    await user.click(screen.getByRole('button', { name: 'Invite' }));
    await edit(user, 'Erin Walsh');
    await user.click(screen.getByRole('checkbox', { name: 'Teamaker' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect(within(await row('Erin Walsh')).getByText('Teamaker')).toBeInTheDocument());

    await user.click(screen.getAllByRole('button', { name: 'Sign out' })[0]);
    await signInTo(user, 'erin@example.com');
    await waitFor(() => expect(window.location.pathname).toBe(`/stores/${IDS.teaShop}/shifts`)); // employees' home
    expect(screen.queryByRole('link', { name: 'Team' })).not.toBeInTheDocument();
  });
});
