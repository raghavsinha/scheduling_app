import { DatabaseExecutor } from '../../database/database-client.type';
import { ValidationError } from '../../common/errors/validation.error';

/** Starting colours for members (the store's old spreadsheet palette). Keep in step with the backfill in migration 20261229120000_member_colours. */
export const MEMBER_COLOURS = ['#800080', '#000066', '#9900ff', '#e6c300', '#0000d4', '#cc0099', '#319b7a', '#ff0000', '#558ed5', '#808080', '#0ae4a1', '#cc66ff',
  '#fba3e6', '#abb5f3', '#5dc1b5', '#ffc000', '#c95f35', '#006600', '#ff0066', '#ff6600', '#9ffb8d', '#a21304', '#404040', '#a5cfc2'];

/** The palette colour the fewest of the store's members have (earliest on ties), so a new member starts out distinguishable. */
export async function pickMemberColour(db: DatabaseExecutor, storeId: string): Promise<string> {
  const rows = await db.storeUser.findMany({ where: { storeId, archivedAt: null }, select: { color: true } });
  const uses = (c: string) => rows.filter((r) => r.color === c).length;
  return MEMBER_COLOURS.reduce((best, c) => (uses(c) < uses(best) ? c : best));
}

/** "#RRGGBB" in lower case; anything else is refused. */
export function normaliseColour(value: string): string {
  if (!/^#[0-9a-fA-F]{6}$/.test(value)) throw new ValidationError('Colour must be a hex code like #1f6feb.');
  return value.toLowerCase();
}
