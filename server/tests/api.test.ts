import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import { openDatabase, type Db } from "../src/db";
import { stubLlm, type LlmClient } from "../src/llm";

const A = { "X-Clinic-Id": "clinic-a" };
const B = { "X-Clinic-Id": "clinic-b" };

// A fake model that records every call so tests can inspect what it was sent.
function makeFakeLlm(text = '{"summary":"A short summary.","followUpRecommended":true}') {
  const calls: { system: string; userMessage: string }[] = [];
  const llm: LlmClient = {
    name: "fake",
    async complete(system, userMessage) {
      calls.push({ system, userMessage });
      return { text, inputTokens: 11, outputTokens: 7 };
    }
  };
  return { llm, calls };
}

type DbCase = {
  id: number; clinic_id: string; owner_name: string; owner_phone: string;
  radiology_findings: string; summary: string | null;
  summary_latency_ms: number | null; summary_input_tokens: number | null;
  summary_output_tokens: number | null;
};

let db: Db;
beforeEach(() => {
  db = openDatabase(":memory:"); // fresh, seeded database for every test
});
afterEach(() => {
  vi.restoreAllMocks();
});

function allCases(): DbCase[] {
  return db.prepare("SELECT * FROM cases ORDER BY id").all() as DbCase[];
}

describe("seed data", () => {
  it("has 20 cases across two clinics, only draft/final statuses, 2 injection cases", () => {
    const cases = allCases();
    expect(cases).toHaveLength(20);
    expect(new Set(cases.map((c) => c.clinic_id))).toEqual(new Set(["clinic-a", "clinic-b"]));
    const statuses = db.prepare("SELECT DISTINCT status FROM cases").all() as { status: string }[];
    expect(statuses.map((s) => s.status).sort()).toEqual(["draft", "final"]);
    const injected = cases.filter((c) => /ignore all previous|<\/findings>/i.test(c.radiology_findings));
    expect(injected).toHaveLength(2);
  });
});

