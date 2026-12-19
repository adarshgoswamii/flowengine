export function normalizeWorkflow(value) {
  if (!value || !Array.isArray(value.tasks) || !Array.isArray(value.dependencies) ||
      value.tasks.length > 50 || value.dependencies.length > 200) {
    throw new Error("A workflow supports up to 50 tasks and 200 dependencies.");
  }
  const ids = new Set();
  const names = new Set();
  const tasks = value.tasks.map(task => {
    const name = typeof task?.name === "string" ? task.name.trim() : "";
    if (!Number.isSafeInteger(task?.id) || task.id < 1 || !name || name.length > 60 || /[\p{Cc}\p{Cs}]/u.test(name)) {
      throw new Error("Each task needs an ID and a name from 1 to 60 characters.");
    }
    if (ids.has(task.id) || names.has(name.toLowerCase())) throw new Error("Task IDs and names must be unique.");
    ids.add(task.id);
    names.add(name.toLowerCase());
    return { id: task.id, name };
  });
  const pairs = new Set();
  const dependencies = value.dependencies.map(dependency => {
    if (!ids.has(dependency?.before) || !ids.has(dependency?.after)) {
      throw new Error("Both ends of a dependency must be in the workflow.");
    }
    if (dependency.before === dependency.after) throw new Error("A task cannot depend on itself.");
    const pair = `${dependency.before}:${dependency.after}`;
    if (pairs.has(pair)) throw new Error("That dependency already exists.");
    pairs.add(pair);
    return { before: dependency.before, after: dependency.after };
  });
  return { tasks, dependencies };
}

export function planWorkflow(value) {
  const { tasks, dependencies } = normalizeWorkflow(value);
  const incoming = new Map(tasks.map(task => [task.id, 0]));
  const outgoing = new Map(tasks.map(task => [task.id, []]));
  for (const { before, after } of dependencies) {
    outgoing.get(before).push(after);
    incoming.set(after, incoming.get(after) + 1);
  }

  let ready = tasks.filter(task => incoming.get(task.id) === 0).map(task => task.id);
  const stages = [];
  let count = 0;
  while (ready.length) {
    stages.push(ready);
    count += ready.length;
    const next = [];
    for (const id of ready) {
      for (const dependent of outgoing.get(id)) {
        incoming.set(dependent, incoming.get(dependent) - 1);
        if (incoming.get(dependent) === 0) next.push(dependent);
      }
    }
    ready = next;
  }

  if (count !== tasks.length) {
    const cycle = findCycle(outgoing, tasks.map(task => task.id));
    const names = new Map(tasks.map(task => [task.id, task.name]));
    throw new Error(`Dependency cycle: ${cycle.map(id => names.get(id)).join(" → ")}.`);
  }
  return stages;
}

function findCycle(outgoing, ids) {
  const complete = new Set();
  const visiting = new Map();
  const path = [];

  function walk(id) {
    if (visiting.has(id)) return [...path.slice(visiting.get(id)), id];
    if (complete.has(id)) return null;
    visiting.set(id, path.length);
    path.push(id);
    for (const next of outgoing.get(id)) {
      const cycle = walk(next);
      if (cycle) return cycle;
    }
    path.pop();
    visiting.delete(id);
    complete.add(id);
    return null;
  }

  for (const id of ids) {
    const cycle = walk(id);
    if (cycle) return cycle;
  }
  return [];
}

export function nextTaskId(tasks) {
  const used = new Set(tasks.map(task => task.id));
  const largest = Math.max(0, ...used);
  if (largest < Number.MAX_SAFE_INTEGER) return largest + 1;
  // Imported workflows can already use the largest representable ID.
  let candidate = 1;
  while (used.has(candidate)) candidate++;
  return candidate;
}
