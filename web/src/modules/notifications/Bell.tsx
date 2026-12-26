import { Link } from 'react-router';
import { useStore } from '@/app/store';
import { useUnreadCount } from './api';

/** Top-bar bell with the unread count; links to the notifications page. */
export function Bell() {
  const { storeId } = useStore();
  const count = useUnreadCount().data?.count ?? 0;
  return (
    <Link className="bell" to={`/stores/${storeId}/notifications`} aria-label={count ? `Notifications, ${count} unread` : 'Notifications'}>
      <span aria-hidden>🔔</span>{count > 0 && <span className="count">{count > 99 ? '99+' : count}</span>}
    </Link>
  );
}
