import { useEffect, useState } from "react";
import { fetchCases, generateSummary } from "./api";
import type { CaseItem, CaseList, SummaryResult } from "./api";

const CLINICS = ["clinic-a", "clinic-b"];

// One table row. It keeps its own summary state: idle / loading / error / done.
function CaseRow({ item, clinicId }: { item: CaseItem; clinicId: string }) {
  // If the server already has a cached summary, start in the "done" state.
  const [result, setResult] = useState<SummaryResult | null>(
    item.summary !== null && item.followUpRecommended !== null
      ? { summary: item.summary, followUpRecommended: item.followUpRecommended }
      : null
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleGenerate() {
    setLoading(true);
    setError(null);
    try {
      setResult(await generateSummary(clinicId, item.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setLoading(false);
    }
  }

  return (
    <tr>
      <td>{item.patientName}</td>
      <td>{item.species}</td>
      <td><span className={`badge ${item.status}`}>{item.status}</span></td>
      <td>{new Date(item.createdAt).toLocaleDateString()}</td>
      <td>
        {result === null && (
          <button onClick={handleGenerate} disabled={loading}>
            {loading ? "Generating…" : error ? "Retry" : "Generate summary"}
          </button>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        {result && (
          <div className="summary">
            <p>{result.summary}</p>
            {result.followUpRecommended && <span className="badge followup">Follow-up recommended</span>}
          </div>
        )}
      </td>
    </tr>
  );
}

export default function App() {
  const [clinicId, setClinicId] = useState(CLINICS[0]);
  const [status, setStatus] = useState(""); // "" means all statuses
  const [page, setPage] = useState(1);
  const [data, setData] = useState<CaseList | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadCounter, setReloadCounter] = useState(0); // bump to retry

  // Reload the list whenever the clinic, filter or page changes.
  useEffect(() => {
    let cancelled = false; // ignore answers that arrive after we moved on
    setLoading(true);
    setError(null);
    fetchCases(clinicId, status, page)
      .then((list) => { if (!cancelled) setData(list); })
      .catch((err: Error) => { if (!cancelled) { setData(null); setError(err.message); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [clinicId, status, page, reloadCounter]);

  return (
    <main>
      <h1>Case Summaries</h1>

      <div className="controls">
        <label>
          Clinic{" "}
          <select value={clinicId} onChange={(e) => { setClinicId(e.target.value); setPage(1); }}>
            {CLINICS.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
        <label>
          Status{" "}
          <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
            <option value="">All</option>
            <option value="draft">Draft</option>
            <option value="final">Final</option>
          </select>
        </label>
      </div>

      {loading && <p>Loading cases…</p>}

      {error && (
        <div className="error" role="alert">
          <p>Could not load cases: {error}</p>
          <button onClick={() => setReloadCounter((n) => n + 1)}>Retry</button>
        </div>
      )}

      {!loading && !error && data && data.cases.length === 0 && <p>No cases found.</p>}

      {!loading && !error && data && data.cases.length > 0 && (
        <>
          <table>
            <thead>
              <tr><th>Patient</th><th>Species</th><th>Status</th><th>Created</th><th>Summary</th></tr>
            </thead>
            <tbody>
              {data.cases.map((c) => (
                // The key includes the clinic so rows reset when the clinic changes.
                <CaseRow key={`${clinicId}-${c.id}`} item={c} clinicId={clinicId} />
              ))}
            </tbody>
          </table>

          <div className="pager">
            <button onClick={() => setPage(page - 1)} disabled={page <= 1}>Previous</button>
            <span>Page {data.page} of {data.totalPages} ({data.total} cases)</span>
            <button onClick={() => setPage(page + 1)} disabled={page >= data.totalPages}>Next</button>
          </div>
        </>
      )}
    </main>
  );
}
