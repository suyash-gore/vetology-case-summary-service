import { useEffect, useState, useSyncExternalStore } from "react";
import { fetchCases, generateSummary } from "./api";
import type { CaseItem, CaseList } from "./api";
import { createSummaryStore } from "./summaryStore";

const CLINICS = ["clinic-a", "clinic-b"];

// Summary state (idle / loading / error / done) lives in this store, not inside each row,
// so it survives changing the clinic, filter or page, and one case never gets two requests.
const summaryStore = createSummaryStore(generateSummary);

// One table row.
function CaseRow({ item, clinicId }: { item: CaseItem; clinicId: string }) {
  const state = useSyncExternalStore(
    summaryStore.subscribe,
    () => summaryStore.getState(clinicId, item.id)
  );

  // A summary the server already cached (from the list) counts as done.
  const result =
    state.status === "done"
      ? state.result
      : item.summary !== null && item.followUpRecommended !== null
        ? { summary: item.summary, followUpRecommended: item.followUpRecommended }
        : null;
  const loading = state.status === "loading";
  const error = state.status === "error" ? state.message : null;

  return (
    <tr>
      <td>{item.patientName}</td>
      <td>{item.species}</td>
      <td><span className={`badge ${item.status}`}>{item.status}</span></td>
      <td>{new Date(item.createdAt).toLocaleDateString()}</td>
      <td>
        {result === null && (
          <button onClick={() => void summaryStore.request(clinicId, item.id)} disabled={loading}>
            {loading ? "Generating…" : error ? "Retry" : "Generate summary"}
          </button>
        )}
        {error && !loading && <p className="error" role="alert">{error}</p>}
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
  // The loaded list remembers WHICH clinic/status/page it belongs to. Without this, the first
  // render after a change would still show the previous selection's rows under the new selection.
  const selection = `${clinicId}|${status}|${page}`;
  const [loaded, setLoaded] = useState<{ selection: string; list: CaseList | null; error: string | null } | null>(null);
  const [reloadCounter, setReloadCounter] = useState(0); // bump to retry

  // Only data that matches the current selection is ever displayed.
  const current = loaded !== null && loaded.selection === selection ? loaded : null;
  const data = current?.list ?? null;
  const error = current?.error ?? null;
  const loading = current === null; // nothing for this selection yet (or a retry has cleared it)

  // Reload the list whenever the clinic, filter or page changes.
  useEffect(() => {
    let cancelled = false; // ignore answers that arrive after we moved on
    setLoaded(null); // show "Loading…" and hide the old data/error while retrying
    fetchCases(clinicId, status, page)
      .then((list) => { if (!cancelled) setLoaded({ selection, list, error: null }); })
      .catch((err: Error) => { if (!cancelled) setLoaded({ selection, list: null, error: err.message }); });
    return () => { cancelled = true; };
  }, [clinicId, status, page, reloadCounter, selection]);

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
