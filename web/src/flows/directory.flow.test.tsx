/**
 * The staff directory: employees see who works at the store, who runs it, and each person's work types.
 * Stories: SH-10. Data: the seed (Alice owns and administers it; Bob and David are Teamakers; Carol isn't).
 */
import { screen, within } from '@testing-library/react';
import { startApp } from '@/test/flow';
import { IDS, seedState } from '@/test/backend/seed';

const staff = `/stores/${IDS.teaShop}/staff`;
const tile = (name: string) => within(screen.getByText(name).closest('li') as HTMLElement);

describe('the staff directory (SH-10)', () => {
  it('lists everyone, owner first, then admins, with their work types', async () => {
    const state = seedState();
    state.memberships.find((m) => m.userId === IDS.david)!.userType = 'ADMIN';
    startApp({ state, signedInAs: 'bob@example.com', path: staff });
    const list = within(await screen.findByRole('list', { name: 'Staff' }));
    expect(list.getAllByRole('listitem').map((li) => li.querySelector('strong')!.textContent))
      .toEqual(['Alice Chen', 'David Kim', 'Bob Martinez (you)', 'Carol Patel']);
    expect(tile('Alice Chen').getByText('Owner')).toBeInTheDocument();
    expect(tile('David Kim').getByText('Admin')).toBeInTheDocument();
    expect(tile('Bob Martinez').queryByText(/^(Admin|Owner)$/)).not.toBeInTheDocument();
    expect(tile('Bob Martinez').getByText('Teamaker')).toBeInTheDocument();
    expect(tile('Carol Patel').getByText('No work types yet')).toBeInTheDocument();
    expect(screen.queryByText('bob@example.com')).not.toBeInTheDocument(); // names, roles and work types only
  });

  it('is in the menu for employees, and a tab of its own on phones', async () => {
    const { user } = startApp({ signedInAs: 'carol@example.com', path: `/stores/${IDS.teaShop}/shifts` });
    expect(within(await screen.findByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Staff' })).toBeInTheDocument();
    const tabs = within(screen.getByRole('navigation', { name: 'Tabs' }));
    expect(tabs.queryByRole('button', { name: 'More' })).not.toBeInTheDocument();
    await user.click(tabs.getByRole('link', { name: 'Staff' }));
    expect(await screen.findByRole('heading', { name: 'Staff' })).toBeInTheDocument();
  });
});
