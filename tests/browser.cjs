const { test } = require("node:test");
const assert = require("node:assert/strict");
const { chromium } = require("playwright");

test("edits a DAG, rejects a cycle, and simulates valid stages", async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const url = process.env.FLOWENGINE_URL || "http://127.0.0.1:3004/";
    assert.equal((await page.goto(url)).status(), 200);
    await page.keyboard.press("Tab");
    assert.equal(await page.locator(":focus").textContent(), "Skip to builder");
    const stages = page.locator("#stages > li");
    assert.equal(await stages.count(), 3);
    await page.getByLabel("Task name").fill("Notify owners");
    await page.getByRole("button", { name: "Add task" }).click();
    await page.getByLabel("Prerequisite").selectOption({ label: "Package release" });
    await page.getByLabel("Dependent task").selectOption({ label: "Notify owners" });
    await page.getByRole("button", { name: "Add dependency" }).click();
    assert.equal(await stages.count(), 4);

    await page.getByLabel("Prerequisite").selectOption({ label: "Notify owners" });
    await page.getByLabel("Dependent task").selectOption({ label: "Fetch source" });
    await page.getByRole("button", { name: "Add dependency" }).click();
    assert.match(await page.getByRole("status").filter({ visible: true }).textContent(), /Dependency cycle/);
    assert.equal(await stages.count(), 4);
    await page.reload();
    assert.equal(await stages.count(), 4);

    await page.getByRole("button", { name: "Simulate next stage" }).click();
    await stages.first().getByText("Simulated complete", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Reset simulation" }).click();
    await stages.first().getByText("Ready", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Remove Notify owners", exact: true }).click();
    assert.equal(await stages.count(), 3);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("link", { name: "View execution stages" }).click();
    assert.equal(await page.locator(":focus").getAttribute("id"), "plan-title");

    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
  } finally {
    await browser.close();
  }
});
