import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium } from "playwright";
const base = "http://127.0.0.1:3781",
  browser = await chromium.launch({ channel: "msedge" });
const p = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
p.setDefaultTimeout(9500);
const app = (id) => p.locator('#groups [data-open="' + id + '"]');
const active = () => p.frameLocator(".appWindow.active iframe");
const win = (id) => p.locator('.appWindow[data-app="' + id + '"]');
async function drag(handle, dx, dy) {
  const rect = await handle.boundingBox();
  const x = rect.x + rect.width / 2,
    y = rect.y + rect.height / 2;
  await p.mouse.move(x, y);
  await p.mouse.down();
  await p.mouse.move(x + dx, y + dy, { steps: 8 });
  await p.mouse.up();
}
async function exerciseWindows() {
  await p.click('#dock [data-open="5"]');
  await active().locator(".prTabs").waitFor();
  assert.equal(await p.locator(".appWindow:visible").count(), 2);
  const second = win(5);
  const original = await second.boundingBox();
  await drag(second.locator(".titlebar"), -90, -40);
  const moved = await second.boundingBox();
  assert.ok(
    Math.abs(moved.x - original.x + 90) < 2 &&
      Math.abs(moved.y - original.y + 40) < 2,
  );
  await drag(second.locator('[data-edge="se"]'), -130, -80);
  const smaller = await second.boundingBox();
  assert.ok(
    Math.abs(smaller.width - original.width + 130) < 2 &&
      Math.abs(smaller.height - original.height + 80) < 2,
  );
  await drag(second.locator('[data-edge="nw"]'), -30, -20);
  const resized = await second.boundingBox();
  assert.ok(
    Math.abs(resized.x - smaller.x + 30) < 2 &&
      Math.abs(resized.width - smaller.width - 30) < 2,
  );
  const chat = p.frameLocator('[data-app="0"] iframe');
  await chat.locator("#menu").click();
  assert.equal(
    await p.locator(".appWindow.active").getAttribute("data-app"),
    "0",
  );
  assert.ok(await chat.locator("body.rail").count());
  await chat.locator("#menu").click();
  assert.equal(await chat.locator("textarea").inputValue(), "桌面草稿");
  await p.click('#dock [data-open="5"]');
  assert.deepEqual(await second.boundingBox(), resized);
  await second.locator(".titlebar").dblclick();
  assert.equal((await second.boundingBox()).width, 1280);
  await second.locator(".titlebar").dblclick();
  assert.deepEqual(await second.boundingBox(), resized);
  await second.locator(".close").click();
  await p.click('#dock [data-open="5"]');
  assert.deepEqual(await second.boundingBox(), resized);
  await p.click("#arrange");
  const left = await win(0).boundingBox(),
    right = await second.boundingBox();
  assert.ok(left.x + left.width <= right.x);
  // Nested business apps and BETA previews cannot bubble events to the desktop.
  for (const id of [0, 5]) {
    const appFrame = win(id).locator("iframe").contentFrame();
    await appFrame.locator("body").evaluate((body) => {
      const embed = document.createElement("iframe");
      embed.sandbox = "allow-scripts";
      embed.srcdoc = '<button onclick="this.textContent=1">点击</button>';
      embed.style =
        "position:fixed;left:10px;top:50px;width:120px;height:70px;z-index:99";
      body.append(embed);
    });
    const button = appFrame.frameLocator("iframe").locator("button");
    await button.click();
    assert.equal(await button.innerText(), "1");
    await p.waitForSelector('.appWindow.active[data-app="' + id + '"]');
  }
  await p.setViewportSize({ width: 390, height: 800 });
  await p.click("#arrange");
  const upper = await win(0).boundingBox(),
    lower = await second.boundingBox();
  assert.ok(upper.y + upper.height <= lower.y && lower.x + lower.width <= 390);
  await p.setViewportSize({ width: 1280, height: 800 });
  await p.click("#home");
  assert.equal(await p.locator(".appWindow:visible").count(), 0);
  await p.click('#dock [data-open="5"]');
  await second.locator(".minimize").click();
  assert.equal(
    await p.locator(".appWindow.active").getAttribute("data-app"),
    "0",
  );
  await p.click('#dock [data-open="5"]');
  await second.locator(".close").click();
  assert.equal(await p.locator(".appWindow:visible").count(), 1);
}
const first = () => p.locator(".grid button").first().getAttribute("data-open");
async function login(username = "test-admin", password = "IsolatedTest!123") {
  await p.goto(base + "/login");
  await p.fill("#user", username);
  await p.fill("#password", password);
  if (await p.isVisible("#confirm")) await p.fill("#confirm", password);
  await p.click("#submit");
  await app(0).waitFor();
}
async function logout() {
  await p.click("#profile");
  await p.click("#logout");
  await p.waitForURL("**/login");
}
async function exerciseModes() {
  const mode = (id) => p.locator('#modes button[data-mode="' + id + '"]');
  const tool = (id) => p.locator('#groups [data-tool="' + id + '"]');
  assert.equal(await mode("pro").getAttribute("aria-pressed"), "true");
  const sample = {
    title: "确认 <测试>",
    rev: 1,
    is_task: true,
    at: 0,
    steps: ["整理需求"],
    logs: [],
    chat: [{ user: true, time: Date.now(), text: "待补充的需求" }],
  };
  const done = { ...sample, status: "done", build: { sha256: "abc" } };
  let rows = [
    { ...sample, id: 801, status: "waiting" },
    { ...sample, id: 802, status: "confirming", summary: "方案" },
    { ...sample, id: 803, status: "waiting", is_task: false },
    { ...done, id: 804 },
    { ...done, id: 805, git: { rejected: true } },
    { ...done, id: 806, live_pin: 806 },
  ];
  await p.route("**/api/tasks", (route) => route.fulfill({ json: rows }));
  await mode("simple").click();
  assert.equal(await app(3).count(), 0);
  assert.equal(await p.locator('#dock [data-open="4"]').count(), 0);
  await p.click("#search");
  await p.fill("#panel input", "系统管理");
  assert.equal(await p.locator("#hits button").count(), 0);
  await p.fill("#panel input", "应用预览");
  await p.press("#panel input", "Enter");
  await p.waitForSelector('#body a[href="/beta/804"]');
  assert.equal(await p.locator("#body a").count(), 3);
  await p.click("#dismiss");
  await tool("apps").click();
  assert.ok((await p.innerText("#body")).length);
  await p.click("#dismiss");
  assert.equal(await tool("pending").locator("sup").innerText(), "3");
  await tool("pending").click();
  assert.equal(await p.locator("#body .workRow").count(), 3);
  assert.ok((await p.innerText("#body")).includes("确认 <测试>"));
  await p.click('#body [data-task="801"]');
  await active().locator(".messages .mine").waitFor();
  await active().locator(".composer textarea").fill("切换模式时保留草稿");
  await mode("pro").click();
  await app(0).click();
  assert.equal(
    await active().locator(".composer textarea").inputValue(),
    "切换模式时保留草稿",
  );
  await mode("simple").click();
  await tool("pending").click();
  await p.click('#body [data-locate="804"]');
  await active().locator("#release-804").waitFor();
  await p.click("#home");
  for (const width of [320, 390, 768, 1280]) {
    await p.setViewportSize({ width, height: 800 });
    assert.ok(
      await p.evaluate(
        () => document.querySelector("header").scrollWidth <= innerWidth,
      ),
    );
  }
  await tool("pending").click();
  rows = [];
  await p.waitForSelector("#body p");
  assert.match(await p.innerText("#body"), /没有需要你确认/);
  await p.unroute("**/api/tasks");
  await p.reload();
  await tool("pending").waitFor();
  assert.equal(await mode("simple").getAttribute("aria-pressed"), "true");
  await mode("pro").click();
}
try {
  await login();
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
  await exerciseModes();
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
  await exerciseWindows();
  await p.click(".appWindow.active .minimize");
  await app(1).click();
  await active().locator(".records").waitFor();
  await p.click(".appWindow.active .pin");
  assert.equal(
    await p.getAttribute(".appWindow.active .pin", "aria-pressed"),
    "true",
  );
  await p.click(".appWindow.active .maximize");
  assert.ok(await p.isHidden("#dock"));
  await p.click(".appWindow.active .maximize");
  await p.click('#dock [data-open="0"]');
  assert.equal(
    await active().locator(".composer textarea").inputValue(),
    "桌面草稿",
  );
  await p.click(".appWindow.active .close");
  await p.click("#search");
  await p.fill("#panel input", "系统管理");
  await p.press("#panel input", "Enter");
  await active().locator(".model").first().waitFor();
  await p.click("#home");
  for (const [id, sel] of [
    [2, ".records"],
    [4, ".records"],
    [5, ".prTabs"],
    [6, ".records"],
    [-2, ".componentTile"],
    [-3, "#warehouse"],
  ]) {
    await app(id).click();
    await active().locator(sel).first().waitFor();
    assert.equal(new URL(p.url()).hash, "#app/" + id);
    await p.click(".appWindow.active .close");
    await p.click("#home");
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
    await p.click(".appWindow.active .minimize");
    await p.click("#home");
  }
  await p.click('#dock [data-open="1"]');
  await drag(win(1).locator('[data-edge="se"]'), -160, -110);
  await drag(win(1).locator(".titlebar"), 80, 50);
  const saved = await win(1).boundingBox();
  await p.setViewportSize({ width: 390, height: 530 });
  await p.reload();
  await active().locator(".records").waitFor();
  const small = await win(1).boundingBox();
  assert.ok(
    small.x >= 0 &&
      small.y >= 0 &&
      small.x + small.width <= 390 &&
      small.y + small.height <= 530,
  );
  await p.setViewportSize({ width: 1366, height: 735 });
  await p.reload();
  await active().locator(".records").waitFor();
  assert.deepEqual(await win(1).boundingBox(), saved);
  assert.equal(
    await p.getAttribute(".appWindow.active .pin", "aria-pressed"),
    "true",
  );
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
  // A different app's desktop badge must stay behind the workspace.
  await win(5).locator(".maximize").click();
  assert.equal(
    await app(2)
      .locator("sup")
      .evaluate((badge) => {
        const { x, y, width, height } = badge.getBoundingClientRect();
        return document.elementFromPoint(x + width / 2, y + height / 2)
          ?.tagName;
      }),
    "IFRAME",
  );
  await win(5).locator(".maximize").click();
  await active().locator("[data-task='8172']").first().click();
  await active().locator(".messages .mine").waitFor();
  assert.equal(new URL(p.url()).hash, "#app/0");
  await p.unroute("**/api/tasks");
  const username = "layout-" + randomUUID().slice(0, 8),
    password = randomUUID();
  const result = await p.evaluate(
    async (data) =>
      (
        await fetch("/api/admin", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        })
      ).status,
    { op: "create", role: 1, username, password },
  );
  assert.equal(result, 204);
  await logout();
  await login(username, password);
  await p.click('#modes [data-mode="simple"]');
  await logout();
  await login(username, password);
  await p.waitForSelector('#modes [data-mode="simple"][aria-pressed="true"]');
  await p.click('#modes [data-mode="pro"]');
  await app(1).click();
  assert.notDeepEqual(await win(1).boundingBox(), saved);
  await drag(win(1).locator(".titlebar"), 55, 25);
  await p.click('#modes [data-mode="simple"]');
  await logout();
  await login();
  await app(1).click();
  assert.deepEqual(await win(1).boundingBox(), saved);
  assert.deepEqual(errors, []);
  console.log("Luna OS desktop smoke OK");
} finally {
  await browser.close();
}
