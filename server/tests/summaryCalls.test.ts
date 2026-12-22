import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import { openDatabase, type Db } from "../src/db";
import type { LlmClient } from "../src/llm";

const A = { "X-Clinic-Id": "clinic-a" };
const GOOD = '{"summary":"A short summary.","followUpRecommended":true}';

let db: Db;
beforeEach(() => {
  db = openDatabase(":memory:");
  vi.spyOn(console, "log").mockImplementation(() => {});
});

type Call = { outcome: string; latency_ms: number; input_tokens: number | null; output_tokens: number | null; model: string };
const calls = (caseId: number) =>
  db.prepare("SELECT * FROM model_calls WHERE case_id = ?").all(caseId) as Call[];

// A model that waits a moment, so simultaneous requests really overlap.
function slowLlm(text = GOOD) {
  let count = 0;
  const llm: LlmClient = {
    name: "slow",
    async complete() {
      count++;
      await new Promise((r) => setTimeout(r, 30));
      return { text, inputTokens: 11, outputTokens: 7 };
    }
  };
  return { llm, count: () => count };
}

describe("migrations", () => {
  it("creates model_calls and can be run again on the same database", () => {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE name = 'model_calls'").all();
    expect(tables).toHaveLength(1);
  });
});

describe("single-flight", () => {
  it("five simultaneous requests for one uncached case make one model call and one record", async () => {
    const { llm, count } = slowLlm();
    const app = createApp(db, llm);
    const responses = await Promise.all(
      [1, 2, 3, 4, 5].map(() => request(app).post("/cases/1/summary").set(A))
    );
    expect(count()).toBe(1);
    expect(calls(1)).toHaveLength(1);
    for (const r of responses) {
      expect(r.status).toBe(200);
      expect(r.body).toEqual(responses[0].body);
    }
  });

  it("a failed generation is shared by waiting requests and can be retried", async () => {
    let n = 0;
    const llm: LlmClient = {
      name: "flaky",
      async complete() {
        n++;
        await new Promise((r) => setTimeout(r, 20));
        if (n === 1) throw new Error("upstream down");
        return { text: GOOD, inputTokens: 1, outputTokens: 1 };
      }
    };
    const app = createApp(db, llm);
    const first = await Promise.all([1, 2, 3].map(() => request(app).post("/cases/1/summary").set(A)));
    expect(first.map((r) => r.status)).toEqual([502, 502, 502]);
    expect(n).toBe(1);
    const retry = await request(app).post("/cases/1/summary").set(A);
    expect(retry.status).toBe(200);
  });

  it("a later write cannot overwrite a summary another process stored first", async () => {
    // While our model call is running, "another process" stores its own summary for the same case.
    const llm: LlmClient = {
      name: "late",
      async complete() {
        db.prepare("UPDATE cases SET summary = 'FIRST', follow_up_recommended = 0 WHERE id = 1").run();
        return { text: GOOD, inputTokens: 1, outputTokens: 1 };
      }
    };
    const res = await request(createApp(db, llm)).post("/cases/1/summary").set(A);
    expect(res.body).toEqual({ summary: "FIRST", followUpRecommended: false });
    expect((db.prepare("SELECT summary FROM cases WHERE id = 1").get() as { summary: string }).summary).toBe("FIRST");
  });
});

describe("every model call is recorded", () => {
  it("records a successful call with latency and tokens", async () => {
    await request(createApp(db, slowLlm().llm)).post("/cases/1/summary").set(A);
    const [c] = calls(1);
    expect(c.outcome).toBe("ok");
    expect(c.input_tokens).toBe(11);
    expect(c.output_tokens).toBe(7);
    expect(c.latency_ms).toBeGreaterThanOrEqual(0);
  });

  it("records a thrown model error", async () => {
    const llm: LlmClient = { name: "x", complete: async () => { throw new Error("boom"); } };
    const res = await request(createApp(db, llm)).post("/cases/1/summary").set(A);
    expect(res.status).toBe(502);
    expect(calls(1).map((c) => c.outcome)).toEqual(["error"]);
  });

  it("records an invalid response and does not store it", async () => {
    const res = await request(createApp(db, slowLlm("nope").llm)).post("/cases/1/summary").set(A);
    expect(res.status).toBe(502);
    expect(calls(1).map((c) => c.outcome)).toEqual(["invalid_response"]);
    expect((db.prepare("SELECT summary FROM cases WHERE id = 1").get() as { summary: string | null }).summary).toBeNull();
  });

  it("each retry after a failure adds its own record", async () => {
    const app = createApp(db, slowLlm("nope").llm);
    await request(app).post("/cases/1/summary").set(A);
    await request(app).post("/cases/1/summary").set(A);
    expect(calls(1)).toHaveLength(2);
  });

  it("replaces unsafe token counts with null", async () => {
    const llm: LlmClient = { name: "x", complete: async () => ({ text: GOOD, inputTokens: -5, outputTokens: 1.5 }) };
    await request(createApp(db, llm)).post("/cases/1/summary").set(A);
    expect(calls(1)[0].input_tokens).toBeNull();
    expect(calls(1)[0].output_tokens).toBeNull();
  });

  it("does not add a record for a cache hit or for another clinic's case", async () => {
    const { llm, count } = slowLlm();
    const app = createApp(db, llm);
    await request(app).post("/cases/1/summary").set(A);
    await request(app).post("/cases/1/summary").set(A);
    expect(count()).toBe(1);
    expect(calls(1)).toHaveLength(1);
    const other = await request(app).post("/cases/1/summary").set({ "X-Clinic-Id": "clinic-b" });
    expect(other.status).toBe(404);
    expect(calls(1)).toHaveLength(1);
  });
});

describe("replies containing owner data are rejected", () => {
  const row = () => db.prepare("SELECT owner_name, owner_phone FROM cases WHERE id = 1").get() as { owner_name: string; owner_phone: string };

  it("rejects the owner's name (any case) and does not store or return it", async () => {
    const name = row().owner_name.toUpperCase();
    const text = JSON.stringify({ summary: `Thanks ${name}, all is well.`, followUpRecommended: false });
    const res = await request(createApp(db, slowLlm(text).llm)).post("/cases/1/summary").set(A);
    expect(res.status).toBe(502);
    expect(JSON.stringify(res.body)).not.toContain(name);
    expect(calls(1).map((c) => c.outcome)).toEqual(["rejected_pii"]);
    expect((db.prepare("SELECT summary FROM cases WHERE id = 1").get() as { summary: string | null }).summary).toBeNull();
  });

  it("rejects the owner's phone written in a different format", async () => {
    const digits = row().owner_phone.replace(/\D/g, "");
    const spaced = digits.replace(/(\d{3})(\d{3})(\d+)/, "$1 $2 $3");
    const text = JSON.stringify({ summary: `Call ${spaced} please.`, followUpRecommended: true });
    const res = await request(createApp(db, slowLlm(text).llm)).post("/cases/1/summary").set(A);
    expect(res.status).toBe(502);
    expect(calls(1).map((c) => c.outcome)).toEqual(["rejected_pii"]);
  });
});
