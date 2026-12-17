"use strict";
const $ = (s) => document.querySelector(s);
const esc = (value) =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const icon = (name) => '<i data-lucide="' + name + '"></i>';
const draw = () => window.lucide?.createIcons();
const symbols = {
  0: "messages-square",
  1: "scroll-text",
  2: "mail",
  3: "settings",
  4: "rocket",
  5: "list-checks",
  6: "flask-conical",
  "-2": "component",
  "-3": "archive",
};
const businessIcons = [
  "briefcase-business",
  "layers",
  "store",
  "chart-column",
  "blocks",
  "package",
  "panels-top-left",
];
const wallpapers = { dusk: "星河暮色", dawn: "樱色晨光", lake: "月下湖畔" };
let user,
  order,
  pins,
  active = null,
  badges = {},
  noticeTimer;
const windows = new Map();
const moduleFor = (id) => user?.modules.find((m) => m.id === id);
const key = (name) => "luna.os." + user.id + "." + name;
function read(name, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key(name)) ?? "null") ?? fallback;
  } catch {
    return fallback;
  }
}
function save(name, value) {
  try {
    localStorage.setItem(key(name), JSON.stringify(value));
  } catch {
    notify("当前浏览器不支持保存桌面偏好");
  }
}
function notify(text) {
  clearTimeout(noticeTimer);
  $("#notice").textContent = text;
  $("#notice").hidden = false;
  noticeTimer = setTimeout(() => ($("#notice").hidden = true), 2600);
}
function clock() {
  const d = new Date();
  $("#clock").textContent = d.toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  $("#date").textContent = d.toLocaleDateString("zh-CN", {
    month: "long",
    day: "numeric",
    weekday: "long",
  });
}
function badge(id) {
  const n = badges[id];
  return n ? "<sup>" + (n > 99 ? "99+" : n) + "</sup>" : "";
}
function tile(m) {
  const image = symbols[m.id] || businessIcons[m.id % businessIcons.length];
  const tone = m.kind === "business" ? "biz" : String(m.id);
  return (
    '<span class="tile" data-tone="' +
    tone +
    '" style="--hue:' +
    ((m.id * 53 + 160) % 360) +
    '">' +
    icon(image) +
    badge(m.id) +
    "</span>"
  );
}
function appButton(m, dock = false) {
  return (
    '<button type="button" data-open="' +
    m.id +
    '" title="' +
    esc(m.name) +
    '" aria-label="' +
    esc(m.name) +
    '"' +
    (windows.has(m.id) ? ' class="running"' : "") +
    (m.id === active ? ' aria-current="page"' : "") +
    ">" +
    tile(m) +
    (dock ? "" : '<span class="label">' + esc(m.name) + "</span>") +
    "</button>"
  );
}
function ordered() {
  return [...new Set([...order, ...user.modules.map((m) => m.id)])]
    .map(moduleFor)
    .filter(Boolean);
}
function renderDesktop() {
  const apps = ordered();
  $("#groups").innerHTML =
    ["base", "business"]
      .map((kind) => {
        const items = apps.filter((m) => m.kind === kind);
        if (!items.length) return "";
        return (
          '<section class="group" data-kind="' +
          kind +
          '"><h2>' +
          (kind === "base" ? "底座应用" : "业务应用") +
          '</h2><div class="grid">' +
          items.map((m) => appButton(m)).join("") +
          "</div></section>"
        );
      })
      .join("") || "<p>当前角色尚未获分配应用，请联系管理员。</p>";
  $("#bell").hidden = !moduleFor(2);
  $("#bell").querySelector("sup")?.remove();
  $("#bell").insertAdjacentHTML("beforeend", badge(2));
  renderDock();
}
function renderDock() {
  const fixed = pins.map(moduleFor).filter(Boolean);
  const running = [...windows.keys()]
    .filter((i) => !pins.includes(i))
    .map(moduleFor)
    .filter(Boolean);
  $("#dock").innerHTML =
    '<button data-home title="显示桌面" aria-label="显示桌面"><span class="tile launcher">' +
    icon("layout-grid") +
    "</span></button>" +
    (fixed.length ? '<i class="divider"></i>' : "") +
    fixed.map((m) => appButton(m, true)).join("") +
    (running.length ? '<i class="divider"></i>' : "") +
    running.map((m) => appButton(m, true)).join("");
  draw();
  $("#dock [aria-current]")?.scrollIntoView({
    block: "nearest",
    inline: "nearest",
  });
}
function route(id) {
  const hash = id === null ? "" : "#app/" + id;
  if (location.hash !== hash) history.pushState(null, "", "/" + hash);
}
function showDesktop() {
  if (!user) return;
  active = null;
  $("#window").hidden = true;
  $("#desktop").hidden = false;
  if (document.body.classList.contains("expanded")) maximize(false);
  document.title = "Luna OS · 桌面";
  route(null);
  renderDock();
}
function pinState() {
  const pinned = pins.includes(active);
  const b = $("#pin");
  b.setAttribute("aria-pressed", String(pinned));
  b.title = pinned ? "从 Dock 取消固定" : "固定到 Dock";
  b.setAttribute("aria-label", b.title);
}
function maximize(state) {
  document.body.classList.toggle("expanded", state);
  const b = $("#maximize");
  b.title = state ? "还原窗口" : "最大化";
  b.setAttribute("aria-label", b.title);
  b.innerHTML = icon(state ? "minimize-2" : "maximize-2");
  draw();
}
function openApp(id, detail) {
  const m = moduleFor(id);
  if (!m) return;
  $("#panel").close();
  active = id;
  route(id);
  $("#desktop").hidden = true;
  $("#window").hidden = false;
  $("#window").setAttribute("aria-label", m.name);
  document.title = m.name + " · Luna OS";
  $("#appTitle").innerHTML = tile(m) + "<strong>" + esc(m.name) + "</strong>";
  pinState();
  for (const [key, w] of windows) w.frame.hidden = key !== id;
  let w = windows.get(id);
  if (!w) {
    const frame = document.createElement("iframe");
    frame.title = m.name;
    frame.src = "/workspace?app=" + id;
    w = { frame, detail };
    windows.set(id, w);
    $("#frames").append(frame);
  } else {
    if (detail) w.detail = detail;
    activate(id);
  }
  renderDock();
}
// Each same-origin app owns its DOM, dialogs and drafts. Business content stays sandboxed inside it.
function activate(id) {
  const entry = windows.get(id);
  if (!entry?.ready || id !== active) return;
  const detail = entry.detail;
  entry.detail = null;
  const app = entry.frame.contentWindow;
  if (typeof app.activateApp === "function") app.activateApp(detail);
  else entry.detail = detail;
}
window.lunaDesk = {
  ready(id, source) {
    const entry = windows.get(id);
    if (entry?.frame.contentWindow !== source) return;
    entry.ready = true;
    if (entry.detail) activate(id);
  },
  open: openApp,
  search: showSearch,
  visible: (id) => active === id,
  desktop: showDesktop,
};
function followRoute() {
  const match = location.hash.match(/^#app\/(-?\d+)$/);
  if (match && moduleFor(+match[1])) openApp(+match[1]);
  else {
    history.replaceState(null, "", "/");
    showDesktop();
  }
}
function panel(title, content) {
  if (!user) return;
  $("#panel h2").textContent = title;
  $("#body").innerHTML = content;
  draw();
  $("#panel").showModal();
}
function showSearch() {
  if (!user || $("#panel").open) return;
  panel(
    "搜索应用",
    '<input type="search" placeholder="应用名称或已发布的功能" aria-label="应用名称或已发布的功能" autofocus><div id="hits"></div>',
  );
  const input = $("#panel input");
  input.oninput = () => {
    const q = input.value.trim().toLowerCase();
    const hits = [];
    for (const m of ordered()) {
      if (m.name.toLowerCase().includes(q)) hits.push(appButton(m));
      if (q)
        for (const f of m.releases || [])
          if (f.label.toLowerCase().includes(q))
            hits.push(
              '<button data-open="' +
                m.id +
                '" data-feature="' +
                f.id +
                '">' +
                tile(m) +
                "<span>" +
                esc(m.name) +
                " / " +
                esc(f.label) +
                "</span></button>",
            );
    }
    $("#hits").innerHTML = hits.join("") || "<p>没有匹配的应用</p>";
    draw();
  };
  input.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      $("#hits button")?.click();
    }
  };
  input.oninput();
  input.focus();
}
function applyWall(name) {
  document.body.dataset.wall = Object.hasOwn(wallpapers, name) ? name : "dusk";
}
function init() {
  order = read("order", []);
  pins = read("pins", [0, 5, 2, 6, 4, 3]);
  if (!Array.isArray(order)) order = [];
  if (!Array.isArray(pins)) pins = [];
  applyWall(read("wall", "dusk"));
  $("#profile").textContent = Array.from(user.username)
    .slice(0, 2)
    .join("")
    .toUpperCase();
  $("#profile").title = user.username;
  renderDesktop();
  followRoute();
}
function updateBadges(tasks) {
  let mark = 0;
  try {
    mark = Number(localStorage["read-" + user.id] || 0);
  } catch {}
  const counts = { 2: 0, 4: 0, 5: 0, 6: 0 };
  for (const t of tasks) {
    if (t.is_task === false) continue;
    if (t.logs?.at(-1)?.time > mark) counts[2]++;
    if (t.status === "running") counts[5]++;
    if (t.status !== "done" || !t.build || t.published) continue;
    const v = t.git || {};
    if (v.rejected) continue;
    const verified = t.beta_pin === t.id && t.verified === t.build.sha256;
    if (
      v.commit &&
      v.approved === v.commit &&
      t.qa_digest === t.build.sha256 &&
      (v.merged || verified)
    )
      counts[4]++;
    else if (!v.merged) counts[6]++;
  }
  if (JSON.stringify(counts) !== JSON.stringify(badges)) {
    badges = counts;
    renderDesktop();
  }
}
async function sync() {
  try {
    const response = await fetch("/api/session");
    if (!response.ok) throw Error();
    const session = await response.json();
    if (!session.username) return location.replace("/login");
    if (!user) {
      user = session;
      init();
    } else if (user.id !== session.id || user.admin !== session.admin)
      return location.reload();
    else if (JSON.stringify(user.modules) !== JSON.stringify(session.modules)) {
      user = session;
      for (const [id, entry] of windows)
        if (!moduleFor(id)) {
          entry.frame.remove();
          windows.delete(id);
          if (active === id) showDesktop();
        }
      if ($("#panel").open) $("#panel").close();
      renderDesktop();
    }
    if (user.modules.some((m) => [2, 4, 5, 6].includes(m.id))) {
      const r = await fetch("/api/tasks", {
        headers: { "X-Luna-Account": String(user.id) },
      });
      if (r.status === 401) return location.reload();
      if (!r.ok) throw Error();
      updateBadges(await r.json());
    }
    $("#network").textContent = "本机服务正常";
    $("#network").classList.remove("offline");
  } catch {
    $("#network").textContent = "连接中断";
    $("#network").classList.add("offline");
  } finally {
    setTimeout(sync, document.hidden ? 12000 : 3000);
  }
}
$("#home").onclick = $("#minimize").onclick = showDesktop;
$("#maximize").onclick = () =>
  maximize(!document.body.classList.contains("expanded"));
