# FlowEngine workflow builder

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

## Engine roadmap

The browser simulates a dependency plan without executing tasks. The planned Java and Spring Boot backend would persist workflow state in PostgreSQL, deliver work through RabbitMQ, and use gRPC for worker communication. Durable scheduling, retries, idempotency and worker recovery remain future work.

MIT. See [LICENSE](LICENSE).
