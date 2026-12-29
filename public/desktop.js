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
  preview: "monitor-play",
  pending: "clipboard-check",
  apps: "layout-grid",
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
  mode,
  work,
  order,
  pins,
  active = null,
  badges = {},
  noticeTimer;
const windows = new Map();
const moduleFor = (id) => user?.modules.find((m) => m.id === id);
const simpleNames = { 0: "Luna 对话", 5: "我的项目" };
const appName = (m) => (mode === "simple" && simpleNames[m.id]) || m.name;
const layoutKey = (name) => (mode === "simple" ? "simple." : "") + name;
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
    (((Number(m.id) || 0) * 53 + 160) % 360) +
    '">' +
    icon(image) +
    badge(m.id) +
    "</span>"
  );
}
function appButton(m, dock = false) {
  const name = esc(appName(m));
  return (
    '<button type="button" ' +
    (m.kind === "shortcut" ? 'data-tool="' : 'data-open="') +
    m.id +
    '" title="' +
    name +
    '" aria-label="' +
    name +
    '"' +
    (windows.has(m.id) ? ' class="running"' : "") +
    (m.id === active ? ' aria-current="page"' : "") +
    ">" +
    tile(m) +
    (dock ? "" : '<span class="label">' + name + "</span>") +
    "</button>"
  );
}
function ordered() {
  let items = user.modules;
  if (mode === "simple") {
    const business = items.filter((m) => m.kind === "business");
    items = [moduleFor(0), moduleFor(5)].filter(Boolean);
    const add = (id, name) => items.push({ id, name, kind: "shortcut" });
    if (moduleFor(6)) add("preview", "应用预览");
    if (moduleFor(0) || moduleFor(6)) add("pending", "待我确认");
    if (items.length) add("apps", "我的应用");
    else if (moduleFor(2)) items.push(moduleFor(2));
    items.push(...business);
  }
  const available = new Map(items.map((m) => [m.id, m]));
  return [...new Set([...order, ...available.keys()])]
    .map((id) => available.get(id))
    .filter(Boolean);
}
function setMode(value) {
  mode = ["simple", "pro"].includes(value)
    ? value
    : user.admin
      ? "pro"
      : "simple";
  order = read(layoutKey("order"), []);
  pins = read(
    layoutKey("pins"),
    mode === "simple" ? [0, 5, 2] : [0, 5, 2, 6, 4, 3],
  );
  if (!Array.isArray(order)) order = [];
  if (!Array.isArray(pins)) pins = [];
  document.body.dataset.mode = mode;
  $("#modes").hidden = false;
  for (const b of document.querySelectorAll("#modes button"))
    b.setAttribute("aria-pressed", String(b.dataset.mode === mode));
  for (const w of windows.values()) {
    pinState(w);
    const name = appName(moduleFor(w.id));
    w.node.setAttribute("aria-label", name);
    w.frame.title = w.node.querySelector(".appTitle strong").textContent = name;
  }
  renderDesktop();
}
function changeMode(value, persist = true) {
  if (!user || value === mode) return;
  $("#panel").close();
  setMode(value);
  if (persist) save("mode", mode);
  showDesktop();
  $("#desktop").scrollTop = 0;
}
function renderDesktop() {
  const apps = ordered();
  const simple = mode === "simple";
  const headings = {
    base: simple ? "我的工作" : "底座应用",
    business:
      simple && !apps.some((m) => m.id === "apps") ? "我的应用" : "业务应用",
  };
  $("#groups").innerHTML =
    ["base", "business"]
      .map((kind) => {
        const items = apps.filter(
          (m) => m.kind === kind || (kind === "base" && m.kind === "shortcut"),
        );
        if (!items.length) return "";
        return (
          '<section class="group" data-kind="' +
          kind +
          '"><h2>' +
          headings[kind] +
          '</h2><div class="grid">' +
          items.map((m) => appButton(m)).join("") +
          "</div></section>"
        );
      })
      .join("") ||
    (simple && user.modules.length
      ? '<p>你的应用在专业模式中。</p><button class="switchPro" data-mode="pro">切换到专业模式</button>'
      : "<p>当前角色尚未获分配应用，请联系管理员。</p>");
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
const stage = $("#frames");
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
let layer = 0;
let watchId, lastFocus;
// Sandboxed business pages cannot forward pointer events. Focus can move
// between two nested frames without a blur event on either outer document.
function trackFrameFocus() {
  const focused = document.activeElement;
  if (focused !== lastFocus) {
    lastFocus = focused;
    if (focused?.parentElement?.classList.contains("appWindow")) {
      const entry = windows.get(Number(focused.parentElement.dataset.app));
      if (
        entry?.frame === focused &&
        focused.contentDocument?.activeElement?.tagName === "IFRAME"
      )
        raise(entry);
    }
  }
  watchId = requestAnimationFrame(trackFrameFocus);
}
function bounds() {
  const width = stage.clientWidth,
    height = stage.clientHeight;
  return {
    width,
    height,
    minW: Math.min(width, 320),
    minH: Math.min(height, 240),
  };
}
function place(w, r) {
  const { width, height, minW, minH } = bounds();
  const sizeX = clamp(r.width, minW, width),
    sizeY = clamp(r.height, minH, height);
  const box = {
    left: clamp(r.left, 0, width - sizeX),
    top: clamp(r.top, 0, height - sizeY),
    width: sizeX,
    height: sizeY,
  };
  for (const [name, n] of Object.entries(box)) w.node.style[name] = n + "px";
  w.box = box;
}
function rememberBox(w) {
  w.preferred = w.box;
  save("window." + w.id, w.preferred);
}
function restoreBox(w) {
  const box = read("window." + w.id, null);
  if (
    box &&
    ["left", "top", "width", "height"].every(
      (k) => Number.isFinite(box[k]) && box[k] >= 0,
    ) &&
    box.width > 0 &&
    box.height > 0
  ) {
    w.preferred = box;
    place(w, box);
  } else {
    place(w, initialBox());
    rememberBox(w);
  }
}
function initialBox() {
  const { width, height } = bounds();
  const x = Math.min(width * 0.26, Math.max(0, width - 360));
  const y = Math.min(height * 0.18, Math.max(0, height - 310));
  const n = [0, 3, 1, 2][visibleWindows().length % 4];
  return {
    left: x * (0.12 + n * 0.25),
    top: y * (0.12 + n * 0.25),
    width: width - x,
    height: height - y,
  };
}
new ResizeObserver(() => {
  for (const w of windows.values()) place(w, w.preferred);
}).observe(stage);
function visibleWindows() {
  return [...windows.values()].filter((w) => !w.node.hidden);
}
function setActive(w) {
  lastFocus = document.activeElement;
  active = w?.id ?? null;
  for (const entry of windows.values())
    entry.node.classList.toggle("active", w === entry);
  document.body.classList.toggle("expanded", !!w?.maximized);
  document.title = w ? w.frame.title + " · Luna OS" : "Luna OS · 桌面";
  const multiple = visibleWindows().length > 1;
  $("#arrange").hidden = !multiple;
  if (!multiple || !w) {
    cancelAnimationFrame(watchId);
    watchId = null;
  } else if (!watchId) {
    watchId = requestAnimationFrame(trackFrameFocus);
  }
  route(active);
  renderDock();
}
function raise(w) {
  if (
    !w.node.isConnected ||
    w.node.hidden ||
    active === w.id ||
    stage.classList.contains("peek")
  )
    return;
  // Changing DOM order would reload the iframe and discard unfinished edits.
  w.node.style.zIndex = String(++layer);
  setActive(w);
}
function showDesktop() {
  if (!user) return;
  stage.classList.add("peek");
  setActive(null);
}
function dismissWindow(w, close) {
  if (close) {
    w.node.remove();
    windows.delete(w.id);
  } else w.node.hidden = true;
  const next = visibleWindows().sort(
    (a, b) => b.node.style.zIndex - a.node.style.zIndex,
  )[0];
  setActive(active === null ? null : next);
}
function pinState(w) {
  const pinned = pins.includes(w.id);
  const b = w.node.querySelector(".pin");
  b.setAttribute("aria-pressed", String(pinned));
  b.title = pinned ? "从 Dock 取消固定" : "固定到 Dock";
  b.setAttribute("aria-label", b.title);
}
function maximize(w, state) {
  w.maximized = state;
  w.node.classList.toggle("maximized", state);
  const b = w.node.querySelector(".maximize");
  b.title = state ? "还原窗口" : "最大化";
  b.setAttribute("aria-label", b.title);
  b.innerHTML = icon(state ? "minimize-2" : "maximize-2");
  if (w.id === active) document.body.classList.toggle("expanded", state);
  draw();
}
function arrange() {
  const list = visibleWindows();
  if (list.length < 2) return;
  const { width, height, minW, minH } = bounds();
  const gap = 8;
  const maxCols = Math.floor((width + gap) / (minW + gap)),
    maxRows = Math.floor((height + gap) / (minH + gap));
  if (maxCols * maxRows < list.length)
    return notify("空间不足，请先最小化部分窗口");
  const cols = clamp(
    Math.max(
      width >= height ? 2 : 1,
      Math.round(Math.sqrt((list.length * width) / Math.max(height, 1) / 1.5)),
    ),
    Math.ceil(list.length / maxRows),
    Math.min(list.length, maxCols),
  );
  const rows = Math.ceil(list.length / cols);
  const pad = Math.max(
    0,
    Math.min(
      10,
      (width + gap - (minW + gap) * cols) / 2,
      (height + gap - (minH + gap) * rows) / 2,
    ),
  );
  const h = (height - 2 * pad + gap) / rows;
  stage.classList.remove("peek");
  list.forEach((w, i) => {
    if (w.maximized) maximize(w, false);
    const row = Math.floor(i / cols),
      count = Math.min(cols, list.length - row * cols);
    const size = (width - 2 * pad + gap) / count;
    place(w, {
      left: pad + (i % cols) * size,
      top: pad + row * h,
      width: size - gap,
      height: h - gap,
    });
    rememberBox(w);
  });
  if (active === null) raise(list.at(-1));
}
function manipulate(w, e) {
  if (
    e.button !== 0 ||
    !e.isPrimary ||
    w.maximized ||
    e.target.closest("button")
  )
    return;
  const handle = e.target.closest(".titlebar,.grip");
  if (!handle) return;
  const edge = handle.dataset.edge || "";
  const start = w.box;
  const right = start.left + start.width,
    bottom = start.top + start.height;
  handle.setPointerCapture(e.pointerId);
  stage.classList.add("movingWindow");
  handle.onpointermove = (event) => {
    if (event.pointerId !== e.pointerId) return;
    const dx = event.clientX - e.clientX,
      dy = event.clientY - e.clientY;
    const { width, height, minW, minH } = bounds();
    const box = { ...start };
    if (!edge) {
      box.left += dx;
      box.top += dy;
    }
    if (edge.includes("w")) {
      box.left = clamp(start.left + dx, 0, right - minW);
      box.width = right - box.left;
    }
    if (edge.includes("n")) {
      box.top = clamp(start.top + dy, 0, bottom - minH);
      box.height = bottom - box.top;
    }
    if (edge.includes("e"))
      box.width = clamp(start.width + dx, minW, width - start.left);
    if (edge.includes("s"))
      box.height = clamp(start.height + dy, minH, height - start.top);
    place(w, box);
  };
  handle.onlostpointercapture = () => {
    if (Object.keys(start).some((k) => start[k] !== w.box[k])) rememberBox(w);
    handle.onpointermove = handle.onlostpointercapture = null;
    stage.classList.remove("movingWindow");
  };
}
function createWindow(m) {
  const node = $("#windowTemplate").content.firstElementChild.cloneNode(true);
  const frame = node.querySelector("iframe"),
    bar = node.querySelector(".titlebar");
  const w = { id: m.id, node, frame, maximized: false };
  node.dataset.app = m.id;
  node.setAttribute("aria-label", appName(m));
  node.querySelector(".appTitle").innerHTML =
    tile(m) + "<strong>" + esc(appName(m)) + "</strong>";
  pinState(w);
  for (const edge of ["n", "s", "e", "w", "ne", "nw", "se", "sw"]) {
    const h = document.createElement("span");
    h.className = "grip";
    h.dataset.edge = edge;
    node.append(h);
  }
  node.onpointerdown = (e) => {
    raise(w);
    manipulate(w, e);
  };
  node.onfocusin = () => raise(w);
  const toggle = () => maximize(w, !w.maximized);
  bar.ondblclick = (e) => {
    if (!e.target.closest("button")) toggle();
  };
  bar.querySelector(".maximize").onclick = toggle;
  bar.querySelector(".minimize").onclick = () => dismissWindow(w, false);
  bar.querySelector(".close").onclick = () => dismissWindow(w, true);
  bar.querySelector(".pin").onclick = () => {
    pins = pins.includes(m.id)
      ? pins.filter((id) => id !== m.id)
      : [...pins, m.id];
    save(layoutKey("pins"), pins);
    pinState(w);
    renderDock();
    notify(pins.includes(m.id) ? "已固定到 Dock" : "已取消固定");
  };
  restoreBox(w);
  frame.title = appName(m);
  frame.src = "/workspace?app=" + m.id;
  windows.set(m.id, w);
  stage.append(node);
  return w;
}
function openApp(id, detail) {
  const m = moduleFor(id);
  if (!m) return;
  $("#panel").close();
  stage.classList.remove("peek");
  const w = windows.get(id) || createWindow(m);
  w.node.hidden = false;
  if (detail) w.detail = detail;
  raise(w);
  activate(id);
}
// Each same-origin app owns its DOM, dialogs and drafts. Business content stays sandboxed inside it.
function activate(id) {
  const entry = windows.get(id);
  if (!entry?.ready || entry.node.hidden) return;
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
    // Events inside the app do not bubble into the desktop. Listen without
    // intercepting the click, so the first press can also operate its target.
    source.addEventListener("pointerdown", () => raise(entry), true);
    source.addEventListener("focusin", () => raise(entry), true);
    entry.ready = true;
    if (entry.detail) activate(id);
  },
  open: openApp,
  search: showSearch,
  visible: (id) =>
    !stage.classList.contains("peek") && windows.get(id)?.node.hidden === false,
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
  delete $("#panel").dataset.tool;
  $("#panel h2").textContent = title;
  $("#body").innerHTML = content;
  draw();
  $("#panel").showModal();
}
function workList(tool) {
  if (tool === "apps") {
    return (
      ordered()
        .filter((m) => m.kind === "business")
        .map(
          (m) =>
            appButton(m) +
            (m.releases || [])
              .map(
                (f) =>
                  `<button class="featureLink" data-open="${m.id}" data-feature="${f.id}">${icon("corner-down-right")}${esc(f.label)}</button>`,
              )
              .join(""),
        )
        .join("") ||
      "<p>暂无可用的业务应用。获得授权后，应用和已发布的功能会显示在这里。</p>"
    );
  }
  if (!work) return "<p>正在读取任务…</p>";
  const preview = tool === "preview";
  const rows = work[tool];
  if (!rows.length)
    return preview
      ? "<p>暂无可预览的版本。应用构建完成后会显示在这里。</p>"
      : "<p>目前没有需要你确认的事项。</p>";
  return rows
    .map(({ id, title, action, app }) => {
      const label = `<span><strong>${esc(title)}</strong><small>${preview ? "版本 v" : "任务 #"}${id}</small></span>`;
      if (preview)
        return `<a class="workRow" href="/beta/${id}" target="_blank" rel="noopener">${label}预览 ${icon("external-link")}</a>`;
      const target =
        app === 6
          ? `data-open="6" data-locate="${id}"`
          : `data-open="0" data-task="${id}"`;
      return `<button class="workRow" ${target}>${label}${action} ${icon("chevron-right")}</button>`;
    })
    .join("");
}
function showTool(id) {
  const tool = ordered().find((m) => m.kind === "shortcut" && m.id === id);
  if (!tool) return;
  panel(tool.name, workList(id));
  $("#panel").dataset.tool = id;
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
      if (
        appName(m).toLowerCase().includes(q) ||
        m.name.toLowerCase().includes(q)
      )
        hits.push(appButton(m));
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
  applyWall(read("wall", "dusk"));
  $("#profile").textContent = Array.from(user.username)
    .slice(0, 2)
    .join("")
    .toUpperCase();
  $("#profile").title = user.username;
  setMode(read("mode", null));
  followRoute();
}
function updateBadges(tasks) {
  let mark = 0;
  try {
    mark = Number(localStorage["read-" + user.id] || 0);
  } catch {}
  const counts = { 2: 0, 4: 0, 5: 0, 6: 0 };
  const pending = [],
    preview = [];
  for (const t of tasks) {
    if (t.is_task === false) continue;
    const item = { id: t.id, title: t.feature_name || t.title || "未命名需求" };
    if (moduleFor(0) && ["confirming", "waiting"].includes(t.status))
      pending.push({
        ...item,
        app: 0,
        action: t.status === "confirming" ? "确认需求" : "补充需求",
      });
    if (t.logs?.at(-1)?.time > mark) counts[2]++;
    if (["running", "pausing", "paused", "confirming"].includes(t.status))
      counts[5]++;
    if (t.status !== "done" || !t.build) continue;
    if (moduleFor(6)) preview.push(item);
    if (t.published || t.live_pin === t.id) continue;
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
    else if (!v.merged) {
      counts[6]++;
      if (moduleFor(6)) pending.push({ ...item, app: 6, action: "验收" });
    }
  }
  counts.pending = pending.length;
  const next = { pending, preview };
  const tool = $("#panel").dataset.tool;
  const old = work;
  work = next;
  if (
    $("#panel").open &&
    tool &&
    JSON.stringify(old?.[tool]) !== JSON.stringify(next[tool])
  ) {
    $("#body").innerHTML = workList(tool);
    draw();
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
      work = null;
      badges = {};
      for (const [id, entry] of windows)
        if (!moduleFor(id)) {
          dismissWindow(entry, true);
        }
      if ($("#panel").open) $("#panel").close();
      renderDesktop();
    }
    if (user.modules.some((m) => [0, 2, 4, 5, 6].includes(m.id))) {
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
$("#home").onclick = showDesktop;
$("#arrange").onclick = arrange;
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
    (mode === "pro" && moduleFor(3)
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
  if (d.mode) changeMode(d.mode);
  if (d.tool) showTool(d.tool);
  if (d.open != null) {
    const field = ["feature", "task", "locate"].find((k) => d[k]);
    openApp(+d.open, field ? { [field]: +d[field] } : null);
  }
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
  const id = (b) => b.dataset.tool || +b.dataset.open;
  const start = ids.indexOf(id(from)),
    end = ids.indexOf(id(to));
  if (start < 0 || end < 0) return;
  ids.splice(end, 0, ...ids.splice(start, 1));
  order = ids;
  save(layoutKey("order"), order);
  renderDesktop();
  $(
    "#groups [data-" +
      (from.dataset.tool ? "tool" : "open") +
      "='" +
      id(from) +
      "']",
  )?.focus({
    preventScroll: true,
  });
}
$("#groups").onkeydown = (e) => {
  if (e.altKey && ["ArrowLeft", "ArrowRight"].includes(e.key)) {
    e.preventDefault();
    const b = e.target.closest(".grid button");
    if (!b) return;
    move(
      b,
      e.key === "ArrowLeft" ? b.previousElementSibling : b.nextElementSibling,
    );
  }
};
$("#groups").onpointerdown = (e) => {
  const b = e.target.closest(".grid button");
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
  if (user && e.key === key("mode")) changeMode(read("mode", null), false);
});
window.addEventListener("pageshow", (e) => {
  if (e.persisted) location.reload();
});
draw();
clock();
setInterval(clock, 10000);
sync();
