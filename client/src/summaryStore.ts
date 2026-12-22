// A tiny store that remembers the summary state of every case: idle / loading / error / done.
//
// Why it exists: the state used to live inside each table row. Changing the clinic, filter or
// page removed the rows, so a running request lost its "loading" state, and coming back to the
// case let the user start a SECOND model call. Here the state lives outside the rows, keyed by
// clinic + case, so it survives navigation and a running request is shared, never repeated.
//
// It has no React or browser code, so it is easy to test.

export type SummaryResult = { summary: string; followUpRecommended: boolean };

export type SummaryState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "done"; result: SummaryResult };

const IDLE: SummaryState = { status: "idle" };

export function createSummaryStore(
  generate: (clinicId: string, caseId: number) => Promise<SummaryResult>
) {
  const states = new Map<string, SummaryState>();
  const running = new Map<string, Promise<void>>(); // requests that have not finished yet
  const listeners = new Set<() => void>();

  const keyOf = (clinicId: string, caseId: number) => `${clinicId}:${caseId}`;

  function setState(key: string, state: SummaryState) {
    states.set(key, state);
    listeners.forEach((listener) => listener());
  }

  return {
    // Returns the same object until the state changes (React needs a stable value).
    getState(clinicId: string, caseId: number): SummaryState {
      return states.get(keyOf(clinicId, caseId)) ?? IDLE;
    },

    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    // Starts generating a summary. If one is already running for this case, returns that
    // same promise instead of starting another request. If it is already done, does nothing.
    request(clinicId: string, caseId: number): Promise<void> {
      const key = keyOf(clinicId, caseId);
      const existing = running.get(key);
      if (existing) return existing;
      if (states.get(key)?.status === "done") return Promise.resolve();

      setState(key, { status: "loading" });
      // If generate() throws synchronously, the async function below finishes (and its
      // finally block runs) before this function can register the promise. "finished"
      // stops us storing an already-settled promise that would block every retry.
      let finished = false;
      const promise = (async () => {
        try {
          const result = await generate(clinicId, caseId);
          setState(key, { status: "done", result });
        } catch (err) {
          setState(key, {
            status: "error",
            message: err instanceof Error ? err.message : "Something went wrong"
          });
        } finally {
          // Whatever happened, the request is over, so "loading" can never get stuck.
          running.delete(key);
          finished = true;
        }
      })();
      if (!finished) running.set(key, promise);
      return promise;
    }
  };
}
