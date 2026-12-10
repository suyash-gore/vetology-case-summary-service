import path from "node:path";
import { createApp } from "./app";
import { openDatabase } from "./db";
import { getLlm } from "./llm";

const db = openDatabase(path.join(process.cwd(), "data", "cases.db"));
const llm = getLlm();
const port = Number(process.env.PORT) || 3001;

createApp(db, llm).listen(port, () => {
  // Only the model name is printed, never the API key.
  console.log(`Server listening on http://localhost:${port} (model: ${llm.name})`);
});
