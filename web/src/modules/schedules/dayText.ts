/**
 * A schedule day as text, and back (the Review tab's "Edit as text"):
 *
 *   Morning:
 *       Tom Reyes - 7:00 AM to 1:00 PM (Teamaker)
 *       Empty - 7:00 AM to 1:00 PM (Cashier)
 *   Extra:
 *       Priya Shah - 11:00 AM to 3:00 PM (Cashier)
 *
 * A heading names a shift type ("Extra" means no shift type). One person per line: name - start to
 * end, with an optional (role). "Empty" is an unfilled slot. planDay() turns the edited text into
 * the batch of changes Apply sends, with a plain-words summary and warnings (never blockers).
 */
import type { Member, ShiftType, WorkType } from '@/app/data';
import { format12 } from '@/lib/dates';
import type { Assignment, Day } from './api';

export interface TextContext { people: Member[]; shifts: ShiftType[]; roles: WorkType[] }
export interface Line { lineNo: number; userId: string | null; shiftTypeId: string | null; shiftName: string; workTypeId: string | null; startTime: string; endTime: string }
export const EXTRA = 'Extra';
const INDENT = '    ';

const nameOf = (ctx: TextContext, userId: string | null) => (userId ? ctx.people.find((p) => p.userId === userId)?.user.name ?? 'Someone' : 'Empty');
export const lineText = (ctx: TextContext, a: Assignment) => `${nameOf(ctx, a.userId)} - ${format12(a.startTime)} to ${format12(a.endTime)} (${a.workType.name})`;

/** The day's slots grouped by shift (earliest start that day first), then Extra. */
export function groups(day: Day) {
  const sorted = (items: Assignment[]) => [...items].sort((a, b) => a.startTime.localeCompare(b.startTime) || a.workType.name.localeCompare(b.workType.name));
  const shifts = day.assignments.flatMap((a) => (a.shiftType ? [a.shiftType] : [])).filter((s, i, all) => all.findIndex((x) => x.id === s.id) === i);
  const out = shifts.map((s) => ({ id: s.id as string | null, title: s.name, items: sorted(day.assignments.filter((a) => a.shiftType?.id === s.id)) }))
    .sort((a, b) => a.items[0].startTime.localeCompare(b.items[0].startTime) || a.title.localeCompare(b.title));
  const extra = day.assignments.filter((a) => !a.shiftType);
  return extra.length ? [...out, { id: null, title: EXTRA, items: sorted(extra) }] : out;
}

export function dayToText(day: Day, ctx: TextContext): string {
  return groups(day).map((g) => [`${g.title}:`, ...g.items.map((a) => INDENT + lineText(ctx, a))].join('\n')).join('\n');
}

/** "7:00 AM", "7am", "7", "19:30" -> "HH:MM", or undefined. */
export function parseTime(text: string): string | undefined {
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(text.trim());
  if (!m) return undefined;
  let h = Number(m[1]);
  const min = Number(m[2] ?? '0'), half = m[3]?.toLowerCase();
  if (min > 59 || h > 23 || (half && (h < 1 || h > 12))) return undefined;
  if (half === 'pm' && h < 12) h += 12;
  if (half === 'am' && h === 12) h = 0;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

function findPerson(ctx: TextContext, name: string): { userId?: string; error?: string } {
  const n = name.trim().toLowerCase();
  const active = ctx.people.filter((p) => !p.archivedAt);
  const full = active.filter((p) => p.user.name.toLowerCase() === n);
  if (full.length === 1) return { userId: full[0].userId };
  const first = active.filter((p) => p.user.name.toLowerCase().split(/\s+/)[0] === n);
  if (first.length === 1 && !full.length) return { userId: first[0].userId };
  if (full.length > 1 || first.length > 1) return { error: `more than one person is called "${name.trim()}"; use their full name` };
  return { error: `nobody on the team is called "${name.trim()}"` };
}

export function parseDay(text: string, ctx: TextContext): { lines: Line[]; errors: string[] } {
  const lines: Line[] = [], errors: string[] = [];
  let shift: { id: string | null; name: string } | undefined;
  text.split('\n').forEach((raw, i) => {
    const lineNo = i + 1, row = raw.trim();
    if (!row) return;
    const fail = (why: string) => errors.push(`Line ${lineNo}: ${why}.`);
    const heading = /^([^-()]+):$/.exec(row);
    if (heading) {
      const name = heading[1].trim();
      const found = ctx.shifts.find((s) => s.name.toLowerCase() === name.toLowerCase());
      if (found) shift = { id: found.id, name: found.name };
      else if (name.toLowerCase() === EXTRA.toLowerCase()) shift = { id: null, name: EXTRA };
      else { shift = undefined; fail(`there's no shift called "${name}" (use "${EXTRA}:" for one outside the shifts)`); }
      return;
    }
    const m = /^(.+?)\s+-\s+(.+?)\s+to\s+(.+?)(?:\s*\(([^)]*)\))?$/i.exec(row);
    if (!m) return fail('write it as "Name - 9:00 AM to 1:00 PM (Role)"');
    if (!shift) return fail('put it under a shift heading such as "Morning:"');
    const [, who, from, to, roleName] = m;
    const startTime = parseTime(from), endTime = parseTime(to);
    if (!startTime || !endTime) return fail(`"${!startTime ? from : to}" isn't a time`);
    if (startTime >= endTime) return fail('the end must be after the start (shifts can\'t run past midnight)');
    let userId: string | null = null;
    if (!/^empty( slot)?$/i.test(who.trim())) {
      const person = findPerson(ctx, who);
      if (person.error) return fail(person.error);
      userId = person.userId!;
    }
    let workTypeId: string | null = null;
    if (roleName?.trim()) {
      const role = ctx.roles.find((r) => !r.archived && r.name.toLowerCase() === roleName.trim().toLowerCase());
      if (!role) return fail(`there's no role called "${roleName.trim()}"`);
      workTypeId = role.id;
    }
    lines.push({ lineNo, userId, shiftTypeId: shift.id, shiftName: shift.name, workTypeId, startTime, endTime });
  });
  return { lines, errors };
}

