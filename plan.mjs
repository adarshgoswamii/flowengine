import { readFileSync } from "node:fs";
import { normalizeWorkflow, planWorkflow } from "./graph.mjs";

const usage = "Usage: node plan.mjs [--dot | --target ID] < workflow.json";
const args = process.argv.slice(2);
const targeted = args.length === 2 && args[0] === "--target" && /^[1-9]\d*$/.test(args[1])
  && Number.isSafeInteger(Number(args[1]));
if (args.length === 1 && ["--help", "-h"].includes(args[0])) {
  console.log(usage);
  console.log("Reads JSON tasks and dependencies from stdin and prints parallel stages as JSON.");
  console.log("  --dot         Print the dependency graph in Graphviz DOT format.");
  console.log("  --target ID   Print stages for the target and all its prerequisites only.");
  console.log("Invalid workflows, including invalid unrelated tasks, exit with status 1.");
  process.exitCode = 0;
} else if (args.length && !targeted && !(args.length === 1 && args[0] === "--dot")) {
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
    if (targeted) {
      const target = Number(args[1]);
      const parents = new Map(workflow.tasks.map(task => [task.id, []]));
      if (!parents.has(target)) throw new Error("Unknown target task ID.");
      for (const { before, after } of workflow.dependencies) parents.get(after).push(before);
      const needed = new Set([target]);
      for (const id of needed) {
        for (const parent of parents.get(id)) needed.add(parent);
      }
      const selected = stages.map(stage => stage.filter(id => needed.has(id))).filter(stage => stage.length);
      console.log(JSON.stringify({ stages: selected }));
    } else if (!args.length) {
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
