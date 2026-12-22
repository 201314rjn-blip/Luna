import { chromium } from "playwright";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const { html, cases, csp } = JSON.parse(readFileSync(0, "utf8"));
const browser = await chromium.launch({
  channel: "msedge",
  chromiumSandbox: true,
});
const results = [];
const url = "https://luna.invalid/candidate";
// Assertions can describe a collection. Actions must still resolve to one control.
async function checkGroup(el, step) {
  const visible = el.filter({ visible: true });
  if (step.op === "hidden") return visible.first().waitFor({ state: "hidden" });
  if (step.op === "visible")
    return visible.first().waitFor({ state: "visible" });
  const normalize = (text) => text.replace(/\s+/g, " ").trim();
  const expected = normalize(step.value);
  assert.ok(expected, "文本断言不能为空");
  const deadline = Date.now() + 2500;
  let texts;
  do {
    texts = await visible.allInnerTexts();
    if (texts.some((text) => normalize(text).includes(expected))) return;
    await new Promise((resolve) => setTimeout(resolve, 80));
  } while (Date.now() < deadline);
  throw Error("未找到预期可见文本，匹配到 " + texts.length + " 个可见元素");
}
async function run(name, width, steps = [], isolation = false) {
  // Only named test scenarios may change the browser profile, never the baseline checks.
  const profile = steps.length ? name.split(/[：:]/, 1)[0].trim() : "";
  const mobile = /^(常见)?移动视口$/.test(profile);
  const context = await browser.newContext({
    viewport: {
      width: mobile ? 390 : width,
      height: profile === "极矮横幅视口" ? 360 : 800,
    },
    reducedMotion: profile === "减少动画偏好" ? "reduce" : "no-preference",
    javaScriptEnabled: !/^禁用\s*JavaScript$/i.test(profile),
    serviceWorkers: "block",
    acceptDownloads: false,
  });
  let fault = "";
  try {
    if (/^requestAnimationFrame\s*不可用$/.test(profile))
      await context.addInitScript(() => {
        window.requestAnimationFrame = undefined;
      });
    const page = await context.newPage();
    page.setDefaultTimeout(2500);
    context.on("page", (p) => {
      fault = "意外打开窗口";
      p.close().catch(() => {});
    });

    // Simulate an early initialization exception while the browser still supports JS.
    // Inject only a fixed error into a single executable inline script.
    const initFailure = profile === "脚本初始化失败";
    const source = initFailure
      ? html.replace(/<script\s*>/i, (tag) => tag + 'throw new Error("LUNA_INIT_FAILURE");\n')
      : html;
    if (initFailure) assert.notEqual(source, html, "未找到可注入故障的内联脚本");
    let injected = false;
    page.on("pageerror", (e) => {
      if (initFailure && !injected && e.message === "LUNA_INIT_FAILURE") injected = true;
      else fault = e.message.slice(0, 200);
    });
    let loaded = false;
    await context.route("**/*", (route) => {
      if (
        !loaded &&
        route.request().url() === url &&
        route.request().isNavigationRequest()
      ) {
        loaded = true;
        return route.fulfill({
          contentType: "text/html; charset=utf-8",
          headers: { "Content-Security-Policy": csp },
          body: source,
        });
      }
      fault = "尝试访问外部资源或导航";
      return route.abort();
    });
    await page.goto(url);
    if (isolation) {
      const blocked = await page.evaluate(() => {
        try {
          localStorage.getItem("luna");
          return false;
        } catch {
          return (
            location.href.startsWith("https://luna.invalid/") &&
            window.opener === null
          );
        }
      });
      assert.ok(blocked, "未隔离站点存储");
    } else if (!steps.length) {
      await page.locator("body").waitFor({ state: "visible" });
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 2,
        ),
        "页面出现横向溢出",
      );
    }
    for (const [i, s] of steps.entries()) {
      // Only fixed Playwright operations. Model-provided text is never evaluated as code.
      const el = page.locator("css=" + s.selector);
      try {
        switch (s.op) {
          case "click":
            await el.click();
            break;
          case "fill":
            await el.fill(s.value);
            break;
          case "select":
            await el.selectOption(s.value);
            break;
          case "press":
            assert.ok(
              ["Enter", "Escape", "Tab", "ArrowDown", "ArrowUp"].includes(
                s.value,
              ),
            );
            await el.press(s.value);
            break;
          case "visible":
          case "hidden":
          case "text":
            await checkGroup(el, s);
            break;
          case "disabled":
            assert.ok(await el.isDisabled(), "未禁用");
            break;
          case "value":
            assert.equal(await el.inputValue(), s.value);
            break;
          default:
            throw Error("不支持的操作");
        }
      } catch (e) {
        throw Error(
          "第 " +
            (i + 1) +
            " 步 " +
            s.op +
            " " +
            s.selector +
            " 预期 " +
            (s.value ?? "") +
            " · " +
            e.message.split("\n")[0],
        );
      }
    }
    await page.waitForTimeout(100);
    if (fault) throw Error(fault);
    if (initFailure) assert.ok(injected, "初始化故障未触发");
    assert.equal(page.url(), url);
    results.push({ name, ok: true });
  } catch (e) {
    results.push({ name, ok: false, error: String(e.message).slice(0, 320) });
  } finally {
    await context.close();
  }
}
try {
  await run("桌面布局与脚本 · 1280px", 1280);
  await run("窄屏布局与脚本 · 390px", 390);
  await run("独立会话与存储隔离", 1024, [], true);
  for (const c of cases) await run(c.name, 1280, c.steps);
  process.stdout.write(JSON.stringify(results));
} finally {
  await browser.close();
}
