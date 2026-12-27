import { Link, useParams } from 'react-router';
import { useStore } from '@/app/store';
import { Empty, Loader, PageHeader } from '@/ui';
import { scheduleRange, unfilled, useSchedule } from './api';

/** Placeholder for the builder (screen 11), so a new draft has somewhere to land. */
export function SchedulePage() {
  const { scheduleId = '' } = useParams();
  const { storeId } = useStore();
  const schedule = useSchedule(scheduleId);
  return (
    <Loader query={schedule}>
      {(s) => {
        return (
          <>
            <Link to={`/stores/${storeId}/schedules`} className="small">← Schedules</Link>
            <PageHeader title={scheduleRange(s)} subtitle={`${s.status === 'DRAFT' ? 'Draft' : s.status === 'PUBLISHED' ? 'Published' : 'Archived'} · ${s.weeks.length} ${s.weeks.length === 1 ? 'week' : 'weeks'} · ${unfilled(s)} unfilled`} />
            <Empty>The builder is the next screen being built.</Empty>
          </>
        );
      }}
    </Loader>
  );
}
