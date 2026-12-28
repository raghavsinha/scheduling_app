/**
 * The first schedule, start to finish: the admin asks for availability, an employee answers, the
 * admin lays out a normal week in Setup, starts a draft from it, fills it in the builder (the
 * employee who picked the shift is starred), publishes despite an empty slot, and the employee
 * hears about it.
 * Screens: Schedules (10), Availability periods (9), My availability (6), Setup (8), builder (11),
 * Notifications (14).
 * Stories: AD-21, EM-03, AD-16, AD-17, AD-28, AD-29, AD-31, AD-34, AD-35, AD-41, AD-42.
 */
import { screen, within } from '@testing-library/react';
import { signInTo, startApp, topBar } from '@/test/flow';

type User = ReturnType<typeof startApp>['user'];
const press = async (user: User, name: string) => user.click(await screen.findByRole('button', { name }));
const go = async (user: User, link: string) => user.click(await within(await screen.findByRole('navigation', { name: 'Main' })).findByRole('link', { name: link }));
const signOut = async (user: User) => user.click((await topBar()).getByRole('button', { name: 'Sign out' }));
const cell = async (name: string) => screen.findByRole('cell', { name });

it('goes from asking for availability to a first draft built from a template', async () => {
  const { user, state } = startApp();

  // Alice lands on Schedules, which is empty, and asks for availability first.
  await signInTo(user, 'alice@example.com');
  expect(await screen.findByText('No schedules yet. Start one with New schedule.')).toBeInTheDocument();
  await go(user, 'Availability');
  await user.type(await screen.findByLabelText('From'), '2030-01-07');
  await user.type(screen.getByLabelText('To'), '2030-01-13');
  await press(user, 'Create period');
  await cell('7 Jan – 13 Jan');
  await signOut(user);

  // Bob answers.
  await signInTo(user, 'bob@example.com');
  await user.click(await screen.findByRole('link', { name: /Availability is open/ })); // from My shifts, their home
  await user.click(await screen.findByRole('button', { name: 'Morning on Monday, 10:00 to 14:00' }));
  await press(user, 'Save availability');
  await screen.findByText('Availability saved.');
  await signOut(user);

  // Alice sees one answer in, then lays out a normal week: two Teamakers on Monday mornings.
  await signInTo(user, 'alice@example.com');
  expect((await screen.findByText('Availability answers in')).nextSibling).toHaveTextContent('1 of 4');
  await go(user, 'Setup');
  await user.click(await screen.findByRole('tab', { name: 'Weekly templates' }));
  await press(user, 'New template');
  await user.type(screen.getByLabelText('New template name'), 'Standard week');
  await press(user, 'Create');
  const monday = await cell('Monday Morning');
  await user.selectOptions(within(monday).getByRole('combobox', { name: 'Add a role to Monday Morning' }), 'Teamaker');
  await user.selectOptions(within(monday).getByRole('combobox', { name: 'Add a role to Monday Morning' }), 'Teamaker');
  await press(user, 'Save');
  await screen.findByText(/^Saved/);

  // Back on Schedules, a one-week draft from that template has Monday's two empty slots.
  await go(user, 'Schedules');
  await press(user, 'New schedule');
  const first = await screen.findByLabelText('First Monday');
  await user.clear(first);
  await user.type(first, '2030-01-07');
  await user.selectOptions(screen.getByLabelText('Weeks'), '1');
  expect(screen.getByLabelText('Template')).toHaveDisplayValue('Standard week (default)');
  await press(user, 'Create draft');
  expect(await screen.findByText('Draft · 1 week · 2 unfilled')).toBeInTheDocument();
  expect(state.schedules[0].weeks[0].days[0].assignments).toHaveLength(2);
  await user.click(screen.getByRole('link', { name: '← Schedules' }));
  expect((await screen.findByText('Unfilled slots in drafts')).nextSibling).toHaveTextContent('2');

  // In the builder, Bob (who picked Monday mornings) is the starred best fit for the first slot.
  await user.click(await screen.findByRole('link', { name: /^Open/ }));
  await user.click((await screen.findAllByRole('button', { name: /^Monday Morning Teamaker: empty/ }))[0]);
  const side = await screen.findByRole('region', { name: 'Selected slot' });
  const can = await within(side).findByRole('region', { name: 'Can take it' });
  expect(within(can).getAllByRole('listitem')[0]).toHaveTextContent('★ Bob Martinez');
  await user.click(within(can).getByRole('button', { name: 'Assign Bob Martinez' }));
  await screen.findByRole('button', { name: 'Monday Morning Teamaker: Bob Martinez' });

  // Alice publishes with the second slot still empty: the issue is shown, not enforced.
  await user.type(screen.getByLabelText('Notes for revision 1'), 'First week. One Monday slot still open.');
  await press(user, 'Publish revision 1');
  const gate = await screen.findByRole('alertdialog', { name: 'Before you go on' });
  expect(gate).toHaveTextContent('Mon 7 Jan · Morning · Teamaker Nobody is assigned.');
  await user.click(within(gate).getByRole('button', { name: 'Publish anyway' }));
  await screen.findByText('Revision 1 published.');
  expect(state.schedules[0]).toMatchObject({ status: 'PUBLISHED', revision: { note: 'First week. One Monday slot still open.' } });
  await signOut(user);

  // Bob hears about it, finds the shift on his home screen, and sees the open slot beside it.
  await signInTo(user, 'bob@example.com');
  const week = await screen.findByRole('region', { name: '7 Jan – 13 Jan' });
  expect(within(week).getByRole('listitem')).toHaveAccessibleName('Monday 7 Jan, 10:00 – 14:00');
  await user.click(screen.getByRole('tab', { name: 'Whole store' }));
  const mondayLines = within(await screen.findByRole('region', { name: 'Monday 7 Jan' })).getAllByRole('listitem');
  expect(mondayLines.map((l) => l.textContent)).toEqual(['10:00 – 14:00YouMorning · Teamaker', '10:00 – 14:00Empty slotMorning · Teamaker']);
  await user.click((await topBar()).getByRole('link', { name: /Notifications/ }));
  expect(await screen.findByText('Schedule published: revision 1 (week of 2030-01-07)')).toBeInTheDocument();
}, 15_000); // the longest journey: four sign-ins across seven screens
