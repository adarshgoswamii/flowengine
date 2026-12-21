import { readFileSync } from "node:fs";
import { estimateWorkflow } from "./graph.mjs";

const args = process.argv.slice(2);
if (args.length === 1 && ["--help", "-h"].includes(args[0])) {
  console.log("Usage: node estimate.mjs < workflow.json");
  console.log("Every task needs a duration (positive integer in one common unit).");
  console.log("Outputs the unlimited-worker duration, a critical path, and per-task timing and slack.");
} else if (args.length) {
  console.error("Usage: node estimate.mjs < workflow.json");
  process.exitCode = 1;
} else {
  try {
    console.log(JSON.stringify(estimateWorkflow(JSON.parse(readFileSync(0, "utf8")))));
  } catch (error) {
    console.error(error instanceof SyntaxError ? "Invalid workflow JSON." : error.message);
    process.exitCode = 1;
  }
}
