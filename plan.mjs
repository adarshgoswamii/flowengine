import { readFileSync } from "node:fs";
import { normalizeWorkflow, planWorkflow } from "./graph.mjs";

const usage = "Usage: node plan.mjs [--rebuild CHANGED TARGETS | --outage IDs | --why FROM TO | --dot | --redundant | --target ID[,ID...] | --impact ID[,ID...] | --resume ID[,ID...]] < workflow.json";
const args = process.argv.slice(2);
const idList = args.length === 2 && /^[1-9]\d*(,[1-9]\d*)*$/.test(args[1]);
const explain = args.length === 3 && args[0] === "--why" && args.slice(1).every(id => /^[1-9]\d*$/.test(id));
const rebuild = args.length === 3 && args[0] === "--rebuild" &&
  args.slice(1).every(value => /^[1-9]\d*(,[1-9]\d*)*$/.test(value));
const outage = idList && args[0] === "--outage";
const resume = idList && args[0] === "--resume";
const scoped = idList && ["--target", "--impact"].includes(args[0]);
if (args.length === 1 && ["--help", "-h"].includes(args[0])) {
  console.log(usage);
  console.log("Reads JSON tasks and dependencies from stdin and prints parallel stages as JSON.");
  console.log("  --rebuild CHANGED TARGETS  Recompute invalidated prerequisites for selected targets using cached outputs.");
  console.log("  --outage IDs  Show unavailable tasks, blockers at each dependent and unaffected stages.");
  console.log("  --why FROM TO  Show a shortest dependency chain, or null if unrelated in this direction.");
  console.log("  --dot         Print the dependency graph in Graphviz DOT format.");
  console.log("  --target IDs  Plan comma-separated targets and their shared prerequisites.");
  console.log("  --resume IDs  Replan unfinished work given comma-separated completed task IDs.");
  console.log("  --impact IDs  List changed tasks and downstream dependents once in execution order.");
  console.log("  --redundant   Show dependencies implied by a longer path.");
  console.log("Invalid workflows, including invalid unrelated tasks, exit with status 1.");
  process.exitCode = 0;
} else if (args.length && !rebuild && !explain && !outage && !resume && !scoped && !(args.length === 1 && ["--dot", "--redundant"].includes(args[0]))) {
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
    if (rebuild) {
      const children = childIndex(workflow);
      const parents = new Map(workflow.tasks.map(task => [task.id, []]));
      for (const { before, after } of workflow.dependencies) parents.get(after).push(before);
      function closure(value, edges) {
        const ids = new Set(value.split(",").map(Number));
        for (const id of ids) {
          if (!edges.has(id)) throw new Error("Unknown task ID.");
          for (const next of edges.get(id)) ids.add(next);
        }
        return ids;
      }
      const dirty = closure(args[1], children);
      const needed = closure(args[2], parents);
      const rerun = id => dirty.has(id) && needed.has(id);
      // Recompute levels after removing cached inputs. Old stage numbers can
      // impose a barrier between jobs that are now independently ready.
      const pending = planWorkflow({
        tasks: workflow.tasks.filter(task => rerun(task.id)),
        dependencies: workflow.dependencies.filter(edge => rerun(edge.before) && rerun(edge.after)),
      });
      const cached = stages.flat().filter(id => needed.has(id) && !dirty.has(id));
      console.log(JSON.stringify({ stages: pending, cached }));
    } else if (explain) {
      const [from, to] = args.slice(1).map(Number);
      const children = childIndex(workflow);
      if (!children.has(from) || !children.has(to)) throw new Error("Unknown task ID.");
      console.log(JSON.stringify({ path: shortestPath(children, from, to) }));
    } else if (outage) {
      const ids = args[1].split(",").map(Number);
      const unavailable = new Set(ids);
      const children = childIndex(workflow);
      if (unavailable.size !== ids.length || ids.some(id => !children.has(id))) {
        throw new Error("Unavailable IDs must be unique tasks in this workflow.");
      }
      // Every incoming edge has propagated its causes before a join is visited.
      const causes = new Map(ids.map(id => [id, new Set([id])]));
      const blocked = [];
      for (const id of stages.flat()) {
        const roots = causes.get(id);
        if (!roots) continue;
        if (!unavailable.has(id)) blocked.push({ id, by: [...roots].sort((a, b) => a - b) });
        for (const child of children.get(id)) {
          if (!causes.has(child)) causes.set(child, new Set());
          for (const root of roots) causes.get(child).add(root);
        }
      }
      const runnable = stages.map(stage => stage.filter(id => !causes.has(id))).filter(stage => stage.length);
      console.log(JSON.stringify({ unavailable: ids, blocked, runnable }));
    } else if (resume) {
      const ids = args[1].split(",").map(Number);
      const done = new Set(ids);
      const known = new Set(workflow.tasks.map(task => task.id));
      if (done.size !== ids.length || ids.some(id => !known.has(id))) {
        throw new Error("Completed IDs must be unique tasks in this workflow.");
      }
      for (const { before, after } of workflow.dependencies) {
        if (done.has(after) && !done.has(before)) {
          throw new Error(`Completed task ${after} requires completed task ${before}.`);
        }
      }
      // Removing completed roots can move a later task into the first stage.
      const remaining = planWorkflow({
        tasks: workflow.tasks.filter(task => !done.has(task.id)),
        dependencies: workflow.dependencies.filter(edge => !done.has(edge.before)),
      });
      console.log(JSON.stringify({ stages: remaining }));
    } else if (scoped) {
      const needed = new Set(args[1].split(",").map(Number));
      const downstream = args[0] === "--impact";
      const adjacent = new Map(workflow.tasks.map(task => [task.id, []]));
      for (const id of needed) {
        if (!adjacent.has(id)) throw new Error("Unknown target task ID.");
      }
      for (const { before, after } of workflow.dependencies) {
        if (downstream) adjacent.get(before).push(after);
        else adjacent.get(after).push(before);
      }
      for (const id of needed) {
        for (const neighbor of adjacent.get(id)) needed.add(neighbor);
      }
      const selected = stages.map(stage => stage.filter(id => needed.has(id))).filter(stage => stage.length);
      const output = downstream ? { affected: selected.flat() } : { stages: selected };
      console.log(JSON.stringify(output));
    } else if (args[0] === "--redundant") {
      console.log(JSON.stringify({ redundant: redundantEdges(workflow) }));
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

function childIndex({ tasks, dependencies }) {
  const children = new Map(tasks.map(task => [task.id, []]));
  for (const { before, after } of dependencies) children.get(before).push(after);
  return children;
}

// A breadth-first search records only the first predecessor for each task.
function shortestPath(children, from, to, skipDirect = false) {
  const parent = new Map([[from, null]]);
  const queue = [from];
  for (const id of queue) {
    if (parent.has(to)) break;
    for (const child of children.get(id)) {
      if (skipDirect && id === from && child === to) continue;
      if (parent.has(child)) continue;
      parent.set(child, id);
      queue.push(child);
    }
  }
  if (!parent.has(to)) return null;
  const path = [];
  for (let id = to; id !== null; id = parent.get(id)) path.push(id);
  return path.reverse();
}

// The input limits (50 tasks, 200 edges) keep repeated BFS inexpensive.
function redundantEdges(workflow) {
  const children = childIndex(workflow);
  const result = [];
  for (const { before, after } of workflow.dependencies) {
    const path = shortestPath(children, before, after, true);
    if (path) result.push({ before, after, path });
  }
  return result;
}
