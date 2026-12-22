// @vitest-environment jsdom
// Component-level tests for client/src/App.tsx. jsdom gives a fake browser DOM; the API module is
// replaced by controllable fakes so each test decides exactly WHEN a request answers.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CaseItem, CaseList } from "../../client/src/api";

const api = vi.hoisted(() => ({ fetchCases: vi.fn(), generateSummary: vi.fn() }));
vi.mock("../../client/src/api", () => api);

import App from "../../client/src/App";

// A promise the test resolves or rejects by hand (this is how races are made deterministic).
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

// The summary store inside App is shared by all tests, so every test uses its own case ids.
let nextId = 1000;
const makeCase = (name: string): CaseItem => ({
  id: nextId++, patientName: name, species: "Dog", status: "draft",
  createdAt: "2026-01-01T00:00:00Z", summary: null, followUpRecommended: null
});
const listOf = (cases: CaseItem[], page = 1, totalPages = 1): CaseList =>
  ({ cases, page, pageSize: 10, total: cases.length, totalPages });

// Makes fetchCases answer from a table of deferred promises keyed by "clinic|status|page".
function controlList() {
  const pending = new Map<string, ReturnType<typeof deferred<CaseList>>>();
  api.fetchCases.mockImplementation((clinic: string, status: string, page: number) => {
    const d = deferred<CaseList>();
    pending.set(`${clinic}|${status}|${page}`, d);
    return d.promise;
  });
  return (clinic: string, status = "", page = 1) => pending.get(`${clinic}|${status}|${page}`)!;
}

const clinicSelect = () => screen.getByLabelText(/Clinic/);
const statusSelect = () => screen.getByLabelText(/Status/);

beforeEach(() => { api.fetchCases.mockReset(); api.generateSummary.mockReset(); });
afterEach(cleanup);

describe("list navigation", () => {
  it("never shows the previous clinic's cases after the clinic changes", async () => {
    const at = controlList();
    render(<App />);
    at("clinic-a").resolve(listOf([makeCase("AlphaDog")]));
    expect(await screen.findByText("AlphaDog")).toBeTruthy();

    // fireEvent runs inside act(), which finishes every re-render and effect before returning, so
    // the end state alone cannot show a one-render flash of old data. A MutationObserver can:
    // it records every node React adds, and none may contain the previous clinic's data.
    const addedText: string[] = [];
    const observer = new MutationObserver((records) =>
      records.forEach((r) => r.addedNodes.forEach((n) => addedText.push(n.textContent ?? "")))
    );
    observer.observe(document.body, { childList: true, subtree: true });
    fireEvent.change(clinicSelect(), { target: { value: "clinic-b" } });
    observer.takeRecords().forEach((r) => r.addedNodes.forEach((n) => addedText.push(n.textContent ?? "")));
    expect(addedText.some((t) => t.includes("AlphaDog"))).toBe(false);
    // And before clinic-b answers, the old rows are gone.
    expect(screen.queryByText("AlphaDog")).toBeNull();
    expect(screen.getByText("Loading cases…")).toBeTruthy();

    at("clinic-b").resolve(listOf([makeCase("BetaDog")]));
    expect(await screen.findByText("BetaDog")).toBeTruthy();
    observer.disconnect();
    expect(screen.queryByText("AlphaDog")).toBeNull();
  });

  it("hides old rows when the status filter or page changes", async () => {
    const at = controlList();
    render(<App />);
    at("clinic-a").resolve(listOf([makeCase("AllRow")], 1, 2));
    await screen.findByText("AllRow");

    fireEvent.change(statusSelect(), { target: { value: "final" } });
    expect(screen.queryByText("AllRow")).toBeNull();
    at("clinic-a", "final").resolve(listOf([makeCase("FinalRow")], 1, 2));
    await screen.findByText("FinalRow");

    fireEvent.click(screen.getByText("Next"));
    expect(screen.queryByText("FinalRow")).toBeNull();
    at("clinic-a", "final", 2).resolve(listOf([makeCase("PageTwoRow")], 2, 2));
    expect(await screen.findByText("PageTwoRow")).toBeTruthy();
    expect(screen.queryByText("FinalRow")).toBeNull();
  });

  it("ignores an older list response that arrives after the user moved on", async () => {
    const at = controlList();
    render(<App />);
    at("clinic-a").resolve(listOf([makeCase("Initial")]));
    await screen.findByText("Initial");

    fireEvent.change(clinicSelect(), { target: { value: "clinic-b" } }); // slow request
    fireEvent.change(statusSelect(), { target: { value: "final" } });    // newer request
    at("clinic-b", "final").resolve(listOf([makeCase("NewestView")]));
    await screen.findByText("NewestView");

    at("clinic-b", "").resolve(listOf([makeCase("LateStaleView")])); // old answer arrives late
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText("LateStaleView")).toBeNull();
    expect(screen.getByText("NewestView")).toBeTruthy();
  });

  it("shows an error with Retry when the list fails, and Retry loads it", async () => {
    api.fetchCases.mockRejectedValueOnce(new Error("Server down"));
    api.fetchCases.mockResolvedValueOnce(listOf([makeCase("Recovered")]));
    render(<App />);
    expect(await screen.findByText("Could not load cases: Server down")).toBeTruthy();
    fireEvent.click(screen.getByText("Retry"));
    expect(await screen.findByText("Recovered")).toBeTruthy();
    expect(screen.queryByText(/Could not load cases/)).toBeNull();
    expect(api.fetchCases).toHaveBeenCalledTimes(2);
  });
});

