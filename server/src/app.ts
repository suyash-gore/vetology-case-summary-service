import express from "express";
import type { NextFunction, Request, Response } from "express";
import type { Db } from "./db";
import type { LlmClient } from "./llm";
import { getOrCreateSummary, SummaryError } from "./summary";

const PAGE_SIZE = 10;

// Row shape for the list query. Note: owner_name and owner_phone are NOT selected.
type ListRow = {
  id: number;
  patient_name: string;
  species: string;
  status: string;
  created_at: string;
  summary: string | null;
  follow_up_recommended: number | null;
};

// createApp receives the database and the LLM as arguments instead of creating them,
// so tests can pass an in-memory database and a fake model.
export function createApp(db: Db, llm: LlmClient) {
  const app = express();
  // Safe request log: method, path, final status, time. Never bodies, headers, query data or errors.
  // It is registered BEFORE the body parser so requests the parser rejects are logged too.
  app.use((req, res, next) => {
    const started = Date.now();
    res.on("finish", () => {
      const path = req.originalUrl.split("?")[0]; // path only, no query string
      console.log(`${req.method} ${path} ${res.statusCode} ${Date.now() - started}ms`);
    });
    next();
  });

  app.use(express.json());

  // Every /cases route needs the X-Clinic-Id header. The value is saved in res.locals
  // and every database query below filters by it.
  // NOTE: a header is NOT real authentication (anyone can send any value).
  // It is the assignment's stand-in for a logged-in clinic.
  function requireClinic(req: Request, res: Response, next: NextFunction) {
    const clinicId = req.header("X-Clinic-Id");

    if (!clinicId || !/^[a-z0-9-]{1,50}$/.test(clinicId)) {
      res.status(400).json({ error: "A valid X-Clinic-Id header is required" });
      return;
    }

    res.locals.clinicId = clinicId;
    next();
  }

  app.use("/cases", requireClinic);

  // GET /cases?status=draft|final&page=1 -> 10 per page, newest first
  app.get("/cases", (req, res) => {
    const clinicId = res.locals.clinicId as string;

    const status = req.query.status;
    if (status !== undefined && status !== "draft" && status !== "final") {
      res.status(400).json({ error: "status must be 'draft' or 'final'" });
      return;
    }

    const pageText = req.query.page === undefined ? "1" : String(req.query.page);

    if (!/^\d+$/.test(pageText)) {
      res.status(400).json({ error: "page must be a positive whole number" });
      return;
    }

    const page = Number(pageText);

    if (!Number.isSafeInteger(page) || page < 1) {
      res.status(400).json({ error: "page must be a positive safe integer" });
      return;
    }

    const offset = (page - 1) * PAGE_SIZE;

    if (!Number.isSafeInteger(offset)) {
      res.status(400).json({ error: "page produces an invalid pagination offset" });
      return;
    }

    // Build the WHERE part. clinic_id is ALWAYS included.
    let where = "clinic_id = ?";
    const params: (string | number)[] = [clinicId];

    if (status !== undefined) {
      where += " AND status = ?";
      params.push(status);
    }

    const total = (
      db.prepare(`SELECT COUNT(*) AS n FROM cases WHERE ${where}`).get(...params) as {
        n: number;
      }
    ).n;

    const rows = db
      .prepare(
        `SELECT id, patient_name, species, status, created_at, summary, follow_up_recommended
           FROM cases
          WHERE ${where}
          ORDER BY created_at DESC, id DESC
          LIMIT ? OFFSET ?`
      )
      .all(...params, PAGE_SIZE, offset) as ListRow[];

    res.json({
      cases: rows.map((r) => ({
        id: r.id,
        patientName: r.patient_name,
        species: r.species,
        status: r.status,
        createdAt: r.created_at,
        summary: r.summary,
        followUpRecommended:
          r.follow_up_recommended === null ? null : r.follow_up_recommended === 1
      })),
      page,
      pageSize: PAGE_SIZE,
      total,
      totalPages: Math.max(1, Math.ceil(total / PAGE_SIZE))
    });
  });

  // POST /cases/:id/summary -> { summary, followUpRecommended }
  app.post("/cases/:id/summary", async (req, res) => {
    const clinicId = res.locals.clinicId as string;
    const caseIdText = req.params.id;

    if (!/^\d+$/.test(caseIdText)) {
      res.status(400).json({ error: "Invalid case id" });
      return;
    }

    const caseId = Number(caseIdText);

    if (!Number.isSafeInteger(caseId) || caseId < 1) {
      res.status(400).json({ error: "Invalid case id" });
      return;
    }

    const result = await getOrCreateSummary(db, llm, clinicId, caseId);

    if (result === null) {
      // Same answer whether the case does not exist or belongs to another clinic.
      res.status(404).json({ error: "Case not found" });
      return;
    }

    res.json(result);
  });

  // Central error handler (Express 5 forwards errors from async routes here).
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    // Errors from express.json() carry a "type". These are client mistakes, not
    // server faults, so they get 4xx answers with fixed text (no parser details).
    const bodyErrorType = (err as { type?: unknown } | null)?.type;
    if (bodyErrorType === "entity.parse.failed") {
      res.status(400).json({ error: "Request body is not valid JSON" });
      return;
    }
    if (bodyErrorType === "entity.too.large") {
      res.status(413).json({ error: "Request body is too large" });
      return;
    }

    // Other client mistakes (bad URL encoding, unsupported charset or Content-Encoding) carry a
    // 4xx status. Answer with that class of error and fixed text, never the library's message.
    const status = (err as { status?: unknown; statusCode?: unknown } | null);
    const code = typeof status?.status === "number" ? status.status : status?.statusCode;
    if (err instanceof URIError || (typeof code === "number" && code >= 400 && code < 500)) {
      const clientCode = err instanceof URIError ? 400 : (code as number);
      const message = clientCode === 415 ? "Unsupported request encoding" : "Bad request";
      res.status(clientCode).json({ error: message });
      return;
    }

    if (err instanceof SummaryError) {
      console.log(`summary failed: ${err.message}`); // messages are fixed text, no case data
      res.status(502).json({ error: err.message });
      return;
    }

    console.log("unexpected server error"); // deliberately no details
    res.status(500).json({ error: "Internal server error" });
  });

  return app;
}
