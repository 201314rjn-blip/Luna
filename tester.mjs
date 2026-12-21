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
async function run(name, width, steps = [], isolation = false) {
  const context = await browser.newContext({
    viewport: { width, height: 800 },
    serviceWorkers: "block",
    acceptDownloads: false,
  });
  let fault = "";
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(2500);
    context.on("page", (p) => {
      fault = "意外打开窗口";
      p.close().catch(() => {});
    });
    page.on("pageerror", (e) => (fault = e.message.slice(0, 200)));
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
          body: html,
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
            await el.waitFor({ state: "visible" });
            break;
          case "hidden":
            await el.waitFor({ state: "hidden" });
            break;
          case "disabled":
            assert.ok(await el.isDisabled(), "未禁用");
            break;
          case "text":
            await el.filter({ hasText: s.value }).waitFor({ state: "visible" });
            assert.ok(
              (await el.innerText())
                .replace(/\s+/g, " ")
                .includes(s.value.replace(/\s+/g, " ")),
              "预期文本在页面上不可见",
            );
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
