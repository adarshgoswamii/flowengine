# FlowEngine

[Run the Java API](#local-workflow-api) · [Try the browser planner](#run-and-verify)

The Java 21 API stores workflow progress in H2 or PostgreSQL. The browser planner is a separate simulation that uses the same task and dependency format.

FlowEngine's browser builder lets you create tasks, set prerequisites, inspect parallel groups, and simulate completion one stage at a time. The default example runs tests and builds an application in parallel after fetching source, then packages the release.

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

The standalone Spring Boot service persists runs independently of the browser builder. It tracks completion reported by a caller and never executes task names. Start with a full JDK 21 and Maven 3.9 from this directory.

```sh
mvn test
mvn spring-boot:run
```

In a second terminal, create a run and complete the first prerequisite. These examples use curl and Python 3.

```sh
base=http://127.0.0.1:8080/runs
id=$(curl -fsS "$base" -H 'Content-Type: application/json' -d '{
  "tasks":[{"id":1,"name":"Build"},{"id":2,"name":"Publish"}],
  "dependencies":[{"before":1,"after":2}]
}' | python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])')
curl -fsS "$base/$id"
curl -fsS -X PUT "$base/$id/tasks/1/completion"
```

The first read shows Build as `READY` and Publish as `BLOCKED`. The PUT marks Build `DONE` and makes Publish `READY`. Save the run ID to query it again after a restart.

| Request | Result |
| --- | --- |
| `POST /runs` | 201 with a unique run ID and Location header. Invalid graphs return 400. |
| `GET /runs/{id}` | 200 with task states ordered by ID. Missing runs return 404. |
| `PUT /runs/{id}/tasks/{taskId}/completion` | 200 on completion or replay, 409 for unmet prerequisites, 404 for missing runs or tasks. |

Runs require 1–50 tasks and at most 200 edges. Cycle detection happens before insertion. A transaction takes a row lock on the run before checking prerequisites. The database stores completed tasks and edges, so each read computes readiness from current data without maintaining a second queue.

The service binds to loopback and uses file-backed H2 under `~/.flowengine`. For a dedicated PostgreSQL database, set `SPRING_DATASOURCE_URL` to its JDBC URL and supply `SPRING_DATASOURCE_USERNAME` and `SPRING_DATASOURCE_PASSWORD` through the environment. Startup creates the three tables in [schema.sql](src/main/resources/schema.sql). Integration tests default to in-memory H2 in PostgreSQL compatibility mode. Set `TEST_DB_URL` and the datasource credentials to test against a disposable PostgreSQL database. Test runs insert sample records.

This local demo has no authentication, automatic workers or retention policy. Keep it private and use sample data.

MIT. See [LICENSE](LICENSE).
