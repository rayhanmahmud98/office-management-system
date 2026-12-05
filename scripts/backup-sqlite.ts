import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const SQLITE_PATH = path.resolve(process.cwd(), process.env.SQLITE_PATH || 'data/leadflow.db');

function main() {
  if (!fs.existsSync(SQLITE_PATH)) {
    console.error(`SQLite database not found at: ${SQLITE_PATH}`);
    process.exit(1);
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outDir = path.resolve(process.cwd(), 'backups', `sqlite-backup-${stamp}`);
  fs.mkdirSync(outDir, { recursive: true });

  // Copy raw SQLite files (main + wal + shm if present) without mutating originals
  for (const suffix of ['', '-wal', '-shm']) {
    const src = `${SQLITE_PATH}${suffix}`;
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(outDir, `leadflow.db${suffix}`));
    }
  }

  const sqlite = new DatabaseSync(SQLITE_PATH, { readOnly: true });
  const integrityRow = sqlite.prepare('PRAGMA integrity_check').get() as Record<string, string>;
  const integrityResult = Object.values(integrityRow)[0] || 'unknown';

  const tables = sqlite
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name ASC")
    .all() as Array<{ name: string }>;

  const snapshot: Record<string, unknown[]> = {};
  const counts: Record<string, number> = {};

  for (const { name } of tables) {
    if (name.startsWith('sqlite_')) continue;
    const rows = sqlite.prepare(`SELECT * FROM "${name}"`).all() as Record<string, unknown>[];
    snapshot[name] = rows;
    counts[name] = rows.length;
  }

  sqlite.close();

  const jsonContent = JSON.stringify(
    {
      backedUpAt: new Date().toISOString(),
      sourcePath: SQLITE_PATH,
      integrityCheck: integrityResult,
      counts,
      tables: snapshot,
    },
    null,
    2
  );
  const jsonPath = path.join(outDir, 'snapshot.json');
  fs.writeFileSync(jsonPath, jsonContent, 'utf8');

  const sha256 = crypto.createHash('sha256').update(jsonContent).digest('hex');
  fs.writeFileSync(
    path.join(outDir, 'manifest.json'),
    JSON.stringify(
      {
        backedUpAt: new Date().toISOString(),
        integrityCheck: integrityResult,
        counts,
        snapshotSha256: sha256,
      },
      null,
      2
    ),
    'utf8'
  );

  console.log(`SQLite backup written to: ${outDir}`);
  console.log(`Integrity check: ${integrityResult}`);
  console.log('Table row counts:', counts);
}

main();
