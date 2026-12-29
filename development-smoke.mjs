// Run only against the Rust isolated_server fixture (mock Agent responses).
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const base = "http://127.0.0.1:3781";
const browser = await chromium.launch({ channel: "msedge" });
const page = await browser.newPage({ viewport: { width: 1380, height: 880 } });
page.setDefaultTimeout(30000);
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const load = async (id) =>
  (await (await page.request.get(base + "/api/tasks")).json()).find(
    (t) => t.id === id,
  );
const post = (name, data) =>
  page.request.post(base + "/api/" + name, { data, headers: { Origin: base } });
async function develop(text, mode) {
  const response = page.waitForResponse(
    (r) => r.request().method() === "POST" && r.url() === base + "/api/tasks",
  );
  await page.fill(".composer textarea", text);
  await page.press(".composer textarea", "Enter");
  const id = await (await response).json();
  const card = page.locator('[data-proposal="' + id + '"]');
  await card.waitFor();
  if (mode === "complex") {
    assert.equal((await load(id)).dev_mode, "standard");
    await card.locator("#reviseProposal").click();
    await page.fill("#proposalChange", "isolated-history-complex");
    await page.click("#submitChange");
    await card
      .locator(".proposalModule")
      .filter({ hasText: "复杂项目" })
      .waitFor();
  }
  const draft = await load(id);
  assert.equal(draft.dev_mode, mode);
  assert.equal(draft.git.branch, "");
  const quick = mode === "quick";
  assert.equal(await card.locator(".sealed").count(), quick ? 0 : 7);
  if (quick) {
    assert.doesNotMatch(await card.innerText(), /副指挥|拆分/);
    await page.setViewportSize({ width: 390, height: 760 });
    await card.locator('[data-action="confirm"]').waitFor();
    assert.ok(
      await card.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    );
    await page.setViewportSize({ width: 1380, height: 880 });
  }
  await card.locator('[data-action="confirm"]').click();
  await page.waitForSelector('a[href="/beta/' + id + '"]');
  const t = await load(id);
  assert.equal(t.status, "done");
  assert.equal(t.git.branch, "feature/task-" + id);
  assert.ok(t.git.commit);
  assert.equal(t.suite.reports.at(-1).digest, t.build.sha256);
  assert.ok(t.suite.reports.at(-1).results.every((r) => r.ok));
  assert.equal(
    (await post("tasks", { op: "publish", id, rev: t.rev })).status(),
    400,
  );
  if (quick) {
    assert.deepEqual(t.suite.indices, [2]);
    assert.ok(t.logs.every((l) => [0, 3, 6].includes(l.role)));
    assert.match(
      await (await page.request.get(base + "/beta/" + id)).text(),
      /新版/,
    );
    assert.doesNotMatch(await page.innerText("#plan"), /任务拆分/);
    assert.match(
      await page.locator('#plan [data-step="1"]').textContent(),
      /技术官/,
    );
  }
  if (mode === "complex") {
    assert.deepEqual(t.suite.indices, [7]);
    assert.ok(
      t.logs.some((l) => l.role === 0 && l.text.includes("复核阶段计划通过")),
    );
    assert.match(
      await page.locator('#plan [data-step="3"]').textContent(),
      /总指挥/,
    );
  }
  console.log(mode, t.steps.length, "steps OK");
  return t;
}
try {
  await page.goto(base + "/login");
  await page.fill("#user", "test-admin");
  await page.fill("#password", "IsolatedTest!123");
  if (await page.isVisible("#confirm"))
    await page.fill("#confirm", "IsolatedTest!123");
  await page.click("#submit");
  await page.waitForSelector("#modes");
  const name = "模式-" + randomUUID().slice(0, 7);
  assert.equal(
    (
      await post("modules", {
        name,
        kind: "business",
        description: "模式测试",
        roles: [],
      })
    ).status(),
    204,
  );
  await page.goto(base + "/workspace");
  await page.selectOption("#chatModule", { label: name });
  const baseTask = await develop("isolated-history-modes", "standard");
  const quick = await develop("修改标题文字", "quick");
  assert.equal(quick.previous, baseTask.id);
  await page.click('nav [data-nav="6"]');
  await page.click("#release-" + quick.id + ' [data-action="beta_pin"]');
  await page.click('[data-review="beta_pass"]');
  await page.waitForSelector("#release-" + quick.id + " .review.pass");
  await page.click('nav [data-nav="4"]');
  await page.click("#release-" + quick.id + ' [data-action="publish"]');
  await page.waitForSelector("#release-" + quick.id + " .review.merged");
  assert.ok((await load(quick.id)).published);
  await page.goto(base + "/workspace");
  await page.click(".fresh");
  await page.selectOption("#chatModule", { label: name });
  await develop("isolated-history-revise", "complex");
  assert.deepEqual(errors, []);
} catch (e) {
  console.error(
    errors,
    (
      await page
        .locator("main")
        .innerText({ timeout: 1000 })
        .catch(() => "")
    ).slice(-440),
  );
  throw e;
} finally {
  await browser.close();
}
