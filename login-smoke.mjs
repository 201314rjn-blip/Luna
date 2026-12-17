import { chromium } from "playwright";
import assert from "node:assert/strict";

const origin = "http://127.0.0.1:3781";
const browser = await chromium.launch({ channel: "msedge" });
try {
  for (const mode of [
    "icons",
    "script",
    "cookie",
    "origin",
    "missing-origin",
    "null-origin",
  ]) {
    const page = await browser.newPage({
      viewport: { width: 390, height: 800 },
    });
    const errors = [];
    page.setDefaultTimeout(8000);
    page.on("pageerror", (e) => errors.push(e.message));
    if (mode === "icons") {
      await page.route("**/icons.js", (r) => r.abort());
      await page.addInitScript(() =>
        Object.defineProperty(window, "localStorage", {
          get() {
            throw new Error("Blocked");
          },
        }),
      );
    }
    if (mode === "script") await page.route("**/login.js", (r) => r.abort());
    if (mode === "missing-origin" || mode === "null-origin") {
      await page.route("**/api/**", async (route) => {
        const req = route.request();
        if (req.method() !== "POST") return route.continue();
        const headers = await req.allHeaders();
        assert.equal(headers["x-luna-request"], "workspace");
        delete headers.origin;
        delete headers.referer;
        delete headers["sec-fetch-site"];
        if (mode === "null-origin") headers.origin = "null";
        const response = await page.request.post(req.url(), {
          headers,
          data: req.postDataBuffer() ?? undefined,
        });
        assert.equal(response.status(), 204);
        await route.fulfill({ response });
      });
    }
    await page.goto(origin + "/login");
    if (
      mode === "icons" &&
      (await (await page.request.get(origin + "/api/session")).json()).setup
    ) {
      await page.waitForSelector("#confirm");
      await page.fill("#confirm", "IsolatedTest!123");
    }
    await page.fill("#user", "test-admin");
    await page.fill("#password", "IsolatedTest!123");
    await page.check("#remember");
    if (mode === "origin" || mode === "cookie") {
      await page.route("**/api/session", (r) =>
        r.fulfill({
          status:
            r.request().method() === "GET"
              ? 200
              : mode === "origin"
                ? 403
                : 204,
          body: r.request().method() === "GET" ? '{"username":null}' : "",
        }),
      );
    }
    await page.click("#submit");
    if (mode === "origin" || mode === "cookie") {
      await page.waitForSelector("#error:not(:empty)");
      assert.match(
        await page.innerText("#error"),
        mode === "origin" ? /来源/ : /Cookie/,
      );
      assert.ok(await page.isEnabled("#submit"));
    } else {
      await page.waitForSelector("#groups [data-open]");
      assert.ok(
        (await page.context().cookies()).some(
          (c) =>
            c.name === "luna_session" &&
            c.httpOnly &&
            c.expires > Date.now() / 1000,
        ),
      );
      await page.click("#profile");
      await page.click("#logout");
      await page.waitForURL("**/login");
    }
    assert.deepEqual(errors, []);
    await page.close();
    console.log(mode, "OK");
  }
} finally {
  await browser.close();
}
