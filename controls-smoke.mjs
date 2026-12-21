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
  assert.deepEqual(errors, []);
  console.log("Task control smoke OK");
} finally {
  await browser.close();
}
