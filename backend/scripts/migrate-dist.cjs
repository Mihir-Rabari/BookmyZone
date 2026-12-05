// Applies migrations from the compiled build (used by the container image and deployments): node scripts/migrate-dist.cjs
require('../dist/db/migrate').runMigrations(process.env.DATABASE_URL).then(
  () => console.log('migrated'),
  (e) => { console.error(e); process.exit(1); },
);
