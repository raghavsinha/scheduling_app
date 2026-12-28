import { useStore } from '@/app/store';
import { useMembers, type Member } from '@/app/data';
import { Badge, Loader, PageHeader } from '@/ui';

/** Who works here: the owner, then admins, then everyone else, each by name, with the work types they're qualified for. */
export function DirectoryPage() {
  const members = useMembers();
  const { store, userId: me } = useStore();
  const rank = (m: Member) => (m.userId === store.ownerUserId ? 0 : m.userType === 'ADMIN' ? 1 : 2);
  return (
    <Loader query={members}>
      {(list) => {
        const people = [...list].sort((a, b) => rank(a) - rank(b) || a.user.name.localeCompare(b.user.name));
        return (
          <>
            <PageHeader title="Staff" subtitle={`${people.length} ${people.length === 1 ? 'person works' : 'people work'} at ${store.name}.`} />
            <ul className="directory" aria-label="Staff">
              {people.map((m) => {
                const roles = m.workTypes.filter((w) => !w.archived);
                return (
                  <li key={m.userId} className="card person">
                    <div className="spread">
                      <strong>{m.user.name}{m.userId === me && <span className="muted small"> (you)</span>}</strong>
                      {m.userId === store.ownerUserId ? <Badge tone="accent">Owner</Badge> : m.userType === 'ADMIN' && <Badge tone="accent">Admin</Badge>}
                    </div>
                    <div className="row" aria-label={`${m.user.name}'s work types`}>
                      {roles.length ? roles.map((w) => <Badge key={w.id}>{w.name}</Badge>) : <span className="muted small">No work types yet</span>}
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        );
      }}
    </Loader>
  );
}