$("#titlebar").ondblclick = (e) => {
  if (!e.target.closest("button")) $("#maximize").click();
};
$("#close").onclick = () => {
  windows.get(active).frame.remove();
  windows.delete(active);
  showDesktop();
};
$("#pin").onclick = () => {
  pins = pins.includes(active)
    ? pins.filter((id) => id !== active)
    : [...pins, active];
  save("pins", pins);
  pinState();
  renderDock();
  notify(pins.includes(active) ? "已固定到 Dock" : "已取消固定");
};
$("#search").onclick = showSearch;
$("#themes").onclick = () =>
  panel(
    "桌面壁纸",
    '<div class="themes">' +
      Object.entries(wallpapers)
        .map(
          ([k, v]) =>
            '<button data-wall="' +
            k +
            '" aria-pressed="' +
            (document.body.dataset.wall === k) +
            '"><span class="wall"></span>' +
            v +
            "</button>",
        )
        .join("") +
      "</div>",
  );
$("#profile").onclick = () => {
  if (!user) return;
  panel(
    user.username,
    (moduleFor(3)
      ? '<button data-open="3">' + icon("settings") + "系统管理</button>"
      : "") +
      '<button id="logout">' +
      icon("log-out") +
      "退出登录</button>",
  );
};
$("#dismiss").onclick = () => $("#panel").close();
document.addEventListener("click", async (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  const d = b.dataset;
  if (d.open != null)
    openApp(+d.open, d.feature ? { feature: +d.feature } : null);
  if (d.home != null) showDesktop();
  if (d.wall) {
    applyWall(d.wall);
    save("wall", d.wall);
    $("#panel").close();
  }
  if (b.id === "logout") {
    try {
      const r = await fetch("/api/logout", {
        method: "POST",
        headers: { "X-Luna-Request": "workspace" },
      });
      if (!r.ok) throw Error();
      try {
        localStorage["luna.auth"] = String(Date.now());
      } catch {}
      location.replace("/login");
    } catch {
      notify("退出失败，请重试");
    }
  }
});
function move(from, to) {
  if (
    !from ||
    !to ||
    from === to ||
    from.closest(".group") !== to.closest(".group")
  )
    return;
  const ids = ordered().map((m) => m.id);
  const start = ids.indexOf(+from.dataset.open),
    end = ids.indexOf(+to.dataset.open);
  ids.splice(end, 0, ...ids.splice(start, 1));
  order = ids;
  save("order", order);
  renderDesktop();
  $("#groups [data-open='" + from.dataset.open + "']")?.focus({
    preventScroll: true,
  });
}
$("#groups").onkeydown = (e) => {
  if (e.altKey && ["ArrowLeft", "ArrowRight"].includes(e.key)) {
    e.preventDefault();
    const b = e.target.closest("button");
    move(
      b,
      e.key === "ArrowLeft" ? b.previousElementSibling : b.nextElementSibling,
    );
  }
};
$("#groups").onpointerdown = (e) => {
  const b = e.target.closest("button");
  if (!b || e.button !== 0 || !e.isPrimary) return;
  const x = e.clientX,
    y = e.clientY;
  let ghost, target;
  b.setPointerCapture(e.pointerId);
  b.onpointermove = (ev) => {
    if (!ghost && Math.hypot(ev.clientX - x, ev.clientY - y) < 9) return;
    if (!ghost) {
      ghost = b.querySelector(".tile").cloneNode(true);
      ghost.classList.add("ghost");
      document.body.append(ghost);
      b.classList.add("moving");
    }
    ghost.style.left = ev.clientX + "px";
    ghost.style.top = ev.clientY + "px";
    target?.classList.remove("drop");
    target = document
      .elementFromPoint(ev.clientX, ev.clientY)
      ?.closest(".grid button");
    if (target?.closest(".group") !== b.closest(".group")) target = null;
    target?.classList.add("drop");
  };
  b.onpointerup =
    b.onpointercancel =
    b.onlostpointercapture =
      (ev) => {
        b.onpointermove =
          b.onpointerup =
          b.onpointercancel =
          b.onlostpointercapture =
            null;
        if (!ghost) return;
        ghost.remove();
        b.classList.remove("moving");
        target?.classList.remove("drop");
        const stop = (event) => event.stopPropagation();
        b.addEventListener("click", stop, { once: true });
        setTimeout(() => b.removeEventListener("click", stop), 350);
        if (ev.type === "pointerup") move(b, target);
      };
};
window.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    showSearch();
  }
  if (e.key === "Escape" && !$("#panel").open && active !== null) showDesktop();
});
window.addEventListener("hashchange", followRoute);
window.addEventListener("storage", (e) => {
  if (e.key === "luna.auth") location.reload();
});
window.addEventListener("pageshow", (e) => {
  if (e.persisted) location.reload();
});
draw();
clock();
setInterval(clock, 10000);
sync();
