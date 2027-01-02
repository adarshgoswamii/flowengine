import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { estimateWorkflow, scheduleWorkflow, nextTaskId, normalizeWorkflow, planWorkflow } from "../graph.mjs";

const tasks = [
  { id: 1, name: "Build" }, { id: 2, name: "Test" }, { id: 3, name: "Deploy" }, { id: 4, name: "Review" },
];

test("groups independent tasks and waits for all dependencies", () => {
  const workflow = { tasks, dependencies: [
    { before: 1, after: 2 }, { before: 1, after: 4 }, { before: 2, after: 3 }, { before: 4, after: 3 },
  ] };
  assert.deepEqual(planWorkflow(workflow), [[1], [2, 4], [3]]);
  assert.deepEqual(planWorkflow({ tasks, dependencies: [] }), [[1, 2, 3, 4]]);
  assert.deepEqual(planWorkflow({ tasks: [], dependencies: [] }), []);
});

test("detects a cycle even when some disconnected tasks are runnable", () => {
  assert.throws(() => planWorkflow({ tasks, dependencies: [
    { before: 1, after: 2 }, { before: 2, after: 3 }, { before: 3, after: 1 },
  ] }), /Build → Test → Deploy → Build/);
});

test("rejects malformed, repeated, self-referencing, and dangling nodes or edges", () => {
  for (const dependencies of [
    [{ before: 1, after: 9 }], [{ before: 1, after: 1 }],
    [{ before: 1, after: 2 }, { before: 1, after: 2 }], [null],
  ]) assert.throws(() => planWorkflow({ tasks, dependencies }));
  assert.throws(() => planWorkflow({ tasks: [...tasks, { id: 5, name: " build " }], dependencies: [] }), /unique/);
  assert.throws(() => planWorkflow({ tasks: [...tasks, { id: 1, name: "Other" }], dependencies: [] }), /unique/);
  assert.throws(() => normalizeWorkflow({ tasks: Array(51), dependencies: [] }), /up to 50/);
});

test("validation produces clean objects without changing inputs", () => {
  const input = { tasks: [{ id: 1, name: " Test ", private: "omit" }], dependencies: [] };
  assert.deepEqual(normalizeWorkflow(input), { tasks: [{ id: 1, name: "Test" }], dependencies: [] });
  assert.equal(input.tasks[0].name, " Test ");
});

test("adding tasks to a draft with a maximum safe ID uses free IDs", () => {
  assert.equal(nextTaskId([]), 1);
  assert.equal(nextTaskId(tasks), 5);
  const draft = [...tasks, { id: Number.MAX_SAFE_INTEGER, name: "Imported" }];
  for (const name of ["Publish", "Notify"]) {
    draft.push({ id: nextTaskId(draft), name });
  }
  assert.deepEqual(planWorkflow({ tasks: draft, dependencies: [] }),
    [[1, 2, 3, 4, Number.MAX_SAFE_INTEGER, 5, 6]]);
});

test("task names must contain complete Unicode characters", () => {
  const draft = name => ({ tasks: [{ id: 1, name }], dependencies: [] });
  for (const name of ["Build\ud800", "\udc00Deploy"]) {
    assert.throws(() => normalizeWorkflow(draft(name)), /name/);
  }
  assert.deepEqual(normalizeWorkflow(draft("Launch 🚀")), draft("Launch 🚀"));
});

