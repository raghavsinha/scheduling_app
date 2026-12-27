/**
 * The Setup page: work types, shift types with hours per weekday, and weekly templates.
 * Stories: AD-10 to AD-20 (USER_STORIES.md). Data: the seed (Sample Tea Shop has one work type,
 * Teamaker, and one shift type, Morning, 10:00 to 14:00 every day; no templates).
 */
import { screen, waitFor, within } from '@testing-library/react';
import { startApp } from '@/test/flow';
import { IDS, seedState } from '@/test/backend/seed';
import { addStore, addTemplate } from '@/test/backend/scenarios';

const setup = (storeId: string = IDS.teaShop) => `/stores/${storeId}/setup`;
type User = ReturnType<typeof startApp>['user'];
const tab = async (user: User, name: string) => user.click(await screen.findByRole('tab', { name }));
const press = async (user: User, name: string) => user.click(await screen.findByRole('button', { name }));
const cell = (name: string) => screen.findByRole('cell', { name });

describe('work types (AD-10, AD-11, AD-12)', () => {
  it('adds work types in order and refuses a duplicate name', async () => {
    const { user, state } = startApp({ signedInAs: 'alice@example.com', path: setup() });
    expect(await screen.findByText('Teamaker')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Name'), 'Cashier');
    await user.type(screen.getByLabelText(/^Description/), 'Takes orders and payments');
    await press(user, 'Add work type');
    expect(await screen.findByText('Takes orders and payments')).toBeInTheDocument();
    expect(state.workTypes.find((w) => w.name === 'Cashier')?.displayOrder).toBe(1);

    await user.type(screen.getByLabelText('Name'), 'Teamaker');
    await press(user, 'Add work type');
    expect(await screen.findByRole('alert')).toHaveTextContent('Work type name is already used by this store.');
  });

  it('reorders, renames and archives a work type, and restores it', async () => {
    const { user, state } = startApp({ signedInAs: 'alice@example.com', path: setup() });
    await user.type(await screen.findByLabelText('Name'), 'Cashier');
    await press(user, 'Add work type');
    await press(user, 'Move Cashier up');
    await waitFor(() => expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([expect.stringMatching(/^Cashier/), expect.stringMatching(/^Teamaker/)]));

    await press(user, 'Edit Cashier');
    const name = within(screen.getAllByRole('listitem')[0]).getByLabelText('Name');
    await user.clear(name);
    await user.type(name, 'Front counter');
    await press(user, 'Save');
    expect(await screen.findByText('Front counter')).toBeInTheDocument();

    await press(user, 'Archive Front counter');
    await waitFor(() => expect(screen.queryByText('Front counter')).not.toBeInTheDocument());
    await user.click(screen.getByRole('checkbox', { name: 'Show archived' }));
    await press(user, 'Restore Front counter');
    await waitFor(() => expect(state.workTypes.find((w) => w.name === 'Front counter')?.archived).toBe(false));
  });
});

describe('shift types (AD-13, AD-14, AD-15)', () => {
  it('shows each shift’s hours by weekday', async () => {
    const { user } = startApp({ signedInAs: 'alice@example.com', path: setup() });
    await tab(user, 'Shift types');
    expect(await cell('Morning on Monday')).toHaveTextContent('10:00–14:00');
    expect(await cell('Morning on Sunday')).toHaveTextContent('10:00–14:00');
  });

  it('adds a weekday-only shift, refusing hours that run past midnight', async () => {
    const { user, state } = startApp({ signedInAs: 'alice@example.com', path: setup() });
    await tab(user, 'Shift types');
    await press(user, 'Add a shift type');
    await user.type(screen.getByLabelText('Name'), 'Close');
    await user.type(screen.getByLabelText('Monday start'), '18:00');
    await user.type(screen.getByLabelText('Monday end'), '02:00');
    await press(user, 'Save');
    expect(await screen.findByRole('alert')).toHaveTextContent("Monday ends before it starts. Shifts can't run past midnight.");

    await user.clear(screen.getByLabelText('Monday end'));
    await user.type(screen.getByLabelText('Monday end'), '22:00');
    await press(user, 'Copy Monday to every day');
    for (const day of ['Saturday', 'Sunday']) {
      await user.clear(screen.getByLabelText(`${day} start`));
      await user.clear(screen.getByLabelText(`${day} end`));
    }
    await press(user, 'Save');
    expect(await screen.findByRole('alert')).toHaveTextContent('Choose at least one work type that can work this shift.');
    await user.click(screen.getByRole('checkbox', { name: 'Teamaker' }));
    await press(user, 'Save');

    expect(await cell('Close on Friday')).toHaveTextContent('18:00–22:00');
    expect(await cell('Close on Saturday')).toHaveTextContent('—');
    expect(state.shiftTypes.find((s) => s.name === 'Close')?.dayTimes.map((d) => d.dayOfWeek)).toEqual(['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY']);
  });

  it('changes one day’s hours and archives a shift', async () => {
    const { user, state } = startApp({ signedInAs: 'alice@example.com', path: setup() });
    await tab(user, 'Shift types');
    await press(user, 'Edit Morning');
    await user.clear(screen.getByLabelText('Saturday end'));
    await user.type(screen.getByLabelText('Saturday end'), '16:00');
    await press(user, 'Save');
    expect(await cell('Morning on Saturday')).toHaveTextContent('10:00–16:00');

    await press(user, 'Archive Morning');
    await waitFor(() => expect(state.shiftTypes[0].archived).toBe(true));
    expect(await screen.findByText(/No shift types yet/)).toBeInTheDocument();
  });
});

describe('who can work each shift (AD-13a)', () => {
  function withOpeningAndBaker() {
    const state = seedState();
    state.workTypes.push({ id: 'baker000-0000-4000-8000-000000000001', storeId: IDS.teaShop, name: 'Baker', description: null, displayOrder: 1, archived: false });
    state.shiftTypes.push({ id: 'open0000-0000-4000-8000-000000000001', storeId: IDS.teaShop, name: 'Opening', description: null, archived: false,
      dayTimes: [{ dayOfWeek: 'MONDAY', startTime: '07:00', endTime: '10:00' }], workTypeIds: [IDS.teamaker] });
    return state;
  }

  it('lists shifts earliest first, with who can work each', async () => {
    const { user } = startApp({ state: withOpeningAndBaker(), signedInAs: 'alice@example.com', path: setup() });
    await tab(user, 'Shift types');
    // Opening was added after Morning but starts earlier, so it comes first.
    const rows = (await screen.findAllByRole('row')).slice(1);
    expect(rows.map((r) => (r as HTMLTableRowElement).cells[0].textContent)).toEqual(['Opening Teamaker', 'Morning Teamaker']);
    expect(await screen.findByLabelText('Who can work Opening')).toHaveTextContent('Teamaker');
  });

  it("changes who can work a shift, but won't strand a template's slots", async () => {
    const state = withOpeningAndBaker();
    addTemplate(state, IDS.teaShop, 'Standard week'); // a Teamaker on Morning every day
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path: setup() });
    await tab(user, 'Shift types');

    await press(user, 'Edit Opening');
    await user.click(screen.getByRole('checkbox', { name: 'Baker' }));
    await press(user, 'Save');
    expect(await screen.findByLabelText('Who can work Opening')).toHaveTextContent('Teamaker, Baker');

    await press(user, 'Edit Morning');
    await user.click(screen.getByRole('checkbox', { name: 'Teamaker' }));
    await user.click(screen.getByRole('checkbox', { name: 'Baker' }));
    await press(user, 'Save');
    expect(await screen.findByRole('alert')).toHaveTextContent('Remove the Teamaker slots on this shift from these templates first: Standard week.');
  });
});

