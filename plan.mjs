import { readFileSync } from "node:fs";
import { normalizeWorkflow, planWorkflow } from "./graph.mjs";

try {
  const workflow = normalizeWorkflow(JSON.parse(readFileSync(0, "utf8")));
  if (!workflow.tasks.length) throw new Error("Provide at least one task.");
  const stages = planWorkflow(workflow);
  console.log(JSON.stringify({ stages }));
} catch (error) {
  console.error(error instanceof SyntaxError ? "Invalid workflow JSON." : error.message);
  process.exitCode = 1;
}
