/**
 * One cover, followed across screens and people: Bob asks David from his shift's page, David hears
 * about it on My shifts and accepts on Covers, and the shift moves: on David's week and off Bob's.
 * Screens: My shifts (3), Shift detail (4), Covers (5).
 * Stories: EM-11, EM-14, EM-19, EM-23, EM-21.
 */
import { screen, waitFor, within } from '@testing-library/react';
import { signInTo, startApp, topBar } from '@/test/flow';
import { IDS, seedState } from '@/test/backend/seed';
import { addSchedule } from '@/test/backend/scenarios';

type User = ReturnType<typeof startApp>['user'];
const go = async (user: User, link: string) => user.click(await within(await screen.findByRole('navigation', { name: 'Main' })).findByRole('link', { name: link }));
const signOut = async (user: User) => user.click((await topBar()).getByRole('button', { name: 'Sign out' }));
const monday = () => screen.findByRole('listitem', { name: 'Monday 4 Mar, 10:00 – 14:00' });

it('moves a shift from Bob to David once David accepts', async () => {
  const state = seedState();
  addSchedule(state, IDS.teaShop, ['2030-03-04'], { status: 'PUBLISHED', people: [IDS.bob, IDS.david] });
  const { user } = startApp({ state });

  // Bob asks David to cover his Monday.
  await signInTo(user, 'bob@example.com');
  await go(user, 'My shifts');
  await user.click(within(await monday()).getByRole('link'));
  await screen.findByRole('option', { name: 'David Kim' }); // once we know who can take it
  await user.selectOptions(await screen.findByRole('combobox', { name: 'Ask' }), 'David Kim');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Send request' })).toBeEnabled());
  await user.click(screen.getByRole('button', { name: 'Send request' }));
  await user.click(await screen.findByRole('link', { name: 'Change or cancel it on Covers' }));
  expect(await within(await screen.findByRole('listitem', { name: /^Monday 4 Mar/ })).findByText('Waiting for David to answer.')).toBeInTheDocument();
  await signOut(user);

  // David sees the ask on My shifts and accepts it.
  await signInTo(user, 'david@example.com');
  await go(user, 'My shifts');
  await user.click(await screen.findByRole('link', { name: /Bob asked you to cover Mon 4 Mar/ }));
  await user.click(within(await screen.findByRole('listitem', { name: /^Bob asks you to cover/ })).getByRole('button', { name: 'Accept' }));
  await screen.findByText('Nobody has asked you to cover or swap right now.');
  await go(user, 'My shifts');
  expect(await monday()).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: /asked you to cover/ })).not.toBeInTheDocument();
  await signOut(user);

  // Bob's Monday is gone, and Covers says who took it.
  await signInTo(user, 'bob@example.com');
  await go(user, 'My shifts');
  expect(await screen.findByText(/^No upcoming shifts\./)).toBeInTheDocument(); // Monday was his only one
  await go(user, 'Covers');
  await user.click(await screen.findByRole('tab', { name: /^Mine/ }));
  const done = await screen.findByRole('listitem', { name: /^Monday 4 Mar/ });
  expect(done).toHaveTextContent('Done');
  expect(done).toHaveTextContent('David took it.');
}, 15_000);
