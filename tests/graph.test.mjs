import { test } from "node:test";
import assert from "node:assert/strict";
import { nextTaskId, normalizeWorkflow, planWorkflow } from "../graph.mjs";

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
