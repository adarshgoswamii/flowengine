# FlowEngine

[Public planner](https://adarshgoswamii.github.io/flowengine/) · [Run with Docker](#run-with-docker) · [API](#local-workflow-api) · [Benchmark](benchmarks/README.md)

Plan a workflow, then track tasks as their prerequisites are completed. The public planner runs entirely in the browser. The Java 21 Spring Boot application serves the same interface with a private **Saved runs** panel, session login and database storage.

FlowEngine's browser builder lets you create tasks, set prerequisites, inspect parallel groups, and simulate completion one stage at a time. The default example runs tests and builds an application in parallel after fetching source, then packages the release.

## Run with Docker

Use Docker Compose v2. Set two different random passwords in the environment. The following example uses a POSIX shell with OpenSSL. Save both values in a password manager before closing the terminal. The database volume keeps the original database password across restarts.

```sh
export FLOW_PASSWORD="$(openssl rand -hex 24)"
export DB_PASSWORD="$(openssl rand -hex 24)"
docker compose up --build -d
```

Visit [localhost:8080](http://127.0.0.1:8080/) and sign in as `operator` with your `FLOW_PASSWORD`. Select **Start saved run**, complete **Fetch source** and check that both testing and building are ready. Refresh to verify persistence. The latest 20 runs appear in the selector. The database retains older runs. Each run captures the draft at creation. Editing the draft does not change existing runs.

Use `docker compose down` to stop the stack and keep its data. PostgreSQL has no published port and the app binds to the host loopback interface.

## Run and verify

From the repository root:

```sh
node --test tests/graph.test.mjs
python3 -m http.server 3004 --bind 127.0.0.1
```

Open `http://127.0.0.1:3004/`. With Playwright available to Node and the server running:

```sh
CHROMIUM_PATH=/usr/bin/chromium node --test tests/browser.cjs
```

The browser test covers adding tasks and prerequisites, rejecting a cycle, preserving a valid draft on reload, simulation, removal, keyboard access, and narrow layouts.

The execution-stage shortcut goes straight to the plan on narrow screens. Try adding a dependency from **Package release** to **Fetch source** to see the cycle diagnostic. The builder keeps the last valid graph.

## Scheduling model

Kahn's algorithm groups tasks into stages. An edge means the prerequisite must finish before the dependent task can enter a stage. A DFS reports a path when a graph contains a cycle. Both traverse the graph in O(V + E) time and O(V + E) space. The builder supports up to 50 tasks and 200 relationships. Workflows save to this browser's local storage, and each accepted edit resets simulation progress.

## Local workflow API

```mermaid
flowchart TD
    A[Create run] --> B[Validate graph and reject cycles]
    B --> C[Store tasks and dependencies]
    D[Complete task] --> E[Lock run and check prerequisites]
    E -->|Blocked| F[Return HTTP 409]
    E -->|Ready| G[Mark task done]
    G --> H[Read current task states]
    E -->|Already done| H
    C --> H
```

The service tracks completion reported by an operator. Task names are never executed. To run with a full JDK 21 and Maven 3.9, set `FLOW_PASSWORD` as above (16–72 ASCII characters), then run:

```sh
mvn test
mvn spring-boot:run
```

The default database uses file-backed H2 under `~/.flowengine`. For PostgreSQL set `SPRING_DATASOURCE_URL` to the JDBC URL and supply `SPRING_DATASOURCE_USERNAME` and `SPRING_DATASOURCE_PASSWORD`. [Schema initialization](src/main/resources/schema.sql) also adds the run timestamp to older databases. Existing rows share a migration timestamp.

After login, [Swagger UI](http://127.0.0.1:8080/swagger-ui.html) allows read-only exploration. The [OpenAPI document](http://127.0.0.1:8080/v3/api-docs) describes the endpoints. Requests use the session cookie. For writes, fetch `GET /session` and send its `token` in the header named by `headerName`. Sign-out uses a token-protected POST to `/logout`. Sessions expire after 30 minutes of inactivity.

| Request | Result |
| --- | --- |
| `GET /health` | Public process health check. |
| `GET /runs` | IDs of the latest 20 runs. |
| `POST /runs` | 201 and a Location header, or 400 for invalid input. |
| `GET /runs/{id}` | Current task states or 404. |
| `PUT /runs/{id}/tasks/{taskId}/completion` | 200 for completion or replay, 409 for unmet prerequisites, 404 for an unknown run or task. |

Runs allow 1–50 tasks and up to 200 edges. The service validates the graph before insertion. Completing a task locks that run inside a transaction and checks prerequisites before updating it. Reads derive readiness from stored edges and completed tasks.

### Verification and hosting

The integration suite defaults to in-memory H2. Set `TEST_DB_URL` and the datasource credentials to run it against a disposable PostgreSQL database. With Playwright installed and the app running at port 8080, `node --test tests/saved-runs.cjs` exercises the login, persistence, dependency checks, documentation and logout. It inserts test runs.

This is a single-operator application. Anyone with the login shares all runs. Draft names and edges remain in browser storage after logout. Use sample data and a private browser profile. For remote hosting use a Java container host with persistent PostgreSQL, HTTPS, secure cookies (`SERVER_SERVLET_SESSION_COOKIE_SECURE=true`), login rate limiting and managed environment secrets. Never commit passwords. The container accepts `PORT` and listens on all container interfaces.

MIT. See [LICENSE](LICENSE).

## Check a workflow in CI

Run from the repository root with Node.js 22 or later. The planner reads a workflow from standard input and writes parallel stages as task IDs. Invalid JSON, empty workflows and dependency errors exit with status 1 and a diagnostic on stderr.

```sh
echo '{"tasks":[{"id":1,"name":"Build"},{"id":2,"name":"Ship"}],"dependencies":[{"before":1,"after":2}]}' | node plan.mjs
# {"stages":[[1],[2]]}
```

### Draw the dependency graph

Save a workflow as `workflow.json`. With Graphviz installed, generate a diagram for a pull request or design review. Arrows point from prerequisites to dependent tasks.

```sh
node plan.mjs --dot < workflow.json > workflow.dot && dot -Tsvg workflow.dot -o workflow.svg
```

### Plan only the prerequisites for a target

Use `node plan.mjs --target 2 < workflow.json` to plan task 2 and everything it depends on. Shared prerequisites appear once. Unrelated tasks and downstream jobs are excluded. The whole workflow must still pass validation.

### Estimate the critical path

Add an integer `duration` to each task using the same time unit (for example, minutes). Estimate the shortest possible execution time with unlimited workers:

```sh
echo '{"tasks":[{"id":1,"name":"Build","duration":10},{"id":2,"name":"Lint","duration":3},{"id":3,"name":"Ship","duration":2}],"dependencies":[{"before":1,"after":3},{"before":2,"after":3}]}' | node estimate.mjs
```

The estimate is 12 time units, its critical path is `[1,3]`, and Lint has 7 units of slack. The module computes earliest and latest feasible task times with forward and backward passes through the topologically ordered graph, in O(V + E) time and space. Zero slack means that delaying the task delays the workflow. If multiple critical paths exist, the command chooses one deterministically (ties favor the smaller task ID), while zero-slack tasks identify all critical activities. Actual scheduling with limited workers, retries or uncertain durations may take longer. This is a local planning calculation, not a change to the server's stored runs. Invalid graphs and invalid durations are rejected with status 1.

### Size a CI runner pool

Compare the same workflow with one, two and three workers before deciding whether another runner is worthwhile. Each task occupies one worker until it finishes.

```sh
cat > release-example.json <<'JSON'
{
  "tasks": [
    {"id":1,"name":"Lint","duration":3},
    {"id":2,"name":"Build","duration":2},
    {"id":3,"name":"Test","duration":6},
    {"id":4,"name":"Audit","duration":7}
  ],
  "dependencies": [{"before":2,"after":3}]
}
JSON
for n in 1 2 3; do node estimate.mjs --workers "$n" < release-example.json; done
```

### Can a release survive one offline runner?

```sh
node estimate.mjs --failover 3 10 < release-example.json
```

Three runners finish in 8 time units and two finish in 10. Both meet the deadline. Change the first argument to 2 and a single remaining runner needs 18. The command exits with 2 if either schedule misses, 1 for invalid input and 0 otherwise. Zero remaining runners produce a null duration. This models an outage before dispatch. It does not simulate interrupted jobs or retries.

To size the pool first, run `node estimate.mjs --resilient 10 < release-example.json`. The minimum is three runners (8 units normally, 10 with one offline). A deadline of 8 requires four. A deadline of 7 is impossible even with unlimited runners and returns exit code 2. The minimum applies to this scheduler’s dispatch order.

Run `node estimate.mjs --queue 2 < release-example.json` to see which jobs wait longest for a runner. Lint is ready at 0 but starts at 7. Test starts at 2 as soon as Build finishes, so its queue wait is zero. Waits can overlap across jobs and should not be summed to predict elapsed time.

Run `node estimate.mjs --peak < release-example.json` to see when runners are busiest if every ready job starts immediately. The example needs three concurrent slots from time 0 up to time 3. At time 2, Test takes over Build’s slot. The report counts that slot once. Use `--deadline` to see whether delaying some jobs lets a smaller pool meet your target.

| Workers | Finish time | What changes |
| --- | --- | --- |
| 1 | 18 | Every task runs sequentially. |
| 2 | 10 | Build and Audit start together. Test starts at minute 2, then Lint takes the worker freed by Audit at minute 7. |
| 3 | 8 | Lint also starts at minute 0. The Build → Test chain determines completion. |

The JSON reports `duration`, the unlimited-worker lower bound `criticalPathDuration`, and ordered `assignments` with task ID, one-based worker number, start and finish. Workers can take another task at the exact finish time. The scheduler prioritizes ready tasks with the longest remaining dependency chain by duration, breaking ties by smaller ID. This deterministic heuristic produces a feasible plan without guaranteeing the shortest possible schedule. It assumes identical workers, fixed durations, and no retries or setup overhead. It only simulates execution.

### Identify stale CI outputs

When Build changes, which cached results need refreshing? Use the release example above.

```sh
node plan.mjs --impact 2 < release-example.json
# {"affected":[2,3]}
```

The list contains Build and all its downstream dependents in topological order. A shared dependent appears once. Lint and Audit remain reusable if their inputs are unchanged. This is an invalidation list. If prerequisite outputs are missing, use `--target` to plan a clean build. Traversal takes O(V + E) time.

### Audit redundant dependencies

A direct Build → Ship dependency adds no ordering constraint if Build → Test → Ship already exists. Find such shortcuts before editing the graph.

```sh
echo '{"tasks":[{"id":1,"name":"Build"},{"id":2,"name":"Test"},{"id":3,"name":"Ship"}],"dependencies":[{"before":1,"after":2},{"before":2,"after":3},{"before":1,"after":3}]}' | node plan.mjs --redundant
# {"redundant":[{"before":1,"after":3,"path":[1,2,3]}]}
```

The command leaves the input unchanged. Each finding includes a shortest alternate path, found by skipping the direct edge during breadth-first search. The audit takes O(E × (V + E)) time on validated graphs of up to 50 tasks and 200 edges. Review edges that also convey artifact transfers before removing them.

### Find the smallest runner pool with the best simulated time

```sh
node estimate.mjs --compare 4 < release-example.json
```

For the release example, one through four workers finish in 18, 10, 8 and 8 time units. The command recommends three workers in `best`. Each scenario reports the `gap` above the unlimited-worker critical path. The comparison simulates every pool size up to the requested limit or task count, whichever is smaller. It favors the smaller pool on ties. Results depend on the scheduling heuristic and exclude runner startup costs.

### Choose a CI optimization to investigate

```sh
node estimate.mjs --halve < release-example.json
```

For a limited pool, run `node estimate.mjs --halve 2 < release-example.json`. This reschedules every variant with two runners. A negative saving means the new priority order made the simulated finish later. With one runner, even reducing Lint from 3 to 2 saves one time unit.

Without a runner count, each scenario halves one task duration, rounding up, and recomputes the unlimited-worker finish time. Results are ranked by time saved, then task ID. In the release example, cutting Test from 6 to 3 saves only 1 overall because Audit still takes 7. Optimizing Build from 2 to 1 yields the same saving. These are independent experiments, so do not add the savings together.

### Size a runner pool for a release deadline

```sh
node estimate.mjs --deadline 10 < release-example.json
# {"deadline":10,"criticalPathDuration":8,"minimumWorkers":2,"duration":10}
```

Set a positive integer budget in the same units as task durations. This checks every pool size up to the task count and selects the smallest that meets the budget under the built-in scheduling heuristic. A different task ordering might need fewer runners. A budget of 7 is below the critical path, so even unlimited runners cannot meet it. In that case the command emits null for both pool size and duration and exits 2. Invalid input exits 1.

### Resume after an interrupted run

```sh
node plan.mjs --resume 2 < release-example.json
# {"stages":[[1,3,4]]}
```

If Build completed and its output is still available, Test can start alongside Lint and Audit. Pass all completed IDs separated by commas. Each completed task must include all its prerequisites in that list. Unknown IDs, duplicates and incomplete prerequisite histories fail validation. When everything is complete the planner returns empty stages. The planner trusts your checkpoint and does not check stored artifacts or execute tasks.

### Batch several CI targets or source changes

Use comma-separated IDs to traverse the graph once, even when two builds share inputs. Repeated IDs collapse into one task. An unknown ID rejects the entire request. Using the release example above,

```sh
node plan.mjs --target 3,4 < release-example.json
# {"stages":[[2,4],[3]]}
node plan.mjs --impact 1,2 < release-example.json
# {"affected":[1,2,3]}
```

### Explain why a change invalidates a task

Trace a changed input to a downstream job using the release example.

```sh
node plan.mjs --why 2 3 < release-example.json
# {"path":[2,3]}
node plan.mjs --why 2 4 < release-example.json
# {"path":null}
```

Breadth-first search returns a directed chain with the fewest edges in O(V + E) time. Input dependency order breaks ties. A task reaches itself in zero steps. A missing task ID exits with status 1, while two known tasks with no path in that direction return a null path.

### Estimate idle CI runner capacity

```sh
node estimate.mjs --utilization 6 < release-example.json
# {"workers":6,"duration":8,"unusedWorkers":3,"busy":18,"idle":30,"utilizationPercent":37.5}
```

For a fixed pool reserved from workflow start through completion, six runners supply 48 runner-time units. Tasks consume 18 and three runners never receive work. Compare with three runners to see whether provisioning fewer would delay the release. This estimate excludes startup and billing overhead. Capacity beyond the safe integer range exits with status 1.

### Check a per-job timeout before running CI

```sh
node estimate.mjs --timeout 6 < release-example.json
# {"limit":6,"timedOut":[4],"blocked":[]}
```

Audit takes seven units and times out. Test takes exactly six and succeeds because queue time is excluded. Independent jobs continue. Each descendant of a failed dependency is blocked, even if it would also exceed the limit. This assumes no retries and no fail-fast cancellation. Exit codes are 0 for success, 2 for predicted timeouts and 1 for invalid inputs.

### Which jobs can continue during an outage?

Using the release example above, simulate an unavailable Build task.

```sh
node plan.mjs --outage 2 < release-example.json
# {"unavailable":[2],"blocked":[{"id":3,"by":[2]}],"runnable":[[1,4]]}
```

Lint and Audit can proceed independently. Test requires Build. Pass comma-separated unavailable IDs to model simultaneous outages. Each blocked job lists every unavailable ancestor once, even when paths overlap. Explicitly unavailable tasks appear only in the first list and still propagate all upstream causes. Runnable stages assume a fresh run where every prerequisite is mandatory. This read-only simulation leaves saved runs unchanged.

### Rebuild selected targets after a change

With the release example above, suppose Build changed and only Test needs to be delivered.

```sh
node plan.mjs --rebuild 2 3 < release-example.json
```

This schedules Build then Test and excludes Lint and Audit. Both arguments accept comma-separated IDs. The planner intersects downstream invalidations with the prerequisites of the requested targets, then computes fresh parallel stages. The `cached` list shows required tasks whose outputs must already be valid. If any are unavailable, add them to the changed list or use `--target` for a clean build. An empty stage list means the targets can be reused.

### What determined the release finish time?

Run `node estimate.mjs --chain 2 < release-example.json` after creating the example above.
Audit holds runner 2 until time 7. Lint takes that slot and ends at 10, two units
after the unlimited-runner critical path. With three runners, Build and Test
determine the finish at 8. Each step labels what immediately preceded it.
A dependency wins a tie with a runner handoff, then the lowest task ID wins.
This traces one continuous chain in the simulated schedule. Changing job durations
can change dispatch order, so use `--halve 2` to test potential savings.

### Which flaky job puts the deadline at risk?

Run `node estimate.mjs --retries 2 < release-example.json`. Each scenario assumes
one task fails at completion and succeeds on a full second attempt using the
same runner immediately. The scheduler keeps its original priorities and waits
for success before releasing dependent jobs. No real jobs run.

With two runners, retrying Build still finishes the release at 10 because Test
can finish while Lint runs. Retrying Audit pushes completion to 14, even though
Audit itself takes 7 units. Lint can move to the runner freed by Test.
The report orders timing changes by descending delay, then task ID.
It excludes backoff, repeated failures and side effects.
