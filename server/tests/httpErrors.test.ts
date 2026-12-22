import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import { openDatabase, type Db } from "../src/db";
import { stubLlm, type LlmClient } from "../src/llm";

const A = { "X-Clinic-Id": "clinic-a" };
let db: Db;
let logSpy: { mock: { calls: unknown[][] } };
beforeEach(() => {
  db = openDatabase(":memory:");
  logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const logged = () => logSpy.mock.calls.map((c: unknown[]) => c.join(" ")).join("\n");

describe("client mistakes return 4xx with fixed messages", () => {
  it("malformed URL encoding is 400, not 500", async () => {
    const res = await request(createApp(db, stubLlm)).post("/cases/%E0%A4%A/summary").set(A);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "Bad request" });
  });

  it("an unknown charset is 415 with a fixed message, not 500", async () => {
    const res = await request(createApp(db, stubLlm))
      .post("/cases/1/summary").set(A)
      .set("Content-Type", "application/json; charset=foo").send("{}");
    expect(res.status).toBe(415);
    expect(res.body).toEqual({ error: "Unsupported request encoding" });
    expect(JSON.stringify(res.body)).not.toMatch(/foo|charset/i);
  });

  it("an unsupported Content-Encoding is a 4xx with a fixed message", async () => {
    const res = await request(createApp(db, stubLlm))
      .post("/cases/1/summary").set(A)
      .set("Content-Type", "application/json").set("Content-Encoding", "br").send("{}");
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    expect(["Bad request", "Unsupported request encoding"]).toContain(res.body.error);
  });

  it("a corrupt gzip body is a 4xx", async () => {
    const res = await request(createApp(db, stubLlm))
      .post("/cases/1/summary").set(A)
      .set("Content-Type", "application/json").set("Content-Encoding", "gzip").send(Buffer.from("garbage"));
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
  });

  it("still returns 400 for bad JSON, 413 for a large body and 500 for unexpected errors", async () => {
    const app = createApp(db, stubLlm);
    expect((await request(app).post("/cases/1/summary").set(A).set("Content-Type", "application/json").send("{bad")).status).toBe(400);
    expect((await request(app).post("/cases/1/summary").set(A).set("Content-Type", "application/json").send(JSON.stringify({ x: "a".repeat(200_000) }))).status).toBe(413);
    const boom: LlmClient = { name: "b", complete: async () => ({ get text(): string { throw new Error("x"); }, inputTokens: 1, outputTokens: 1 }) };
    const res = await request(createApp(db, boom)).post("/cases/1/summary").set(A);
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: "Internal server error" });
  });
});

describe("request logging", () => {
  it("logs the final status of requests the body parser rejects", async () => {
    const app = createApp(db, stubLlm);
    await request(app).post("/cases/1/summary").set(A).set("Content-Type", "application/json").send("{bad");
    expect(logged()).toMatch(/POST \/cases\/1\/summary 400/);
  });

  it("logs the final status of an oversized body and a decode error", async () => {
    const app = createApp(db, stubLlm);
    await request(app).post("/cases/1/summary").set(A).set("Content-Type", "application/json").send(JSON.stringify({ x: "a".repeat(200_000) }));
    await request(app).post("/cases/%E0%A4%A/summary").set(A);
    expect(logged()).toMatch(/ 413 /);
    expect(logged()).toMatch(/ 400 /);
  });

  it("never writes request bodies, error objects or stack traces to the log", async () => {
    const app = createApp(db, stubLlm);
    await request(app).post("/cases/1/summary").set(A).set("Content-Type", "application/json").send('{"ownerName":"SECRET-BODY-TEXT"');
    const boom: LlmClient = { name: "b", complete: async () => ({ get text(): string { throw new Error("SECRET-INTERNAL-DETAIL"); }, inputTokens: 1, outputTokens: 1 }) };
    await request(createApp(db, boom)).post("/cases/2/summary").set(A);
    const failing: LlmClient = { name: "f", complete: async () => { throw new Error("SECRET-UPSTREAM-DETAIL"); } };
    await request(createApp(db, failing)).post("/cases/3/summary").set(A);
    // Also check every argument is a plain string (no Error objects passed to console.log).
    for (const call of logSpy.mock.calls) for (const arg of call) expect(typeof arg).toBe("string");
    const all = logged();
    expect(all).not.toMatch(/SECRET/);
    expect(all).not.toMatch(/\bat .*\.ts:\d+/); // no stack frames
    expect(all).not.toMatch(/Error:/);
  });
});
