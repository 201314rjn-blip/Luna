import { chromium } from "playwright";
import assert from "node:assert/strict";
const base = "http://127.0.0.1:3781";
const browser=await chromium.launch({channel:"msedge"});
try {
  const p=await browser.newPage({viewport:{width:1140,height:800}});
  p.setDefaultTimeout(12000);
  const errors=[];
  p.on("pageerror",e=>errors.push(e.message));
  assert.equal((await p.request.get(base+"/api/github-release")).status(),401);
  await p.goto(base+"/login");
  await p.fill("#user","test-admin");
  await p.fill("#password","IsolatedTest!123");
  if(await p.isVisible("#confirm")) await p.fill("#confirm","IsolatedTest!123");
  await p.click("#submit");
  await p.waitForSelector("#profile");
  const ids={private:"a".repeat(40),public:"b".repeat(40)};
  const data={...ids,source:"owner/Luna-dev",destination:"owner/Luna",files:[
    {name:"README.md",added:1,removed:1,kind:"修改",patch:"@@ -1 +1 @@\n-old\n+<script>wrong()</script>"},
    {name:"src/main.rs",added:1,removed:0,kind:"新增",patch:"+fn main() {}"}]};
  let posts=0;
  await p.route("**/api/github-release",async route=>{
    const req=route.request();
    if(req.method()==="GET")return route.fulfill({json:data});
    assert.deepEqual(req.postDataJSON(),ids);
    if(++posts===1)return route.fulfill({status:409,body:"版本已变化，请刷新。"});
    return route.fulfill({json:{...data,public:"c".repeat(40),files:[]}});
  });
  await p.goto(base+"/workspace?app=4");
  await p.click('[data-gh="review"]');
  await p.waitForSelector(".ghCode");
  assert.equal(await p.locator(".ghCode script").count(),0);
  await p.click('[data-index="1"][data-gh="file"]');
  assert.match(await p.innerText(".ghCode"),/fn main/);
  await p.screenshot({path:".runtime/gh-desktop.png"});
  await p.setViewportSize({width:390,height:820});
  await p.waitForSelector(".ghCode");
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await p.screenshot({path:".runtime/gh-mobile.png",fullPage:true});
  await p.click('[data-gh="publish"]');
  await p.getByText(/版本已变化/).waitFor();
  assert.equal(await p.locator('[data-gh="publish"]').count(),0);
  await p.click('[data-gh="refresh"]');
  await p.click('[data-gh="publish"]');
  await p.getByText(/发布成功/).waitFor();
  await p.click('[data-gh="business"]');
  await p.waitForSelector(".records");
  assert.equal(posts,2);assert.deepEqual(errors,[]);
  console.log("GitHub release UI and stale review checks OK");
} finally {await browser.close()}
