import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium } from "playwright";
const base = "http://127.0.0.1:3781";
const browser = await chromium.launch({ channel: "msedge" });
const p = await browser.newPage({ viewport: { width: 1180, height: 780 } });
p.setDefaultTimeout(12000);
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
try {
  await p.goto(base + "/login");
  await p.fill("#user", "test-admin");
  await p.fill("#password", "IsolatedTest!123");
  if (await p.isVisible("#confirm"))
    await p.fill("#confirm", "IsolatedTest!123");
  await p.click("#submit");
  await p.waitForSelector("#profile");
  await p.goto(base + "/workspace");
  await p.click("#threads .fresh");
  await p.fill(".composer textarea", "isolated-history-projects");
  await p.click(".send");
  await p.waitForSelector(".proposal");
  const id = Number(await p.locator(".proposal").getAttribute("data-proposal"));
  const list = async () =>
    await (await p.request.get(base + "/api/tasks")).json();
  const real = (await list()).find((t) => t.id === id);
  await p.click('nav [data-nav="5"]');
  await p.click('.prTabs [data-tab="1"]');
  const update = p.waitForResponse((r) =>
    r.url().endsWith("/api/tasks/priority"),
  );
  await p.selectOption('[data-priority="' + id + '"]', "0");
  assert.equal((await update).status(), 204);
  const after = (await list()).find((t) => t.id === id);
  assert.equal(after.priority, 0);
  assert.equal(after.rev, real.rev);
  const stale = await p.evaluate(
    async (id) =>
      (
        await fetch("/api/tasks/priority", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id, priority: 3, previous: 2 }),
        })
      ).status,
    id,
  );
  assert.equal(stale, 400);
  const username = "priority-" + randomUUID().slice(0, 8),
    password = randomUUID();
  const create = await p.request.post(base + "/api/admin", {
    headers: { Origin: base },
    data: { op: "create", username, password, role: 1 },
  });
  assert.equal(create.status(), 204);
  const other = await browser.newPage();
  await other.goto(base + "/login");
  await other.fill("#user", username);
  await other.fill("#password", password);
  await other.click("#submit");
  await other.waitForSelector("#profile");
  assert.equal(
    await other.evaluate(
      async (id) =>
        (
          await fetch("/api/tasks/priority", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id, priority: 3, previous: 0 }),
          })
        ).status,
      id,
    ),
    400,
  );
  assert.equal((await list()).find((t) => t.id === id).priority, 0);
  await other.close();
  const now = Date.now();
  const data = [
    "订单管理",
    "退款审批",
    "支付超时",
    "客户资料",
    "物流查询",
    "库存预警",
    "商品列表",
  ].map((title, i) => ({
    ...real,
    id: i + 1,
    conversation: i + 1,
    title,
    priority: i % 4,
    module_id: null,
    chat: [{ user: true, text: title, time: now - i * 1000 }],
    status: ["running", "confirming", "done", "done", "done", "failed", "done"][
      i
    ],
    at: i === 0 ? 3 : 1,
    steps: ["沟通需求", "整理需求", "拆分任务", "订单状态与支付交互"],
    git: {
      branch: "feature/task-" + (i + 1),
      commit: "abcd1234",
      approved: i === 3 ? "abcd1234" : "",
    },
  }));
  for (const i of [2, 3, 4, 6])
    data[i].build = { built_at: now, sha256: "0".repeat(64) };
  data[3].verified = data[3].qa_digest = data[3].build.sha256;
  data[3].beta_pin = 4;
  data[4].live_pin = 5;
  data[6].feature = 5;
  data[6].git.rejected = true;
  data[5].error = "测试失败";
  data[5].suite = {
    indices: [],
    cases: [],
    reports: [
      {
        digest: "123456abcdef",
        results: [{ name: "库存边界", ok: false, error: "数量不可小于零" }],
      },
      { digest: "4567defabc", results: [{ name: "库存边界", ok: true }] },
    ],
  };
  await p.route("**/api/tasks", (r) => r.fulfill({ json: data }));
  await p.goto(base + "/workspace?app=5");
  const tab = (i) => p.click('.prTabs [data-tab="' + i + '"]');
  await p.waitForSelector('[data-inspect="1"]');
  if (process.env.SHOT)
    await p.screenshot({ path: ".runtime/project-wide.png" });
  await p.click('.prStats [data-filter="6"]');
  assert.equal(await p.locator(".prItem").count(), 1);
  await p.click('[data-inspect="4"]');
  await p.waitForSelector(".prDetail");
  await p.click("dialog .close");
  await tab(2);
  assert.equal(await p.locator(".compact").count(), 7);
  await p.click('[data-shift="1"]');
  await p.waitForFunction(
    () => document.querySelector(".prBoard").scrollLeft > 10,
  );
  await tab(3);
  assert.equal(await p.locator(".prTree details").count(), 6);
  await p.locator(".prTree summary").first().click();
  await tab(4);
  assert.match(await p.innerText("#prBody"), /验收退回/);
  assert.match(await p.innerText("#prBody"), /回归通过/);
  await tab(5);
  assert.equal(await p.locator(".buildSummary").count(), 4);
  await p.fill("#prQuery", "支付超时");
  assert.equal(await p.locator(".buildSummary").count(), 1);
  await p.fill("#prQuery", "");
  await p.setViewportSize({ width: 390, height: 800 });
  for (const i of [0, 1, 2, 3, 4, 5]) {
    await tab(i);
    if (i === 0 && process.env.SHOT)
      await p.screenshot({ path: ".runtime/project-narrow.png" });
    assert.ok(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      "overflow tab " + i,
    );
  }
  await tab(0);
  await p.click('[data-task="2"]');
  await p.waitForSelector(".proposal");
  assert.deepEqual(errors, []);
  console.log(
    "Project views, priority persistence, stale writes and mobile OK",
  );
} finally {
  await browser.close();
}
