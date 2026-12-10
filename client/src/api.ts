// All calls to the backend live here. Every request sends the X-Clinic-Id header.

export type CaseItem = {
  id: number;
  patientName: string;
  species: string;
  status: "draft" | "final";
  createdAt: string;
  summary: string | null;
  followUpRecommended: boolean | null;
};

export type CaseList = {
  cases: CaseItem[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

export type SummaryResult = {
  summary: string;
  followUpRecommended: boolean;
};

// Sends the request and turns any failure into an Error with a readable message.
async function callApi<T>(url: string, clinicId: string, method: "GET" | "POST"): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { method, headers: { "X-Clinic-Id": clinicId } });
  } catch {
    throw new Error("Could not reach the server. Is it running?");
  }
  if (!response.ok) {
    // The server sends { error: "..." } for known problems.
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `Request failed (status ${response.status})`);
  }
  return (await response.json()) as T;
}

export function fetchCases(clinicId: string, status: string, page: number): Promise<CaseList> {
  const params = new URLSearchParams({ page: String(page) });
  if (status) params.set("status", status);
  return callApi<CaseList>(`/cases?${params}`, clinicId, "GET");
}

export function generateSummary(clinicId: string, caseId: number): Promise<SummaryResult> {
  return callApi<SummaryResult>(`/cases/${caseId}/summary`, clinicId, "POST");
}