test("estimate identifies the weighted critical path, not simply most tasks", () => {
  const workflow = {
    tasks: [
      { id: 1, name: "Fetch", duration: 2 },
      { id: 2, name: "Build", duration: 10 },
      { id: 3, name: "Lint", duration: 1 },
      { id: 4, name: "Test", duration: 2 },
      { id: 5, name: "Release", duration: 3 },
      { id: 6, name: "Notify", duration: 4 },
    ],
    dependencies: [[1, 2], [1, 3], [3, 4], [2, 5], [4, 5]].map(([before, after]) => ({ before, after })),
  };
  assert.deepEqual(estimateWorkflow(workflow), {
    duration: 15,
    criticalPath: [1, 2, 5],
    tasks: [
      { id: 1, earliestStart: 0, earliestFinish: 2, latestStart: 0, latestFinish: 2, slack: 0 },
      { id: 2, earliestStart: 2, earliestFinish: 12, latestStart: 2, latestFinish: 12, slack: 0 },
      { id: 3, earliestStart: 2, earliestFinish: 3, latestStart: 9, latestFinish: 10, slack: 7 },
      { id: 4, earliestStart: 3, earliestFinish: 5, latestStart: 10, latestFinish: 12, slack: 7 },
      { id: 5, earliestStart: 12, earliestFinish: 15, latestStart: 12, latestFinish: 15, slack: 0 },
      { id: 6, earliestStart: 0, earliestFinish: 4, latestStart: 11, latestFinish: 15, slack: 11 },
    ],
  });
});

test("estimate picks stable ties and identifies every task with zero slack", () => {
  const workflow = {
    tasks: [3, 2, 1, 4].map(id => ({ id, name: String(id), duration: 2 })),
    dependencies: [[2, 4], [1, 4], [2, 3], [1, 3]].map(([before, after]) => ({ before, after })),
  };
  const estimate = estimateWorkflow(workflow);
  assert.equal(estimate.duration, 4);
  assert.deepEqual(estimate.criticalPath, [1, 3]);
  assert.ok(estimate.tasks.every(task => task.slack === 0));
  assert.deepEqual(estimateWorkflow({
    tasks: [{ id: 7, name: "One", duration: 4 }], dependencies: [],
  }).criticalPath, [7]);
});

test("estimate rejects missing, invalid, overflowing durations and cycles", () => {
  const input = { tasks: tasks.map(task => ({ ...task, duration: 1 })), dependencies: [] };
  for (const duration of [undefined, 0, -1, 1.5, "2", Infinity, Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => estimateWorkflow({
      ...input, tasks: [{ ...input.tasks[0], duration }, ...input.tasks.slice(1)],
    }), /duration/);
  }
  assert.throws(() => estimateWorkflow({ tasks: [], dependencies: [] }), /at least one/);
  assert.throws(() => estimateWorkflow({
    ...input, dependencies: [{ before: 1, after: 2 }, { before: 2, after: 1 }],
  }), /cycle/);
});

test("estimate CLI emits JSON and fails cleanly for invalid input", () => {
  const command = fileURLToPath(new URL("../estimate.mjs", import.meta.url));
  const run = input => spawnSync(process.execPath, [command], { input, encoding: "utf8" });
  const valid = run('{"tasks":[{"id":1,"name":"Build","duration":4}],"dependencies":[]}');
  assert.equal(valid.status, 0);
  assert.equal(JSON.parse(valid.stdout).duration, 4);
  for (const input of ["{", '{"tasks":[{"id":1,"name":"Build"}],"dependencies":[]}']) {
    const bad = run(input);
    assert.equal(bad.status, 1);
    assert.equal(bad.stdout, "");
    assert.ok(bad.stderr.trim());
  }
});

const release = {
  tasks: [
    { id: 1, name: "Lint", duration: 3 },
    { id: 2, name: "Build", duration: 2 },
    { id: 3, name: "Test", duration: 6 },
    { id: 4, name: "Audit", duration: 7 },
  ],
  dependencies: [{ before: 2, after: 3 }],
};

test("workers prioritize downstream work and start dependents without a stage barrier", () => {
  const schedule = scheduleWorkflow(release, 2);
  assert.deepEqual(schedule, {
    workers: 2, duration: 10, criticalPathDuration: 8,
    assignments: [
      { id: 2, worker: 1, start: 0, finish: 2 },
      { id: 4, worker: 2, start: 0, finish: 7 },
      { id: 3, worker: 1, start: 2, finish: 8 },
      { id: 1, worker: 2, start: 7, finish: 10 },
    ],
  });
  assert.equal(scheduleWorkflow(release, 1).duration, 18);
  assert.equal(scheduleWorkflow(release, Number.MAX_SAFE_INTEGER).duration, 8);
});

