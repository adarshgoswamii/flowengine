import { readFileSync } from "node:fs";
import { normalizeWorkflow, planWorkflow } from "./graph.mjs";

const usage = "Usage: node plan.mjs [--dot | --target ID | --impact ID] < workflow.json";
const args = process.argv.slice(2);
const scoped = args.length === 2 && ["--target", "--impact"].includes(args[0]) && /^[1-9]\d*$/.test(args[1])
  && Number.isSafeInteger(Number(args[1]));
if (args.length === 1 && ["--help", "-h"].includes(args[0])) {
  console.log(usage);
  console.log("Reads JSON tasks and dependencies from stdin and prints parallel stages as JSON.");
  console.log("  --dot         Print the dependency graph in Graphviz DOT format.");
  console.log("  --target ID   Print stages for the target and all its prerequisites only.");
  console.log("  --impact ID   List the changed task and its downstream dependents in execution order.");
  console.log("Invalid workflows, including invalid unrelated tasks, exit with status 1.");
  process.exitCode = 0;
} else if (args.length && !scoped && !(args.length === 1 && args[0] === "--dot")) {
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
    if (scoped) {
      const target = Number(args[1]);
      const downstream = args[0] === "--impact";
      const adjacent = new Map(workflow.tasks.map(task => [task.id, []]));
      if (!adjacent.has(target)) throw new Error("Unknown target task ID.");
      for (const { before, after } of workflow.dependencies) {
        if (downstream) adjacent.get(before).push(after);
        else adjacent.get(after).push(before);
      }
      const needed = new Set([target]);
      for (const id of needed) {
        for (const neighbor of adjacent.get(id)) needed.add(neighbor);
      }
      const selected = stages.map(stage => stage.filter(id => needed.has(id))).filter(stage => stage.length);
      const output = downstream ? { affected: selected.flat() } : { stages: selected };
      console.log(JSON.stringify(output));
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
