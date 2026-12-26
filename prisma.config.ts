import 'dotenv/config';
import { defineConfig } from 'prisma/config';

// The Prisma CLI (migrate, db seed) connects with this URL; the app connects via src/database/prisma.client.ts.
// On Neon, set DIRECT_DATABASE_URL to the direct (unpooled) endpoint: migrations need a real session,
// which a transaction-mode pooler does not provide. Locally only DATABASE_URL is needed.
const url = process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL;
if (!url) throw new Error('Set DATABASE_URL (and DIRECT_DATABASE_URL on Neon).');

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations', seed: 'tsx prisma/seed.ts' },
  datasource: { url },
});
