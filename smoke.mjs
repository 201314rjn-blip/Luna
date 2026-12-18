import { chromium } from "playwright";
import assert from "node:assert/strict";
const origin = process.env.LUNA_ISOLATED
  ? "http://127.0.0.1:3781"
  : "http://127.0.0.1:3780";
const browser = await chromium.launch({ channel: "msedge" });
try {
  const page = await browser.newPage({
    viewport: { width: 1366, height: 768 },
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(origin);
  await page.waitForSelector("#submit:enabled");
  await page.evaluate(async () => {
    const background = new Image();
    background.src = "/moonlight.jpg";
    await background.decode();
  });
  assert.equal(page.url(), origin + "/login");
  for (const path of [
    "/api/admin",
    "/api/tasks",
    "/api/models",
    "/api/models/test",
    "/beta/1",
    "/live/1",
  ]) {
    const response = await fetch(origin + path, {
      redirect: "manual",
      ...(path.endsWith("/test")
        ? { method: "POST", headers: { origin } }
        : {}),
    });
    assert.equal(response.status, path.startsWith("/api/") ? 401 : 303);
  }
  await page.setViewportSize({ width: 717, height: 709 });
  const art = await page.locator("aside").boundingBox();
  const form = await page.locator("form").boundingBox();
  assert.ok(
    art.x > 0 && art.x + art.width <= form.x && form.y + form.height <= 709,
  );
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok((await page.locator("main").boundingBox()).x > 0);
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth),
    390,
  );
  await page.click(".eye");
  assert.equal(await page.getAttribute("#password", "type"), "text");
  await page.click(".eye");
  if (!process.env.LUNA_SMOKE_PASSWORD) {
    console.log(
      "Login page and access guards OK. Set LUNA_SMOKE_USER and LUNA_SMOKE_PASSWORD to test the workspace.",
    );
  } else {
    await page.setViewportSize({ width: 1366, height: 768 });
    assert.equal(await page.isVisible("#repeat"), false);
    await page.fill("#user", process.env.LUNA_SMOKE_USER);
    await page.fill("#password", process.env.LUNA_SMOKE_PASSWORD);
    await page.check("#remember");
    await page.click("#submit");
    await page.waitForSelector("#profile");
    await page.goto(new URL("/workspace", page.url()).href);
    await page.waitForSelector('#health:text("本机服务正常")');
    await page.setViewportSize({ width: 717, height: 709 });
    for (const i of [0, 1, 2, 3, 4, 5, 6, -2]) {
      await page.click('nav button[data-nav="' + i + '"]');
      assert.ok(await page.isVisible("nav .active .navName"));
      assert.ok(
        await page.evaluate(
          () =>
            document.querySelector("aside").getBoundingClientRect().right <=
              document.querySelector("main").getBoundingClientRect().left &&
            document.documentElement.scrollWidth === 717,
        ),
      );
      assert.equal(
        await page.innerText("#page"),
        await page.innerText("nav .active .navName"),
      );
    }
    await page.click("#menu");
    assert.ok(await page.isVisible("nav .active svg"));
    assert.ok(!(await page.isVisible("nav .active .navName")));
    await page.click("#menu");
    await page.click('nav [data-nav="3"]');
    await page.waitForSelector(".model");
    assert.equal(await page.locator(".model").count(), 6);
    assert.equal(await page.locator(".model input[type=password]").count(), 6);
    assert.equal(await page.locator(".model .test").count(), 6);
    assert.match(await page.innerText('.model[data-index="5"]'), /副总指挥/);
    const deputy = page.locator('.model[data-index="5"]');
    assert.equal(await deputy.locator("select").inputValue(), "codex-local");
    assert.ok(await deputy.locator("input").isHidden());
    assert.ok(await deputy.locator(".codexInfo").isVisible());
    assert.equal(await page.locator('option[value="codex-local"]').count(), 1);
    await deputy.locator("select").selectOption("deepseek-flash");
    assert.ok(await deputy.locator("input").isVisible());
    await deputy.locator("select").selectOption("codex-local");
    for (const input of await page.locator(".model input").all())
      assert.equal(await input.inputValue(), "");
    await page.locator(".model input").first().fill("test-only");
    assert.equal(
      await page.locator(".model .result").first().innerText(),
      "更改尚未保存",
    );
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.isVisible("nav .active svg"));
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      390,
    );
    await page.setViewportSize({ width: 1366, height: 768 });
    assert.equal(await page.locator("#new").count(), 0);
    await page.click('nav [data-nav="0"]');
    await page.click("#threads .fresh");
    assert.equal(await page.locator(".step").count(), 0);
    assert.ok(await page.isDisabled(".send"));
    assert.equal(await page.locator(".starters").count(), 0);
    await page.fill(".composer textarea", "测试输入");
    assert.ok(await page.isEnabled(".send"));
    await page.fill(".composer textarea", "");
    await page.click(".add");
    await page.click('[data-insert="问题反馈"]');
    assert.match(await page.inputValue(".composer textarea"), /复现步骤/);
    await page.click('[data-insert="需求模板"]');
    assert.match(await page.inputValue(".composer textarea"), /主要功能/);
    assert.ok(await page.isEnabled(".send"));
    await page.fill("textarea", "保留草稿");
    await page.press("textarea", "Shift+Enter");
    assert.equal(await page.inputValue("textarea"), "保留草稿\n");
    await page.click(".crew");
    assert.ok(await page.isVisible("dialog"));
    const portraits = await page
      .locator("dialog .agent .avatar")
      .evaluateAll(async (nodes) => {
        const sheet = new Image();
        sheet.src = "/team.jpg";
        await sheet.decode();
        sheet.src = "/butler.svg";
        await sheet.decode();
        sheet.src = "/reviewer.svg";
        await sheet.decode();
        return nodes.map((node) => getComputedStyle(node).background);
      });
    assert.equal(new Set(portraits).size, 6);
    await page.click('dialog [data-role="4"]');
    assert.match(await page.locator("dialog").innerText(), /Luna 管家/);
    await page.click(".close");
    for (const width of [390, 1100, 1280, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      await page.evaluate(() =>
        Promise.allSettled(
          document
            .getAnimations()
            .filter((animation) => animation instanceof CSSTransition)
            .map((animation) => animation.finished),
        ),
      );
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth),
        width,
      );
    }
    const res = await fetch(origin + "/api/tasks", {
      method: "POST",
      headers: {
        origin: "http://example.com",
        "Content-Type": "application/json",
      },
      body: "{}",
    });
    assert.equal(res.status, 403);
    assert.deepEqual(errors, []);
    const session = (await page.context().cookies()).find(
      (x) => x.name === "luna_session",
    );
    assert.ok(
      session.httpOnly && session.expires > Date.now() / 1000 + 6 * 86400,
    );
    await page.click("#logout");
    await page.waitForURL("**/login");
    assert.equal(
      (
        await fetch(origin + "/api/tasks", {
          headers: { cookie: session.name + "=" + session.value },
        })
      ).status,
      401,
    );
    console.log("Edge smoke OK");
  }
} finally {
  await browser.close();
}