describe('weekly templates (AD-16 to AD-20)', () => {
  it('builds a normal week from tiles, one per person needed, and saves it', async () => {
    const { user, state } = startApp({ signedInAs: 'alice@example.com', path: setup() });
    await tab(user, 'Weekly templates');
    expect(await screen.findByText(/No templates yet/)).toBeInTheDocument();
    await press(user, 'New template');
    await user.type(screen.getByLabelText('New template name'), 'Standard week');
    await press(user, 'Create');
    expect(await screen.findByText('Default')).toBeInTheDocument(); // the first template is the default

    const monday = await cell('Monday Morning');
    await user.selectOptions(within(monday).getByRole('combobox', { name: 'Add a role to Monday Morning' }), 'Teamaker');
    await user.selectOptions(within(monday).getByRole('combobox', { name: 'Add a role to Monday Morning' }), 'Teamaker');
    await user.selectOptions(within(await cell('Saturday Morning')).getByRole('combobox'), 'Teamaker');
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    await press(user, 'Remove a Teamaker from Saturday Morning');
    await press(user, 'Save');

    await waitFor(() => expect(state.weeklyTemplates[0].requirements).toEqual([
      expect.objectContaining({ dayOfWeek: 'MONDAY', shiftTypeId: IDS.morning, workTypeId: IDS.teamaker, requiredCount: 2 }),
    ]));
    expect(await screen.findByText(/^Saved/)).toBeInTheDocument();
  });

  it("marks days a shift doesn't run, switches the default and archives the old one", async () => {
    const state = seedState();
    state.shiftTypes[0].dayTimes = state.shiftTypes[0].dayTimes.filter((d) => d.dayOfWeek !== 'SUNDAY');
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path: setup() });
    await tab(user, 'Weekly templates');
    await press(user, 'New template');
    await user.type(screen.getByLabelText('New template name'), 'Standard week');
    await press(user, 'Create');
    expect(await cell('Sunday Morning')).toHaveTextContent("Doesn't run");

    await press(user, 'New template');
    await user.type(screen.getByLabelText('New template name'), 'Holiday week');
    await press(user, 'Create');
    await press(user, 'Make default');
    await waitFor(() => expect(state.weeklyTemplates.find((t) => t.name === 'Holiday week')?.isDefault).toBe(true));
    expect(state.weeklyTemplates.find((t) => t.name === 'Standard week')?.isDefault).toBe(false);

    await user.selectOptions(screen.getByLabelText('Template'), 'Standard week');
    await press(user, 'Archive');
    await waitFor(() => expect(screen.getByLabelText('Template')).toHaveTextContent('Holiday week (default)'));
    expect(screen.getByLabelText('Template')).not.toHaveTextContent('Standard week');
  });

  it("isn't open to employees", async () => {
    startApp({ signedInAs: 'bob@example.com', path: setup() });
    expect(await screen.findByText('Only store admins can open this page.')).toBeInTheDocument();
  });
});