test("simultaneous finishes release all prerequisites before deterministic tie breaking", () => {
  const workflow = {
    tasks: [4, 2, 3, 1, 5].map(id => ({ id, name: String(id), duration: 1 })),
    dependencies: [{ before: 1, after: 3 }, { before: 2, after: 3 }],
  };
  const schedule = scheduleWorkflow(workflow, 2);
  assert.deepEqual(schedule.assignments.map(job => [job.id, job.start]), [[1, 0], [2, 0], [3, 1], [4, 1], [5, 2]]);
  assert.deepEqual(scheduleWorkflow({ tasks: [...workflow.tasks].reverse(),
    dependencies: [...workflow.dependencies].reverse() }, 2), schedule);
});

test("worker scheduling rejects invalid capacity, cycles and bad durations", () => {
  for (const count of [0, -2, 1.5, Infinity, "1", Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => scheduleWorkflow(release, count), /Worker/);
  }
  assert.throws(() => scheduleWorkflow({ ...release, dependencies: [
    ...release.dependencies, { before: 3, after: 2 },
  ] }, 1), /cycle/);
  assert.throws(() => scheduleWorkflow({ tasks, dependencies: [] }, 2), /duration/);
});

test("estimate CLI accepts a worker limit and rejects ambiguous input without emitting a schedule", () => {
  const command = fileURLToPath(new URL("../estimate.mjs", import.meta.url));
  const run = (...args) => spawnSync(process.execPath, [command, ...args],
    { input: JSON.stringify(release), encoding: "utf8" });
  assert.deepEqual(JSON.parse(run("--workers", "2").stdout), scheduleWorkflow(release, 2));
  for (const args of [[], ["0"], ["1.5"], ["1e3"], ["2", "3"], ["9007199254740992"]]) {
    const bad = run("--workers", ...args);
    assert.equal(bad.status, 1);
    assert.equal(bad.stdout, "");
    assert.match(bad.stderr, /Usage/);
  }
});

test("compare bounds huge pools by task count and prefers fewer workers on ties", () => {
  const command = fileURLToPath(new URL("../estimate.mjs", import.meta.url));
  const run = n => spawnSync(process.execPath, [command, "--compare", n],
    { input: JSON.stringify(release), encoding: "utf8" });
  assert.deepEqual(JSON.parse(run(String(Number.MAX_SAFE_INTEGER)).stdout), {
    criticalPathDuration: 8, best: { workers: 3, duration: 8 },
    scenarios: [
      { workers: 1, duration: 18, gap: 10 },
      { workers: 2, duration: 10, gap: 2 },
      { workers: 3, duration: 8, gap: 0 },
      { workers: 4, duration: 8, gap: 0 },
    ],
  });
  assert.deepEqual(JSON.parse(run("2").stdout).best, { workers: 2, duration: 10 });
  assert.equal(run("0").status, 1);
});

test("halving one task accounts for competing paths, tied paths and integer rounding", () => {
  const command = fileURLToPath(new URL("../estimate.mjs", import.meta.url));
  const run = workflow => spawnSync(process.execPath, [command, "--halve"],
    { input: JSON.stringify(workflow), encoding: "utf8" });
  assert.deepEqual(JSON.parse(run(release).stdout), {
    baseline: 8, scenarios: [
      { id: 2, reduced: 1, duration: 7, saved: 1 },
      { id: 3, reduced: 3, duration: 7, saved: 1 },
      { id: 1, reduced: 2, duration: 8, saved: 0 },
      { id: 4, reduced: 4, duration: 8, saved: 0 },
    ],
  });
  const parallel = { tasks: tasks.map(task => ({ ...task, duration: 4 })), dependencies: [] };
  assert.ok(JSON.parse(run(parallel).stdout).scenarios.every(row => row.saved === 0));
  assert.equal(run({ tasks, dependencies: [] }).status, 1);
});

