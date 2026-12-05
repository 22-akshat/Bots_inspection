import { existsSync } from 'node:fs';
import EmbeddedPostgres from 'embedded-postgres';

const databaseDir = new URL('../.pgdata/', import.meta.url).pathname;
const pg = new EmbeddedPostgres({
  databaseDir,
  user: 'postgres',
  password: 'password',
  port: 5432,
  persistent: true,
  autoRehydrateSymlinks: true,
});

if (!existsSync(databaseDir + 'PG_VERSION')) {
  await pg.initialise();
}

await pg.start();

try {
  await pg.createDatabase('fleetcheck');
  console.log('Created database fleetcheck');
} catch (error) {
  const message = String(error?.message || error);
  if (!message.includes('already exists')) throw error;
  console.log('Database fleetcheck already exists');
}

console.log('Postgres ready at localhost:5432');
await new Promise(() => {});
