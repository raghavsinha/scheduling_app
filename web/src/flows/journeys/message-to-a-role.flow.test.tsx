/**
 * One message to a work type, followed across people: Alice writes to the Teamakers; Bob, a
 * Teamaker, finds it on the bell and opens it; Carol, who isn't one, gets nothing; Alice's sent
 * list shows that one of the two has read it.
 * Screens: Messages (15), Notifications (14).
 * Stories: AD-49b, SH-13.
 */
import { screen, within } from '@testing-library/react';
import { signInTo, startApp, topBar } from '@/test/flow';

type User = ReturnType<typeof startApp>['user'];
const go = async (user: User, link: string) => user.click(await within(await screen.findByRole('navigation', { name: 'Main' })).findByRole('link', { name: link }));
const signOut = async (user: User) => user.click((await topBar()).getByRole('button', { name: 'Sign out' }));

it('reaches the Teamakers only, and shows who has read it', async () => {
  const { user } = startApp();

  // Alice writes to everyone qualified as a Teamaker.
  await signInTo(user, 'alice@example.com');
  await go(user, 'Messages');
  await user.click(await screen.findByRole('radio', { name: 'Work types' }));
  await user.click(await screen.findByRole('checkbox', { name: 'Teamaker (2)' }));
  await user.type(screen.getByRole('textbox', { name: 'Subject' }), 'New recipe');
  await user.type(screen.getByRole('textbox', { name: 'Message' }), 'Brown sugar boba from Monday.');
  await user.click(screen.getByRole('button', { name: 'Send to 2 people' }));
  await screen.findByText('Sent to 2 people.');
  await signOut(user);

  // Bob, a Teamaker, opens it from the bell.
  await signInTo(user, 'bob@example.com');
  await user.click(await (await topBar()).findByRole('link', { name: 'Notifications, 1 unread' }));
  await user.click(await screen.findByRole('button', { name: /^New recipe/ }));
  expect(await screen.findByText('Brown sugar boba from Monday.')).toBeInTheDocument();
  await signOut(user);

  // Carol isn't a Teamaker, so there's nothing for her.
  await signInTo(user, 'carol@example.com');
  expect(await (await topBar()).findByRole('link', { name: 'Notifications' })).toBeInTheDocument();
  await signOut(user);

  // Alice sees one of the two has read it.
  await signInTo(user, 'alice@example.com');
  await go(user, 'Messages');
  const row = await screen.findByRole('row', { name: /^New recipe/ });
  expect(within(row).getByRole('cell', { name: 'Teamaker (2)' })).toBeInTheDocument();
  expect(within(row).getByRole('cell', { name: '1 of 2' })).toBeInTheDocument();
}, 15_000);
