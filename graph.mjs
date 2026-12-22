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

/**
 * Critical-path analysis for integer task durations in a common unit.
 * Assumes unlimited workers; resource constraints may increase the real duration.
 */
export function estimateWorkflow(value) {
  const workflow = normalizeWorkflow(value);
  if (!workflow.tasks.length) throw new Error("Provide at least one task.");
  const durations = new Map();
  for (const task of value.tasks) {
    // Keep even a chain containing every task within exact integer arithmetic.
    if (!Number.isSafeInteger(task.duration) || task.duration < 1
        || task.duration > Math.floor(Number.MAX_SAFE_INTEGER / workflow.tasks.length)) {
      throw new Error("Task durations must be positive safe integers with a safe total.");
    }
    durations.set(task.id, task.duration);
  }
  const order = planWorkflow(workflow).flat();
  const parents = new Map(order.map(id => [id, []]));
  const children = new Map(order.map(id => [id, []]));
  for (const { before, after } of workflow.dependencies) {
    parents.get(after).push(before);
    children.get(before).push(after);
  }

  const earliestStart = new Map();
  const earliestFinish = new Map();
  const predecessor = new Map();
  let endpoint;
  let duration = 0;
  for (const id of order) {
    let start = 0;
    for (const parent of parents.get(id)) {
      const finish = earliestFinish.get(parent);
      if (finish > start || (finish === start && parent < predecessor.get(id))) {
        start = finish;
        predecessor.set(id, parent);
      }
    }
    const finish = start + durations.get(id);
    earliestStart.set(id, start);
    earliestFinish.set(id, finish);
    if (finish > duration || (finish === duration && id < endpoint)) {
      duration = finish;
      endpoint = id;
    }
  }

  const latestStart = new Map();
  const latestFinish = new Map();
  for (const id of [...order].reverse()) {
    let finish = duration;
    for (const child of children.get(id)) finish = Math.min(finish, latestStart.get(child));
    latestFinish.set(id, finish);
    latestStart.set(id, finish - durations.get(id));
  }

  const criticalPath = [];
  for (let id = endpoint; id !== undefined; id = predecessor.get(id)) criticalPath.push(id);
  criticalPath.reverse();
  return {
    duration,
    criticalPath,
    tasks: workflow.tasks.map(({ id }) => ({
      id,
      earliestStart: earliestStart.get(id),
      earliestFinish: earliestFinish.get(id),
      latestStart: latestStart.get(id),
      latestFinish: latestFinish.get(id),
      slack: latestStart.get(id) - earliestStart.get(id),
    })),
  };
}

/** Simulate identical workers. Prioritize the longest remaining chain of work. */
export function scheduleWorkflow(value, workers) {
  if (!Number.isSafeInteger(workers) || workers < 1) {
    throw new Error("Worker count must be a positive safe integer.");
  }
  const estimate = estimateWorkflow(value);
  // The remaining chain length is estimate.duration - latestStart.
  const pending = estimate.tasks.sort((a, b) => a.latestStart - b.latestStart || a.id - b.id);
  const needed = new Map(pending.map(task => [task.id, 0]));
  const children = new Map(pending.map(task => [task.id, []]));
  for (const { before, after } of value.dependencies) {
    needed.set(after, needed.get(after) + 1);
    children.get(before).push(after);
  }

  // Never allocate more worker slots than tasks, even for a large CLI argument.
  const slots = Array(Math.min(workers, pending.length)).fill(null);
  const assignments = [];
  let time = 0;
  while (pending.length) {
    // Release all tasks completing together before choosing the next ready task.
    for (const [index, job] of slots.entries()) {
      if (job?.finish !== time) continue;
      slots[index] = null;
      for (const child of children.get(job.id)) needed.set(child, needed.get(child) - 1);
    }

    let next = 0;
    for (const [index, job] of slots.entries()) {
      if (job) continue;
      while (next < pending.length && needed.get(pending[next].id) > 0) next++;
      if (next === pending.length) break;
      const [task] = pending.splice(next, 1);
      const duration = task.earliestFinish - task.earliestStart;
      slots[index] = { id: task.id, worker: index + 1, start: time, finish: time + duration };
      assignments.push(slots[index]);
    }
    // A validated DAG always has a runnable or running task until fully assigned.
    time = Math.min(...slots.map(job => job?.finish ?? Infinity));
  }

  return {
    workers,
    duration: Math.max(...assignments.map(job => job.finish)),
    criticalPathDuration: estimate.duration,
    assignments,
  };
}

/** Find the smallest pool meeting the deadline under scheduleWorkflow's policy. */
export function planCapacity(value, deadline) {
  if (!Number.isSafeInteger(deadline) || deadline < 1) {
    throw new Error("Deadline must be a positive safe integer.");
  }
  const estimate = estimateWorkflow(value);
  const work = value.tasks.reduce((sum, task) => sum + task.duration, 0);
  const result = {
    deadline,
    criticalPathDuration: estimate.duration,
    totalWork: work,
    minimumWorkersByWork: Math.ceil(work / deadline),
    trials: [],
    schedule: null,
  };
  if (estimate.duration > deadline) return result;

  // More slots can change dispatch order and increase makespan. Never binary search.
  // One slot per task always realizes the unlimited-worker critical path.
  for (let workers = result.minimumWorkersByWork; workers <= value.tasks.length; workers++) {
    const schedule = scheduleWorkflow(value, workers);
    result.trials.push({ workers, duration: schedule.duration });
    if (schedule.duration <= deadline) {
      result.schedule = schedule;
      break;
    }
  }
  return result;
}
