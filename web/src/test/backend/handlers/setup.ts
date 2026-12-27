import { HttpError, reply, route, type Context } from '../http';
import { DAYS, type ShiftType, type State, type WeeklyTemplate } from '../seed';

const bad = (message: string) => new HttpError(400, 'VALIDATION_ERROR', message);
const conflict = (message: string) => new HttpError(409, 'CONFLICT', message);
const notFound = (message: string) => new HttpError(404, 'NOT_FOUND', message);
const inStore = <T extends { storeId: string }>(rows: T[], { params }: Context) => rows.filter((r) => r.storeId === params.storeId);
const listed = <T extends { archived: boolean }>(rows: T[], { query }: Context) => (query.get('includeArchived') === 'true' ? rows : rows.filter((r) => !r.archived));
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Mirrors src/handlers/shift-types/shift-type-validation.utils.ts. */
function checkDayTimes(dayTimes: ShiftType['dayTimes']) {
  const seen = new Set<string>();
  for (const d of dayTimes) {
    if (!TIME.test(d.startTime) || !TIME.test(d.endTime)) throw bad('Time must use HH:mm format.');
    if (seen.has(d.dayOfWeek)) throw bad('Duplicate day of week.');
    seen.add(d.dayOfWeek);
    if (d.endTime <= d.startTime) throw bad('Shift end time must be after start time.');
  }
  return [...dayTimes].sort((a, b) => DAYS.indexOf(a.dayOfWeek) - DAYS.indexOf(b.dayOfWeek));
}

/** Mirrors src/handlers/weekly-templates/weekly-template-validation.utils.ts. */
/** Mirrors validateAllowedWorkTypes: at least one, no repeats, this store's and not archived. */
function checkAllowed(state: State, storeId: string, workTypeIds: string[]) {
  if (!workTypeIds.length) throw bad('Choose at least one work type that can work this shift.');
  if (new Set(workTypeIds).size !== workTypeIds.length) throw bad('Duplicate work type.');
  if (!workTypeIds.every((id) => state.workTypes.some((w) => w.id === id && w.storeId === storeId && !w.archived))) throw bad('Work types must belong to this store and not be archived.');
  return [...workTypeIds].sort();
}

function checkRequirements(state: State, storeId: string, requirements: Array<Omit<WeeklyTemplate['requirements'][number], 'id'>>, newId: () => string) {
  const seen = new Set<string>();
  for (const r of requirements) {
    if (!Number.isInteger(r.requiredCount) || r.requiredCount < 0) throw bad('Required count must be a nonnegative integer.');
    const key = `${r.dayOfWeek}|${r.shiftTypeId}|${r.workTypeId}`;
    if (seen.has(key)) throw bad('Duplicate weekly requirement.');
    seen.add(key);
    if (!state.shiftTypes.some((s) => s.id === r.shiftTypeId && s.storeId === storeId && !s.archived)) throw bad('Requirements reference missing, archived, or other-store shift types.');
    if (!state.workTypes.some((w) => w.id === r.workTypeId && w.storeId === storeId && !w.archived)) throw bad('Requirements reference missing, archived, or other-store work types.');
  }
  // Each slot's work type must be one its shift type allows.
  for (const r of requirements.filter((x) => x.requiredCount > 0)) {
    const shift = state.shiftTypes.find((s) => s.id === r.shiftTypeId)!;
    if (!shift.workTypeIds.includes(r.workTypeId)) throw bad(`${state.workTypes.find((w) => w.id === r.workTypeId)!.name} isn't allowed on ${shift.name}.`);
  }
  return requirements.map((r) => ({ id: newId(), ...r }));
}

const workType = (ctx: Context) => inStore(ctx.state.workTypes, ctx).find((w) => w.id === ctx.params.workTypeId) ?? (() => { throw notFound('Work type not found.'); })();
const shiftType = (ctx: Context) => inStore(ctx.state.shiftTypes, ctx).find((s) => s.id === ctx.params.shiftTypeId) ?? (() => { throw notFound('Shift type not found.'); })();
const template = (ctx: Context) => inStore(ctx.state.weeklyTemplates, ctx).find((t) => t.id === ctx.params.weeklyTemplateId) ?? (() => { throw notFound('Weekly template not found.'); })();
const clearDefault = (ctx: Context, except?: string) => inStore(ctx.state.weeklyTemplates, ctx).forEach((t) => { if (t.id !== except) t.isDefault = false; });