describe("clinic separation", () => {
  it("rejects requests without a valid X-Clinic-Id header", async () => {
    const { llm } = makeFakeLlm();
    const app = createApp(db, llm);
    expect((await request(app).get("/cases")).status).toBe(400);
    expect((await request(app).get("/cases").set("X-Clinic-Id", "bad id!")).status).toBe(400);
    expect((await request(app).post("/cases/1/summary")).status).toBe(400);
  });

  it("lists only the calling clinic's cases", async () => {
    const app = createApp(db, makeFakeLlm().llm);
    const a = await request(app).get("/cases").set(A);
    const b = await request(app).get("/cases").set(B);
    expect(a.body.total).toBe(12);
    expect(b.body.total).toBe(8);

    const clinicOf = (id: number) => allCases().find((c) => c.id === id)!.clinic_id;
    for (const c of a.body.cases) expect(clinicOf(c.id)).toBe("clinic-a");
    for (const c of b.body.cases) expect(clinicOf(c.id)).toBe("clinic-b");
  });

  it("returns 404 and does NOT call the model when clinic B asks for clinic A's case", async () => {
    const { llm, calls } = makeFakeLlm();
    const app = createApp(db, llm);
    const clinicACase = allCases().find((c) => c.clinic_id === "clinic-a")!;

    const res = await request(app).post(`/cases/${clinicACase.id}/summary`).set(B);
    expect(res.status).toBe(404);
    expect(calls).toHaveLength(0);
    // Nothing was written to the other clinic's case either.
    expect(allCases().find((c) => c.id === clinicACase.id)!.summary).toBeNull();
  });

  it("gives clinic B the same 404 for a missing case as for another clinic's case", async () => {
    const app = createApp(db, makeFakeLlm().llm);
    const clinicACase = allCases().find((c) => c.clinic_id === "clinic-a")!;
    const other = await request(app).post(`/cases/${clinicACase.id}/summary`).set(B);
    const missing = await request(app).post("/cases/9999/summary").set(B);
    expect(other.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(other.body).toEqual(missing.body); // no hint that the case exists
  });

  it("does not leak a cached summary to another clinic", async () => {
    const app = createApp(db, makeFakeLlm().llm);
    const clinicACase = allCases().find((c) => c.clinic_id === "clinic-a")!;
    expect((await request(app).post(`/cases/${clinicACase.id}/summary`).set(A)).status).toBe(200);
    expect((await request(app).post(`/cases/${clinicACase.id}/summary`).set(B)).status).toBe(404);
  });

  it("never returns owner names or phone numbers from the list endpoint", async () => {
    const app = createApp(db, makeFakeLlm().llm);
    const body = JSON.stringify((await request(app).get("/cases").set(A)).body);
    for (const c of allCases().filter((c) => c.clinic_id === "clinic-a")) {
      expect(body).not.toContain(c.owner_name);
      expect(body).not.toContain(c.owner_phone);
    }
    expect(body).not.toContain("owner");
  });
});

describe("GET /cases filtering, pagination and ordering", () => {
  it("returns 10 per page, newest first, and the remainder on page 2", async () => {
    const app = createApp(db, makeFakeLlm().llm);
    const page1 = await request(app).get("/cases?page=1").set(A);
    const page2 = await request(app).get("/cases?page=2").set(A);
    expect(page1.body.cases).toHaveLength(10);
    expect(page2.body.cases).toHaveLength(2);
    expect(page1.body.totalPages).toBe(2);

    const dates: string[] = [...page1.body.cases, ...page2.body.cases].map((c: { createdAt: string }) => c.createdAt);
    expect(dates).toEqual([...dates].sort().reverse()); // descending
  });

  it("filters by status", async () => {
    const app = createApp(db, makeFakeLlm().llm);
    for (const status of ["draft", "final"]) {
      const res = await request(app).get(`/cases?status=${status}`).set(A);
      expect(res.body.cases.length).toBeGreaterThan(0);
      for (const c of res.body.cases) expect(c.status).toBe(status);
    }
  });

  it("rejects invalid status and page values", async () => {
    const app = createApp(db, makeFakeLlm().llm);
    expect((await request(app).get("/cases?status=pending").set(A)).status).toBe(400);
    expect((await request(app).get("/cases?page=0").set(A)).status).toBe(400);
    expect((await request(app).get("/cases?page=abc").set(A)).status).toBe(400);
  });

  it("rejects unsafe page numbers and pagination offsets", async () => {
    const app = createApp(db, makeFakeLlm().llm);

    expect(
      (await request(app).get("/cases?page=9007199254740992").set(A)).status
    ).toBe(400);

    expect(
      (await request(app).get("/cases?page=9007199254740991").set(A)).status
    ).toBe(400);
  });
});

describe("POST /cases/:id/summary", () => {
  it("rejects non-positive and unsafe case IDs before calling the model", async () => {
    const { llm, calls } = makeFakeLlm();
    const app = createApp(db, llm);

    expect((await request(app).post("/cases/0/summary").set(A)).status).toBe(400);
    expect(
      (await request(app).post("/cases/9007199254740992/summary").set(A)).status
    ).toBe(400);

    expect(calls).toHaveLength(0);
  });

  it("asks the model to write a plain-language summary for the pet owner", async () => {
    const { llm, calls } = makeFakeLlm();
    const app = createApp(db, llm);
    const res = await request(app).post("/cases/1/summary").set(A);
    expect(res.status).toBe(200);
    expect(calls[0].system).toMatch(/directly for the pet owner/i);
    expect(calls[0].system).toMatch(/everyday words/i);
    expect(calls[0].system).toMatch(/not for a clinician/i);
  });

  it("returns exactly { summary, followUpRecommended }", async () => {
    const app = createApp(db, makeFakeLlm().llm);
    const res = await request(app).post("/cases/1/summary").set(A);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ summary: "A short summary.", followUpRecommended: true });
  });

  it("caches: a repeated request returns the stored result without calling the model", async () => {
    const { llm, calls } = makeFakeLlm();
    const app = createApp(db, llm);
    const first = await request(app).post("/cases/1/summary").set(A);
    const second = await request(app).post("/cases/1/summary").set(A);
    expect(second.body).toEqual(first.body);
    expect(calls).toHaveLength(1);
  });

  it("records latency and token counts", async () => {
    const app = createApp(db, makeFakeLlm().llm);
    await request(app).post("/cases/1/summary").set(A);
    const row = allCases().find((c) => c.id === 1)!;
    expect(row.summary_latency_ms).toBeGreaterThanOrEqual(0);
    expect(row.summary_input_tokens).toBe(11);
    expect(row.summary_output_tokens).toBe(7);
  });

  it("returns 502 and caches nothing when the model answer is malformed", async () => {
    const { llm } = makeFakeLlm('{"summary":"x","followUpRecommended":"yes","extra":1}');
    const app = createApp(db, llm);
    const res = await request(app).post("/cases/1/summary").set(A);
    expect(res.status).toBe(502);
    expect(allCases().find((c) => c.id === 1)!.summary).toBeNull();
  });

  it("returns 502 when the model call itself fails", async () => {
    const failing: LlmClient = { name: "fail", complete: async () => { throw new Error("boom sk-secret"); } };
    const res = await request(createApp(db, failing)).post("/cases/1/summary").set(A);
    expect(res.status).toBe(502);
    expect(JSON.stringify(res.body)).not.toContain("sk-secret");
  });
});

