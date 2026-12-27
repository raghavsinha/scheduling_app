import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useApi } from '@/services/context';
import { useStore } from '@/app/store';
import type { ShiftType, WorkType } from '@/app/data';
import { ApiError, unwrap } from '@/lib/api';
import { scheduleKeys, type Assignment, type Schedule } from './api';
import type { Plan } from './dayText';

/**
 * The builder's editing session, all in the browser:
 * - Edits change a local copy of the schedule at once, so the screen never waits on the network.
 * - Changed slots queue up and are saved together, in one all-or-nothing batch, shortly after editing pauses.
 * - Every edit is kept with its "before", for undo and redo. The history lasts as long as the page is open.
 *
 * An edit is a list of puts: "slot X is now this (or gone)". Undo puts the old states back, so undo and redo
 * are just more edits for the queue. Saving sends the difference between what the server has and the local copy.
 */

/** A slot's whole state (null: the slot doesn't exist), and the day it's on. */
export type Put = { id: string; dayId: string; slot: Assignment | null };
export type Edit = { label: string; before: Put[]; after: Put[] };
type BatchBody = {
  deletes: Array<{ assignmentId: string; expectedUpdatedAt: string }>;
  updates: Array<{ assignmentId: string; expectedUpdatedAt: string; userId?: string | null; workTypeId?: string; shiftTypeId?: string | null; startTime?: string; endTime?: string }>;
  creates: Array<{ id: string; scheduleDayId: string; userId: string | null; workTypeId: string; shiftTypeId: string | null; startTime: string; endTime: string }>;
};

/** Debounce after the last edit, the longest a change waits while editing continues, and the retry delay. Tests shorten them. */
export const saveTiming = { quietMs: 700, maxWaitMs: 3000, retryMs: 3000 };

export function findSlot(s: Schedule, id: string): Put | undefined {
  for (const w of s.weeks) for (const d of w.days) {
    const slot = d.assignments.find((a) => a.id === id);
    if (slot) return { id, dayId: d.id, slot };
  }
  return undefined;
}

/** The schedule with these puts applied. Days not touched keep their identity (cheap re-renders). */
export function applyPuts(s: Schedule, puts: Put[]): Schedule {
  if (!puts.length) return s;
  const ids = new Set(puts.map((p) => p.id));
  const byDay = new Map<string, Assignment[]>();
  for (const p of puts) if (p.slot) byDay.set(p.dayId, [...(byDay.get(p.dayId) ?? []), p.slot]);
  return {
    ...s,
    weeks: s.weeks.map((w) => ({
      ...w,
      days: w.days.map((d) => {
        const touched = d.assignments.some((a) => ids.has(a.id)) || byDay.has(d.id);
        return touched ? { ...d, assignments: [...d.assignments.filter((a) => !ids.has(a.id)), ...(byDay.get(d.id) ?? [])] } : d;
      }),
    })),
  };
}

/** The current state of each slot, as puts (to remember for undo). */
const statesOf = (s: Schedule, puts: Put[]): Put[] => puts.map((p) => findSlot(s, p.id) ?? { id: p.id, dayId: p.dayId, slot: null });

const FIELDS = ['userId', 'startTime', 'endTime'] as const;

/** What to send so the server's copy of these slots matches the local one. */
export function diff(base: Schedule, doc: Schedule, ids: Iterable<string>): BatchBody {
  const body: BatchBody = { deletes: [], updates: [], creates: [] };
  const create = (p: Put) => {
    const a = p.slot!;
    body.creates.push({ id: a.id, scheduleDayId: p.dayId, userId: a.userId, workTypeId: a.workType.id, shiftTypeId: a.shiftType?.id ?? null, startTime: a.startTime, endTime: a.endTime });
  };
  for (const id of ids) {
    const b = findSlot(base, id), d = findSlot(doc, id);
    if (b && !d) body.deletes.push({ assignmentId: id, expectedUpdatedAt: b.slot!.updatedAt });
    else if (!b && d) create(d);
    else if (b && d) {
      if (b.dayId !== d.dayId) { // deletes run before creates in the batch, so the same id can move days
        body.deletes.push({ assignmentId: id, expectedUpdatedAt: b.slot!.updatedAt });
        create(d);
        continue;
      }
      const was = b.slot!, now = d.slot!;
      const change: BatchBody['updates'][number] = { assignmentId: id, expectedUpdatedAt: was.updatedAt };
      for (const f of FIELDS) if (was[f] !== now[f]) Object.assign(change, { [f]: now[f] });
      if (was.workType.id !== now.workType.id) change.workTypeId = now.workType.id;
      if ((was.shiftType?.id ?? null) !== (now.shiftType?.id ?? null)) change.shiftTypeId = now.shiftType?.id ?? null;
      if (Object.keys(change).length > 2) body.updates.push(change);
    }
  }
  return body;
}

