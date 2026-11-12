/**
 * node dist/tools/backup.js <db-file> <backup-file>
 * Online SQLite backup (safe while the server runs). Used by deploy/backup.sh.
 */
import Database from 'better-sqlite3';

const [src, dest] = process.argv.slice(2);
if (!src || !dest) {
  console.error('Usage: backup <db-file> <backup-file>');
  process.exit(2);
}
const db = new Database(src, { readonly: true, fileMustExist: true });
db.backup(dest)
  .then(() => {
    db.close();
    console.log(`Backup written: ${dest}`);
  })
  .catch((err: unknown) => {
    console.error(`Backup failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
