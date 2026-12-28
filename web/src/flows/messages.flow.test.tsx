/**
 * Messages: an admin writes to everyone, the admins, the employees, whoever holds chosen work
 * types, or chosen people, and sees what was sent with how many have read it.
 * Stories: AD-49b (USER_STORIES.md). Data: the seed (Alice is the only admin; Bob and David are
 * Teamakers, Carol isn't).
 */
import { screen, waitFor, within } from '@testing-library/react';
import { startApp } from '@/test/flow';
import { IDS } from '@/test/backend/seed';

type User = ReturnType<typeof startApp>['user'];
const messages = `/stores/${IDS.teaShop}/messages`;
const write = async (user: User, subject: string, body: string) => {
  await user.type(await screen.findByRole('textbox', { name: 'Subject' }), subject);
  await user.type(screen.getByRole('textbox', { name: 'Message' }), body);
};
const sentRow = (subject: string) => screen.findByRole('row', { name: new RegExp(`^${subject}`) });

describe('writing to the team (AD-49b)', () => {
  it('counts who each audience reaches, leaving out the sender', async () => {
    const { user } = startApp({ signedInAs: 'alice@example.com', path: messages });
    await write(user, 'Hello', 'Hi all.');
    expect(await screen.findByRole('button', { name: 'Send to 3 people' })).toBeEnabled(); // Everyone
    await user.click(screen.getByRole('radio', { name: 'Admins' }));
    expect(screen.getByRole('button', { name: 'Send to 0 people' })).toBeDisabled(); // only Alice
    await user.click(screen.getByRole('radio', { name: 'Employees' }));
    expect(screen.getByRole('button', { name: 'Send to 3 people' })).toBeEnabled();
  });

  it('sends to everyone qualified for chosen work types', async () => {
    const { user, state } = startApp({ signedInAs: 'alice@example.com', path: messages });
    await user.click(await screen.findByRole('radio', { name: 'Work types' }));
    await user.click(await screen.findByRole('checkbox', { name: 'Teamaker (2)' }));
    await write(user, 'New recipe', 'Brown sugar boba from Monday.');
    await user.click(screen.getByRole('button', { name: 'Send to 2 people' }));
    expect(await screen.findByText('Sent to 2 people.')).toBeInTheDocument();
    expect(state.notifications.filter((n) => n.type === 'MESSAGE').map((n) => n.recipientUserId).sort()).toEqual([IDS.bob, IDS.david].sort()); // not Carol
    const row = await sentRow('New recipe');
    expect(within(row).getByRole('cell', { name: 'Teamaker (2)' })).toBeInTheDocument();
    expect(within(row).getByRole('cell', { name: '0 of 2' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Subject' })).toHaveValue(''); // ready for the next one
  });

  it('sends to chosen people, who can be taken off again', async () => {
    const { user, state } = startApp({ signedInAs: 'alice@example.com', path: messages });
    await user.click(await screen.findByRole('radio', { name: 'Choose people' }));
    const add = screen.getByRole('combobox', { name: 'Add a person' });
    expect(within(add).queryByRole('option', { name: 'Alice Chen' })).not.toBeInTheDocument();
    await user.selectOptions(add, 'Carol Patel');
    await user.selectOptions(add, 'Bob Martinez');
    await user.click(within(screen.getByRole('list', { name: 'Chosen people' })).getByRole('button', { name: 'Remove Bob Martinez' }));
    await write(user, 'Sunday', 'Can you open?');
    await user.click(screen.getByRole('button', { name: 'Send to 1 person' }));
    expect(within(await sentRow('Sunday')).getByRole('cell', { name: 'Carol (1)' })).toBeInTheDocument();
    expect(state.messages[0]).toMatchObject({ audience: 'USERS', audienceIds: [IDS.carol] });
  });

  it('sends the admin a copy when asked, without counting it', async () => {
    const { user, state } = startApp({ signedInAs: 'alice@example.com', path: messages });
    await write(user, 'Holiday hours', 'Closed on the 1st.');
    await user.click(screen.getByRole('checkbox', { name: 'Send me a copy' }));
    await user.click(screen.getByRole('button', { name: 'Send to 3 people and me' }));
    expect(await screen.findByText('Sent to 3 people, and a copy to you.')).toBeInTheDocument();
    expect(state.notifications.some((n) => n.type === 'MESSAGE' && n.recipientUserId === IDS.alice)).toBe(true);
    expect(within(await sentRow('Holiday hours')).getByRole('cell', { name: '0 of 3' })).toBeInTheDocument();
  });

  it('lets an admin send only to themselves, to try the email', async () => {
    const { user, state } = startApp({ signedInAs: 'alice@example.com', path: messages });
    await user.click(await screen.findByRole('radio', { name: 'Admins' }));
    await write(user, 'Test', 'Does this arrive?');
    expect(screen.getByRole('button', { name: 'Send to 0 people' })).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: 'Send me a copy' }));
    await user.click(screen.getByRole('button', { name: 'Send to just me' }));
    expect(await screen.findByText('Sent to you.')).toBeInTheDocument();
    expect(state.notifications.filter((n) => n.type === 'MESSAGE').map((n) => n.recipientUserId)).toEqual([IDS.alice]);
  });

  it('needs a subject and a message', async () => {
    const { user } = startApp({ signedInAs: 'alice@example.com', path: messages });
    const send = await screen.findByRole('button', { name: 'Send to 3 people' });
    expect(send).toBeDisabled();
    await user.type(screen.getByRole('textbox', { name: 'Subject' }), 'Hello');
    expect(send).toBeDisabled();
    await user.type(screen.getByRole('textbox', { name: 'Message' }), '   ');
    expect(send).toBeDisabled();
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'Hi');
    await waitFor(() => expect(send).toBeEnabled());
  });

  it("isn't open to employees", async () => {
    startApp({ signedInAs: 'bob@example.com', path: messages });
    expect(await screen.findByText('Only store admins can open this page.')).toBeInTheDocument();
  });
});
