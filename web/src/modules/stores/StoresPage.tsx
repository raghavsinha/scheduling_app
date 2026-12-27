import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useApi } from '@/services/context';
import { useMe } from '@/app/me';
import { useSignOut } from '@/app/session';
import { unwrap, errorMessage } from '@/lib/api';
import { Badge, Banner, Button, Card, Field, Loader, PageHeader, TextInput } from '@/ui';

/** The store picker and "create a store". With exactly one store, / goes straight into it. */
export function StoresPage({ skipIfOne = false }: { skipIfOne?: boolean }) {
  const me = useMe();
  const signOut = useSignOut(); // the picker has no top bar, and someone with no store must still be able to leave
  return (
    <div className="center-screen">
      <Loader query={me}>
        {(data) => {
          if (skipIfOne && data.memberships.length === 1) return <Navigate to={`/stores/${data.memberships[0].store.id}`} replace />;
          return (
            <div className="stack">
              <PageHeader title="Your stores" subtitle={`Hi ${data.user.name.split(' ')[0]}. Pick a store to open.`} actions={<Button variant="link" onClick={signOut}>Sign out</Button>} />
              {data.memberships.length > 0 ? (
                <ul className="list">
                  {data.memberships.map((m) => (
                    <li key={m.store.id}>
                      <Link className="item spread" to={`/stores/${m.store.id}`}>
                        <span>{m.store.name}</span>
                        <Badge tone={m.userType === 'ADMIN' ? 'accent' : undefined}>{m.userType === 'ADMIN' ? 'Admin' : 'Employee'}</Badge>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : <p className="muted">You aren't in any store yet. Ask your manager to add your email, or create a store.</p>}
              <CreateStore />
            </div>
          );
        }}
      </Loader>
    </div>
  );
}

function CreateStore() {
  const api = useApi();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const create = useMutation({
    // The browser's time zone is the best first guess; it can be changed in store settings.
    mutationFn: () => unwrap(api.POST('/stores', { body: { name: name.trim(), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone } })),
    onSuccess: async (store) => {
      await queryClient.invalidateQueries({ queryKey: ['me'] });
      navigate(`/stores/${store.id}`);
    },
  });
  return (
    <Card title="Create a store">
      <form className="stack" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
        <Field label="Store name" hint="You'll be its owner and first admin.">
          <TextInput required value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        {create.error && <Banner tone="error">{errorMessage(create.error)}</Banner>}
        <Button type="submit" variant="primary" disabled={!name.trim() || create.isPending}>Create store</Button>
      </form>
    </Card>
  );
}
