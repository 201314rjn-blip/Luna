import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
const html = `<html><body>
<div id="profile">无脚本</div>
<output id="out"></output><input value="有内容">
<script>document.getElementById("profile").textContent =
  typeof requestAnimationFrame === "undefined" ? "无动画帧" :
  matchMedia("(prefers-reduced-motion: reduce)").matches ? "减少动画" :
  innerWidth + "x" + innerHeight;</script>
<table><tr><td>第一行</td></tr></table><table><tr><td>第二行</td></tr></table>
<p hidden>隐藏内容</p><p>可见<span hidden>隐藏内容</span></p>
<button>同名</button><button>同名</button>
<button id="toggle" onclick="this.textContent=this.textContent==='展开'?'折叠':'展开'">折叠</button>
</body></html>`;
const step = (op, selector, value = "") => ({ op, selector, value });
const cases = [
  [
    step("text", "table", "第二行"),
    step("visible", "tr"),
    step("visible", "p"),
  ],
  [step("hidden", "p[hidden],span[hidden]")],
  [step("hidden", "p")],
  [step("text", "p", "隐藏内容")],
  [step("click", "button")],
  [
    step("text", "#toggle", "折叠"),
    step("press", "#toggle", "Enter"),
    step("text", "#toggle", "展开"),
    step("press", "#toggle", "Space"),
    step("text", "#toggle", "折叠"),
  ],
  [step("text", "table:first-of-type", "第二行")],
  [step("empty", "#out")],
  [step("empty", "#toggle")],
  [step("empty", "button")],
  [step("empty", "input")],
  [step("isolated", "body")],
  [step("empty", "#missing")],
  [step("nottext", "#toggle", "展开")],
  [step("nottext", "#toggle", "折叠")],
  [step("nottext", "#out", "标题")],
  [
    step("click", "#toggle"),
    step("text", "#toggle", "展开"),
    step("reload", "body"),
    step("text", "#toggle", "折叠"),
    step("isolated", "body"),
  ],
].map((steps, i) => ({ name: String(i), steps }));
for (const [profile, expected] of [
  ["移动视口", "390x800"],
  ["极矮横幅视口", "1280x360"],
  ["减少动画偏好", "减少动画"],
  ["禁用 JavaScript", "无脚本"],
  ["脚本初始化失败", "无脚本"],
  ["requestAnimationFrame 不可用", "无动画帧"],
  ["默认", "1280x800"],
]) {
  cases.push({ name: profile + "：环境", steps: [step("text", "#profile", expected)] });
}
const results = JSON.parse(
  execFileSync(process.execPath, ["tester.mjs"], {
    input: JSON.stringify({
      html,
      cases,
      csp: "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'",
    }),
  }),
);
assert.deepEqual(
  results.filter((r) => !r.ok).map((r) => r.name),
  ["2", "3", "4", "6", "8", "9", "10", "12", "14", "15"],
);
assert.equal(results.length, cases.length + 3);
console.log("Grouped assertions and strict actions OK");
