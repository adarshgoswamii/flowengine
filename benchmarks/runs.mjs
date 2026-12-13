// Node 24. Run only against a disposable local database.
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";

const password = process.env.FLOW_PASSWORD;
assert.ok(password && process.env.FLOW_BENCHMARK === "disposable",
  "Set FLOW_PASSWORD and FLOW_BENCHMARK=disposable. This writes 120 sample runs.");
const origin = "http://127.0.0.1:8080";
let cookie = "";
async function send(path, options = {}) {
  const result = await fetch(origin + path, {
    ...options, redirect: "manual", signal: AbortSignal.timeout(5000),
    headers: { Cookie: cookie, ...options.headers },
  });
  for (const value of result.headers.getSetCookie()) {
    if (value.startsWith("JSESSIONID=")) cookie = value.split(";")[0];
  }
  return result;
}
const page = await (await send("/login")).text();
const token = page.match(/name="_csrf"[^>]*value="([^"]+)"/)?.[1];
assert.ok(token);
const login = await send("/login", { method: "POST",
  body: new URLSearchParams({username: "operator", password, _csrf: token}) });
assert.equal(login.status, 302);
await login.text();
const csrf = await (await send("/session")).json();
const headers = { [csrf.headerName]: csrf.token, "Content-Type": "application/json" };
const body = JSON.stringify({
  tasks: ["Fetch", "Build", "Test", "Release"].map((name, i) => ({ id: i + 1, name })),
  dependencies: [[1, 2], [1, 3], [2, 4], [3, 4]].map(([before, after]) => ({before, after})),
});
async function create() {
  const res = await send("/runs", { method: "POST", headers, body });
  assert.equal(res.status, 201);
  const run = await res.json();
  assert.deepEqual(run.tasks.map(t => t.state), ["READY", "BLOCKED", "BLOCKED", "BLOCKED"]);
  return run.id;
}
async function complete(id) {
  const res = await send("/runs/" + id + "/tasks/1/completion", { method: "PUT", headers });
  assert.equal(res.status, 200);
  const run = await res.json();
  assert.equal(run.id, id);
  assert.deepEqual(run.tasks.map(t => t.state), ["DONE", "READY", "READY", "BLOCKED"]);
}
async function read(id) {
  const res = await send("/runs/" + id);
  assert.equal(res.status, 200);
  const run = await res.json();
  assert.equal(run.id, id);
  assert.equal(run.tasks[0].state, "DONE");
}
async function measure(operation, count, clients, action) {
  const samples = [];
  const start = performance.now();
  await Promise.all(Array.from({length: clients}, async (_, worker) => {
    for (let i = worker; i < count; i += clients) {
      const t = performance.now();
      await action(i);
      samples.push(performance.now() - t);
    }
  }));
  const elapsed = performance.now() - start;
  assert.equal(samples.length, count);
  samples.sort((a, b) => a - b);
  const percentile = p => Number(samples[Math.ceil(count * p) - 1].toFixed(2));
  console.log(JSON.stringify({operation, count, clients, p50_ms: percentile(.5),
    p95_ms: percentile(.95), requests_per_second: Number((count * 1000 / elapsed).toFixed(1))}));
}
for (let i = 0; i < 20; i++) {
  const id = await create();
  await complete(id);
  await read(id);
}
const ids = [];
await measure("create", 100, 1, async i => { ids[i] = await create(); });
await measure("complete", 100, 1, i => complete(ids[i]));
await measure("read", 300, 1, i => read(ids[i % ids.length]));
await measure("read", 300, 4, i => read(ids[i % ids.length]));