describe('setting up a new store, start to finish (AD-10, AD-13, AD-16, AD-08)', () => {
  it('goes from an empty store to roles, shifts, a template and a qualified team member', async () => {
    const state = seedState();
    const store = addStore(state, "Erin's Cafe", [[IDS.alice, 'ADMIN'], [IDS.bob, 'EMPLOYEE']]);
    const { user } = startApp({ state, signedInAs: 'alice@example.com', path: setup(store.id) });

    expect(await screen.findByText(/No work types yet/)).toBeInTheDocument();
    for (const name of ['Barista', 'Cashier']) {
      await user.type(screen.getByLabelText('Name'), name);
      await press(user, 'Add work type');
      await screen.findByText(name);
    }

    await tab(user, 'Shift types');
    await press(user, 'Add a shift type');
    await user.type(screen.getByLabelText('Name'), 'Opening');
    await user.type(screen.getByLabelText('Monday start'), '07:00');
    await user.type(screen.getByLabelText('Monday end'), '12:00');
    await press(user, 'Copy Monday to every day');
    await user.click(screen.getByRole('checkbox', { name: 'Barista' })); // only Baristas open
    await press(user, 'Save');
    expect(await cell('Opening on Sunday')).toHaveTextContent('07:00–12:00');
    expect(await screen.findByLabelText('Who can work Opening')).toHaveTextContent('Barista');

    await tab(user, 'Weekly templates');
    await press(user, 'New template');
    await user.type(screen.getByLabelText('New template name'), 'Normal week');
    await press(user, 'Create');
    for (const day of ['Monday', 'Tuesday']) {
      const add = within(await cell(`${day} Opening`)).getByRole('combobox');
      expect(within(add).queryByRole('option', { name: 'Cashier' })).not.toBeInTheDocument(); // not allowed on Opening
      await user.selectOptions(add, 'Barista');
      await user.selectOptions(add, 'Barista');
    }
    await press(user, 'Save');
    await waitFor(() => expect(state.weeklyTemplates.find((t) => t.storeId === store.id)?.requirements).toEqual([
      expect.objectContaining({ dayOfWeek: 'MONDAY', requiredCount: 2 }), expect.objectContaining({ dayOfWeek: 'TUESDAY', requiredCount: 2 })]));

    await user.click(screen.getByRole('link', { name: 'Team' }));
    await user.click(await screen.findByRole('button', { name: 'Edit Bob Martinez' }));
    await user.click(screen.getByRole('checkbox', { name: 'Barista' }));
    await press(user, 'Save');
    await waitFor(() => expect(state.qualifications.filter((q) => q.storeId === store.id && q.userId === IDS.bob)).toHaveLength(1));
  });
});
