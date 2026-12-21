import { chromium } from "playwright";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
const base = "http://127.0.0.1:3781",
  browser = await chromium.launch({ channel: "msedge" });
const a = await browser.newPage(),
  b = await browser.newPage(),
  errors = [];
const suffix = randomUUID().slice(0, 7),
  user = "private-" + suffix,
  password = randomUUID();
for (const p of [a, b]) {
  p.setDefaultTimeout(15000);
  p.on("pageerror", (e) => errors.push(e.message));
}
async function login(p, username, password) {
  await p.goto(base + "/login");
  await p.waitForSelector("#submit:enabled");
  await p.fill("#user", username);
  await p.fill("#password", password);
  if (await p.isVisible("#confirm")) await p.fill("#confirm", password);
  await p.click("#submit");
  await p.waitForSelector("#profile");
  await p.goto(new URL("/workspace", p.url()).href);
  await p.waitForSelector(".composer");
}
const post = (p, path, data) =>
  p.evaluate(
    async ({ path, data }) => {
      const r = await fetch("/api/" + path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      return r.status;
    },
    { path, data },
  );
const list = (p) =>
  p.evaluate(async () => await (await fetch("/api/tasks")).json());
const send = async (p, msg, mode = "manual") => {
  if (mode === "auto") await p.check("#autoDevelop");
  const response = p.waitForResponse(
    (r) => r.url().endsWith("/api/tasks") && r.request().method() === "POST",
  );
  await p.fill(".composer textarea", msg);
  await p.press(".composer textarea", "Enter");
  const res = await response;
  assert.equal(res.status(), 200);
  const id = await res.json();
  if (mode !== "auto") {
    const card = p.locator('[data-proposal="' + id + '"]');
    await card.waitFor();
    const pending = (await list(p)).find((t) => t.id === id);
    assert.equal(pending.status, "confirming");
    assert.equal(pending.git.branch, "");
    assert.equal(pending.steps.length, 3);
    assert.equal(
      await post(p, "tasks", { op: "retry", id, rev: pending.rev }),
      400,
    );
    if (mode === "edit") {
      assert.equal(await card.locator(".sealed").count(), 7);
      await card.getByText("可验收性", { exact: false }).first().click();
      assert.match(
        await card.locator(".sealed").last().innerText(),
        /副总指挥/,
      );
      await card.locator(":scope > details > summary").click();
      await card.locator(".message").first().waitFor();
      await card.locator("#reviseProposal").click();
      await p.fill("#proposalChange", "请补充验收条件");
      await p.click("#submitChange");
      await card.locator(".proposalTop span:text-is('V2')").waitFor();
      assert.equal(
        await post(p, "tasks", { op: "confirm", id, rev: pending.rev }),
        400,
      );
    }
    await card.locator('[data-action="confirm"]').click();
  }
  await p.waitForSelector('a[href="/beta/' + id + '"]');
  return id;
};
try {
  await login(a, "test-admin", "IsolatedTest!123");
  const mod = "module-" + suffix;
  assert.equal(
    await post(a, "modules", {
      kind: "business",
      name: mod,
      description: "客户跟进记录",
      roles: [],
    }),
    204,
  );
  assert.equal(
    await post(a, "admin", { op: "create", role: 1, username: user, password }),
    204,
  );
  await login(b, user, password);
  assert.deepEqual(await list(b), []);
  const choices = await b
    .locator("#chatModule option")
    .evaluateAll((options) => options.map((o) => o.value));
  assert.ok(choices.filter(Boolean).every((i) => Number(i) >= 7));
  for (const module_id of [-3, -2, 0, 1, 2, 3, 4, 5, 6]) {
    assert.equal(
      await post(b, "tasks", {
        id: 0,
        op: "ask",
        msg: "isolated-history-invalid",
        rev: 0,
        module_id,
      }),
      400,
    );
  }
  assert.deepEqual(await list(b), []);
  const [selected] = await b.selectOption("#chatModule", { label: mod });
  const x = await send(b, "isolated-history-" + suffix);
  assert.equal(await b.locator(".discussion").getAttribute("open"), null);
  await b.click(".discussion summary");
  await b.locator(".discussion .message").first().waitFor();
  const speakers = [
    "总指挥",
    "总指挥",
    "副指挥",
    "总指挥",
    "副总指挥",
    "副指挥",
    "副总指挥",
    "副指挥",
    "总指挥",
    "指挥官",
    "总指挥",
    "技术官",
    "测试官",
    "总指挥",
  ].map((name) => "Luna " + name);
  assert.deepEqual(
    await b.locator(".message .speaker").allTextContents(),
    speakers,
  );
  assert.match(
    await b
      .locator('.message[aria-label="Luna 副指挥"] .bubble')
      .first()
      .innerText(),
    /测试需求/,
  );
  assert.equal(
    await b.innerText('.message[aria-label="Luna 指挥官"] ol li[value="1"]'),
    "完成测试",
  );
  assert.equal(await b.locator(".message.handoff").count(), 4);
  assert.match(
    await b.locator(".message.handoff").nth(2).innerText(),
    /最终方案.*页面加载后显示 isolated/s,
  );
  assert.match((await list(b))[0].summary, /页面加载后显示 isolated/);
  assert.equal(await b.locator(".reply code").count(), 2);
  assert.equal(await b.inputValue("#chatModule"), selected);
  assert.equal(await b.innerText(".linkedModule"), mod);
  const edit = async (op) => {
    await b.click(".threadMore");
    await b.click('[data-edit="' + op + '"]');
  };
  await edit("rename");
  await b.fill("#threadTitle", "  ");
  await b.click("#applyThread");
  await b.waitForSelector("dialog .error:not(:empty)");
  const renamed = "客户计划 " + suffix;
  await b.fill("#threadTitle", renamed);
  await b.press("#threadTitle", "Enter");
  await b.locator(".thread").filter({ hasText: renamed }).waitFor();
  await edit("pin");
  await b.waitForSelector('.dateGroup:text("置顶")');
  const y = await send(b, "补充功能");
  assert.deepEqual(await b.locator(".message .speaker").allTextContents(), [
    ...speakers,
    ...speakers,
  ]);
  const versions = await list(b);
  assert.equal(versions.length, 2);
  assert.ok(versions.every((t) => t.module_id === Number(selected)));
  assert.ok(
    versions.every(
      (t) => t.title === renamed && t.pinned && t.conversation === x,
    ),
  );
  assert.equal(await b.locator(".thread").count(), 1);
  const git = versions[0].git;
  assert.equal(git.branch, "feature/task-" + y);
  assert.ok(
    versions.every((t) =>
      t.logs.some((l) =>
        l.text.includes("独立工作区 task-" + t.id + " · " + t.git.branch),
      ),
    ),
  );
  assert.match(git.commit, /^[a-f0-9]{40,64}$/);
  assert.equal(git.base, versions[1].git.base);
  assert.equal(
    await post(b, "tasks", { op: "publish", id: y, rev: versions[0].rev }),
    400,
  );
  await b.click('nav [data-nav="6"]');
  const control = (action) =>
    b.locator('[data-id="' + y + '"][data-action="' + action + '"]');
  assert.equal(
    await post(b, "tasks", { op: "beta_pass", id: y, rev: versions[0].rev }),
    400,
  );
  await control("beta_pin").click();
  await b.click('[data-review="beta_fail"]');
  await b.waitForSelector(".review.fail");
  const rejected = (await list(b))[0];
  assert.equal(rejected.git.commit, git.commit);
  assert.equal(
    await post(b, "tasks", { op: "publish", id: y, rev: rejected.rev }),
    400,
  );
  await b.click('nav [data-nav="4"]');
  assert.ok(await control("publish").isDisabled());
  await b.click('nav [data-nav="6"]');
  await control("beta_pin").click();
  await b.click('[data-review="beta_pass"]');
  await b.waitForSelector(".review.pass");
  assert.equal((await list(b))[0].git.approved, git.commit);
  await b.click('nav [data-nav="4"]');
  assert.ok(await control("publish").isEnabled());
  assert.equal(await control("publish").innerText(), "发布正式版");
  assert.equal(await control("gate").count(), 0);
  assert.equal((await list(b))[0].gate, null);
  const official = base + "/business/" + selected;
  assert.equal((await b.request.get(official)).status(), 404);
  // A second publisher can independently release another feature.
  await a.reload();
  await a.selectOption("#chatModule", { label: mod });
  const other = await send(a, "isolated-history-race-" + suffix, "edit");
  const decide = async (op) => {
    const task = (await list(a)).find((t) => t.id === other);
    return post(a, "tasks", { op, id: other, rev: task.rev });
  };
  await a.click('nav [data-nav="6"]');
  await a.click('[data-action="beta_pin"][data-id="' + other + '"]');
  await a.click('[data-review="beta_pass"]');
  await a.waitForSelector(".review.pass");
  const operations = [];
  b.on("request", (r) => {
    if (r.method() === "POST" && r.url() === base + "/api/tasks")
      operations.push(r.postDataJSON().op);
  });
  await control("publish").click();
  await b.waitForSelector(".review.merged");
  const published = (await list(b))[0];
  assert.ok(published.git.merged);
  assert.deepEqual(operations, ["publish"]);
  assert.equal(published.gate.commit, git.commit);
  assert.equal(published.gate.module_id, Number(selected));
  assert.ok(published.logs.some((l) => l.text.includes("发布门控通过")));
  assert.equal(await decide("publish"), 200);
  const feature = (task) => official + "?feature=" + task;
  assert.equal((await a.request.get(feature(y))).status(), 200);
  assert.equal((await a.request.get(feature(other))).status(), 200);
  assert.match(await (await a.request.get(official)).text(), /isolated/);
  await b.click('nav [data-nav="' + selected + '"]');
  await b.frameLocator(".businessPage iframe").getByText("isolated").waitFor();
  assert.equal(
    await b.locator("main [data-feature],main .officialBar").count(),
    0,
  );
  await b.click('.featureMenu [data-feature="' + other + '"]');
  assert.ok(
    (await b.getAttribute(".businessPage iframe", "src")).endsWith(
      "?feature=" + other,
    ),
  );
  await b.click('.featureMenu [data-feature="' + y + '"]');
  assert.ok(
    (await b.getAttribute(".businessPage iframe", "src")).endsWith(
      "?feature=" + y,
    ),
  );
  const opened = await b.locator(".businessPage iframe").elementHandle();
  await b.click('nav [data-nav="' + selected + '"]');
  assert.equal(await b.locator(".featureMenu").count(), 0);
  await b.click('nav [data-nav="' + selected + '"]');
  assert.equal(await decide("withdraw"), 200);
  await b.waitForSelector('.featureMenu [data-feature="' + other + '"]', {
    state: "detached",
  });
  assert.equal(await decide("publish"), 200);
  await b.waitForSelector('.featureMenu [data-feature="' + other + '"]');
  assert.ok(await opened.evaluate((node) => node.isConnected));
  await b.click('nav [data-nav="4"]');
  await control("withdraw").click();
  await control("publish").waitFor();
  assert.equal((await a.request.get(feature(y))).status(), 404);
  assert.equal((await a.request.get(feature(other))).status(), 200);
  assert.equal(await decide("withdraw"), 200);
  assert.ok(await control("publish").isEnabled());
  assert.equal((await list(b))[0].gate, null);
  await control("publish").click();
  await control("withdraw").waitFor();
  assert.equal((await a.request.get(official)).status(), 200);
  assert.equal((await b.request.get(base + "/live/" + y)).status(), 200);
  assert.equal((await a.request.get(base + "/live/" + y)).status(), 404);
  assert.equal((await a.request.get(base + "/beta/" + x)).status(), 404);
  assert.equal(
    (await list(a)).some((t) => t.conversation === x),
    false,
  );
  for (const op of ["pin", "unpin", "delete", "rename"])
    assert.equal(
      await post(a, "conversations", {
        op,
        id: x,
        revision: versions[0].editRev,
        ...(op === "rename" ? { title: "cross" } : {}),
      }),
      404,
    );
  for (const op of [
    "ask",
    "retry",
    "beta_pass",
    "beta_fail",
    "publish",
    "withdraw",
  ])
    assert.equal(
      await post(a, "tasks", { op, id: y, msg: "cross", rev: 1 }),
      404,
    );
  await b.reload();
  await b.waitForSelector(".thread");
  assert.equal(await b.innerText(".dateGroup"), "置顶");
  await b.click(".thread");
  assert.equal(await b.inputValue("#chatModule"), selected);
  await b.selectOption("#chatModule", "");
  await send(b, "取消关联", "auto");
  assert.equal((await list(b))[0].git.base, published.git.merged);
  assert.equal((await list(b))[0].module_id, null);
  const unlinked = (await list(b))[0];
  await b.click('nav [data-nav="6"]');
  await b.click('[data-action="beta_pin"][data-id="' + unlinked.id + '"]');
  await b.click('[data-review="beta_pass"]');
  await b.waitForSelector("#release-" + unlinked.id + " .review.pass");
  assert.equal(
    await post(b, "tasks", {
      op: "publish",
      id: unlinked.id,
      rev: (await list(b))[0].rev,
    }),
    400,
  );
  await b.click('nav [data-nav="4"]');
  await b.waitForSelector("#target-" + unlinked.id);
  const releaseUnlinked = b.locator(
    '[data-id="' + unlinked.id + '"][data-action="publish"]',
  );
  assert.ok(await releaseUnlinked.isDisabled());
  await b.selectOption("#target-" + unlinked.id, selected);
  assert.ok(await releaseUnlinked.isEnabled());
  assert.equal(await b.locator(".releaseFields input").count(), 0);
  assert.equal(
    await b
      .locator(".releaseRow")
      .filter({ has: b.locator("#target-" + unlinked.id) })
      .locator(".menuPreview strong")
      .innerText(),
    "测试功能 " + unlinked.id,
  );
  await releaseUnlinked.click();
  await b.click('.releaseActions [data-feature="' + unlinked.id + '"]');
  assert.equal(
    await b.innerText('.featureMenu [aria-current="page"]'),
    "测试功能 " + unlinked.id,
  );
  assert.equal((await a.request.get(feature(y))).status(), 200);
  assert.equal((await a.request.get(feature(unlinked.id))).status(), 200);
  await b.click('nav [data-nav="0"]');
  await edit("unpin");
  await b.waitForSelector('.dateGroup:text("今天")');
  await edit("delete");
  await b.click("#cancel");
  assert.equal((await list(b)).length, 3);
  await edit("delete");
  await b.click("#applyThread");
  await b.waitForSelector(".noThreads");
  assert.deepEqual(await list(b), []);
  assert.equal((await a.request.get(official)).status(), 404);
  assert.equal((await b.request.get(base + "/live/" + y)).status(), 404);
  assert.equal((await b.request.get(base + "/beta/" + x)).status(), 404);
  // Upgrade a live feature, keep the public URL and hot switch it back.
  assert.equal(await decide("publish"), 200);
  const currentBuild = async () => {
    const page = await b.request.get(feature(other));
    assert.equal(page.status(), 200);
    return Number(page.headers()["x-luna-build"]);
  };
  assert.equal(await currentBuild(), other);
  await b.click('nav [data-nav="' + selected + '"]');
  const activeLabel = b.locator(".featureMenu [aria-current]");
  await b.waitForSelector('.featureMenu [data-feature="' + other + '"]');
  await a.click('nav [data-nav="-3"]');
  await a.click('[data-check-build="' + other + '"]');
  await a.waitForSelector(
    '[data-check-build="' + other + '"]:text("校验通过")',
  );
  assert.equal(
    (await b.request.get(base + "/api/versions/" + other + "/verify")).status(),
    404,
  );
  await a.click('[data-upgrade="' + other + '"]');
  await a.waitForSelector(".upgradeHint");
  const next = await send(a, "改进当前功能");
  const latest = async () => (await list(a)).find((t) => t.id === next);
  const build = await latest();
  assert.equal(build.feature, other);
  assert.equal(build.live_pin, other);
  assert.match(build.build.sha256, /^[0-9a-f]{64}$/);
  assert.equal(
    (await a.request.get(base + "/beta/" + next + "?runtime=true")).status(),
    400,
  );
  assert.equal(
    await post(a, "tasks", { op: "beta_pin", id: next, rev: build.rev }),
    200,
  );
  assert.equal(
    await post(a, "tasks", {
      op: "beta_verified",
      id: next,
      rev: build.rev + 1,
      ticket: "stale",
    }),
    400,
  );
  assert.equal(
    await post(a, "tasks", { op: "beta_pass", id: next, rev: build.rev + 1 }),
    400,
  );
  await a.reload();
  await a.click('nav [data-nav="6"]');
  await a.click("#release-" + next + ' [data-action="beta_pin"]');
  await a.waitForSelector('#runtimeStatus:text("校验通过")');
  const beta = await a.request.get(base + "/beta/" + next + "?runtime=true");
  assert.equal(beta.headers()["x-luna-sha256"], build.build.sha256);
  assert.equal(await currentBuild(), other);
  await a.click('[data-review="beta_pass"]');
  await a.waitForSelector("#release-" + next + " .review.pass");
  assert.equal(
    await post(a, "tasks", {
      op: "publish",
      id: next,
      rev: (await latest()).rev,
      expected_live: next,
    }),
    400,
  );
  await a.click('nav [data-nav="4"]');
  await a.click("#release-" + next + ' [data-action="publish"]');
  await a.waitForSelector("#release-" + next + " .livePin");
  assert.equal(await currentBuild(), next);
  const live = await b.request.get(feature(other));
  assert.deepEqual(await live.body(), await beta.body());
  await b.waitForSelector(
    '.businessPage iframe[title="测试功能 ' + next + '正式版"]',
  );
  assert.equal(await activeLabel.innerText(), "测试功能 " + next);
  assert.equal(await b.locator(".featureMenu button").count(), 1);
  await a.click("#release-" + other + ' [data-action="rollback"]');
  await a.waitForSelector("#release-" + other + " .livePin");
  assert.equal(await currentBuild(), other);
  await b.waitForSelector(
    '.businessPage iframe[title="测试功能 ' + other + '正式版"]',
  );
  const builds = await (await a.request.get(base + "/api/versions")).json();
  assert.ok(
    builds.some((v) => v.id === next && v.live === other && v.beta === next),
  );
  assert.equal(
    (await (await b.request.get(base + "/api/versions")).json()).length,
    0,
  );
  await b.click('nav [data-nav="0"]');
  await b.click("#threads .fresh");
  await b.selectOption("#chatModule", { label: mod });
  const talk = async (msg, reply) => {
    await b.fill(".composer textarea", msg);
    await b.press(".composer textarea", "Enter");
    await b
      .locator(".messages")
      .getByText(reply, { exact: true })
      .last()
      .waitFor();
  };
  await talk("isolated-history-chat", "你好，很高兴见到你。");
  const [chat] = await list(b);
  assert.equal(chat.is_task, false);
  assert.equal(chat.chat.length, 2);
  assert.equal(chat.chat[1].agent, 4);
  assert.equal(await b.locator(".messages .speaker").innerText(), "Luna 管家");
  await talk("天气如何", "你想查哪个城市的天气？");
  if (process.env.LUNA_ONLINE_TEST === "1") {
    await talk("上海天气", "已获取上海天气预报。");
    assert.match(
      await b.locator(".lookupSources a").getAttribute("href"),
      /^https:\/\/api\.open-meteo\.com\/v1\/forecast\?/,
    );
    await talk("全网搜索 Rust 官方文档", "已查询公开网页 [1]。");
    const links = b.locator(".lookupSources").last().locator("a");
    assert.ok((await links.count()) >= 1);
    assert.match(await links.first().innerText(), /\[1\]/);
    assert.equal(
      await links.first().getAttribute("rel"),
      "noopener noreferrer",
    );
    assert.equal((await list(b))[0].is_task, false);
  }
  assert.deepEqual(chat.logs, []);
  assert.deepEqual(chat.steps, []);
  assert.equal(
    await b.locator("#toggleProgress, .progressBrief, .step").count(),
    0,
  );
  for (const platform of [5, 1, 2]) {
    await b.click('nav [data-nav="' + platform + '"]');
    assert.equal(
      await b.locator('main [data-task="' + chat.id + '"]').count(),
      0,
    );
  }
  await b.click('nav [data-nav="0"]');
  await b.click('.thread[data-task="' + chat.id + '"]');
  await talk("要做业务页面", "页面需要展示什么？");
  await b.waitForSelector("#toggleProgress");
  await b.click('nav [data-nav="5"]');
  await b.click('main [data-task="' + chat.id + '"]');
  assert.equal(await send(b, "展示库存数量"), chat.id);
  await talk("谢谢", "不客气！");
  await b.waitForFunction(
    () =>
      document.querySelectorAll(".messages .message").length > 2 &&
      !document.querySelector("#toggleProgress") &&
      !document.querySelector(".liveAgent"),
  );
  const records = await list(b);
  assert.deepEqual(
    records.filter((t) => t.is_task).map((t) => t.id),
    [chat.id],
  );
  assert.ok(records.some((t) => t.status === "chat"));
  assert.deepEqual(errors, []);
  console.log("Private history smoke OK");
} finally {
  await browser.close();
}
