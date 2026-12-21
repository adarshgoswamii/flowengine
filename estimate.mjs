import { readFileSync } from "node:fs";
import { estimateWorkflow, scheduleWorkflow } from "./graph.mjs";

const args = process.argv.slice(2);
const usage = "Usage: node estimate.mjs [--workers N] < workflow.json";
if (args.length === 1 && ["--help", "-h"].includes(args[0])) {
  console.log(usage);
  console.log("Every task needs a duration (positive integer in one common unit).");
  console.log("By default, output the unlimited-worker duration, a critical path, and task timing and slack.");
  console.log("--workers N simulates N identical workers and reports each assignment and total duration.");
} else if (args.length && !(args.length === 2 && args[0] === "--workers" && /^[1-9]\d*$/.test(args[1])
    && Number.isSafeInteger(Number(args[1])))) {
  console.error(usage);
  process.exitCode = 1;
} else {
  try {
    const workflow = JSON.parse(readFileSync(0, "utf8"));
    console.log(JSON.stringify(args.length ? scheduleWorkflow(workflow, Number(args[1])) : estimateWorkflow(workflow)));
  } catch (error) {
    console.error(error instanceof SyntaxError ? "Invalid workflow JSON." : error.message);
    process.exitCode = 1;
  }
}
