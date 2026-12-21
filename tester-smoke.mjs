import assert from "node:assert/strict";
import { chromium } from "playwright";
const browser = await chromium.launch({ channel: "msedge" });
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
  });
  const base = "http://127.0.0.1:3781";
  page.on("pageerror", (e) => console.error(e.message));
  await page.goto(base + "/login");
  await page.fill("#user", "test-admin");
  await page.fill("#password", "IsolatedTest!123");
  if (await page.isVisible("#confirm"))
    await page.fill("#confirm", "IsolatedTest!123");
  await page.click("#submit");
  await page.waitForSelector("#profile");
  await page.goto(base + "/workspace");
  await page.click("#threads .fresh");
  await page.click(".crew");
  assert.equal(await page.locator(".agent").count(), 7);
  await page.click("dialog .close");
  await page.fill(".composer textarea", "isolated-history-regression");
  await page.click(".send");
  await page.click('[data-action="confirm"]');
  await page.waitForSelector('a[href^="/beta/"],.error', { timeout: 75000 });
  const t = (await (await page.request.get(base + "/api/tasks")).json())[0];
  assert.equal(t.status, "done", t.error);
  assert.equal(t.suite.reports.length, 2);
  assert.equal(t.suite.reports[1].digest, t.build.sha256);
  assert.deepEqual(
    t.suite.reports[0].results.filter((r) => !r.ok).map((r) => r.name),
    ["功能", "边界"],
  );
  assert.ok(t.suite.reports[1].results.every((r) => r.ok));
  assert.ok(!t.qa_digest);
  assert.equal(t.suite.triage.fixes, 1);
  assert.equal(t.suite.triage.revisions, 1);
  assert.equal(t.suite.original_cases[0].steps[0].selector, "#old-input");
  assert.equal(t.suite.cases[0].steps[0].selector, "#n");
  assert.doesNotMatch(t.suite.triage.brief, /定位失效/);
  await page.locator(".diagnoses summary").click();
  assert.match(await page.innerText(".diagnoses"), /功能缺陷.*边界/s);
  await page.locator(".reviewBoard .sealed summary").last().click();
  assert.match(await page.innerText(".messages"), /非所有者读取拦截/);
  console.log("Regression and version binding OK");
} finally {
  await browser.close();
}