test("deadline chooses the smallest feasible pool and distinguishes impossible from invalid", () => {
  const command = fileURLToPath(new URL("../estimate.mjs", import.meta.url));
  const run = limit => spawnSync(process.execPath, [command, "--deadline", limit],
    { input: JSON.stringify(release), encoding: "utf8" });
  const exact = run("10");
  assert.equal(exact.status, 0);
  assert.deepEqual(JSON.parse(exact.stdout), {
    deadline: 10, criticalPathDuration: 8, minimumWorkers: 2, duration: 10,
  });
  assert.equal(JSON.parse(run("9").stdout).minimumWorkers, 3);
  const missed = run("7");
  assert.equal(missed.status, 2);
  assert.deepEqual(JSON.parse(missed.stdout), {
    deadline: 7, criticalPathDuration: 8, minimumWorkers: null, duration: null,
  });
  assert.equal(run("-1").status, 1);
});

test("resume promotes newly ready tasks and rejects inconsistent checkpoints", () => {
  const command = fileURLToPath(new URL("../plan.mjs", import.meta.url));
  const run = ids => spawnSync(process.execPath, [command, "--resume", ids],
    { input: JSON.stringify(release), encoding: "utf8" });
  assert.deepEqual(JSON.parse(run("2").stdout), { stages: [[1, 3, 4]] });
  assert.deepEqual(JSON.parse(run("1,2,3,4").stdout), { stages: [] });
  for (const ids of ["3", "1,1", "99", "2,"]) {
    const bad = run(ids);
    assert.equal(bad.status, 1);
    assert.equal(bad.stdout, "");
  }
});

test("utilization includes unused runners and rejects inexact capacity", () => {
  const command = fileURLToPath(new URL("../estimate.mjs", import.meta.url));
  const run = n => spawnSync(process.execPath, [command, "--utilization", n],
    { input: JSON.stringify(release), encoding: "utf8" });
  assert.deepEqual(JSON.parse(run("6").stdout), {
    workers: 6, duration: 8, unusedWorkers: 3, busy: 18, idle: 30, utilizationPercent: 37.5,
  });
  assert.equal(JSON.parse(run("1").stdout).utilizationPercent, 100);
  assert.equal(run(String(Number.MAX_SAFE_INTEGER)).status, 1);
});

test("per-task timeout distinguishes actual timeouts from blocked descendants", () => {
  const command = fileURLToPath(new URL("../estimate.mjs", import.meta.url));
  const run = (limit, workflow = release) => spawnSync(process.execPath, [command, "--timeout", limit],
    { input: JSON.stringify(workflow), encoding: "utf8" });
  assert.equal(run("7").status, 0);
  assert.equal(run("0").status, 1);
  const missed = run("6");
  assert.equal(missed.status, 2);
  assert.deepEqual(JSON.parse(missed.stdout), { limit: 6, timedOut: [4], blocked: [] });
  const chain = { tasks: release.tasks.toReversed(), dependencies: [
    { before: 3, after: 4 }, { before: 1, after: 3 }, { before: 2, after: 3 },
  ] };
  assert.deepEqual(JSON.parse(run("2", chain).stdout), { limit: 2, timedOut: [1], blocked: [3, 4] });
});

test("deadline sizing agrees with exhaustive schedules across every budget", () => {
  const command = fileURLToPath(new URL("../estimate.mjs", import.meta.url));
  const scenarios = release.tasks.map((_, i) => scheduleWorkflow(release, i + 1).duration);
  for (const deadline of [7, 8, 9, 10, 17, 18, 19]) {
    const run = spawnSync(process.execPath, [command, "--deadline", String(deadline)],
      { input: JSON.stringify(release), encoding: "utf8" });
    const first = scenarios.findIndex(duration => duration <= deadline);
    assert.equal(run.status, first < 0 ? 2 : 0);
    assert.deepEqual(JSON.parse(run.stdout), { deadline, criticalPathDuration: 8,
      minimumWorkers: first < 0 ? null : first + 1, duration: scenarios[first] ?? null });
  }
});

