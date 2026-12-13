const { test } = require("node:test");
const assert = require("node:assert/strict");
const { chromium } = require("playwright");

test("operator can save, resume and complete a run, then sign out", async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    const baseURL = "http://127.0.0.1:8080";
    const page = await browser.newPage({ baseURL, viewport: { width: 375, height: 820 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto("/");
    await page.locator('input[name=username]').fill("operator");
    await page.locator('input[name=password]').fill(process.env.FLOW_PASSWORD);
    await page.getByRole("button", {name: "Sign in"}).click();
    const click = name => page.getByRole("button", {name, exact: true}).click();
    await click("Start saved run");
    await click("Complete Fetch source");
    await page.getByText("1 of 4 complete", {exact:false}).waitFor();
    const first = await page.locator("#recent").inputValue();
    await page.reload();
    await page.getByText("1 of 4 complete", {exact:false}).waitFor();
    await click("Start saved run");
    await page.getByText("0 of 4 complete", {exact:false}).waitFor();
    await page.locator("#recent").selectOption(first);
    await click("Complete Run unit tests");
    await click("Complete Build application");
    await click("Complete Package release");
    await page.getByText("4 of 4 complete", {exact:false}).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const docs = await page.request.get("/v3/api-docs");
    assert.equal(docs.status(), 200);
    assert.ok((await docs.json()).paths["/runs"].post);
    await page.goto("/swagger-ui.html");
    await page.locator(".swagger-ui .opblock").first().waitFor();
    await page.goto("/");
    await click("Sign out");
    await page.locator("input[name=username]").waitFor();
    assert.equal((await page.request.get("/runs")).status(), 401);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
