import type { WorkType } from '@/app/data';

const PALETTE = ['#ddf4ff', '#dafbe1', '#fff8c5', '#ffebe9', '#fbefff', '#ffeff7', '#e7f3e8', '#eef1f6'];
/** Each work type's tile colour, by its place in the full list (archived included) so colours don't shift. */
export const tileColor = (all: WorkType[], id: string) => PALETTE[Math.max(0, all.findIndex((w) => w.id === id)) % PALETTE.length];
