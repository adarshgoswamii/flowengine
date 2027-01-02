import { readFileSync } from "node:fs";
import { estimateWorkflow, scheduleWorkflow } from "./graph.mjs";

const args = process.argv.slice(2);
const usage = "Usage: node estimate.mjs [--retries N | --chain N | --queue N | --workers N | --utilization N | --compare N | --deadline N | --resilient N | --failover WORKERS DEADLINE | --timeout N | --peak | --halve [N]] < workflow.json";
const failover = args.length === 3 && args[0] === "--failover" &&
  args.slice(1).every(value => /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value)));
if (args.length === 1 && ["--help", "-h"].includes(args[0])) {
  console.log(usage);
  console.log("Every task needs a duration (positive integer in one common unit).");
  console.log("By default, output the unlimited-worker duration, a critical path, and task timing and slack.");
  console.log("--chain N traces the final job back through dependencies and runner handoffs.");
  console.log("--retries N simulates one immediate full retry per scenario on N runners.");
  console.log("--queue N reports time spent waiting for a free runner after dependencies finish.");
  console.log("--workers N simulates N identical workers and reports each assignment and total duration.");
  console.log("--utilization N reports busy and idle worker time for a fixed pool.");
  console.log("--compare N compares runner counts from one to N, capped at the number of tasks.");
  console.log("--failover WORKERS DEADLINE checks normal and one-runner-down schedules. Exit 2 if either misses.");
  console.log("--deadline N finds the smallest simulated pool meeting a time budget. Exit 2 if impossible.");
  console.log("--resilient N finds the smallest pool meeting the deadline with and without one offline runner.");
  console.log("--timeout N lists jobs exceeding a per-task limit and blocked dependents. Exit 2 on timeout.");
  console.log("--peak shows peak simultaneous jobs and the exact intervals for an earliest-start schedule.");
  console.log("--halve ranks individual task speedups by time saved. Supply N to reschedule with N runners.");
} else if (args.length && !failover && !(args.length === 1 && ["--peak", "--halve"].includes(args[0])) && !(args.length === 2 && ["--halve", "--retries", "--chain", "--queue", "--workers", "--utilization", "--compare", "--deadline", "--resilient", "--timeout"].includes(args[0]) && /^[1-9]\d*$/.test(args[1])
    && Number.isSafeInteger(Number(args[1])))) {
  console.error(usage);
  process.exitCode = 1;
} else {
  try {
    const workflow = JSON.parse(readFileSync(0, "utf8"));
    const count = Number(args[1]);
    let result;
    if (failover) {
      const deadline = Number(args[2]);
      const scenario = workers => {
        const duration = workers ? scheduleWorkflow(workflow, workers).duration : null;
        return { workers, duration, meetsDeadline: duration !== null && duration <= deadline };
      };
      // Check both independently because scheduling priorities can change with contention.
      const normal = scenario(count);
      const degraded = scenario(count - 1);
      result = { deadline, normal, degraded };
      if (!normal.meetsDeadline || !degraded.meetsDeadline) process.exitCode = 2;
    } else if (args[0] === "--compare") result = compareWorkers(workflow, count);
    else if (args[0] === "--timeout") {
      result = timeoutImpact(workflow, count);
      if (result.timedOut.length) process.exitCode = 2;
    }
    else if (["--deadline", "--resilient"].includes(args[0])) {
      const resilient = args[0] === "--resilient";
      const { duration: criticalPathDuration, tasks } = estimateWorkflow(workflow);
      // Below the critical path no pool can succeed. Otherwise scan in order:
      // heuristic schedules can be non-monotonic, so binary search is unsafe.
      let match;
      if (count >= criticalPathDuration) {
        // One runner has at most count ticks. Two non-preemptive jobs longer
        // than half the deadline cannot share one, even with no dependencies.
        const work = workflow.tasks.reduce((sum, task) => sum + task.duration, 0);
        const longJobs = workflow.tasks.filter(task => task.duration > count / 2).length;
        const lowerBound = Math.max(Math.ceil(work / count), longJobs);
        // Reuse each normal schedule as the next pool's outage case.
        // At most one spare beyond the task count can help.
        let previous;
        const limit = tasks.length + (resilient ? 1 : 0);
        for (let workers = lowerBound; workers <= limit; workers++) {
          const { duration } = scheduleWorkflow(workflow, workers);
          if (duration <= count && (!resilient || (previous !== undefined && previous <= count))) {
            match = { workers, duration, degradedDuration: previous };
            break;
          }
          previous = duration;
        }
      }
      result = { deadline: count, criticalPathDuration, minimumWorkers: match?.workers ?? null,
        duration: match?.duration ?? null };
      if (resilient) result.degradedDuration = match?.degradedDuration ?? null;
      if (!match) process.exitCode = 2;
    } else if (args[0] === "--retries") result = retryImpact(workflow, count);
    else if (args[0] === "--chain") result = timingChain(workflow, count);
    else if (args[0] === "--queue") result = queueReport(workflow, count);
    else if (args[0] === "--workers") result = scheduleWorkflow(workflow, count);
    else if (args[0] === "--utilization") result = utilization(workflow, count);
    else if (args[0] === "--peak") result = peakDemand(workflow);
    else if (args[0] === "--halve") result = rankSpeedups(workflow, args.length === 2 ? count : undefined);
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

function rankSpeedups(workflow, workers) {
  // Changing one duration can also change runner priorities and contention.
  const simulate = graph => workers === undefined ? estimateWorkflow(graph) : scheduleWorkflow(graph, workers);
  const { duration: baseline } = simulate(workflow);
  const scenarios = workflow.tasks.map(({ id, duration }) => {
    const reduced = Math.ceil(duration / 2);
    const tasks = workflow.tasks.map(task => task.id === id ? { ...task, duration: reduced } : task);
    // Recompute the longest path because another branch may become critical.
    const estimate = simulate({ ...workflow, tasks });
    return { id, reduced, duration: estimate.duration, saved: baseline - estimate.duration };
  });
  scenarios.sort((a, b) => b.saved - a.saved || a.id - b.id);
  return workers === undefined ? { baseline, scenarios } : { workers, baseline, scenarios };
}

function utilization(workflow, workers) {
  const { duration, assignments } = scheduleWorkflow(workflow, workers);
  const capacity = workers * duration;
  if (!Number.isSafeInteger(capacity)) throw new Error("Pool capacity exceeds safe integer range.");
  const busy = assignments.reduce((total, job) => total + (job.finish - job.start), 0);
  const used = new Set(assignments.map(job => job.worker)).size;
  return { workers, duration, unusedWorkers: workers - used, busy, idle: capacity - busy,
    utilizationPercent: Number((busy / capacity * 100).toFixed(2)) };
}

function timeoutImpact(workflow, limit) {
  const { tasks } = estimateWorkflow(workflow);
  const failed = new Set();
  const parents = new Map(tasks.map(task => [task.id, []]));
  for (const { before, after } of workflow.dependencies) parents.get(after).push(before);
  const timedOut = [], blocked = [];
  // Positive durations guarantee every prerequisite starts strictly earlier.
  tasks.sort((a, b) => a.earliestStart - b.earliestStart || a.id - b.id);
  for (const task of tasks) {
    if (parents.get(task.id).some(id => failed.has(id))) blocked.push(task.id);
    else if (task.earliestFinish - task.earliestStart > limit) timedOut.push(task.id);
    else continue;
    failed.add(task.id);
  }
  return { limit, timedOut, blocked };
}

function peakDemand(workflow) {
  const { duration, tasks } = estimateWorkflow(workflow);
  const changes = new Map();
  for (const { earliestStart, earliestFinish } of tasks) {
    // Group starts and finishes at each timestamp to avoid double-counting handoffs.
    changes.set(earliestStart, (changes.get(earliestStart) ?? 0) + 1);
    changes.set(earliestFinish, (changes.get(earliestFinish) ?? 0) - 1);
  }
  let active = 0, peak = 0;
  const windows = [];
  let previous = 0;
  for (const time of [...changes.keys()].sort((a, b) => a - b)) {
    if (active > peak) {
      peak = active;
      windows.length = 0;
    }
    if (active === peak && previous < time) {
      if (windows.at(-1)?.finish === previous) windows.at(-1).finish = time;
      else windows.push({ start: previous, finish: time });
    }
    active += changes.get(time);
    previous = time;
  }
  return { duration, peak, windows };
}

function queueReport(workflow, workers) {
  const { assignments, duration } = scheduleWorkflow(workflow, workers);
  const finish = new Map(assignments.map(job => [job.id, job.finish]));
  const ready = new Map(assignments.map(job => [job.id, 0]));
  // Compare against actual parent completions. Using unlimited-worker start
  // times would charge a parent's queue delay to every descendant as well.
  for (const { before, after } of workflow.dependencies) {
    ready.set(after, Math.max(ready.get(after), finish.get(before)));
  }
  const jobs = assignments.map(({ id, start }) => ({
    id, ready: ready.get(id), start, wait: start - ready.get(id),
  }));
  jobs.sort((a, b) => b.wait - a.wait || a.id - b.id);
  return { workers, duration, jobs };
}

function timingChain(workflow, workers) {
  const { duration, criticalPathDuration, assignments } = scheduleWorkflow(workflow, workers);
  const jobs = new Map(assignments.map(job => [job.id, job]));
  const predecessor = new Map();
  const previous = new Map();
  for (const job of assignments) {
    const prior = previous.get(job.worker);
    if (prior?.finish === job.start) predecessor.set(job.id, { id: prior.id, cause: "runner" });
    previous.set(job.worker, job);
  }
  // Prefer a binding dependency over coincident slot reuse. Resolve ties by ID.
  for (const { before, after } of workflow.dependencies) {
    if (jobs.get(before).finish !== jobs.get(after).start) continue;
    const prior = predecessor.get(after);
    if (prior?.cause !== "dependency" || before < prior.id) {
      predecessor.set(after, { id: before, cause: "dependency" });
    }
  }
  let job = assignments.filter(item => item.finish === duration).sort((a, b) => a.id - b.id)[0];
  const chain = [];
  while (job) {
    const prior = predecessor.get(job.id);
    chain.push({ ...job, cause: prior?.cause ?? "initial" });
    job = prior && jobs.get(prior.id);
  }
  return { workers, duration, criticalPathDuration, chain: chain.reverse() };
}

function retryImpact(workflow, workers) {
  const baseline = scheduleWorkflow(workflow, workers).duration;
  const scenarios = workflow.tasks.map(({ id }) => {
    const { duration } = scheduleWorkflow(workflow, workers, id);
    return { id, duration, delay: duration - baseline };
  });
  scenarios.sort((a, b) => b.delay - a.delay || a.id - b.id);
  return { workers, baseline, scenarios };
}
