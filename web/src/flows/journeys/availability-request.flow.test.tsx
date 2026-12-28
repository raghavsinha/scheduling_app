/**
 * One availability request, followed across screens and people: the admin opens a period, employees
 * hear about it from the bell and answer, the admin sees who has answered and reminds the rest,
 * and closing the period freezes everyone's answers.
 * Screens: Availability periods (9), Notifications (14), My availability (6).
 * Stories: AD-21, AD-49, SH-13, EM-01, EM-03, EM-04, AD-26, AD-49a, AD-24, EM-05.
 */
import { screen, waitFor, within } from '@testing-library/react';
import { signInTo, startApp, topBar } from '@/test/flow';
import { IDS } from '@/test/backend/seed';

type User = ReturnType<typeof startApp>['user'];
const press = async (user: User, name: string | RegExp) => user.click(await screen.findByRole('button', { name }));
const go = async (user: User, link: string) => user.click(await within(await screen.findByRole('navigation', { name: 'Main' })).findByRole('link', { name: link }));
const signOut = async (user: User) => user.click((await topBar()).getByRole('button', { name: 'Sign out' }));
const bell = async (unread: number) => (await topBar()).findByRole('link', { name: `Notifications, ${unread} unread` });
const morning = (day: string) => screen.findByRole('button', { name: `Morning on ${day}, 10:00 to 14:00` });

it('goes from an open period to answers, a reminder and a closed period', async () => {
  const { user, state } = startApp();

  // Alice, the admin, opens a period.
  await signInTo(user, 'alice@example.com');
  await go(user, 'Availability');
  await screen.findByRole('heading', { name: 'Availability periods' });
  await user.type(screen.getByLabelText('From'), '2027-01-04');
  await user.type(screen.getByLabelText('To'), '2027-01-31');
  await press(user, 'Create period');
  await screen.findByRole('cell', { name: '4 Jan – 31 Jan' });
  await signOut(user);

  // Bob sees the request on the bell, reads it, and answers.
  await signInTo(user, 'bob@example.com');
  await user.click(await bell(1));
  await user.click(await screen.findByRole('button', { name: /^Availability requested: 2027-01-04 to 2027-01-31/ }));
  expect(await screen.findByText(/Please tell us when you can work from 2027-01-04 to 2027-01-31/)).toBeInTheDocument();
  await go(user, 'My availability');
  await user.click(await morning('Monday'));
  await user.click(await morning('Tuesday'));
  await press(user, 'At least: more');
  await press(user, 'At least: more');
  await press(user, 'At most: more');
  await press(user, 'At most: more');
  await press(user, 'At most: more');
  await press(user, 'Save availability');
  await screen.findByText('Availability saved.');
  await signOut(user);

  // Alice sees Bob's answer and reminds the two who haven't answered.
  await signInTo(user, 'alice@example.com');
  await go(user, 'Availability');
  const row = (await screen.findByRole('cell', { name: '4 Jan – 31 Jan' })).closest('tr')!;
  await waitFor(() => expect(within(row).getByText('1 of 4')).toBeInTheDocument());
  const submitted = await screen.findByRole('region', { name: 'Submitted' });
  expect(await within(submitted).findByText(/wants 2–4 shifts a week · 2 shifts picked/)).toBeInTheDocument();
  await press(user, 'Send a reminder to 2 people');
  await screen.findByText('Reminder sent to 2 people.');
  await signOut(user);

  // David gets the reminder (and the original request) and answers too.
  await signInTo(user, 'david@example.com');
  await user.click(await bell(2));
  expect(await screen.findByRole('button', { name: /^Reminder: send your availability for 2027-01-04 to 2027-01-31/ })).toBeInTheDocument();
  await go(user, 'My availability');
  await user.click(await morning('Saturday'));
  await press(user, 'Save availability');
  await screen.findByText('Availability saved.');
  await signOut(user);

  // Alice closes the period with two answers in.
  await signInTo(user, 'alice@example.com');
  await go(user, 'Availability');
  const closing = (await screen.findByRole('cell', { name: '4 Jan – 31 Jan' })).closest('tr')!;
  await waitFor(() => expect(within(closing).getByText('2 of 4')).toBeInTheDocument());
  await press(user, 'Close 4 Jan – 31 Jan');
  await waitFor(() => expect(within(closing).getByText('Closed')).toBeInTheDocument());
  await signOut(user);

  // Bob can still read what he sent, but can't change it.
  await signInTo(user, 'bob@example.com');
  await go(user, 'My availability');
  expect(await screen.findByText(/This period is closed. Here's what was sent./)).toBeInTheDocument();
  expect(await morning('Monday')).toHaveAttribute('aria-pressed', 'true');
  expect(await morning('Monday')).toBeDisabled();
  expect(state.submissions.map((s) => s.userId).sort()).toEqual([IDS.bob, IDS.david].sort());
});
