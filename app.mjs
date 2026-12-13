import { normalizeWorkflow, planWorkflow } from "./graph.mjs";

const seed = {
  tasks: [
    { id: 1, name: "Fetch source" }, { id: 2, name: "Run unit tests" },
    { id: 3, name: "Build application" }, { id: 4, name: "Package release" },
  ],
  dependencies: [
    { before: 1, after: 2 }, { before: 1, after: 3 },
    { before: 2, after: 4 }, { before: 3, after: 4 },
  ],
};
const key = "flowengine.workflow.v1";
const $ = id => document.getElementById(id);
let workflow = seed;
let completed = 0;
try {
  const saved = localStorage.getItem(key);
  if (saved) {
    const candidate = normalizeWorkflow(JSON.parse(saved));
    planWorkflow(candidate);
    workflow = candidate;
  }
} catch {
  $("storage").textContent = "The saved workflow could not be loaded. Showing the sample.";
  $("storage").hidden = false;
}
let nextId = Math.max(0, ...workflow.tasks.map(task => task.id)) + 1;

function appendEmpty(list, message) {
  const item = document.createElement("li");
  item.className = "muted";
  item.textContent = message;
  list.append(item);
}

function row(list, text, action, activate) {
  const item = document.createElement("li");
  const label = document.createElement("span");
  label.textContent = text;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "secondary";
  button.textContent = action;
  button.setAttribute("aria-label", `${action} ${text}`);
  button.addEventListener("click", activate);
  item.append(label, button);
  list.append(item);
}

function render() {
  const names = new Map(workflow.tasks.map(task => [task.id, task.name]));
  const tasks = $("tasks");
  const dependencies = $("dependencies");
  const plan = $("stages");
  tasks.replaceChildren();
  dependencies.replaceChildren();
  plan.replaceChildren();

  for (const task of workflow.tasks) {
    row(tasks, task.name, "Remove", () => apply({
      tasks: workflow.tasks.filter(item => item.id !== task.id),
      dependencies: workflow.dependencies.filter(edge => edge.before !== task.id && edge.after !== task.id),
    }, `Removed ${task.name} and its dependency links.`, $("name")));
  }
  if (!tasks.children.length) appendEmpty(tasks, "Add a task to begin.");

  for (const [index, edge] of workflow.dependencies.entries()) {
    const title = `${names.get(edge.before)} to ${names.get(edge.after)}`;
    row(dependencies, title, "Remove", () => apply({
      ...workflow, dependencies: workflow.dependencies.filter((_, position) => index !== position),
    }, "Dependency removed.", $("before")));
  }
  if (!dependencies.children.length) appendEmpty(dependencies, "No dependency links yet.");

  for (const id of ["before", "after"]) {
    const select = $(id);
    const previous = select.value;
    const placeholder = new Option("Select a task", "");
    placeholder.disabled = true;
    select.replaceChildren(placeholder, ...workflow.tasks.map(task => new Option(task.name, task.id)));
    select.value = names.has(Number(previous)) ? previous : "";
  }
  $("dependency-form").querySelector("button").disabled = workflow.tasks.length < 2;

  const stages = planWorkflow(workflow);
  stages.forEach((stage, index) => {
    const item = document.createElement("li");
    const title = document.createElement("h3");
    const status = document.createElement("p");
    const stageTasks = document.createElement("ul");
    title.textContent = `Stage ${index + 1}`;
    status.className = "muted";
    status.textContent = index < completed ? "Simulated complete" : index === completed ? "Ready" : "Waiting";
    for (const id of stage) {
      const task = document.createElement("li");
      task.textContent = names.get(id);
      stageTasks.append(task);
    }
    item.append(title, status, stageTasks);
    plan.append(item);
  });
  if (!stages.length) appendEmpty(plan, "Execution stages will appear here.");
  $("simulate").disabled = completed >= stages.length;
  $("reset-simulation").disabled = completed === 0;
}

function feedback(message, isError = false) {
  $("feedback").textContent = message;
  $("feedback").classList.toggle("error", isError);
}

function apply(candidate, message, focus) {
  try {
    const normalized = normalizeWorkflow(candidate);
    planWorkflow(normalized);
    workflow = normalized;
    completed = 0;
    try {
      localStorage.setItem(key, JSON.stringify(workflow));
      $("storage").hidden = true;
    } catch {
      $("storage").textContent = "This browser could not save the workflow. Changes remain available until reload.";
      $("storage").hidden = false;
    }
    render();
    feedback(message);
    focus?.focus();
    return true;
  } catch (error) {
    feedback(error.message, true);
    return false;
  }
}