test("peak demand merges simultaneous handoffs but preserves separate bursts", () => {
  const command = fileURLToPath(new URL("../estimate.mjs", import.meta.url));
  const run = workflow => JSON.parse(spawnSync(process.execPath, [command, "--peak"],
    { input: JSON.stringify(workflow), encoding: "utf8" }).stdout);
  assert.deepEqual(run(release), { duration: 8, peak: 3, windows: [{ start: 0, finish: 3 }] });
  const split = { tasks: release.tasks, dependencies: [{ before: 1, after: 3 }, { before: 1, after: 4 }] };
  assert.deepEqual(run(split), { duration: 10, peak: 2,
    windows: [{ start: 0, finish: 2 }, { start: 3, finish: 9 }] });
});

test("queue delay excludes upstream waits and uses the last parent at fan-in", () => {
  const command = fileURLToPath(new URL("../estimate.mjs", import.meta.url));
  const workflow = { ...release, dependencies: [{before: 1, after: 3}, {before: 2, after: 3}] };
  const run = n => spawnSync(process.execPath, [command, "--queue", String(n)],
    { input: JSON.stringify(workflow), encoding: "utf8" });
  const { jobs } = JSON.parse(run(1).stdout);
  assert.deepEqual(jobs.find(job => job.id === 3), { id: 3, ready: 5, start: 12, wait: 7 });
  assert.equal(jobs[0].wait, 7);
  assert.ok(JSON.parse(run(4).stdout).jobs.every(job => job.wait === 0));
  assert.equal(run(0).status, 1);
});

test("bounded speedups account for jobs off the unlimited critical path", () => {
  const command = fileURLToPath(new URL("../estimate.mjs", import.meta.url));
  const run = n => spawnSync(process.execPath, [command, "--halve", n],
    { input: JSON.stringify(release), encoding: "utf8" });
  assert.equal(run("0").status, 1);
  const one = JSON.parse(run("1").stdout);
  assert.equal(one.baseline, 18);
  assert.equal(one.scenarios.find(row => row.id === 1).saved, 1);
  const two = JSON.parse(run("2").stdout);
  assert.equal(two.baseline, 10);
  for (const row of two.scenarios) {
    const tasks = release.tasks.map(task => task.id === row.id ? { ...task, duration: row.reduced } : task);
    assert.equal(row.duration, scheduleWorkflow({ ...release, tasks }, 2).duration);
    assert.equal(row.saved, two.baseline - row.duration);
  }
});

test("deadline pruning preserves exact fits and indivisible long jobs", () => {
  const command = fileURLToPath(new URL("../estimate.mjs", import.meta.url));
  for (const [duration, expected] of [[5, 25], [6, 50], [2, 10]]) {
    const tasks = Array.from({length: 50}, (_, i) => ({id: i+1, name: String(i), duration}));
    const result = spawnSync(process.execPath, [command, "--deadline", "10"],
      { input: JSON.stringify({tasks, dependencies: []}), encoding: "utf8" });
    assert.equal(result.status, 0);
    assert.equal(JSON.parse(result.stdout).minimumWorkers, expected);
  }
});

test("failover checks actual pool sizes, including a total outage", () => {
  const command = fileURLToPath(new URL("../estimate.mjs", import.meta.url));
  const run = (...args) => spawnSync(process.execPath, [command, "--failover", ...args],
    { input: JSON.stringify(release), encoding: "utf8" });
  assert.equal(run("3", "10").status, 0);
  const fragile = run("2", "10");
  assert.equal(fragile.status, 2);
  assert.deepEqual(JSON.parse(fragile.stdout), { deadline: 10,
    normal: { workers: 2, duration: 10, meetsDeadline: true },
    degraded: { workers: 1, duration: 18, meetsDeadline: false } });
  assert.equal(JSON.parse(run("1", "20").stdout).degraded.duration, null);
  for (const args of [["2"], ["0","10"], ["2","1.5"], ["2","10","3"]]) {
    assert.equal(run(...args).status, 1);
  }
});

