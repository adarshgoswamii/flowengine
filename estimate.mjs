import { readFileSync } from "node:fs";
import { estimateWorkflow, scheduleWorkflow } from "./graph.mjs";

const args = process.argv.slice(2);
const usage = "Usage: node estimate.mjs [--workers N | --compare N] < workflow.json";
if (args.length === 1 && ["--help", "-h"].includes(args[0])) {
  console.log(usage);
  console.log("Every task needs a duration (positive integer in one common unit).");
  console.log("By default, output the unlimited-worker duration, a critical path, and task timing and slack.");
  console.log("--workers N simulates N identical workers and reports each assignment and total duration.");
  console.log("--compare N compares runner counts from one to N, capped at the number of tasks.");
} else if (args.length && !(args.length === 2 && ["--workers", "--compare"].includes(args[0]) && /^[1-9]\d*$/.test(args[1])
    && Number.isSafeInteger(Number(args[1])))) {
  console.error(usage);
  process.exitCode = 1;
} else {
  try {
    const workflow = JSON.parse(readFileSync(0, "utf8"));
    const count = Number(args[1]);
    let result;
    if (args[0] === "--compare") result = compareWorkers(workflow, count);
    else if (args[0] === "--workers") result = scheduleWorkflow(workflow, count);
    else result = estimateWorkflow(workflow);
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error(error instanceof SyntaxError ? "Invalid workflow JSON." : error.message);
    process.exitCode = 1;
  }
}

function compareWorkers(workflow, limit) {
  const { duration: criticalPathDuration, tasks } = estimateWorkflow(workflow);
  const scenarios = [];
  let best;
  // A heuristic schedule need not improve monotonically as capacity grows.
  for (let workers = 1; workers <= Math.min(limit, tasks.length); workers++) {
    const { duration } = scheduleWorkflow(workflow, workers);
    if (!best || duration < best.duration) best = { workers, duration };
    scenarios.push({ workers, duration, gap: duration - criticalPathDuration });
  }
  return { criticalPathDuration, best, scenarios };
}