/** The server's schedule, with the local state of slots that still have unsaved changes laid over it. */
export const overlay = (server: Schedule, doc: Schedule, ids: Iterable<string>) =>
  applyPuts(server, [...ids].map((id) => findSlot(doc, id) ?? { id, dayId: '', slot: null }));

/** The Review tab's plan for a day, as puts on the local copy. */
export function planToPuts(doc: Schedule, dayId: string, plan: Pick<Plan, 'deletes' | 'updates' | 'creates'>, roles: WorkType[], shifts: ShiftType[]): Put[] {
  const role = (id: string) => roles.find((r) => r.id === id)!;
  const shift = (id: string | null | undefined) => (id ? (shifts.find((s) => s.id === id) as unknown as Assignment['shiftType']) ?? null : null);
  const puts: Put[] = plan.deletes.map((d) => ({ id: d.assignmentId, dayId, slot: null }));
  for (const u of plan.updates) {
    const was = findSlot(doc, u.assignmentId)!.slot!;
    puts.push({ id: was.id, dayId, slot: { ...was,
      ...(u.userId !== undefined ? { userId: u.userId ?? null } : {}),
      ...(u.startTime ? { startTime: u.startTime } : {}), ...(u.endTime ? { endTime: u.endTime } : {}),
      ...(u.workTypeId ? { workType: role(u.workTypeId) } : {}),
      ...(u.shiftTypeId !== undefined ? { shiftType: shift(u.shiftTypeId) } : {}) } });
  }
  for (const c of plan.creates) {
    const slot = newSlot({ userId: c.userId ?? null, workType: role(c.workTypeId), shiftType: shift(c.shiftTypeId), startTime: c.startTime, endTime: c.endTime });
    puts.push({ id: slot.id, dayId, slot });
  }
  return puts;
}

export function newSlot(fields: Pick<Assignment, 'userId' | 'workType' | 'shiftType' | 'startTime' | 'endTime'> & { id?: string }): Assignment {
  return { id: fields.id ?? crypto.randomUUID(), assignedBy: null, createdAt: '', updatedAt: '', ...fields };
}

export type Editor = ReturnType<typeof useScheduleEditor>;

