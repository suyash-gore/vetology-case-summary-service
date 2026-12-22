// Helper script, run as a SEPARATE Node.js process by summaryClaims.test.ts (not a test itself).
// It opens the shared database file and asks for the summary of case 1, using a model that
// sleeps and records every real invocation by appending one line to a shared counter file.
//
// Usage: node --import tsx claimWorker.ts <dbFile> <counterFile> <mode> <leaseMs>
//   mode "slow"  -> model takes 400 ms, then answers
//   mode "hang"  -> model never answers (the test kills this process to simulate a crash)
import fs from "node:fs";
import { openDatabase } from "../../src/db";
import { getOrCreateSummary } from "../../src/summary";

const [dbFile, counterFile, mode, leaseMs] = process.argv.slice(2);

const llm = {
  name: "worker-model",
  async complete() {
    fs.appendFileSync(counterFile, "call\n");
    process.stdout.write("model-called\n");
    if (mode === "hang") await new Promise(() => {});
    await new Promise((resolve) => setTimeout(resolve, 400));
    return {
      text: '{"summary":"Worker summary.","followUpRecommended":true}',
      inputTokens: 5,
      outputTokens: 3
    };
  }
};

const db = openDatabase(dbFile);
getOrCreateSummary(db, llm, "clinic-a", 1, { claimLeaseMs: Number(leaseMs), pollMs: 25 })
  .then((result) => {
    process.stdout.write(`result ${JSON.stringify(result)}\n`);
    process.exit(0);
  })
  .catch(() => process.exit(1));
