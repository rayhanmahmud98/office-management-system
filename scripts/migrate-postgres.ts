import 'dotenv/config';
import { closeDatabase, getPool, runMigrations } from '../server/db.ts';

async function main() {
  try {
    const pool = getPool();
    await pool.query('SELECT 1');
    const applied = await runMigrations();
    if (applied.length === 0) {
      console.log('PostgreSQL migrations are already up to date.');
    } else {
      console.log('Applied PostgreSQL migrations:', applied.join(', '));
    }
  } finally {
    await closeDatabase();
  }
}

main().catch((err) => {
  console.error('PostgreSQL migration failed:', err.message);
  process.exit(1);
});