type Update = { assignmentId: string; expectedUpdatedAt: string; userId?: string | null; workTypeId?: string; shiftTypeId?: string | null; startTime?: string; endTime?: string };
type Create = { scheduleDayId: string; userId: string | null; workTypeId: string; shiftTypeId: string | null; startTime: string; endTime: string };
export interface Plan { deletes: Array<{ assignmentId: string; expectedUpdatedAt: string }>; updates: Update[]; creates: Create[]; summary: string[]; warnings: string[]; errors: string[] }

/** The changes that turn the day into the edited text. Rule breaks become warnings, never blocks. */
export function planDay(day: Day, text: string, ctx: TextContext): Plan {
  const parsed = parseDay(text, ctx);
  const plan: Plan = { deletes: [], updates: [], creates: [], summary: [], warnings: [], errors: parsed.errors };
  if (parsed.errors.length) return plan;
  const pool = [...day.assignments];
  const take = (a: Assignment) => pool.splice(pool.indexOf(a), 1);
  const roleName = (id: string) => ctx.roles.find((r) => r.id === id)?.name ?? 'a role';
  const who = (userId: string | null) => nameOf(ctx, userId).split(' ')[0];
  const hours = (l: Line) => `${format12(l.startTime)} to ${format12(l.endTime)}`;
  const sameShift = (a: Assignment, l: Line) => (a.shiftType?.id ?? null) === l.shiftTypeId;
  const roleFits = (a: Assignment, l: Line) => !l.workTypeId || a.workType.id === l.workTypeId;
  const sameTimes = (a: Assignment, l: Line) => a.startTime === l.startTime && a.endTime === l.endTime;
  const pending = [...parsed.lines];
  const role = new Map<Line, string>(); // each line's resulting role, for the warnings
  const done = (l: Line) => pending.splice(pending.indexOf(l), 1);

  const update = (a: Assignment, l: Line, line: string) => {
    const change: Update = { assignmentId: a.id, expectedUpdatedAt: a.updatedAt };
    if (a.userId !== l.userId) change.userId = l.userId;
    if (!sameShift(a, l)) change.shiftTypeId = l.shiftTypeId;
    if (l.workTypeId && a.workType.id !== l.workTypeId) change.workTypeId = l.workTypeId;
    if (a.startTime !== l.startTime) change.startTime = l.startTime;
    if (a.endTime !== l.endTime) change.endTime = l.endTime;
    plan.updates.push(change);
    plan.summary.push(line);
    role.set(l, l.workTypeId ?? a.workType.id);
    take(a); done(l);
  };
  // 1. Unchanged lines.
  for (const l of [...pending]) {
    const a = pool.find((x) => x.userId === l.userId && sameShift(x, l) && roleFits(x, l) && sameTimes(x, l));
    if (a) { role.set(l, a.workType.id); take(a); done(l); }
  }
  // 2. The same person, still on this day: new hours, role or shift.
  for (const l of pending.filter((x) => x.userId)) {
    const a = pool.find((x) => x.userId === l.userId && sameShift(x, l)) ?? pool.find((x) => x.userId === l.userId);
    if (!a) continue;
    update(a, l, sameShift(a, l) ? `Change ${who(l.userId)} on ${l.shiftName} to ${hours(l)}${l.workTypeId && l.workTypeId !== a.workType.id ? ` as ${roleName(l.workTypeId)}` : ''}`
      : `Move ${who(l.userId)} from ${a.shiftType?.name ?? EXTRA} to ${l.shiftName}, ${hours(l)}`);
  }
  // 3. Someone new on an existing slot of that shift and role (an empty one first).
  for (const l of pending.filter((x) => x.userId)) {
    const fits = pool.filter((x) => sameShift(x, l) && roleFits(x, l) && !parsed.lines.some((p) => p.userId && p.userId === x.userId));
    const a = fits.find((x) => !x.userId) ?? fits[0];
    if (!a) continue;
    update(a, l, a.userId ? `Put ${who(l.userId)} on ${l.shiftName} instead of ${who(a.userId)}` : `Put ${who(l.userId)} on the empty ${l.shiftName} ${a.workType.name} slot${sameTimes(a, l) ? '' : `, ${hours(l)}`}`);
  }
  // 4. "Empty" lines left: a slot whose person was taken off, or new hours for an empty slot.
  for (const l of pending.filter((x) => !x.userId)) {
    const fits = pool.filter((x) => sameShift(x, l) && roleFits(x, l));
    const a = fits.find((x) => !x.userId) ?? fits.find((x) => sameTimes(x, l)) ?? fits[0];
    if (!a) continue;
    update(a, l, a.userId ? `Take ${who(a.userId)} off ${l.shiftName} (the slot stays, empty)` : `Change the empty ${l.shiftName} slot to ${hours(l)}`);
  }
  // 5. New slots.
  for (const l of [...pending]) {
    const shift = ctx.shifts.find((s) => s.id === l.shiftTypeId);
    const person = ctx.people.find((p) => p.userId === l.userId);
    const active = ctx.roles.filter((r) => !r.archived);
    const chosen = l.workTypeId ?? active.find((r) => (!shift || shift.workTypeIds.includes(r.id)) && (!person || person.workTypes.some((w) => w.id === r.id)))?.id
      ?? active.find((r) => !shift || shift.workTypeIds.includes(r.id))?.id ?? active[0]?.id;
    if (!chosen) { plan.errors.push(`Line ${l.lineNo}: add a role first, on the Setup page.`); continue; }
    role.set(l, chosen);
    plan.creates.push({ scheduleDayId: day.id, userId: l.userId, workTypeId: chosen, shiftTypeId: l.shiftTypeId, startTime: l.startTime, endTime: l.endTime });
    plan.summary.push(`Add ${l.userId ? who(l.userId) : 'an empty slot'} to ${l.shiftName}, ${hours(l)} (new slot${l.shiftTypeId ? '' : ', outside the shifts'})`);
    done(l);
  }
  // 6. Slots no line mentions: a person's line was deleted (the slot stays), or an empty slot was.
  for (const a of [...pool]) {
    if (a.userId) {
      plan.updates.push({ assignmentId: a.id, expectedUpdatedAt: a.updatedAt, userId: null });
      plan.summary.push(`Take ${who(a.userId)} off ${a.shiftType?.name ?? EXTRA} (the slot stays, empty)`);
    } else {
      plan.deletes.push({ assignmentId: a.id, expectedUpdatedAt: a.updatedAt });
      plan.summary.push(`Remove an empty ${a.shiftType?.name ?? EXTRA} ${a.workType.name} slot`);
    }
  }

  // Warnings on the day as it will be.
  const result = parsed.lines.map((l) => ({ ...l, workTypeId: role.get(l) ?? l.workTypeId }));
  const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  for (const userId of new Set(result.flatMap((l) => (l.userId ? [l.userId] : [])))) {
    const mine = result.filter((l) => l.userId === userId);
    const person = ctx.people.find((p) => p.userId === userId);
    for (const l of mine) if (l.workTypeId && person && !person.workTypes.some((w) => w.id === l.workTypeId)) plan.warnings.push(`${who(userId)} isn't qualified as a ${roleName(l.workTypeId)}`);
    if (mine.some((a, i) => mine.some((b, j) => i < j && minutes(a.startTime) < minutes(b.endTime) && minutes(b.startTime) < minutes(a.endTime)))) plan.warnings.push(`${who(userId)} is on two shifts at the same time`);
    const span = (Math.max(...mine.map((l) => minutes(l.endTime))) - Math.min(...mine.map((l) => minutes(l.startTime)))) / 60;
    if (mine.length > 1 && span >= 12) plan.warnings.push(`${who(userId)} works ${[...new Set(mine.map((l) => l.shiftName))].join(' and ')}, a ${Math.round(span)}-hour day`);
  }
  return plan;
}

export const changeCount = (p: Plan) => p.deletes.length + p.updates.length + p.creates.length;
