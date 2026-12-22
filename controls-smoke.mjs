import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = "http://127.0.0.1:3781";
const browser = await chromium.launch({ channel: "msedge" });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.setDefaultTimeout(16000);
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const task = async () =>
  (await (await page.request.get(base + "/api/tasks")).json())[0];
try {
  await page.goto(base + "/login");
  await page.fill("#user", "test-admin");
  await page.fill("#password", "IsolatedTest!123");
  if (await page.isVisible("#confirm"))
    await page.fill("#confirm", "IsolatedTest!123");
  await page.click("#submit");
  await page.waitForSelector("#profile");
  await page.goto(base + "/workspace");
  await page.click("#threads .fresh");
  await page.fill(".composer textarea", "isolated-history-controls");
  await page.click(".send");
  await page.click('[data-action="confirm"]');
  await page.click('[data-action="pause"]');
  await page.waitForSelector(".state-paused");
  const paused = await task();
  assert.equal(paused.status, "paused");
  assert.equal(paused.at, 3);
  assert.equal(paused.git.branch, "");
  await page.reload();
  await page.click('.thread[data-task="' + paused.id + '"]');
  await page.click("#summary");
  assert.match(await page.innerText("#detail"), /页面加载后显示 isolated/);
  await page.click("dialog .close");
  await page.fill(".drafting textarea", "请保留草稿");
  await page.click('[data-action="resume"]');
  await page.waitForSelector(".state-running");
  await page.waitForSelector(".versionInfo code");
  await page.click(".stopTask");
  await page.click("#keepTask");
  assert.equal((await task()).status, "running");
  await page.click(".stopTask");
  await page.click("#stopNow");
  await page.waitForSelector(".state-terminated");
  assert.equal(await page.inputValue(".composer textarea"), "请保留草稿");
  await page.waitForTimeout(5500);
  const stopped = await task();
  assert.equal(stopped.status, "terminated");
  assert.equal(stopped.git.branch, "feature/task-" + paused.id);
  assert.equal(stopped.git.commit, "");
  assert.ok(!stopped.build);
  await page.click("#threads .fresh");
  await page.fill(".composer textarea", "isolated-history-question");
  await page.check("#autoDevelop");
  await page.click(".send");
  const input = page.getByLabel("回复争议事项");
  await input.waitFor();
  const waiting = await task();
  assert.equal(waiting.status, "waiting");
  assert.equal(waiting.git.branch, "");
  assert.equal(waiting.board.filter((x) => x.locked).length, 6);
  assert.match(
    await page.innerText(".messages .handoff:last-of-type"),
    /这些内容是所有人都能看，还是只有会员能看/,
  );
  assert.doesNotMatch(
    await page.innerText(".messages"),
    /已锁定|可验收性|游客可见|评审项/,
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForSelector(".messages .handoff:last-of-type");
  assert.ok(await input.isVisible());
  await page.setViewportSize({ width: 1280, height: 800 });
  await input.fill("仅会员");
  await page.click(".send");
  await page.waitForSelector(".proposal .sealed");
  const revised = await task();
  assert.equal(revised.status, "confirming");
  assert.match(revised.summary, /仅会员可见/);
  assert.deepEqual(revised.board.slice(0, 6), waiting.board.slice(0, 6));
  assert.equal(await page.locator(".proposal .sealed").count(), 7);
  const decision = page.locator(".proposal .sealed").last();
  if ((await decision.getAttribute("open")) === null)
    await decision.locator("summary").click();
  assert.match(await decision.innerText(), /总指挥/);
  assert.deepEqual(errors, []);
  console.log("Task control smoke OK");
} finally {
  await browser.close();
}
