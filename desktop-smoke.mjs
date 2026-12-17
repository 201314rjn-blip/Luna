import assert from "node:assert/strict";
import { chromium } from "playwright";
const base = "http://127.0.0.1:3781",
  browser = await chromium.launch({ channel: "msedge" });
const p = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
p.setDefaultTimeout(9500);
const app = (id) => p.locator('#groups [data-open="' + id + '"]');
const active = () => p.frameLocator("#frames iframe:visible");
const first = () => p.locator(".grid button").first().getAttribute("data-open");
try {
  await p.goto(base + "/login");
  await p.fill("#user", "test-admin");
  await p.fill("#password", "IsolatedTest!123");
  if (await p.isVisible("#confirm"))
    await p.fill("#confirm", "IsolatedTest!123");
  await p.click("#submit");
  await app(0).waitFor();
  assert.equal(
    (await p.request.get(base + "/workspace")).headers()["x-frame-options"],
    "SAMEORIGIN",
  );
  assert.equal(
    (await p.request.get(base + "/login")).headers()["x-frame-options"],
    "DENY",
  );
  const allowed = (await (await p.request.get(base + "/api/session")).json())
    .modules;
  assert.deepEqual(
    (
      await p
        .locator("#groups button")
        .evaluateAll((bs) => bs.map((b) => +b.dataset.open))
    ).sort(),
    allowed.map((m) => m.id).sort(),
  );
  await app(0).dragTo(app(1));
  assert.equal(await first(), "1");
  await p.click("#themes");
  await p.click('button[data-wall="lake"]');
  await p.reload();
  await app(0).waitFor();
  assert.equal(await p.getAttribute("body", "data-wall"), "lake");
  assert.equal(await first(), "1");
  await app(0).click();
  await active().locator(".composer textarea").fill("桌面草稿");
  await p.click("#minimize");
  await app(1).click();
  await active().locator(".records").waitFor();
  await p.click("#pin");
  assert.equal(await p.getAttribute("#pin", "aria-pressed"), "true");
  await p.click("#maximize");
  assert.ok(await p.isHidden("#dock"));
  await p.click("#maximize");
  await p.click('#dock [data-open="0"]');
  assert.equal(
    await active().locator(".composer textarea").inputValue(),
    "桌面草稿",
  );
  await p.click("#close");
  await p.click("#search");
  await p.fill("#panel input", "系统管理");
  await p.press("#panel input", "Enter");
  await active().locator(".model").first().waitFor();
  await p.click("#home");
  for (const [id, sel] of [
    [2, ".records"],
    [4, ".records"],
    [5, ".records"],
    [6, ".records"],
    [-2, ".componentTile"],
    [-3, "#warehouse"],
  ]) {
    await app(id).click();
    await active().locator(sel).first().waitFor();
    assert.equal(new URL(p.url()).hash, "#app/" + id);
    await p.click("#close");
  }
  const biz = allowed.find((m) => m.kind === "business");
  if (biz) {
    await app(biz.id).click();
    await active().locator(".businessPage").waitFor();
    await p.click("#home");
  }
  for (const width of [390, 717, 1366]) {
    await p.setViewportSize({ width, height: 735 });
    assert.equal(
      await p.evaluate(() => document.documentElement.scrollWidth),
      width,
    );
    await app(0).click();
    await active().locator(".composer").waitFor();
    await p.click("#minimize");
  }
  await p.click('#dock [data-open="1"]');
  await p.reload();
  await active().locator(".records").waitFor();
  assert.equal(await p.getAttribute("#pin", "aria-pressed"), "true");
  // The desktop counts pending work. Follow a task into the independent chat app.
  await p.click("#home");
  const task = {
    id: 8172,
    title: "桌面联动",
    rev: 1,
    status: "running",
    is_task: true,
    steps: ["整理需求"],
    at: 0,
    logs: [{ role: 0, time: Date.now(), text: "整理中" }],
    chat: [{ user: true, time: Date.now(), text: "查看桌面联动" }],
  };
  await p.route("**/api/tasks", (route) => route.fulfill({ json: [task] }));
  await app(5).locator("sup").waitFor();
  assert.equal(await app(2).locator("sup").innerText(), "1");
  await app(5).click();
  await active().locator("[data-task='8172']").first().click();
  await active().locator(".messages .mine").waitFor();
  assert.equal(new URL(p.url()).hash, "#app/0");
  assert.deepEqual(errors, []);
  console.log("Luna OS desktop smoke OK");
} finally {
  await browser.close();
}