$("task-form").addEventListener("submit", event => {
  event.preventDefault();
  const name = $("name").value.trim();
  if (apply({ ...workflow, tasks: [...workflow.tasks, { id: nextId, name }] }, `Added ${name}.`, $("name"))) {
    nextId++;
    $("name").value = "";
  }
});

$("dependency-form").addEventListener("submit", event => {
  event.preventDefault();
  const before = Number($("before").value);
  const after = Number($("after").value);
  apply({ ...workflow, dependencies: [...workflow.dependencies, { before, after }] }, "Dependency added.");
});

$("simulate").addEventListener("click", () => {
  completed++;
  render();
  feedback(`Stage ${completed} simulated.`);
  if ($("simulate").disabled) $("reset-simulation").focus();
});
$("reset-simulation").addEventListener("click", () => {
  completed = 0;
  render();
  feedback("Simulation reset.");
  $("simulate").focus();
});
render();

if (document.querySelector('meta[name="flow-mode"]').content === "server") {
  $("server").hidden = false;
  const recent = $("recent");
  const message = $("run-message");
  let session;
  let active;

  async function request(path, method = "GET", body) {
    const headers = { Accept: "application/json" };
    if (method !== "GET") headers[session.headerName] = session.token;
    if (body) headers["Content-Type"] = "application/json";
    const response = await fetch(path, { method, headers, body, cache: "no-store" });
    if (response.redirected || [401, 403].includes(response.status)) {
      session = null;
      $("login").hidden = false;
      throw new Error("Session expired. Sign in again to access your saved runs.");
    }
    if (response.status === 409) throw new Error("Complete the prerequisites first. Refresh to get current progress.");
    if (response.status === 400) throw new Error("Check your draft and add at least one task.");
    if (!response.ok) throw new Error("Could not load this run. Refresh to check the latest saved state.");
    return response.json();
  }

  async function update(action) {
    for (const control of $("server").querySelectorAll("button, select")) control.disabled = true;
    message.textContent = "Loading saved progress…";
    $("run-tasks").replaceChildren();
    try {
      const run = await action();
      if (!run) {
        message.textContent = "No saved runs yet.";
        return;
      }
      active = run.id;
      recent.value = active;
      const done = run.tasks.filter(task => task.state === "DONE").length;
      message.textContent = done + " of " + run.tasks.length + " complete · Run " + active;
      for (const task of run.tasks) {
        const li = document.createElement("li");
        li.dataset.state = task.state;
        const label = document.createElement("span");
        label.textContent = task.name;
        const state = document.createElement("small");
        state.textContent = { DONE: "Done", READY: "Ready", BLOCKED: "Blocked" }[task.state];
        li.append(label, state);
        if (task.state === "READY") {
          const button = document.createElement("button");
          button.textContent = "Complete";
          button.setAttribute("aria-label", "Complete " + task.name);
          button.onclick = () => update(() => request("/runs/" + run.id + "/tasks/" + task.id + "/completion", "PUT"));
          li.append(button);
        }
        $("run-tasks").append(li);
      }
    } catch (error) {
      message.textContent = error instanceof TypeError ? "Connection lost. Refresh before retrying." : error.message;
    } finally {
      $("create-run").disabled = !session;
      $("refresh").disabled = !$("login").hidden;
      recent.disabled = !session || !recent.length;
      $("server").querySelector("form button").disabled = !session;
    }
  }

  async function loadRuns() {
    session = await request("/session");
    $("token").value = session.token;
    const ids = await request("/runs");
    recent.replaceChildren(...ids.map(id => new Option(id.slice(0, 8), id)));
    if (ids.length) return request("/runs/" + (ids.includes(active) ? active : ids[0]));
  }

  $("create-run").onclick = () => update(async () => {
    if (!workflow.tasks.length) throw new Error("Add at least one task before starting a run.");
    const run = await request("/runs", "POST", JSON.stringify(workflow));
    recent.prepend(new Option(run.id.slice(0, 8), run.id));
    if (recent.length > 20) recent.remove(20);
    return run;
  });
  recent.onchange = () => update(() => request("/runs/" + recent.value));
  $("refresh").onclick = () => update(loadRuns);
  update(loadRuns);
}
