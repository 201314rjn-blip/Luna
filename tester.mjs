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
// The fixture is restricted to a unique JSON string array. Never evaluate
// model-provided expressions or change the artifact stored by the server.
function prepareDraw(steps) {
  const checks = steps.filter((s) => ["draw", "drawsingle", "drawempty"].includes(s.op));
  if (!checks.length) return null;
  const { selector, op, value } = checks[0];
  assert.ok(/^[a-zA-Z_]\w*$/.test(value), "数据源必须是数组变量名");
  assert.ok(checks.every((s) => s.selector === selector && s.value === value && s.op === op),
    "单个用例只能验证一个随机数据源");
  assert.ok(steps.some((s) => s.op === "click"), "缺少抽取操作");
  const declarations = [...html.matchAll(/\b(?:var|let|const)\s+([a-zA-Z_]\w*)\s*=\s*(\[(?:[^"[\]\\]|"(?:[^"\\]|\\.)*")*\])\s*;/g)]
    .filter((m) => m[1] === value);
  assert.equal(declarations.length, 1, "未找到唯一的内置字符串数组");
  const match = declarations[0];
  const values = JSON.parse(match[2]);
  assert.ok(values.every((v) => typeof v === "string" && v.trim()), "存在空白或无效选项");
  const pool = new Set(values.map((v) => v.trim()));
  assert.ok(pool.size >= 2, "正式页面应内置多条不同文案");
  const start = match.index + match[0].indexOf("[");
  const end = start + match[2].length;
  const size = op === "drawsingle" ? 1 : 0;
  const source = op === "draw" ? html : html.slice(0, end) + ".slice(0," + size + ")" + html.slice(end);
  return { source, selector, op, pool, first: values[0].trim() };
}

async function readOutput(el) {
  await el.waitFor({ state: "visible" });
  const text = (await el.innerText()).trim();
  assert.ok(text.length > 0, "输出内容为空");
  return text;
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
    javaScriptEnabled: !/^(禁用\s*JavaScript$|脚本无法执行)/i.test(profile),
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
    const draw = prepareDraw(steps);
    const candidate = draw?.source ?? html;
    const source = initFailure
      ? candidate.replace(/<script\s*>/i, (tag) => tag + 'throw new Error("LUNA_INIT_FAILURE");\n')
      : candidate;
    if (initFailure) assert.notEqual(source, candidate, "未找到可注入故障的内联脚本");
    let injected = false;
    page.on("pageerror", (e) => {
      if (initFailure && !injected && e.message === "LUNA_INIT_FAILURE") injected = true;
      else fault = e.message.slice(0, 200);
    });
    let loaded = false;
    await context.route("**/*", (route) => {
      if (
        !loaded &&
        route.request().frame() === page.mainFrame() &&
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
    if (profile.startsWith("禁用非必要视觉效果")) {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.addStyleTag({ content: "*,*::before,*::after{animation:none!important;transition:none!important;filter:none!important;backdrop-filter:none!important}" });
    }
    const output = draw && page.locator("css=" + draw.selector);
    const initial = output && await readOutput(output);
    const checkIsolation = async () => {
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
    };
    if (isolation) {
      await checkIsolation();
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
          case "click": {
            const previous = output && await readOutput(output);
            await el.click();
            if (draw) {
              const current = await readOutput(output);
              if (draw.op === "drawempty")
                assert.equal(current, initial, "空集合应保留默认文案");
              else if (draw.op === "drawsingle")
                assert.equal(current, draw.first, "单条集合应始终显示唯一文案");
              else {
                assert.ok(draw.pool.has(current), "输出不是一条完整的内置文案");
                assert.notEqual(current, previous, "相邻两次结果重复");
              }
            }
            break;
          }
          case "draw":
          case "drawsingle":
          case "drawempty":
            // Every click is checked, including consecutive rapid clicks.
            assert.ok(steps.slice(0, i).some((prior) => prior.op === "click"), "断言前缺少点击");
            break;
          case "fill":
            await el.fill(s.value);
            break;
          case "select":
            await el.selectOption(s.value);
            break;
          case "press":
            assert.ok(
              ["Enter", "Space", "Escape", "Tab", "ArrowDown", "ArrowUp"].includes(
                s.value,
              ),
            );
            await el.press(s.value);
            break;
          case "reload":
            assert.equal(s.selector, "body");
            assert.ok(!s.value && loaded && page.url() === url);
            loaded = false;
            await page.reload();
            assert.ok(loaded && page.url() === url, "未重新加载候选页");
            break;
          case "empty":
            await el.waitFor({ state: "attached" });
            assert.equal(await el.count(), 1, "空内容须唯一定位");
            assert.ok(await el.evaluate((node) => {
              if (node.matches("input,textarea,select")) return node.value === "";
              return node.textContent.trim() === "";
            }), "目标内容不为空");
            break;
          case "isolated":
            await el.waitFor({ state: "attached" });
            await checkIsolation();
            break;
          case "nottext": {
            const expected = s.value.trim();
            assert.ok(expected, "排除的文案不能为空");
            await el.waitFor({ state: "visible" });
            const actual = (await el.innerText()).replace(/\s+/g, " ").trim();
            assert.ok(actual && !actual.includes(expected.replace(/\s+/g, " ")),
              "目标区域为空或仍包含应移除的文案");
            break;
          }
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
