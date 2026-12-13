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
  for (const [id, count, label] of [
    ["task-summary", workflow.tasks.length, "task"],
    ["link-summary", workflow.dependencies.length, "link"],
    ["stage-summary", stages.length, "stage"],
  ]) {
    $(id).textContent = count + " " + label + (count === 1 ? "" : "s");
  }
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
