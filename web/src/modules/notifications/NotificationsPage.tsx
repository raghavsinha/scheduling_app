import { useState } from 'react';
import { useNotificationActions, useNotifications } from './api';
import { Button, Empty, Loader, PageHeader } from '@/ui';

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/** Screen 14: unread first, opening one marks it read, × dismisses it for good. */
export function NotificationsPage() {
  const [filter, setFilter] = useState<'UNREAD' | undefined>('UNREAD');
  const list = useNotifications(filter);
  const { read, readAll, dismiss } = useNotificationActions();
  const [open, setOpen] = useState<string | null>(null);
  return (
    <>
      <PageHeader title="Notifications" actions={<Button onClick={() => readAll.mutate()} disabled={readAll.isPending}>Mark all read</Button>} />
      <div className="row" role="tablist">
        <Button variant={filter ? 'primary' : 'default'} role="tab" aria-selected={!!filter} onClick={() => setFilter('UNREAD')}>Unread</Button>
        <Button variant={filter ? 'default' : 'primary'} role="tab" aria-selected={!filter} onClick={() => setFilter(undefined)}>All</Button>
      </div>
      <Loader query={list}>
        {(items) => items.length === 0 ? <Empty>{filter ? 'No unread notifications.' : 'No notifications.'}</Empty> : (
          <ul className="list">
            {items.map((n) => (
              <li key={n.id}>
                <div className="spread" style={{ alignItems: 'flex-start' }}>
                  <button type="button" className="btn link" style={{ textAlign: 'left', color: 'inherit', flex: 1 }} aria-expanded={open === n.id}
                    onClick={() => { setOpen(open === n.id ? null : n.id); if (n.state === 'UNREAD') read.mutate(n.id); }}>
                    <strong style={{ fontWeight: n.state === 'UNREAD' ? 600 : 400 }}>{n.title}</strong>
                    <div className="muted small">{when(n.createdAt)}</div>
                  </button>
                  <Button variant="link" aria-label={`Dismiss ${n.title}`} onClick={() => dismiss.mutate(n.id)}>×</Button>
                </div>
                {open === n.id && <p style={{ whiteSpace: 'pre-wrap', marginTop: 8 }}>{n.body}</p>}
              </li>
            ))}
          </ul>
        )}
      </Loader>
    </>
  );
}
