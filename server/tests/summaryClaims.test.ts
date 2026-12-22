import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase, type Db } from "../src/db";
import type { LlmClient } from "../src/llm";
import { getOrCreateSummary } from "../src/summary";

const WORKER = path.join("server", "tests", "helpers", "claimWorker.ts");
let dir: string;
let dbFile: string;
let counterFile: string;
let children: ChildProcess[] = [];

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "claims-"));
  dbFile = path.join(dir, "cases.db");
  counterFile = path.join(dir, "calls.txt");
  fs.writeFileSync(counterFile, "");
  openDatabase(dbFile).close(); // create + seed once, so the workers do not race to seed
});
afterEach(() => {
  children.forEach((c) => c.kill("SIGKILL"));
  children = [];
  fs.rmSync(dir, { recursive: true, force: true });
});

// Starts a real, separate Node.js process. Resolves with its stdout when it exits.
function startWorker(mode: "slow" | "hang", leaseMs: number) {
  const child = spawn(process.execPath, ["--import", "tsx", WORKER, dbFile, counterFile, mode, String(leaseMs)], {
    stdio: ["ignore", "pipe", "ignore"]
  });
  children.push(child);
  let out = "";
  child.stdout!.on("data", (d) => (out += d));
  const done = new Promise<string>((resolve) => child.on("close", () => resolve(out)));
  return { child, done, output: () => out };
}

const modelCalls = () => fs.readFileSync(counterFile, "utf8").split("\n").filter(Boolean).length;
const resultOf = (out: string) => out.split("\n").find((l) => l.startsWith("result "));

describe("separate processes sharing one database file", () => {
  it("four processes asking at once make exactly one model call and all get the same summary", async () => {
    const workers = [1, 2, 3, 4].map(() => startWorker("slow", 30_000));
    const outputs = await Promise.all(workers.map((w) => w.done));

    expect(modelCalls()).toBe(1);
    for (const out of outputs) {
      expect(resultOf(out)).toBe('result {"summary":"Worker summary.","followUpRecommended":true}');
    }
    const db = openDatabase(dbFile);
    const rows = db.prepare("SELECT outcome FROM model_calls WHERE case_id = 1").all();
    expect(rows).toEqual([{ outcome: "ok" }]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM summary_claims").get()).toEqual({ n: 0 }); // claim released
    db.close();
  }, 30_000);

  it("a process that crashes while holding the claim does not lock the case forever", async () => {
    const crashing = startWorker("hang", 600);
    // Wait until the crashing process is inside the model call, i.e. it really holds the claim.
    await new Promise<void>((resolve) => {
      const timer = setInterval(() => {
        if (crashing.output().includes("model-called")) { clearInterval(timer); resolve(); }
      }, 20);
    });
    crashing.child.kill("SIGKILL");
    await crashing.done;

    // A new process must wait for the lease to expire, then take over and finish.
    const rescuer = startWorker("slow", 600);
    const out = await rescuer.done;
    expect(resultOf(out)).toBe('result {"summary":"Worker summary.","followUpRecommended":true}');
    expect(modelCalls()).toBe(2); // one crashed call + one successful call
  }, 30_000);
});

describe("claims inside one process (stale lease and failure handling)", () => {
  let db: Db;
  const good: LlmClient = {
    name: "fake",
    complete: async () => ({ text: '{"summary":"S.","followUpRecommended":false}', inputTokens: 1, outputTokens: 1 })
  };
  beforeEach(() => { db = openDatabase(":memory:"); });

  it("takes over a claim whose lease has expired", async () => {
    db.prepare("INSERT INTO summary_claims (case_id, token, expires_at) VALUES (1, 'old', ?)").run(Date.now() - 1000);
    const result = await getOrCreateSummary(db, good, "clinic-a", 1, { pollMs: 10 });
    expect(result?.summary).toBe("S.");
  });

  it("waits while a live claim exists and does not call the model", async () => {
    let calls = 0;
    const counting: LlmClient = { name: "c", complete: async () => { calls++; return good.complete("", ""); } };
    db.prepare("INSERT INTO summary_claims (case_id, token, expires_at) VALUES (1, 'other', ?)").run(Date.now() + 150);
    const started = Date.now();
    await getOrCreateSummary(db, counting, "clinic-a", 1, { pollMs: 10, claimLeaseMs: 1000 });
    expect(Date.now() - started).toBeGreaterThanOrEqual(100); // had to wait for the other claim to expire
    expect(calls).toBe(1);
  });

  it("releases the claim when the model fails, so a retry can run", async () => {
    const bad: LlmClient = { name: "b", complete: async () => { throw new Error("down"); } };
    await expect(getOrCreateSummary(db, bad, "clinic-a", 1)).rejects.toThrow();
    expect(db.prepare("SELECT COUNT(*) AS n FROM summary_claims").get()).toEqual({ n: 0 });
    expect((await getOrCreateSummary(db, good, "clinic-a", 1))?.summary).toBe("S.");
  });
});
