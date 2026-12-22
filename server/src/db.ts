import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { seedCases } from "./seed";

export type Db = Database.Database;

// Opens the database, creates the table (migration) and inserts the 20
// demo cases if the table is empty. Use ":memory:" for tests.
export function openDatabase(file: string): Db {
  if (file !== ":memory:") {
    fs.mkdirSync(path.dirname(file), { recursive: true });
  }
  const db = new Database(file);
  // If another process holds the database file for a moment, wait up to 5 s instead of failing at once.
  db.pragma("busy_timeout = 5000");
  runMigration(db);
  seedIfEmpty(db);
  return db;
}

// Runs every .sql file in server/migrations, in file-name order (001_, 002_, ...).
// Each file uses IF NOT EXISTS, so running them again on an existing database is harmless.
// process.cwd() is the project root because npm scripts run from there.
function runMigration(db: Db): void {
  const dir = path.join(process.cwd(), "server", "migrations");
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  for (const file of files) {
    db.exec(fs.readFileSync(path.join(dir, file), "utf8"));
  }
}

// Only seeds when there are no rows, so restarting the server never duplicates data.
function seedIfEmpty(db: Db): void {
  const row = db.prepare("SELECT COUNT(*) AS n FROM cases").get() as { n: number };
  if (row.n > 0) return;

  const insert = db.prepare(`
    INSERT INTO cases (clinic_id, species, patient_name, owner_name, owner_phone,
                       radiology_findings, status, created_at)
    VALUES (@clinicId, @species, @patientName, @ownerName, @ownerPhone,
            @radiologyFindings, @status, @createdAt)
  `);
  // A transaction makes the 20 inserts all-or-nothing (and faster).
  const insertAll = db.transaction(() => {
    for (const c of seedCases) insert.run(c);
  });
  insertAll();
}
