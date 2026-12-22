import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

const html = `<!doctype html><button id="next">Next</button>
<button id="repeat">Repeat</button><button id="bad">Bad</button>
<p id="out">Default</p><noscript><p id="offline">Offline</p></noscript>
<script>
const POOL = ["A","B","C"];
const out = document.getElementById("out");
let count = 0;
document.getElementById("next").onclick = () => {
  out.textContent = POOL.length ? POOL[count++ % POOL.length] : "Default";
};
document.getElementById("repeat").onclick = () => out.textContent="A";
document.getElementById("bad").onclick = () => out.textContent="A B";
</script>`;
function draw(name, op, button = "#next", value = "POOL") {
  return { name, steps: [
    ...Array.from({length:4}, () => ({op:"click",selector:button})),
    {op,selector:"#out",value},
  ]};
}
const cases = [
  draw("正常", "draw"),draw("单条","drawsingle"),draw("空集合","drawempty"),
  draw("连续重复","draw","#repeat"),draw("混合输出","draw","#bad"),
  draw("空集合错误","drawempty","#repeat"),draw("单条错误","drawsingle","#bad"),
  draw("无数据源","draw","#next","MISSING"),
  { name:"脚本无法执行时显示静态内容", steps:[{op:"visible",selector:"#offline"}] },
  draw("恢复原始集合","draw"),
];
const results = JSON.parse(execFileSync(process.execPath, ["tester.mjs"], {
  input: JSON.stringify({html,cases,csp:"sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'"}),
}));
assert.deepEqual(results.filter(r=>!r.ok).map(r=>r.name),
  ["连续重复","混合输出","空集合错误","单条错误","无数据源"], JSON.stringify(results));
assert.equal(results.length, cases.length+3);
console.log("Random output, isolation, and negative controls OK");
