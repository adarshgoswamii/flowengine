import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const run = (input, ...args) => spawnSync(process.execPath,
  [fileURLToPath(new URL("../plan.mjs", import.meta.url)), ...args], { input, encoding: "utf8" });
const tasks = [{ id: 2, name: "Ship" }, { id: 1, name: "Build" }];
const dependencies = [{ before: 1, after: 2 }];

test("CLI emits stages in dependency order", () => {
  const result = run(JSON.stringify({ tasks, dependencies }));
  assert.equal(result.status, 0);
  assert.deepEqual(JSON.parse(result.stdout), { stages: [[1], [2]] });
});

test("invalid input fails without writing a partial plan", () => {
  for (const input of ["{", '{"tasks":[],"dependencies":[]}',
    JSON.stringify({ tasks, dependencies: [...dependencies, { before: 2, after: 1 }] })]) {
    const result = run(input);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.ok(result.stderr.trim());
  }
});

test("DOT export escapes labels and preserves isolated tasks and edge direction", () => {
  const name = 'Review "release" \\ notes';
  const input = JSON.stringify({ tasks: [...tasks, { id: 3, name }], dependencies });
  const result = run(input, "--dot");
  assert.equal(result.status, 0);
  assert.ok(result.stdout.includes(`t3 [label=${JSON.stringify(name)}];`));
  assert.match(result.stdout, /t1 -> t2;/);
  assert.equal(run(input, "--unknown").status, 1);
});

test("help and usage errors take precedence over parsing stdin", () => {
  for (const flag of ["-h", "--help"]) {
    const help = run("invalid", flag);
    assert.equal(help.status, 0);
    assert.match(help.stdout, /--dot/);
  }
  const bad = run("invalid", "--typo");
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /Usage/);
});

test("target plans include shared prerequisites once and exclude unrelated branches", () => {
  const input = JSON.stringify({
    tasks: [1, 2, 3, 4, 5].map(id => ({ id, name: String(id) })),
    dependencies: [[1, 2], [1, 3], [2, 4], [3, 4], [4, 5]].map(([before, after]) => ({ before, after })),
  });
  assert.deepEqual(JSON.parse(run(input, "--target", "4").stdout).stages, [[1], [2, 3], [4]]);
  assert.deepEqual(JSON.parse(run(input, "--target", "1").stdout).stages, [[1]]);
  for (const id of ["6", "-1", "1.5"]) assert.equal(run(input, "--target", id).status, 1);
});

test("impact includes the changed task and downstream joins once, excluding other inputs", () => {
  const input = JSON.stringify({
    tasks: [1, 2, 3, 4, 5].map(id => ({ id, name: String(id) })),
    dependencies: [[1, 2], [1, 3], [2, 4], [3, 4], [5, 4]].map(([before, after]) => ({ before, after })),
  });
  assert.deepEqual(JSON.parse(run(input, "--impact", "1").stdout), { affected: [1, 2, 3, 4] });
  assert.deepEqual(JSON.parse(run(input, "--impact", "4").stdout), { affected: [4] });
  assert.equal(run(input, "--impact", "6").status, 1);
});

test("redundancy audit reports only shortcuts and includes shortest alternate paths", () => {
  const input = JSON.stringify({
    tasks: [1, 2, 3, 4, 5].map(id => ({ id, name: String(id) })),
    dependencies: [[1, 2], [2, 3], [3, 4], [1, 5], [5, 4], [1, 4]].map(([before, after]) => ({ before, after })),
  });
  assert.deepEqual(JSON.parse(run(input, "--redundant").stdout), {
    redundant: [{ before: 1, after: 4, path: [1, 5, 4] }],
  });
  assert.deepEqual(JSON.parse(run(JSON.stringify({ tasks, dependencies }), "--redundant").stdout),
    { redundant: [] });
  const cycle = { tasks, dependencies: [...dependencies, { before: 2, after: 1 }] };
  assert.equal(run(JSON.stringify(cycle), "--redundant").status, 1);
});

test("batch plans deduplicate common inputs and downstream outputs across changed roots", () => {
  const input = JSON.stringify({
    tasks: [1, 2, 3, 4, 5].map(id => ({ id, name: String(id) })),
    dependencies: [[1, 2], [1, 3], [2, 4], [3, 4]].map(([before, after]) => ({ before, after })),
  });
  assert.deepEqual(JSON.parse(run(input, "--target", "3,2,3").stdout), { stages: [[1], [2, 3]] });
  assert.deepEqual(JSON.parse(run(input, "--impact", "3,2").stdout), { affected: [2, 3, 4] });
  for (const ids of ["1,6", "1,,3", "1,0", "1,"]) {
    const result = run(input, "--target", ids);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
  }
});

test("explain selects a shortest directed dependency path and distinguishes missing IDs", () => {
  const input = JSON.stringify({
    tasks: [1, 2, 3, 4, 5].map(id => ({ id, name: String(id) })),
    dependencies: [[1, 2], [2, 3], [3, 4], [1, 5], [5, 4]].map(([before, after]) => ({ before, after })),
  });
  const why = (a, b) => run(input, "--why", String(a), String(b));
  assert.deepEqual(JSON.parse(why(1, 4).stdout), { path: [1, 5, 4] });
  assert.deepEqual(JSON.parse(why(4, 1).stdout), { path: null });
  assert.deepEqual(JSON.parse(why(1, 1).stdout), { path: [1] });
  assert.equal(why(1, 6).status, 1);
  assert.equal(why(0, 4).status, 1);
});

test("outages preserve independent branches and explain shared blockers at joins", () => {
  const input = JSON.stringify({
    tasks: [1,2,3,4,5,6,7].map(id => ({ id, name: String(id) })),
    dependencies: [[1,3],[2,3],[3,4],[1,4],[5,6],[4,7],[6,7]].map(([before,after]) => ({before,after})),
  });
  const result = run(input, "--outage", "2,1");
  assert.equal(result.status, 0);
  assert.deepEqual(JSON.parse(result.stdout), {
    unavailable: [2,1], blocked: [3,4,7].map(id => ({id, by:[1,2]})), runnable: [[5],[6]],
  });
  const nested = JSON.parse(run(input, "--outage", "1,3").stdout);
  assert.deepEqual(nested.blocked, [{id:4, by:[1,3]}, {id:7, by:[1,3]}]);
  for (const ids of ["1,1","8","0","2,"]) {
    const bad = run(input, "--outage", ids);
    assert.equal(bad.status, 1);
    assert.equal(bad.stdout, "");
  }
});

test("incremental rebuild drops unrelated branches and promotes ready cached-input jobs", () => {
  const input = JSON.stringify({
    tasks: [1,2,3,4,5,6].map(id => ({ id, name: "Job " + id })),
    dependencies: [[1,2],[2,3],[3,5],[4,5],[4,6]].map(([before,after]) => ({ before,after })),
  });
  const rebuild = (changed, targets) => run(input, "--rebuild", changed, targets);
  assert.deepEqual(JSON.parse(rebuild("3,4","5").stdout), { stages: [[3,4],[5]], cached: [1,2] });
  assert.deepEqual(JSON.parse(rebuild("6","3").stdout), { stages: [], cached: [1,2,3] });
  assert.deepEqual(JSON.parse(rebuild("4","5,6").stdout), { stages: [[4],[5,6]], cached: [1,2,3] });
  for (const result of [rebuild("0","3"), rebuild("9","3"), rebuild("1","8")]) {
    assert.equal(result.status,1);
    assert.equal(result.stdout,"");
  }
});
