import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch({ channel: "msedge" });
const p = await browser.newPage({ viewport: { width: 1260, height: 850 } });
const base = "http://127.0.0.1:3781";
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
p.setDefaultTimeout(12000);
const read = async () =>
  (await (await p.request.get(base + "/api/agents")).json()).roles[3];
const save = async () => {
  const ready = p.waitForResponse(
    (r) => r.url().endsWith("/api/agents") && r.request().method() === "GET",
  );
  await p.click("#ahSave");
  await ready;
  await p.waitForSelector("#ahEnabled");
  await p.waitForFunction(() => !document.querySelector("#agentHub").inert);
};
try {
  await p.goto(base + "/login");
  await p.fill("#user", "test-admin");
  await p.fill("#password", "IsolatedTest!123");
  if (await p.isVisible("#confirm"))
    await p.fill("#confirm", "IsolatedTest!123");
  await p.click("#submit");
  await p.waitForSelector("#profile");
  await p.goto(base + "/workspace?app=3");
  await p.click('[data-section="agents"]');
  await p.click('[data-agent="3"]');
  assert.equal(await p.locator("[data-agent]").count(), 7);
  const original = await read();
  if (process.env.SHOT) await p.screenshot({ path: ".runtime/agents.png" });
  await p.fill("#ahDuty", "技术官职责测试");
  await p.fill("#ahPrompt", "测试版本 <b>不可执行</b>");
  await p.uncheck("#ahEnabled");
  await p.uncheck('[data-grant="Git 提交"]');
  await p.selectOption("#ahFallback", "deepseek-v4-pro");
  await p.fill("#ahBackupKey", "test-only-backup");
  for (const [k, v] of Object.entries({
    parallel: 1,
    retries: 2,
    timeout: 20,
    budget: 55,
  }))
    await p.fill('[data-limit="' + k + '"]', String(v));
  await save();
  const changed = await read();
  assert.equal(changed.hasBackupKey, true);
  assert.ok(!JSON.stringify(changed).includes("test-only-backup"));
  assert.equal(await p.inputValue("#ahBackupKey"), "");
  assert.equal(changed.ver, original.ver + 1);
  assert.equal(changed.settings.enabled, false);
  assert.equal(changed.settings.budget, 55);
  assert.ok(!changed.settings.permissions.includes("Git 提交"));
  assert.equal(await p.locator(".ahCopy b").count(), 0);
  await p.goto(base + "/workspace");
  await p.click("#threads .fresh");
  await p.fill(".composer textarea", "isolated-history-agent-policy");
  await p.check("#autoDevelop");
  await p.click(".send");
  await p.waitForSelector(".messages .error");
  assert.match(await p.innerText(".messages .error"), /技术官 已停用/);
  await p.click('nav [data-nav="3"]');
  await p.click('[data-section="agents"]');
  await p.click('[data-agent="3"]');
  await p.click("#ahVersions > summary");
  await p.locator("#ahVersions details summary").nth(1).click();
  await p.click('[data-restore="' + original.ver + '"]');
  assert.equal(await p.inputValue("#ahDuty"), original.settings.duty);
  await p.check("#ahEnabled");
  await p.check('[data-grant="Git 提交"]');
  await p.selectOption("#ahFallback", original.settings.fallback);
  for (const k of ["parallel", "retries", "timeout", "budget"])
    await p.fill('[data-limit="' + k + '"]', String(original.settings[k]));
  await save();
  const restored = await read();
  assert.equal(restored.hasBackupKey, false);
  assert.equal(restored.ver, original.ver + 2);
  assert.deepEqual(restored.settings, original.settings);
  await p.setViewportSize({ width: 390, height: 800 });
  await p.selectOption("#ahPeriod", "week");
  assert.ok(
    await p.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  );
  assert.deepEqual(errors, []);
  console.log(
    "Seven agents, saved settings, disabled task, rollback and mobile OK",
  );
} finally {
  await browser.close();
}