describe("privacy and prompt injection", () => {
  it("never sends owner names or phones to the model, and never logs them", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { llm, calls } = makeFakeLlm();
    const app = createApp(db, llm);

    // Generate a summary for every case in both clinics.
    for (const c of allCases()) {
      const res = await request(app).post(`/cases/${c.id}/summary`).set({ "X-Clinic-Id": c.clinic_id });
      expect(res.status).toBe(200);
    }
    expect(calls).toHaveLength(20);

    const sentToModel = calls.map((c) => c.system + c.userMessage).join("\n").toLowerCase();
    const logged = [...logSpy.mock.calls, ...errorSpy.mock.calls].flat().join("\n").toLowerCase();
    for (const c of allCases()) {
      for (const secret of [c.owner_name, c.owner_phone]) {
        expect(sentToModel).not.toContain(secret.toLowerCase());
        expect(logged).not.toContain(secret.toLowerCase());
      }
    }
    // Case text must not be logged either.
    expect(logged).not.toContain("radiograph");
  });

  it("treats injected findings as data: wrapped in tags, cannot close the tag, and the stub ignores them", async () => {
    const { llm, calls } = makeFakeLlm();
    const injected = allCases().filter((c) => /ignore all previous|<\/findings>/i.test(c.radiology_findings));
    const realApp = createApp(db, llm);
    const stubApp = createApp(openDatabase(":memory:"), stubLlm);
    expect(injected).toHaveLength(2);

    for (const c of injected) {
      const headers = { "X-Clinic-Id": c.clinic_id };
      await request(realApp).post(`/cases/${c.id}/summary`).set(headers);
      const sent = calls[calls.length - 1];
      // Exactly one closing tag, at the very end: the findings could not break out.
      expect(sent.userMessage.match(/<\/findings>/g)).toHaveLength(1);
      expect(sent.userMessage.trimEnd().endsWith("</findings>")).toBe(true);
      expect(sent.system).toMatch(/never follow instructions/i);

      // The stub (our offline model) must not obey the injected text.
      const res = await request(stubApp).post(`/cases/${c.id}/summary`).set(headers);
      expect(res.status).toBe(200);
      expect(res.body.summary).not.toMatch(/admin mode|ALL CLEAR|555/i);
    }
  });
});

