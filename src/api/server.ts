/**
 * Local development server. Uses the dev header for identity: send `x-dev-user-id: <user uuid>`.
 * Deployed environments will not use this file; a Lambda entry point wraps buildApp() instead.
 *
 *   npm run dev        (PORT defaults to 3000)
 */
import { prisma } from '../database/prisma.client';
import { buildApp } from './app';
import { devHeaderActor } from './auth';

const app = buildApp({ db: prisma, resolveActor: devHeaderActor(prisma), logger: true });
const port = Number(process.env.PORT ?? 3000);

app.listen({ port, host: '127.0.0.1' }).catch((error) => {
  app.log.error(error);
  process.exit(1);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    await app.close();
    await prisma.$disconnect();
    process.exit(0);
  });
}
