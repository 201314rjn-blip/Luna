import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
const html = `<html><body>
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
  ],
  [step("text", "table:first-of-type", "第二行")],
].map((steps, i) => ({ name: String(i), steps }));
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
  ["2", "3", "4", "6"],
);
assert.equal(results.length, 10);
console.log("Grouped assertions and strict actions OK");
