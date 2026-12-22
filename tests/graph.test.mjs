import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { planCapacity, estimateWorkflow, scheduleWorkflow, nextTaskId, normalizeWorkflow, planWorkflow } from "../graph.mjs";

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

test("deadline planning skips provably insufficient pools and reports missed trials", () => {
  const plan = planCapacity(release, 9);
  assert.equal(plan.totalWork, 18);
  assert.equal(plan.minimumWorkersByWork, 2);
  assert.deepEqual(plan.trials, [{ workers: 2, duration: 10 }, { workers: 3, duration: 8 }]);
  assert.deepEqual(plan.schedule, scheduleWorkflow(release, 3));
  assert.equal(planCapacity(release, 18).schedule.workers, 1);
  assert.equal(planCapacity(release, 10).schedule.workers, 2);
  assert.equal(planCapacity(release, 8).schedule.workers, 3);
});

test("impossible deadlines return a critical path bound without simulating pools", () => {
  const plan = planCapacity(release, 7);
  assert.equal(plan.criticalPathDuration, 8);
  assert.deepEqual(plan.trials, []);
  assert.equal(plan.schedule, null);
  for (const deadline of [0, -1, 1.5, '10', NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => planCapacity(release, deadline), /Deadline/);
  }
  assert.throws(() => planCapacity({ tasks: [], dependencies: [] }, 1), /at least one/);
});

test("a third worker can delay the critical chain even when two workers meet the deadline", () => {
  const workflow = {
    tasks: [9, 10, 4, 7, 7, 3, 4, 8, 9, 9].map((duration, i) =>
      ({ id: i + 1, name: 'Job ' + i, duration })),
    dependencies: [[2,5], [2,7], [3,10], [4,5], [4,7], [5,9], [6,8], [6,9], [7,9], [7,10], [9,10]]
      .map(([before, after]) => ({ before, after })),
  };
  assert.equal(scheduleWorkflow(workflow, 3).duration, 37);
  assert.equal(planCapacity(workflow, 35).schedule.workers, 2);
});

test("deadline CLI distinguishes impossible targets from malformed requests", () => {
  const command = fileURLToPath(new URL("../estimate.mjs", import.meta.url));
  const run = (...args) => spawnSync(process.execPath, [command, "--deadline", ...args],
    { input: JSON.stringify(release), encoding: "utf8" });
  for (const deadline of [7, 9]) {
    const result = run(String(deadline));
    assert.equal(result.status, 0);
    assert.deepEqual(JSON.parse(result.stdout), planCapacity(release, deadline));
  }
  for (const args of [[], ["0"], ["1.2"], ["9", "--workers", "2"]]) {
    const result = run(...args);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /Usage/);
  }
});
