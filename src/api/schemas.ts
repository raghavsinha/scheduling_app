import { z } from 'zod';
import { DayType } from '@prisma/client';

/**
 * Request shapes only. Zod checks structure and types; the handlers keep ownership of
 * business rules (date validity, time ranges, uniqueness), so rules live in one place.
 */
export const id = z.uuid();
/** YYYY-MM-DD; the handlers reject impossible calendar dates. */
export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD.');
/** HH:mm, 24-hour; the handlers reject out-of-range values. */
export const localTime = z.string().regex(/^\d{2}:\d{2}$/, 'Expected HH:mm.');
export const dayType = z.enum(DayType);
export const optionalText = z.string().nullable().optional();
/** Query-string boolean: "true" / "false" (also 1/0, yes/no). */
export const queryFlag = z.stringbool().optional();

export const storeParams = z.object({ storeId: id });
