import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch({ channel: "msedge" });
const p = await browser.newPage(),
  errors = [];
p.setDefaultTimeout(7000);
p.on("pageerror", (e) => errors.push(e.message));
const task = {
  id: 101,
  rev: 1,
  at: 0,
  title: "客户管理",
  steps: ["沟通需求与分派职责", "整理并提交需求", "拆分开发任务"],
  status: "waiting",
  logs: [{ time: Date.now() }],
  chat: [
    { user: true, text: "创建**客户资料**页面", time: Date.now() },
    {
      user: false,
      text: "## 主要功能\n- **搜索**客户\n- 输入 `<测试>`\n\n验收条件\n1. 显示匹配结果\n2. 清空筛选\n```html\n<img src=x>\n```",
      time: Date.now(),
    },
  ],
};
function update(at, status = "running", error = "") {
  Object.assign(task, { at, status, error, rev: task.rev + 1 });
}
try {
  await p.route("**/api/tasks", (route) => {
    if (route.request().method() === "POST") {
      const { op, id } = route.request().postDataJSON();
      if (op !== "retry" || id !== task.id) return route.abort();
      update(task.at);
      return route.fulfill({ json: id });
    }
    return route.fulfill({ json: [task] });
  });
  await p.goto("http://127.0.0.1:3781/login");
  await p.waitForSelector("#submit:enabled");
  await p.fill("#user", "test-admin");
  await p.fill("#password", "IsolatedTest!123");
  if (await p.isVisible("#confirm"))
    await p.fill("#confirm", "IsolatedTest!123");
  await p.click("#submit");
  await p.waitForSelector("#profile");
  await p.goto(new URL("/workspace", p.url()).href);
  await p.click(".lastPlans button");
  await p.waitForSelector(".step.waiting");
  assert.equal(await p.innerText(".mine .bubble"), "创建**客户资料**页面");
  assert.equal(await p.innerText(".reply ul strong"), "搜索");
  assert.equal(await p.locator(".reply h4").count(), 2);
  assert.equal(await p.locator(".reply ol li").count(), 2);
  assert.equal(await p.locator(".reply img").count(), 0);
  assert.equal(await p.innerText(".reply pre code"), "<img src=x>");
  assert.equal(await p.locator(".liveAgent").count(), 0);
  assert.equal(await p.locator(".step").count(), 3);
  assert.deepEqual(
    (await p.locator(".step .owner").allTextContents()).map((s) => s.trim()),
    ["Luna 总指挥", "Luna 副指挥", "Luna 指挥官"],
  );
  update(1);
  await p.waitForSelector('.liveAgent[aria-label="Luna 副指挥"]');
  task.review = { turns: 0 };
  update(1);
  await p.waitForSelector('.liveAgent[aria-label="Luna 副总指挥"]');
  assert.match(await p.innerText(".step.current .owner"), /副总指挥/);
  task.review.turns++;
  update(1);
  await p.waitForSelector('.liveAgent[aria-label="Luna 副指挥"]');
  delete task.review;
  update(2);
  await p.waitForSelector('[data-step="2"].current');
  assert.equal(await p.innerText(".liveAgent .speaker"), "Luna 指挥官");
  assert.ok(await p.isVisible(".notPlanned"));
  task.steps.push("客户列表", "跟进记录", "筛选", "验证");
  update(3);
  await p.waitForSelector('[data-step="3"].current');
  const percent = () => p.getAttribute(".meter", "aria-valuenow");
  assert.equal(await percent(), "20");
  update(4);
  await p.waitForSelector('[data-step="4"][aria-current=step]');
  assert.equal(await p.innerText(".liveAgent .speaker"), "Luna 技术官");
  assert.match(await p.innerText(".liveAgent .bubble"), /跟进记录/);
  assert.match(await p.textContent(".deliveryStatus"), /执行第 2 步，共 4 步/);
  assert.equal(await p.textContent(".stageNow"), "跟进记录");
  assert.equal((await p.textContent(".current .owner")).trim(), "Luna 技术官");
  assert.equal(await percent(), "28");
  assert.equal(await p.locator(".step:visible").count(), 4);
  await p.click(".handoffs summary");
  assert.equal(await p.locator(".step:visible").count(), 7);
  await p.click("#toggleProgress");
  await p.click("[data-show-plan]");
  await p.setViewportSize({ width: 390, height: 844 });
  await p.waitForSelector(".messages .progress");
  update(4, "failed", "测试中断");
  await p.waitForSelector(".current.failed");
  assert.match(await p.innerText(".liveAgent .bubble"), /未完成/);
  assert.equal(await percent(), "28");
  await p.click('[data-action="retry"]');
  await p.waitForSelector(".current.running");
  task.build = { sha256: "test-digest" };
  task.git = { commit: "abc", branch: "feature/task-101" };
  update(7, "done");
  await p.waitForSelector(".stageBox.state-pending");
  assert.equal(await percent(), "70");
  assert.match(await p.innerText("#plan"), /等待人工验收/);
  assert.equal(await p.locator("#showReport").count(), 0);
  assert.equal(await p.locator(".deliveryStages li").count(), 6);
  task.git.approved = "abc";
  task.verified = task.qa_digest = task.build.sha256;
  task.beta_pin = task.id;
  update(7, "done");
  await p.waitForSelector('#plan [data-nav="4"]');
  assert.equal(await percent(), "85");
  task.live_pin = task.id;
  task.git.merged = "merged";
  update(7, "done");
  await p.waitForSelector(".stageBox.state-done");
  assert.equal(await p.locator(".liveAgent").count(), 0);
  assert.equal(await percent(), "100");
  assert.equal(await p.locator(".step.current").count(), 0);
  assert.equal(await p.locator(".step.past").count(), 7);
  task.live_pin = null;
  task.published = false;
  update(7, "done");
  await p.waitForSelector(".deliveryStages .unknown:last-child");
  assert.match(await p.innerText("#plan"), /已撤回/);
  assert.equal(await percent(), "85");
  assert.deepEqual(errors, []);
  console.log("progress smoke passed");
} finally {
  await browser.close();
}
