const WAREHOUSE = -3;
let upgradeFrom = null;
function buildSummary(t) {
  if (!t.build) return "";
  return `<div class="buildSummary">
    <strong>v${t.id}</strong>
    <code title="SHA-256 · ${esc(t.build.sha256)}">${esc(t.build.sha256.slice(0, 12))}</code>
    ${t.beta_pin === t.id ? "<span>BETA Pin</span>" : ""}
    ${t.live_pin === t.id ? '<span class="livePin">正式 Pin</span>' : ""}
  </div>`;
}
function upgradeButton(t) {
  return t.module_id && can(0) && can(t.module_id) && t.build
    ? `<button class="outline" data-upgrade="${t.id}">开发新版本</button>`
    : "";
}
async function loadWarehouse() {
  const host = $("#warehouse");
  if (!host) return;
  try {
    const res = await fetch("/api/versions", {
      headers: { "X-Luna-Account": String(me.id) },
    });
    if (!res.ok) throw Error(await res.text());
    const rows = await res.json();
    if (!host.isConnected) return;
    const key = JSON.stringify(rows);
    if (host.dataset.key === key) return;
    host.dataset.key = key;
    const groups = new Map();
    for (const row of rows) {
      if (!groups.has(row.feature)) groups.set(row.feature, []);
      groups.get(row.feature).push(row);
    }
    host.innerHTML =
      `<div class="warehouseIntro">${icon("archive")}<b>本地版本仓库</b> ${groups.size} 个功能 · ${rows.length} 个构建</div>` +
      ([...groups.values()]
        .map((items) => {
          const latest = items[0];
          return `<article class="card buildGroup"><h2>${esc(businessModule(latest.module_id)?.name || "未关联或不可见")} · 功能 #${latest.feature}</h2>
          ${items
            .map(
              (t) => `<div class="buildItem">
            <div class="buildSummary"><strong>v${t.id}</strong><b>${esc(t.name)}</b>${t.beta === t.id ? "<span>BETA Pin</span>" : ""}${t.live === t.id ? '<span class="livePin">正式 Pin</span>' : ""}</div>
            <p>${time(t.build.built_at, true)} · ${(t.build.bytes / 1024).toFixed(1)} KB · ${t.legacy ? "原正式版迁入" : t.qa ? "质量测试通过" : "未通过验收"} · Git ${esc(t.commit?.slice(0, 8) || "历史源码")}</p>
            <code>SHA-256　${esc(t.build.sha256)}</code>
            <div class="releaseActions"><button class="outline" data-check-build="${t.id}">校验产物</button>${can(6) ? `<button class="outline" data-locate="${t.id}" data-nav="6">BETA 测试</button>` : ""}${can(4) ? `<button class="outline" data-locate="${t.id}" data-nav="4">发布平台</button>` : ""}${upgradeButton(t)}</div>
          </div>`,
            )
            .join("")}</article>`;
        })
        .join("") ||
        '<p class="empty">开发完成后，构建产物将自动存入本机。</p>');
    host.onclick = async (e) => {
      const button = e.target.closest("[data-check-build]");
      if (!button) return;
      const row = rows.find((r) => r.id === Number(button.dataset.checkBuild));
      button.disabled = true;
      try {
        const res = await fetch("/api/versions/" + row.id + "/verify", {
          headers: { "X-Luna-Account": String(me.id) },
        });
        if (!res.ok) throw Error(await res.text());
        const verified = await res.json();
        if (verified.id !== row.id || verified.sha256 !== row.build.sha256)
          throw Error("版本信息不一致");
        button.textContent = "校验通过";
      } catch (e) {
        button.textContent = "校验失败";
        toast(e.message);
      } finally {
        button.disabled = false;
      }
    };
    window.lucide?.createIcons();
  } catch (e) {
    host.textContent = e.message || "读取版本仓库失败";
    delete host.dataset.key;
  }
}

async function betaDecision(t, op, rev, ticket) {
  const response = await fetch("/api/tasks", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Luna-Request": "workspace",
      "X-Luna-Account": String(me.id),
    },
    body: JSON.stringify({ id: t.id, op, rev, ticket }),
  });
  if (!response.ok) throw Error(await response.text());
}
async function loadBeta(t) {
  if (busy || !t?.build) return;
  busy = true;
  modal(
    "BETA · v" + t.id,
    '<div id="runtimeStatus" role="status">正在指定并校验版本…</div><div id="runtimePreview"></div>',
  );
  const status = $("#runtimeStatus"),
    dialog = $("dialog"),
    preview = $("#runtimePreview");
  dialog.addEventListener("close", () => preview.replaceChildren(), {
    once: true,
  });
  try {
    await betaDecision(t, "beta_pin", t.rev);
    const response = await fetch("/beta/" + t.id + "?runtime=true", {
      cache: "no-store",
    });
    if (!response.ok) throw Error(await response.text());
    const ticket = response.headers.get("x-luna-ticket"),
      digest = response.headers.get("x-luna-sha256");
    if (
      !ticket ||
      response.headers.get("x-luna-build") !== String(t.id) ||
      digest !== t.build.sha256
    )
      throw Error("运行版本与 BETA Pin 不一致");
    const bytes = await response.arrayBuffer();
    if (crypto.subtle) {
      const sha = await crypto.subtle.digest("SHA-256", bytes);
      const actual = Array.from(new Uint8Array(sha), (b) =>
        b.toString(16).padStart(2, "0"),
      ).join("");
      if (actual !== digest) throw Error("下载的产物校验失败，请重新加载");
    }
    if (!dialog.open || !status.isConnected) return;
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-scripts");
    frame.title = "BETA v" + t.id;
    const html = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const policy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; base-uri 'none'; form-action 'none'">`;
    frame.srcdoc = "<!doctype html>" + policy + html;
    await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(Error("加载超时，请重新指定版本")),
        15000,
      );
      frame.onload = () => {
        clearTimeout(timer);
        resolve();
      };
      preview.append(frame);
    });
    if (!frame.isConnected || !dialog.open) return;
    await betaDecision(t, "beta_verified", t.rev + 1, ticket);
    status.textContent =
      "已加载 v" + t.id + " · SHA-256 " + digest.slice(0, 12) + " 校验通过";
    if (!t.published && (!t.git?.merged || !t.qa_digest)) {
      preview.insertAdjacentHTML(
        "beforeend",
        `<div class="actions"><button class="outline" data-review="beta_fail">测试不通过</button><button class="primary" data-review="beta_pass">测试通过</button></div>`,
      );
      preview.onclick = async (e) => {
        const review = e.target.closest("[data-review]")?.dataset.review;
        if (!review || preview.dataset.sending) return;
        preview.dataset.sending = "1";
        try {
          await betaDecision(t, review, t.rev + 2);
          dialog.close();
          await refresh(true);
        } catch (e) {
          status.textContent = e.message;
          delete preview.dataset.sending;
        }
      };
    }
  } catch (e) {
    status.textContent = e.message;
    status.classList.add("error");
  } finally {
    busy = false;
    await refresh(true);
  }
}