export function useScheduleEditor(server: Schedule) {
  const api = useApi();
  const { storeId } = useStore();
  const queryClient = useQueryClient();
  const [doc, setDocState] = useState(server);
  const docRef = useRef(server);
  const base = useRef(server);
  const dirty = useRef(new Set<string>());
  const inflight = useRef<{ ids: Set<string>; done: Promise<void> } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const firstDirtyAt = useRef(0);
  const [history, setHistory] = useState<{ undo: Edit[]; redo: Edit[] }>({ undo: [], redo: [] });
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<Date>();
  const [error, setError] = useState<string>();

  const setDoc = (s: Schedule) => { docRef.current = s; setDocState(s); };
  const pendingIds = () => new Set([...dirty.current, ...(inflight.current?.ids ?? [])]);

  // A fresh copy from the server (another action, or a refetch): keep unsaved local changes on top.
  useEffect(() => {
    if (server === base.current) return;
    base.current = server;
    setDoc(overlay(server, docRef.current, pendingIds()));
  }, [server]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = useCallback(async (): Promise<void> => {
    if (inflight.current || !dirty.current.size) return;
    clearTimeout(timer.current);
    const ids = new Set(dirty.current);
    dirty.current.clear();
    const body = diff(base.current, docRef.current, ids);
    if (!body.deletes.length && !body.updates.length && !body.creates.length) { setSaving(dirty.current.size > 0); return; }
    setSaving(true);
    const done = (async () => {
      try {
        const saved = await unwrap(api.POST('/stores/{storeId}/schedules/{scheduleId}/assignments/batch', { params: { path: { storeId, scheduleId: server.id } }, body }));
        inflight.current = null;
        base.current = saved;
        setDoc(overlay(saved, docRef.current, dirty.current));
        queryClient.setQueryData([...scheduleKeys.all(storeId), 'one', server.id], saved);
        void queryClient.invalidateQueries({ queryKey: [...scheduleKeys.all(storeId), 'validation', server.id] });
        void queryClient.invalidateQueries({ queryKey: [...scheduleKeys.all(storeId), 'eligibility'] });
        setSavedAt(new Date());
        setError(undefined);
      } catch (e) {
        inflight.current = null;
        if (e instanceof ApiError && e.status < 500) {
          // Refused (someone else changed it, or a rule the server enforces): start again from the server's copy.
          setError(`${e.message} Your unsaved changes were undone and the schedule reloaded.`);
          dirty.current.clear();
          setHistory({ undo: [], redo: [] });
          const fresh = await unwrap(api.GET('/stores/{storeId}/schedules/{scheduleId}', { params: { path: { storeId, scheduleId: server.id } } }));
          base.current = fresh;
          setDoc(fresh);
          queryClient.setQueryData([...scheduleKeys.all(storeId), 'one', server.id], fresh);
        } else {
          // Offline or a server hiccup: keep the changes and try again.
          for (const id of ids) dirty.current.add(id);
          setError("Couldn't save just now. Retrying…");
          timer.current = setTimeout(() => void send(), saveTiming.retryMs);
        }
      }
      if (dirty.current.size && !timer.current) schedule();
      setSaving(dirty.current.size > 0);
    })();
    inflight.current = { ids, done };
    return done;
  }, [api, storeId, server.id, queryClient]); // eslint-disable-line react-hooks/exhaustive-deps

  function schedule() {
    clearTimeout(timer.current);
    timer.current = undefined;
    const now = Date.now();
    if (!firstDirtyAt.current) firstDirtyAt.current = now;
    const wait = Math.max(0, Math.min(saveTiming.quietMs, firstDirtyAt.current + saveTiming.maxWaitMs - now));
    timer.current = setTimeout(() => { timer.current = undefined; firstDirtyAt.current = 0; void send(); }, wait);
  }

  const put = (puts: Put[]) => {
    setDoc(applyPuts(docRef.current, puts));
    for (const p of puts) dirty.current.add(p.id);
    setSaving(true);
    schedule();
  };

  /** Make an edit (one undo step). */
  const commit = (label: string, puts: Put[]) => {
    if (!puts.length) return;
    const before = statesOf(docRef.current, puts);
    put(puts);
    setHistory((h) => ({ undo: [...h.undo, { label, before, after: puts }], redo: [] }));
  };
  const undo = () => {
    const last = history.undo[history.undo.length - 1];
    if (!last) return;
    put(last.before);
    setHistory((h) => ({ undo: h.undo.slice(0, -1), redo: [...h.redo, last] }));
  };
  const redo = () => {
    const last = history.redo[history.redo.length - 1];
    if (!last) return;
    put(last.after);
    setHistory((h) => ({ redo: h.redo.slice(0, -1), undo: [...h.undo, last] }));
  };

  /** Save everything now; resolves once nothing is waiting (before publishing, validating, or changing weeks). */
  const flush = async () => {
    for (let i = 0; i < 10 && (dirty.current.size || inflight.current); i++) {
      if (inflight.current) await inflight.current.done;
      else await send();
    }
  };

  // Don't let the page close with changes still waiting.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (dirty.current.size || inflight.current) e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => { window.removeEventListener('beforeunload', warn); clearTimeout(timer.current); };
  }, []);

  return {
    doc, commit, undo, redo, flush, saving, savedAt, error,
    canUndo: history.undo.length > 0, canRedo: history.redo.length > 0,
    undoLabel: history.undo[history.undo.length - 1]?.label, redoLabel: history.redo[history.redo.length - 1]?.label,
    /** Whether the server has this slot yet (eligibility needs it). */
    isSaved: (id: string) => !!findSlot(base.current, id),
    /** After removing a week: its slots are gone, so the history can't be replayed. */
    clearHistory: () => setHistory({ undo: [], redo: [] }),
  };
}
