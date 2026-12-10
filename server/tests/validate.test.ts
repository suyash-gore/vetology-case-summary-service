import { describe, expect, it } from "vitest";
import { SummaryError, validateSummary } from "../src/summary";

describe("model response validation", () => {
  it("accepts the exact required shape", () => {
    const result = validateSummary('{"summary":"Lungs clear.","followUpRecommended":false}');
    expect(result).toEqual({ summary: "Lungs clear.", followUpRecommended: false });
  });

  it("accepts JSON wrapped in markdown code fences", () => {
    const result = validateSummary('```json\n{"summary":"ok","followUpRecommended":true}\n```');
    expect(result.followUpRecommended).toBe(true);
  });

  // Each entry is a malformed model answer that MUST be rejected.
  const badResponses: [string, string][] = [
    ["not JSON", "Sure! Here is your summary."],
    ["empty string", ""],
    ["JSON null", "null"],
    ["JSON array", '[{"summary":"x","followUpRecommended":true}]'],
    ["missing followUpRecommended", '{"summary":"x"}'],
    ["missing summary", '{"followUpRecommended":true}'],
    ["extra field", '{"summary":"x","followUpRecommended":true,"phone":"555-0101"}'],
    ["boolean as string", '{"summary":"x","followUpRecommended":"true"}'],
    ["boolean as number", '{"summary":"x","followUpRecommended":1}'],
    ["summary not a string", '{"summary":42,"followUpRecommended":true}'],
    ["empty summary", '{"summary":"   ","followUpRecommended":true}'],
    ["oversized summary", JSON.stringify({ summary: "a".repeat(5000), followUpRecommended: true })]
  ];

  for (const [label, raw] of badResponses) {
    it(`rejects: ${label}`, () => {
      expect(() => validateSummary(raw)).toThrow(SummaryError);
    });
  }
});