describe("summary state", () => {
  it("keeps 'Generating…' when the user navigates away and back, with no second request", async () => {
    const at = controlList();
    const item = makeCase("Busy");
    const summary = deferred<{ summary: string; followUpRecommended: boolean }>();
    api.generateSummary.mockReturnValue(summary.promise);
    render(<App />);
    at("clinic-a").resolve(listOf([item]));
    fireEvent.click(await screen.findByText("Generate summary"));
    expect(screen.getByText("Generating…")).toBeTruthy();

    // Away to clinic-b and back to clinic-a while the request is still running.
    fireEvent.change(clinicSelect(), { target: { value: "clinic-b" } });
    at("clinic-b").resolve(listOf([makeCase("Elsewhere")]));
    await screen.findByText("Elsewhere");
    fireEvent.change(clinicSelect(), { target: { value: "clinic-a" } });
    at("clinic-a").resolve(listOf([item]));

    const button = await screen.findByText("Generating…");
    expect((button as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(button); // a click on the disabled button must not start anything
    expect(api.generateSummary).toHaveBeenCalledTimes(1);

    summary.resolve({ summary: "All clear for Busy.", followUpRecommended: true });
    expect(await screen.findByText("All clear for Busy.")).toBeTruthy();
    expect(screen.getByText("Follow-up recommended")).toBeTruthy();
    expect(api.generateSummary).toHaveBeenCalledTimes(1);
  });

  it("shows a summary that finished while the user was on another page", async () => {
    const at = controlList();
    const item = makeCase("FinishedAway");
    const summary = deferred<{ summary: string; followUpRecommended: boolean }>();
    api.generateSummary.mockReturnValue(summary.promise);
    render(<App />);
    at("clinic-a").resolve(listOf([item]));
    fireEvent.click(await screen.findByText("Generate summary"));

    fireEvent.change(clinicSelect(), { target: { value: "clinic-b" } });
    at("clinic-b").resolve(listOf([makeCase("Other")]));
    await screen.findByText("Other");
    summary.resolve({ summary: "Done while away.", followUpRecommended: false });

    fireEvent.change(clinicSelect(), { target: { value: "clinic-a" } });
    at("clinic-a").resolve(listOf([item]));
    expect(await screen.findByText("Done while away.")).toBeTruthy();
    expect(api.generateSummary).toHaveBeenCalledTimes(1);
  });

  it("shows an error with Retry when summary generation fails, and Retry succeeds", async () => {
    const at = controlList();
    api.generateSummary.mockRejectedValueOnce(new Error("The summary service is unavailable"));
    api.generateSummary.mockResolvedValueOnce({ summary: "Second try worked.", followUpRecommended: false });
    render(<App />);
    at("clinic-a").resolve(listOf([makeCase("Flaky")]));
    fireEvent.click(await screen.findByText("Generate summary"));

    expect(await screen.findByText("The summary service is unavailable")).toBeTruthy();
    // The button is back (as "Retry") so loading cannot be stuck.
    const retry = screen.getAllByText("Retry").find((el) => el.tagName === "BUTTON")!;
    expect((retry as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(retry);
    expect(await screen.findByText("Second try worked.")).toBeTruthy();
    await waitFor(() => expect(screen.queryByText("The summary service is unavailable")).toBeNull());
    expect(api.generateSummary).toHaveBeenCalledTimes(2);
  });
});
