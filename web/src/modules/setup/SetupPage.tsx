import { useState } from 'react';
import { PageHeader } from '@/ui';
import { WorkTypesTab } from './WorkTypesTab';
import { ShiftTypesTab } from './ShiftTypesTab';
import { TemplatesTab } from './TemplatesTab';

const TABS = [
  { id: 'work', label: 'Work types', Tab: WorkTypesTab },
  { id: 'shifts', label: 'Shift types', Tab: ShiftTypesTab },
  { id: 'templates', label: 'Weekly templates', Tab: TemplatesTab },
] as const;

/** Screen 8: what work there is, when shifts run, and who a normal week needs. */
export function SetupPage() {
  const [tab, setTab] = useState<(typeof TABS)[number]['id']>('work');
  const { Tab } = TABS.find((t) => t.id === tab)!;
  return (
    <>
      <PageHeader title="Setup" subtitle="What work there is, when shifts run, and who a normal week needs." />
      <div className="tabs" role="tablist">
        {TABS.map((t) => <button key={t.id} type="button" role="tab" aria-selected={t.id === tab} onClick={() => setTab(t.id)}>{t.label}</button>)}
      </div>
      <div role="tabpanel" aria-label={TABS.find((t) => t.id === tab)!.label}><Tab /></div>
    </>
  );
}
