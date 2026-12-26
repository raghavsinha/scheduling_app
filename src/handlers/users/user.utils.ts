/** Emails are stored lowercase so lookups and the unique index are case-insensitive. */
export const normalizeEmail = (email: string) => email.trim().toLowerCase();
