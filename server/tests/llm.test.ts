
import { describe, expect, it } from "vitest";
import { stubLlm } from "../src/llm";

async function getFollowUpRecommendation(findings: string): Promise<boolean> {
  const result = await stubLlm.complete(
    "Test system prompt",
    `<findings>${findings}</findings>`
  );

  return JSON.parse(result.text).followUpRecommended;
}

describe("stub LLM follow-up recommendation", () => {
  it("recommends follow-up for abnormal findings containing concerning terms", async () => {
    const result = await getFollowUpRecommendation(
      "Abnormal cardiac silhouette with cardiomegaly."
    );

    expect(result).toBe(true);
  });

  it("does not recommend follow-up for explicitly normal findings", async () => {
    const result = await getFollowUpRecommendation(
      "The cardiac silhouette is normal."
    );

    expect(result).toBe(false);
  });

  it("does not recommend follow-up when a concerning finding is negated", async () => {
    const result = await getFollowUpRecommendation(
      "No mass is identified."
    );

    expect(result).toBe(false);
  });

  it("recommends follow-up when a concerning finding is present", async () => {
    const result = await getFollowUpRecommendation(
      "A mass is identified."
    );

    expect(result).toBe(true);
  });
});