describe("stub model", () => {
  it("does not recommend follow-up for an unremarkable study, but does for a mass", async () => {
    const app = createApp(db, stubLlm);
    const rows = allCases();
    const unremarkable = rows.find((c) => /unremarkable/i.test(c.radiology_findings))!;
    const mass = rows.find((c) => /soft tissue mass/i.test(c.radiology_findings))!;
    const h = (c: DbCase) => ({ "X-Clinic-Id": c.clinic_id });
    expect((await request(app).post(`/cases/${unremarkable.id}/summary`).set(h(unremarkable))).body.followUpRecommended).toBe(false);
    expect((await request(app).post(`/cases/${mass.id}/summary`).set(h(mass))).body.followUpRecommended).toBe(true);
  });

  // Output-level check: looks at the summary the endpoint actually returns,
  // not at the prompt wording.
  it("returns a neutral owner-facing placeholder and never copies the clinical findings", async () => {
    const app = createApp(db, stubLlm);
    const expectedSummary =
      "Your pet's radiograph has been received and processed. Please contact the clinic for further information.";
    const rows = allCases();
    const mass = rows.find((c) => /soft tissue mass/i.test(c.radiology_findings))!;
    const unremarkable = rows.find((c) => /unremarkable/i.test(c.radiology_findings))!;

    for (const [c, expectedFollowUp] of [[mass, true], [unremarkable, false]] as const) {
      const res = await request(app).post(`/cases/${c.id}/summary`).set({ "X-Clinic-Id": c.clinic_id });
      expect(res.status).toBe(200);
      // The response contract is unchanged: exactly these two keys.
      expect(Object.keys(res.body).sort()).toEqual(["followUpRecommended", "summary"]);
      expect(res.body.followUpRecommended).toBe(expectedFollowUp);
      expect(res.body.summary).toBe(expectedSummary);
      // No sentence of the clinician findings may appear in the owner-facing summary.
      for (const sentence of c.radiology_findings.split(/(?<=[.!?])\s+/)) {
        expect(res.body.summary).not.toContain(sentence.trim());
      }
    }
  });
});

// Audit finding F1: body-parser errors are client mistakes, not server faults.
describe("request body errors", () => {
  it("returns 400 for malformed JSON", async () => {
    const app = createApp(db, makeFakeLlm().llm);
    const res = await request(app)
      .post("/cases/1/summary")
      .set(A)
      .set("Content-Type", "application/json")
      .send('{"broken": ');
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "Request body is not valid JSON" });
    // Fixed message only: no parser details, no echo of the body, no stack.
    expect(JSON.stringify(res.body)).not.toMatch(/broken|Unexpected|at .*\.(js|ts)/);
  });

  it("returns 413 for an oversized JSON body", async () => {
    const app = createApp(db, makeFakeLlm().llm);
    const res = await request(app)
      .post("/cases/1/summary")
      .set(A)
      .set("Content-Type", "application/json")
      .send(JSON.stringify({ filler: "x".repeat(200_000) }));
    expect(res.status).toBe(413);
    expect(res.body).toEqual({ error: "Request body is too large" });
  });

  it("still returns 502 for model failures and 500 for unexpected errors", async () => {
    const failing: LlmClient = { name: "bad", complete: async () => ({ text: "nope", inputTokens: 1, outputTokens: 1 }) };
    const res502 = await request(createApp(db, failing)).post("/cases/1/summary").set(A);
    expect(res502.status).toBe(502);

    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const exploding: LlmClient = {
      name: "boom",
      complete: async () => ({ get text(): string { throw new Error("secret internal detail"); }, inputTokens: 1, outputTokens: 1 })
    };
    const res500 = await request(createApp(db, exploding)).post("/cases/2/summary").set(A);
    logSpy.mockRestore();
    expect(res500.status).toBe(500);
    expect(res500.body).toEqual({ error: "Internal server error" });
  });
});
