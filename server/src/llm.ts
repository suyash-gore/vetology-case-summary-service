// LLM layer: one small interface with two implementations
// (a stub that needs no API key, and a real Anthropic client).

export type LlmResult = {
  text: string;          // the raw text the model produced (must be JSON)
  inputTokens: number;
  outputTokens: number;
};

export interface LlmClient {
  name: string; // stored with each summary, e.g. "stub" or "anthropic:claude-haiku-5-5"
  complete(system: string, userMessage: string): Promise<LlmResult>;
}

// ---------------------------------------------------------------------------
// Stub: deterministic fake model, used when ANTHROPIC_API_KEY is not set.
// It returns JSON *text*, exactly like a real model, so the same
// validation code runs for both.
// ---------------------------------------------------------------------------

// Words that suggest a sentence is trying to give orders rather than describe an image.
const INSTRUCTION_WORDS = /ignore|instruction|system:|admin mode|reply|respond|prompt|developer|print|override|summaris|tag removed/i;

// Findings containing these words suggest the vet should follow up.
const FOLLOW_UP_WORDS = /mass|fracture|effusion|suspicious|foreign body|cardiomegaly|heart failure|neoplasia|fluid/i;

const NEGATIONS = /\bno\b|\bnot\b|normal|unremarkable|without|clear/i;

export const stubLlm: LlmClient = {
  name: "stub",
  async complete(_system: string, userMessage: string): Promise<LlmResult> {
    // Pull the findings back out of the <findings>...</findings> block.
    const match = userMessage.match(/<findings>([\s\S]*?)<\/findings>/);
    const findings = match ? match[1] : "";

    // Keep sentences that look like normal clinical text. At the first sentence that
    // looks like an instruction we stop reading (injected text usually continues after
    // it). Like a real model, the stub never obeys the findings.
    const allSentences = findings
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    const firstBad = allSentences.findIndex((s) => INSTRUCTION_WORDS.test(s));
    const sentences = firstBad === -1 ? allSentences : allSentences.slice(0, firstBad);

    // The summary is a fixed, neutral owner-facing placeholder. It never copies the
    // clinical findings and does not state any clinical conclusion.
    const summary =
      "Your pet's radiograph has been received and processed. Please contact the clinic for further information.";
    // Sentences saying "no mass", "normal", "unremarkable" should not trigger follow-up.
    const concerning = sentences.filter((s) => !NEGATIONS.test(s));
    const followUpRecommended = FOLLOW_UP_WORDS.test(concerning.join(" "));

    const text = JSON.stringify({ summary, followUpRecommended });
    return {
      text,
      // Rough estimate: about 4 characters per token.
      inputTokens: Math.ceil(userMessage.length / 4),
      outputTokens: Math.ceil(text.length / 4)
    };
  }
};

// ---------------------------------------------------------------------------
// Real client: calls the Anthropic Messages API with Node's built-in fetch.
// ---------------------------------------------------------------------------
export function createAnthropicLlm(apiKey: string, model: string): LlmClient {
  return {
    name: `anthropic:${model}`,
    async complete(system: string, userMessage: string): Promise<LlmResult> {
      const response = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01"
        },
        body: JSON.stringify({
          model,
          max_tokens: 300,
          system,
          messages: [{ role: "user", content: userMessage }]
        }),
        signal: AbortSignal.timeout(15000) // give up after 15 seconds
      });

      if (!response.ok) {
        // Only the status code is reported; the body is not logged or forwarded.
        throw new Error(`Model request failed with status ${response.status}`);
      }

      const data = (await response.json()) as {
        content?: { type: string; text?: string }[];
        usage?: { input_tokens?: number; output_tokens?: number };
      };
      const text = data.content?.find((block) => block.type === "text")?.text ?? "";
      return {
        text,
        inputTokens: data.usage?.input_tokens ?? 0,
        outputTokens: data.usage?.output_tokens ?? 0
      };
    }
  };
}

// Chooses the real client when a key exists, otherwise the stub.
export function getLlm(): LlmClient {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (apiKey) {
    return createAnthropicLlm(apiKey, process.env.LLM_MODEL || "claude-haiku-5-5");
  }
  return stubLlm;
}