/** Mirrors /work-types, /shift-types and /weekly-templates (src/handlers/work-types, shift-types, weekly-templates). */
export const setupHandlers = [
  // ---- Work types: ordered by display order, then name; "delete" archives.
  route('get', '/stores/{storeId}/work-types', (ctx) => listed(inStore(ctx.state.workTypes, ctx), ctx)
    .sort((a, b) => a.displayOrder - b.displayOrder || a.name.localeCompare(b.name))),
  route('get', '/stores/{storeId}/work-types/{workTypeId}', workType),
  route('post', '/stores/{storeId}/work-types', (ctx) => {
    const name = ctx.body.name.trim();
    if (!name) throw bad('Work type name is required.');
    if (inStore(ctx.state.workTypes, ctx).some((w) => w.name === name)) throw conflict('Work type name is already used by this store.');
    const row = { id: ctx.newId(), storeId: ctx.params.storeId, name, description: ctx.body.description?.trim() || null, displayOrder: ctx.body.displayOrder ?? 0, archived: false };
    ctx.state.workTypes.push(row);
    return reply(201, row);
  }, { adminOnly: true }),
  route('patch', '/stores/{storeId}/work-types/{workTypeId}', (ctx) => {
    const row = workType(ctx);
    const name = ctx.body.name?.trim();
    if (name !== undefined && !name) throw bad('Work type name is required.');
    if (name && inStore(ctx.state.workTypes, ctx).some((w) => w.name === name && w.id !== row.id)) throw conflict('Work type name is already used by this store.');
    if (ctx.body.displayOrder !== undefined && !Number.isInteger(ctx.body.displayOrder)) throw bad('Display order must be an integer.');
    Object.assign(row, {
      ...(name ? { name } : {}),
      ...(ctx.body.description !== undefined ? { description: ctx.body.description?.trim() || null } : {}),
      ...(ctx.body.displayOrder !== undefined ? { displayOrder: ctx.body.displayOrder } : {}),
      ...(ctx.body.archived !== undefined ? { archived: ctx.body.archived } : {}),
    });
    return row;
  }, { adminOnly: true }),
  route('delete', '/stores/{storeId}/work-types/{workTypeId}', (ctx) => { workType(ctx).archived = true; return undefined; }, { adminOnly: true }),

  // ---- Shift types: ordered by name; "delete" archives.
  route('get', '/stores/{storeId}/shift-types', (ctx) => listed(inStore(ctx.state.shiftTypes, ctx), ctx).sort((a, b) => a.name.localeCompare(b.name))),
  route('get', '/stores/{storeId}/shift-types/{shiftTypeId}', shiftType),
  route('post', '/stores/{storeId}/shift-types', (ctx) => {
    const name = ctx.body.name.trim();
    if (!name) throw bad('Shift type name is required.');
    if (inStore(ctx.state.shiftTypes, ctx).some((s) => s.name === name)) throw conflict('Shift type name is already used by this store.');
    const dayTimes = checkDayTimes(ctx.body.dayTimes ?? []);
    const workTypeIds = checkAllowed(ctx.state, ctx.params.storeId, ctx.body.workTypeIds);
    const row = { id: ctx.newId(), storeId: ctx.params.storeId, name, description: ctx.body.description?.trim() || null, archived: false, dayTimes, workTypeIds };
    ctx.state.shiftTypes.push(row);
    return reply(201, row);
  }, { adminOnly: true }),
  route('patch', '/stores/{storeId}/shift-types/{shiftTypeId}', (ctx) => {
    const row = shiftType(ctx);
    const name = ctx.body.name?.trim();
    if (name !== undefined && !name) throw bad('Shift type name is required.');
    if (name && inStore(ctx.state.shiftTypes, ctx).some((s) => s.name === name && s.id !== row.id)) throw conflict('Shift type name is already used by this store.');
    const workTypeIds = ctx.body.workTypeIds && checkAllowed(ctx.state, ctx.params.storeId, ctx.body.workTypeIds);
    if (workTypeIds) {
      // Narrowing the list must not strand slots in a template that's still in use.
      const stranded = inStore(ctx.state.weeklyTemplates, ctx).filter((t) => !t.archived)
        .flatMap((t) => t.requirements.filter((r) => r.shiftTypeId === row.id && r.requiredCount > 0 && !workTypeIds.includes(r.workTypeId)).map((r) => ({ t, r })));
      if (stranded.length) {
        const roles = [...new Set(stranded.map(({ r }) => ctx.state.workTypes.find((w) => w.id === r.workTypeId)!.name))].join(', ');
        const templates = [...new Set(stranded.map(({ t }) => t.name))].join(', ');
        throw conflict(`Remove the ${roles} slots on this shift from these templates first: ${templates}.`);
      }
    }
    Object.assign(row, {
      ...(workTypeIds ? { workTypeIds } : {}),
      ...(name ? { name } : {}),
      ...(ctx.body.description !== undefined ? { description: ctx.body.description?.trim() || null } : {}),
      ...(ctx.body.archived !== undefined ? { archived: ctx.body.archived } : {}),
      ...(ctx.body.dayTimes ? { dayTimes: checkDayTimes(ctx.body.dayTimes) } : {}),
    });
    return row;
  }, { adminOnly: true }),
  route('delete', '/stores/{storeId}/shift-types/{shiftTypeId}', (ctx) => { shiftType(ctx).archived = true; return undefined; }, { adminOnly: true }),

  // ---- Weekly templates (admins only, reads included): default first, then by name.
  route('get', '/stores/{storeId}/weekly-templates', (ctx) => listed(inStore(ctx.state.weeklyTemplates, ctx), ctx)
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name)), { adminOnly: true }),
  route('get', '/stores/{storeId}/weekly-templates/{weeklyTemplateId}', template, { adminOnly: true }),
  route('post', '/stores/{storeId}/weekly-templates', (ctx) => {
    const name = ctx.body.name.trim();
    if (!name) throw bad('Weekly template name is required.');
    if (inStore(ctx.state.weeklyTemplates, ctx).some((t) => t.name === name)) throw conflict('Weekly template name is already in use.');
    const requirements = checkRequirements(ctx.state, ctx.params.storeId, ctx.body.requirements ?? [], ctx.newId);
    if (ctx.body.isDefault) clearDefault(ctx);
    const at = ctx.now();
    const row = { id: ctx.newId(), storeId: ctx.params.storeId, name, isDefault: ctx.body.isDefault ?? false, archived: false, requirements, createdAt: at, updatedAt: at };
    ctx.state.weeklyTemplates.push(row);
    return reply(201, row);
  }, { adminOnly: true }),
  route('patch', '/stores/{storeId}/weekly-templates/{weeklyTemplateId}', (ctx) => {
    const row = template(ctx);
    if (row.archived) throw bad('Cannot edit an archived template.');
    const name = ctx.body.name?.trim();
    if (name !== undefined && !name) throw bad('Weekly template name is required.');
    if (name && inStore(ctx.state.weeklyTemplates, ctx).some((t) => t.name === name && t.id !== row.id)) throw conflict('Weekly template name is already in use.');
    const requirements = ctx.body.requirements && checkRequirements(ctx.state, ctx.params.storeId, ctx.body.requirements, ctx.newId);
    if (ctx.body.isDefault === true) clearDefault(ctx, row.id);
    Object.assign(row, { ...(name ? { name } : {}), ...(requirements ? { requirements } : {}),
      ...(ctx.body.isDefault !== undefined ? { isDefault: ctx.body.isDefault } : {}), updatedAt: ctx.now() });
    return row;
  }, { adminOnly: true }),
  route('delete', '/stores/{storeId}/weekly-templates/{weeklyTemplateId}', (ctx) => {
    const row = template(ctx);
    if (row.isDefault) throw bad('Choose another default before archiving this template.');
    row.archived = true;
    return undefined;
  }, { adminOnly: true }),
];
