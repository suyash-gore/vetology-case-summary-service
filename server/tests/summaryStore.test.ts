import { describe, expect, it, vi } from "vitest";
import { createSummaryStore, type SummaryResult } from "../../client/src/summaryStore";

const RESULT: SummaryResult = { summary: "ok", followUpRecommended: false };

// A generate function we control: the test decides when it succeeds or fails.
function manual() {
  const pending: { resolve: (r: SummaryResult) => void; reject: (e: unknown) => void }[] = [];
  const generate = vi.fn(
    () => new Promise<SummaryResult>((resolve, reject) => pending.push({ resolve, reject }))
  );
  return { generate, pending };
}

describe("summary store", () => {
  it("starts idle, then loading, then done", async () => {
    const { generate, pending } = manual();
    const store = createSummaryStore(generate);
    expect(store.getState("a", 1).status).toBe("idle");
    const p = store.request("a", 1);
    expect(store.getState("a", 1).status).toBe("loading");
    pending[0].resolve(RESULT);
    await p;
    expect(store.getState("a", 1)).toEqual({ status: "done", result: RESULT });
  });

  it("keeps loading when the user navigates away and back, without a second call", async () => {
    const { generate, pending } = manual();
    const store = createSummaryStore(generate);
    const first = store.request("a", 1);
    // "Navigating" changes nothing in the store; coming back clicks nothing but even a
    // second request for the same case must not start another call.
    const again = store.request("a", 1);
    expect(again).toBe(first);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(store.getState("a", 1).status).toBe("loading");
    pending[0].resolve(RESULT);
    await first;
    expect(store.getState("a", 1).status).toBe("done");
  });

  it("keeps state separate per clinic and per case", async () => {
    const { generate, pending } = manual();
    const store = createSummaryStore(generate);
    void store.request("a", 1);
    expect(store.getState("b", 1).status).toBe("idle");
    expect(store.getState("a", 2).status).toBe("idle");
    void store.request("b", 1);
    expect(generate).toHaveBeenCalledTimes(2);
    pending.forEach((p) => p.resolve(RESULT));
  });

  it("a failed request ends in error (never stuck loading) and can be retried", async () => {
    const { generate, pending } = manual();
    const store = createSummaryStore(generate);
    const p = store.request("a", 1);
    pending[0].reject(new Error("The summary service is unavailable"));
    await p;
    expect(store.getState("a", 1)).toEqual({ status: "error", message: "The summary service is unavailable" });
    const retry = store.request("a", 1);
    expect(store.getState("a", 1).status).toBe("loading");
    pending[1].resolve(RESULT);
    await retry;
    expect(store.getState("a", 1).status).toBe("done");
    expect(generate).toHaveBeenCalledTimes(2);
  });

  it("a non-Error rejection still ends in a fixed error state", async () => {
    const store = createSummaryStore(() => Promise.reject("weird"));
    await store.request("a", 1);
    expect(store.getState("a", 1)).toEqual({ status: "error", message: "Something went wrong" });
  });

  it("a synchronous throw in generate cannot leave the case loading", async () => {
    const store = createSummaryStore(() => { throw new Error("sync"); });
    await store.request("a", 1);
    expect(store.getState("a", 1).status).toBe("error");
  });

  it("a synchronous throw does not leave a stale request, so a retry calls generate again", async () => {
    let calls = 0;
    const generate = vi.fn((): Promise<SummaryResult> => {
      calls++;
      if (calls === 1) throw new Error("sync failure");
      return Promise.resolve(RESULT);
    });
    const store = createSummaryStore(generate);
    await store.request("a", 1);
    expect(store.getState("a", 1).status).toBe("error");
    await store.request("a", 1);
    expect(generate).toHaveBeenCalledTimes(2);
    expect(store.getState("a", 1)).toEqual({ status: "done", result: RESULT });
  });

  it("does not call again once done", async () => {
    const { generate, pending } = manual();
    const store = createSummaryStore(generate);
    const p = store.request("a", 1);
    pending[0].resolve(RESULT);
    await p;
    await store.request("a", 1);
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it("notifies subscribers on each change and stops after unsubscribe; state object is stable", async () => {
    const { generate, pending } = manual();
    const store = createSummaryStore(generate);
    const listener = vi.fn();
    const off = store.subscribe(listener);
    const p = store.request("a", 1);
    const snapshot = store.getState("a", 1);
    expect(store.getState("a", 1)).toBe(snapshot);
    pending[0].resolve(RESULT);
    await p;
    expect(listener).toHaveBeenCalledTimes(2); // loading, done
    off();
    void store.request("a", 2);
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
