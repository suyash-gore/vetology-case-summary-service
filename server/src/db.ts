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
  runMigration(db);
  seedIfEmpty(db);
  return db;
}

// Reads the .sql migration file and runs it.
// process.cwd() is the project root because npm scripts run from there.
function runMigration(db: Db): void {
  const sqlFile = path.join(process.cwd(), "server", "migrations", "001_create_cases.sql");
  db.exec(fs.readFileSync(sqlFile, "utf8"));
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
