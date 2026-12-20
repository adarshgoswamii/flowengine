import { readFileSync } from "node:fs";
import { normalizeWorkflow, planWorkflow } from "./graph.mjs";

try {
  const workflow = normalizeWorkflow(JSON.parse(readFileSync(0, "utf8")));
  if (!workflow.tasks.length) throw new Error("Provide at least one task.");
  const stages = planWorkflow(workflow);
  if (process.argv.length === 2) {
    console.log(JSON.stringify({ stages }));
  } else if (process.argv.length === 3 && process.argv[2] === "--dot") {
    const lines = ["digraph workflow {", "  rankdir=LR;"];
    for (const { id, name } of workflow.tasks) {
      lines.push(`  t${id} [label=${JSON.stringify(name)}];`);
    }
    for (const { before, after } of workflow.dependencies) {
      lines.push(`  t${before} -> t${after};`);
    }
    console.log([...lines, "}"].join("\n"));
  } else {
    throw new Error("Usage: node plan.mjs [--dot] < workflow.json");
  }
} catch (error) {
  console.error(error instanceof SyntaxError ? "Invalid workflow JSON." : error.message);
  process.exitCode = 1;
}
