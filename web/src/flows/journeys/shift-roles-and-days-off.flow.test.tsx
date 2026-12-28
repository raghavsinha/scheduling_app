/**
 * Who may work a shift, from Setup to availability: the admin adds a Cashier-only Opening shift and
 * qualifies Carol as a Cashier; Carol sees Opening (and only Opening), picks it and marks a day off;
 * Bob, a Teamaker, never sees Opening; the admin reads both answers.
 * Screens: Setup (8), Team (7), Availability periods (9), My availability (6).
 * Stories: AD-10, AD-13, AD-13a, AD-08, AD-21, EM-03, EM-02a, AD-26.
 */
import { screen, within } from '@testing-library/react';
import { signInTo, startApp, topBar } from '@/test/flow';
import { IDS } from '@/test/backend/seed';

type User = ReturnType<typeof startApp>['user'];
const press = async (user: User, name: string) => user.click(await screen.findByRole('button', { name }));
const go = async (user: User, link: string) => user.click(await within(await screen.findByRole('navigation', { name: 'Main' })).findByRole('link', { name: link }));
const signOut = async (user: User) => user.click((await topBar()).getByRole('button', { name: 'Sign out' }));

it('limits a shift to Cashiers, so only Cashiers can pick it, and shows days off to the admin', async () => {
  const { user, state } = startApp();

  // Alice adds a Cashier role, a Cashier-only Opening shift on Mondays, and makes Carol a Cashier.
  await signInTo(user, 'alice@example.com');
  await go(user, 'Setup');
  await user.type(await screen.findByLabelText('Name'), 'Cashier');
  await press(user, 'Add work type');
  await screen.findByText('Cashier');
  await user.click(screen.getByRole('tab', { name: 'Shift types' }));
  await press(user, 'Add a shift type');
  await user.type(screen.getByLabelText('Name'), 'Opening');
  await user.type(screen.getByLabelText('Monday start'), '07:00');
  await user.type(screen.getByLabelText('Monday end'), '10:00');
  await user.click(screen.getByRole('checkbox', { name: 'Cashier' }));
  await press(user, 'Save');
  expect(await screen.findByLabelText('Who can work Opening')).toHaveTextContent('Cashier');
  await go(user, 'Team');
  await press(user, 'Edit Carol Patel');
  await user.click(screen.getByRole('checkbox', { name: 'Cashier' }));
  await press(user, 'Save');
  await screen.findByText('Cashier', { selector: 'td *, td' });

  // …and asks for availability.
  await go(user, 'Availability');
  await user.type(await screen.findByLabelText('From'), '2030-01-07');
  await user.type(screen.getByLabelText('To'), '2030-01-13');
  await press(user, 'Create period');
  await screen.findByRole('cell', { name: '7 Jan – 13 Jan' });
  await signOut(user);

  // Carol sees only Opening, picks it, and can't work on the Friday.
  await signInTo(user, 'carol@example.com');
  await user.click(await screen.findByRole('link', { name: /Availability is open/ })); // from My shifts, their home
  await user.click(await screen.findByRole('button', { name: 'Opening on Monday, 07:00 to 10:00' }));
  expect(screen.queryByRole('button', { name: /^Morning/ })).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: "Can't work Fri 11 Jan" }));
  await press(user, 'Save availability');
  await screen.findByText('Availability saved.');
  await signOut(user);

  // Bob, a Teamaker, sees Morning but never Opening.
  await signInTo(user, 'bob@example.com');
  await go(user, 'My availability'); // already answered, so no nudge
  expect(await screen.findByRole('button', { name: 'Morning on Monday, 10:00 to 14:00' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /^Opening/ })).not.toBeInTheDocument();
  await signOut(user);

  // Alice sees Carol's pick and her day off.
  await signInTo(user, 'alice@example.com');
  await go(user, 'Availability');
  const submitted = await screen.findByRole('region', { name: 'Submitted' });
  expect(await within(submitted).findByText(/no preference on how many · 1 shift picked · 1 day off/)).toBeInTheDocument();
  expect(state.submissions.find((s) => s.userId === IDS.carol)).toMatchObject({ unavailableDates: ['2030-01-11'] });
});
