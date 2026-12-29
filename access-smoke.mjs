import { chromium } from "playwright";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
const base = "http://127.0.0.1:3781";
const b = await chromium.launch({ channel: "msedge" });
const name = "user-" + randomUUID().slice(0, 6),
  role = "审阅-" + name.slice(-6),
  pwd = randomUUID(),
  next = randomUUID();
const p = await b.newPage(),
  q = await b.newPage();
const errors = [];
for (const page of [p, q]) {
  page.setDefaultTimeout(7000);
  page.on("pageerror", (e) => errors.push(e.message));
}
async function login(page, user, password) {
  await page.goto(base + "/login");
  await page.waitForSelector("#submit:enabled");
  await page.fill("#user", user);
  await page.fill("#password", password);
  if (await page.isVisible("#confirm")) await page.fill("#confirm", password);
  await page.click("#submit");
  await page.waitForSelector("#profile");
  await page.goto(new URL("/workspace", page.url()).href);
  await page.waitForSelector("#logout");
}
const api = (page, path, body) =>
  page.evaluate(
    async ({ path, body }) => {
      const res = await fetch(
        path,
        body
          ? {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            }
          : {},
      );
      return res.status;
    },
    { path, body },
  );
const tab = async (key) => {
  await p.click("[data-section=" + key + "]");
  await p.waitForSelector(".managementTitle");
};
const confirm = async () => {
  await p.click("#confirmChange");
  await p.waitForSelector("dialog", { state: "hidden" });
};
const row = () => p.locator("tr").filter({ hasText: name });
try {
  await login(p, "test-admin", "IsolatedTest!123");
  await p.click('nav [data-nav="-2"]');
  await p.waitForSelector(".componentTile");
  assert.equal(await p.locator(".componentTile").count(), 10);
  await p.getByRole("button", { name: "表单", exact: true }).click();
  await p.fill(".componentTools input", "消息");
  assert.equal(await p.locator(".componentTile").count(), 1);
  await p.frameLocator(".componentTile iframe").getByRole("checkbox").uncheck();
  await p.click("[data-source]");
  assert.match(await p.inputValue("#componentSource"), /接收消息通知/);
  await p.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text) => {
          window.copied = text;
        },
      },
    }),
  );
  await p.click("#copyComponent");
  assert.equal(
    await p.evaluate(() => window.copied),
    await p.inputValue("#componentSource"),
  );
  await p.click(".close");
  await p.getByRole("button", { name: "全部", exact: true }).click();
  await p.fill(".componentTools input", "grid.js");
  assert.equal(await p.locator(".businessTile").count(), 2);
  const orders = p.frameLocator('iframe[title="订单明细预览"]');
  await orders.getByText("下一页").click();
  await orders.getByText("SO-101").waitFor();
  await orders.locator("input").fill("星河");
  await orders.getByText("SO-105").waitFor();
  await orders.getByText("SO-101").waitFor({ state: "hidden" });
  const offline = await b.newPage();
  await offline.context().setOffline(true);
  const requests = [];
  offline.on("request", (r) => requests.push(r.url()));
  offline.on("pageerror", (e) => errors.push(e.message));
  for (const [name, selector] of [
    ["订单明细", ".gridjs-tr"],
    ["库存台账", ".gridjs-tr"],
    ["月度销售额", ".charts-css.column"],
    ["渠道转化率", ".charts-css.bar"],
  ]) {
    await p.fill(".componentTools input", name);
    await p.click("[data-source]");
    await p.click("#copyComponent");
    const html = await p.evaluate(() => window.copied);
    assert.match(html, /MIT License/);
    await offline.setContent('<!doctype html><meta charset="utf-8">' + html);
    await offline.waitForSelector(selector, { timeout: 4000 });
    if (name === "订单明细") {
      await offline.getByText("金额").click();
      await offline.waitForFunction(
        () => document.querySelector("tbody td")?.textContent === "SO-104",
        null,
        { timeout: 4000 },
      );
    }
    if (selector.startsWith(".charts")) {
      const bars = await offline
        .locator("td")
        .evaluateAll((nodes) =>
          nodes.map(
            (n) =>
              n.getBoundingClientRect().width *
              n.getBoundingClientRect().height,
          ),
        );
      assert.ok(bars[0] > 0 && bars[0] !== bars[1]);
    }
    await p.click(".close");
  }
  assert.deepEqual(requests, []);
  await offline.close();
  await p.click('nav [data-nav="3"]');
  await tab("roles");
  await p.click("[data-manage=new_role]");
  await p.fill("#groupName", role);
  await p.check('dialog input[value="2"]');
  await confirm();
  await p.waitForSelector('tr:has-text("' + role + '")');
  const mod = "业务-" + name;
  const data = {
    kind: "business",
    name: mod,
    description: "表单与跟进",
    roles: [],
  };
  assert.equal(await api(p, "/api/modules", { ...data, kind: "base" }), 400);
  assert.equal(
    await api(p, "/api/modules", { ...data, name: "BETA平台" }),
    400,
  );
  assert.equal(await api(p, "/api/modules", { ...data, roles: [-1] }), 400);
  await tab("modules");
  assert.equal(await p.locator(".builtIn").count(), 9);
  await p.click("[data-manage=new_module]");
  await p.fill("#moduleName", mod);
  await p.fill("#moduleDesc", data.description);
  await p
    .locator("dialog label")
    .filter({ hasText: role })
    .locator("input")
    .check();
  await confirm();
  await p.locator("nav button").filter({ hasText: mod }).waitFor();
  assert.equal(await api(p, "/api/modules", data), 400);
  await tab("users");
  await p.click("[data-manage=create]");
  await p.fill("#account", name);
  await p.selectOption("#group", { label: role });
  await p.fill("#newPass", pwd);
  await confirm();
  await row().waitFor();
  await login(q, name, pwd);
  await q.goto(base + "/#app/3");
  await q.waitForSelector('#groups [data-open="2"]');
  assert.equal(await q.getAttribute("body", "data-mode"), "simple");
  assert.equal(await q.locator("#groups button").count(), 2);
  await q.click('#modes [data-mode="pro"]');
  assert.equal(await q.locator("#groups button").count(), 2);
  assert.equal(await q.locator('#groups [data-open="3"]').count(), 0);
  await q.click('#modes [data-mode="simple"]');
  assert.equal(await q.locator("#frames iframe, [data-open='3']").count(), 0);
  await q.locator("#groups button").filter({ hasText: mod }).click();
  await q.frameLocator("#frames iframe").locator(".businessPage").waitFor();
  await q.goto(base + "/workspace");
  await q.waitForSelector('nav [data-nav="2"]');
  assert.equal(await q.locator("nav button").count(), 2);
  assert.equal(await api(q, "/api/components"), 403);
  assert.equal(await api(q, "/api/versions"), 403);
  assert.equal(await api(q, "/api/modules", data), 403);
  await q.locator("nav button").filter({ hasText: mod }).click();
  assert.equal(await q.innerText(".businessPage p"), data.description);
  await q.reload();
  await q.locator("nav button").filter({ hasText: mod }).waitFor();
  for (const path of ["/api/admin", "/api/models", "/beta/1", "/live/1"])
    assert.equal(await api(q, path), 403, path);
  for (const op of ["publish", "retry", "beta_pass", "beta_fail", "withdraw"])
    assert.equal(await api(q, "/api/tasks", { id: 1, op, rev: 1 }), 403);
  assert.equal(
    await api(q, "/api/admin", { op: "enable", id: 1, enabled: false }),
    403,
  );
  assert.equal(
    await api(p, "/api/admin", { op: "enable", id: 1, enabled: false }),
    400,
  );
  await tab("roles");
  await p
    .locator("tr")
    .filter({ hasText: role })
    .locator("[data-manage=open]")
    .click();
  await p.uncheck('.grant input[value="2"]');
  await p.click("[data-manage=permissions]");
  await q.waitForSelector(".businessPage");
  assert.equal(await api(q, "/api/tasks"), 403);
  await p
    .locator(".grant label")
    .filter({ hasText: mod })
    .locator("input")
    .uncheck();
  await p.check('.grant input[value="3"]');
  await p.check('.grant input[value="-2"]');
  await p.click("[data-manage=permissions]");
  await q.waitForSelector(".model");
  assert.equal(
    await q.locator("nav button").filter({ hasText: mod }).count(),
    0,
  );
  assert.equal(await api(q, "/api/models"), 200);
  assert.equal(await api(q, "/api/agents"), 403);
  assert.equal(await api(q, "/api/components"), 200);
  await q.click('nav [data-nav="-2"]');
  await q.waitForSelector(".componentTile");
  await q.click('nav [data-nav="3"]');
  assert.equal(await api(q, "/api/admin"), 403);
  assert.equal(await api(q, "/api/tasks"), 403);
  assert.equal(await q.locator(".tabs button").count(), 1);
  await tab("users");
  await row().locator("[data-manage=assign]").click();
  await p.selectOption("#group", { label: "协作成员" });
  await confirm();
  await q.waitForSelector('nav [data-nav="0"]');
  const restricted = Number(
    await p
      .locator("nav button")
      .filter({ hasText: mod })
      .getAttribute("data-nav"),
  );
  assert.equal(
    await q.locator('#chatModule option[value="' + restricted + '"]').count(),
    0,
  );
  assert.equal(
    await api(q, "/api/tasks", {
      op: "ask",
      id: 0,
      rev: 0,
      msg: "isolated-history-denied",
      module_id: restricted,
    }),
    403,
  );
  assert.equal(await api(q, "/api/models"), 403);
  await row().locator("[data-manage=reset]").click();
  await p.fill("#newPass", next);
  await confirm();
  await q.waitForURL("**/login");
  const auth = (password) =>
    api(q, "/api/session", {
      username: name,
      password,
      remember: false,
      setup: false,
    });
  assert.equal(await auth(pwd), 401);
  await login(q, name, next);
  await row().locator("[data-manage=enable]").click();
  await confirm();
  await q.waitForURL("**/login");
  assert.equal(await auth(next), 401);
  await row().locator("[data-manage=enable]").click();
  await confirm();
  await login(q, name, next);
  await tab("roles");
  await p
    .locator("tr")
    .filter({ hasText: role })
    .locator("[data-manage=remove]")
    .click();
  await confirm();
  assert.deepEqual(errors, []);
  console.log("Access smoke OK");
} finally {
  await b.close();
}
