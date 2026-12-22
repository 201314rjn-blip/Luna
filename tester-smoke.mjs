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
  assert.deepEqual(t.suite.triage.events.map((e) => e.agent), [6, 0, 6]);
  assert.ok(!t.chat.some((m) => m.decision_prompt));
  assert.equal(t.suite.triage.fixes, 1);
  assert.equal(t.suite.triage.revisions, 1);
  assert.equal(t.suite.original_cases[0].steps[0].selector, "#old-input");
  assert.equal(t.suite.cases[0].steps[0].selector, "#n");
  assert.doesNotMatch(t.suite.triage.brief, /定位失效/);
  await page.locator(".diagnoses summary").click();
  assert.match(await page.innerText(".diagnoses"), /功能缺陷.*边界/s);
  await page.locator(".reviewBoard .sealed summary").last().click();
  assert.match(await page.innerText(".messages"), /非所有者读取拦截/);
  const panel = page.locator("#plan");
  assert.equal(
    await panel.locator(".meter").getAttribute("aria-valuenow"),
    "70",
  );
  assert.equal(
    await panel.locator(".deliveryCount").nth(2).innerText(),
    "2 / 2",
  );
  assert.equal(
    await panel.locator(".deliveryCount").nth(3).innerText(),
    "7 / 7",
  );
  assert.match(await panel.innerText(), /REQ-\d{4}-\d{3,}/);
  await page.click("#showReport");
  assert.match(await page.innerText("dialog .sealed[open]"), /7 \/ 7 通过/);
  await page.click("dialog .close");
  await page.click("#summary");
  assert.match(await page.innerText("#detail"), /最终方案/);
  await page.click("dialog .close");
  await panel.getByText("立即验收").click();
  await page.click('[data-review="beta_fail"]');
  await panel.getByText("重新验收").click();
  await page.click('[data-review="beta_pass"]');
  await panel.getByText("前往发布").waitFor();
  assert.equal(
    await panel.locator(".meter").getAttribute("aria-valuenow"),
    "85",
  );
  await panel.getByText("前往发布").click();
  await page.waitForSelector("#release-" + t.id);
  // Render a capped failure without changing the stored task or triggering a new run.
  const capped = structuredClone(t);
  capped.status = "failed";
  capped.at = capped.suite.indices.at(-1);
  capped.rev++;
  capped.error = "自动修复后仍未通过检查，已停止修改并阻止发布。";
  capped.suite.triage.fixes = 2;
  capped.suite.triage.events.push({agent: 0, round: 2, detail: "已达自动修复上限，停止修改。"});
  await page.route("**/api/tasks", (route) => route.fulfill({ json: [capped] }));
  await page.goto(base + "/workspace");
  await page.locator('[data-task="' + capped.id + '"]').first().click();
  await page.locator(".liveAgent").getByText(/我已暂停修改/).waitFor();
  assert.match(await page.innerText("#plan .deliveryMeta"), /Luna 总指挥/);
  assert.equal(await page.locator('[data-action="retry"]').count(), 0);
  console.log("Regression and version binding OK");
} finally {
  await browser.close();
}