test("reject edge controls before trimming names to match the saved-run API", () => {
  const draft = name => ({ tasks: [{ id: 1, name }], dependencies: [] });
  for (const control of ["\t", "\n", "\r", "\v", "\f"]) {
    for (const name of [control + "Build", "Build" + control]) {
      assert.throws(() => normalizeWorkflow(draft(name)), /name/);
    }
  }
  assert.deepEqual(normalizeWorkflow(draft("\u00a0Build\ufeff")), draft("Build"));
});

test("resilient sizing checks adjacent capacities and allows an idle spare", () => {
  const command = fileURLToPath(new URL("../estimate.mjs", import.meta.url));
  const run = (deadline, input = release) => spawnSync(process.execPath,
    [command, "--resilient", deadline], { input: JSON.stringify(input), encoding: "utf8" });
  const plan = run("10");
  assert.equal(plan.status, 0);
  assert.deepEqual(JSON.parse(plan.stdout), { deadline: 10, criticalPathDuration: 8,
    minimumWorkers: 3, duration: 8, degradedDuration: 10 });
  assert.equal(JSON.parse(run("8").stdout).minimumWorkers, 4);
  const single = { tasks: [release.tasks[0]], dependencies: [] };
  assert.equal(JSON.parse(run("3", single).stdout).minimumWorkers, 2);
  const impossible = run("7");
  assert.equal(impossible.status, 2);
  assert.equal(JSON.parse(impossible.stdout).minimumWorkers, null);
  assert.equal(run("0").status, 1);
});

test("timing chain distinguishes runner contention from binding dependencies", () => {
  const command = fileURLToPath(new URL("../estimate.mjs", import.meta.url));
  const trace = (workers, input = release) => JSON.parse(spawnSync(process.execPath,
    [command, "--chain", String(workers)], { input: JSON.stringify(input), encoding: "utf8" }).stdout);
  const limited = trace(2);
  assert.deepEqual(limited.chain.map(job => [job.id, job.cause]), [[4, "initial"], [1, "runner"]]);
  assert.equal(limited.duration, 10);
  assert.equal(limited.criticalPathDuration, 8);
  assert.deepEqual(trace(3).chain.map(job => [job.id, job.cause]), [[2, "initial"], [3, "dependency"]]);
  const join = { tasks: release.tasks.map(task => ({ ...task, duration: 1 })),
    dependencies: [{ before: 2, after: 4 }, { before: 1, after: 4 }] };
  assert.deepEqual(trace(4, join).chain.map(job => job.id), [1, 4]);
});

test("retry simulation preserves dispatch priority and holds dependents until success", () => {
  const command = fileURLToPath(new URL("../estimate.mjs", import.meta.url));
  const run = spawnSync(process.execPath, [command, "--retries", "2"],
    { input: JSON.stringify(release), encoding: "utf8" });
  assert.equal(run.status, 0);
  assert.deepEqual(JSON.parse(run.stdout), { workers: 2, baseline: 10, scenarios: [
    { id: 3, duration: 14, delay: 4 }, { id: 4, duration: 14, delay: 4 },
    { id: 1, duration: 13, delay: 3 }, { id: 2, duration: 10, delay: 0 },
  ] });
  const retry = scheduleWorkflow(release, 2, 2);
  assert.equal(retry.assignments.find(job => job.id === 3).start, 4);
  assert.equal(scheduleWorkflow(release, 1, 4).assignments[0].id, 2);
  assert.throws(() => scheduleWorkflow(release, 2, 99), /Unknown retry/);
  assert.throws(() => scheduleWorkflow({ tasks: [{ id: 1, name: "X", duration: Number.MAX_SAFE_INTEGER }],
    dependencies: [] }, 1, 1), /safe integer/);
});
