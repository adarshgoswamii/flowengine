import { readFileSync } from "node:fs";
import { normalizeWorkflow, planWorkflow } from "./graph.mjs";

const usage = "Usage: node plan.mjs [--dot] < workflow.json";
const args = process.argv.slice(2);
if (args.length === 1 && ["--help", "-h"].includes(args[0])) {
  console.log(usage);
  console.log("Read JSON tasks and dependencies from stdin. Print stages as JSON or use --dot for Graphviz.");
  process.exitCode = 0;
} else if (args.length && !(args.length === 1 && args[0] === "--dot")) {
  console.error(usage);
  process.exitCode = 1;
} else {
  main();
}

function main() {
  try {
    const workflow = normalizeWorkflow(JSON.parse(readFileSync(0, "utf8")));
    if (!workflow.tasks.length) throw new Error("Provide at least one task.");
    const stages = planWorkflow(workflow);
    if (process.argv.length === 2) {
      console.log(JSON.stringify({ stages }));
    } else {
      const lines = ["digraph workflow {", "  rankdir=LR;"];
      for (const { id, name } of workflow.tasks) {
        lines.push(`  t${id} [label=${JSON.stringify(name)}];`);
      }
      for (const { before, after } of workflow.dependencies) {
        lines.push(`  t${before} -> t${after};`);
      }
      console.log([...lines, "}"].join("\n"));
    }
  } catch (error) {
    console.error(error instanceof SyntaxError ? "Invalid workflow JSON." : error.message);
    process.exitCode = 1;
  }
}
