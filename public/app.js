let me;
const launchId = new URLSearchParams(location.search).get("app");
const desk = window !== parent && launchId !== null ? parent.lunaDesk : null;
const loginAgain = () => (desk ? parent : window).location.replace("/login");
if (desk) document.body.classList.add("inApp");

const cache = (() => {
  try {
    const storage = window.localStorage;
    storage.setItem("luna.check", "1");
    storage.removeItem("luna.check");
    return storage;
  } catch {
    return Object.create(null);
  }
})();
const can = (i) => me?.platforms.includes(i);
const COMPONENTS = -2;
const $ = (s) => document.querySelector(s),
  icons = [
    "users",
    "scroll-text",
    "mail",
    "settings",
    "rocket",
    "list-checks",
    "flask-conical",
  ],
  roles = [
    "总指挥",
    "副指挥",
    "指挥官",
    "技术官",
    "管家",
    "副总指挥",
    "测试官",
  ],
  jobs = [
    "沟通需求 · 分派职责",
    "整理需求 · 反驳复核",
    "拆分需求 · 规划步骤",
    "承接任务 · 编码开发",
    "日常聊天 · 咨询解答",
    "质疑初稿 · 修订方案",
    "功能测试 · 缺陷回归",
  ],
  colors = [
    "#7854ed",
    "#3979f3",
    "#f19031",
    "#0cad97",
    "#d35786",
    "#34788b",
    "#ba568c",
  ],
  statusText = {
    running: "进行中",
    pausing: "暂停中",
    paused: "已暂停",
    terminated: "已终止",
    waiting: "待补充",
    confirming: "待确认",
    failed: "执行失败",
    done: "已完成",
  };
icons[COMPONENTS] = "component";
icons[WAREHOUSE] = "archive";
let tasks = [],
  id = 0,
  page = Number(launchId),
  draft = "",
  busy = false,
  version = "",
  timer;
const esc = (s) =>
  String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const icon = (n) => '<i data-lucide="' + n + '"></i>',
  time = (t, date = false) =>
    new Date(t).toLocaleString("zh-CN", {
      ...(date ? { month: "2-digit", day: "2-digit" } : {}),
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
const developmentModes = {
  quick: { name: "快速修改", prep: 1 },
  standard: { name: "标准开发", prep: 3 },
  complex: { name: "复杂项目", prep: 4 },
};
const preparationCount = (t) => developmentModes[t.dev_mode]?.prep ?? 3;
const modeName = (t) => developmentModes[t.dev_mode]?.name || "";
const confirmed = (t) => t.at >= (t.dev_mode === "quick" ? 1 : 2);
function stepRole(t, i) {
  if (t.suite?.indices.includes(i))
    return i === t.at ? (t.suite.triage?.role ?? 6) : 6;
  if (i >= preparationCount(t)) return 3;
  if (i === 3 || (i === 1 && t.review?.coordinate)) return 0;
  if (i === 1 && t.review?.turns % 2 === 0) return 5;
  return i;
}
const activeRole = (t) => (t.butler_pending ? 4 : stepRole(t, t.at));
function avatar(i, size = 68) {
  if (i === 6)
    return `<span class="avatar" aria-hidden="true" style="--size:${size}px;position:relative;background:#ffdae9 url(/reviewer.svg) center/cover;filter:hue-rotate(150deg)"><span style="position:absolute;right:0;bottom:0;background:#187956;color:white;line-height:1;border-radius:50%;font-size:${size * 0.42}px">✓</span></span>`;
  if (i === 5)
    return `<span class="avatar" aria-hidden="true" style="--size:${size}px;background: #c4f4f4 url(/reviewer.svg) center/cover"></span>`;
  if (i === 4)
    return `<span class="avatar" aria-hidden="true" style="--size:${size}px;background: #ffe1eb url(/butler.svg) center/cover"></span>`;
  const x = i % 2 ? "100%" : "0%";
  const y = i >= 2 ? "100%" : "0%";
  return `<span class="avatar" aria-hidden="true" style="--size:${size}px; background-position:${x} ${y}"></span>`;
}
function toast(s) {
  clearTimeout(timer);
  $("#toast").hidden = false;
  $("#toast").textContent = s;
  timer = setTimeout(() => ($("#toast").hidden = true), 3500);
}
function modal(title, html) {
  $("#detail").innerHTML = "<h2>" + esc(title) + "</h2>" + html;
  $("dialog").showModal();
  window.lucide?.createIcons();
}
function team(t) {
  return (
    '<div class="team">' +
    roles
      .map((r, i) => {
        const active = tasks.some(
          (x) => x.status === "running" && activeRole(x) === i,
        );
        return `<button class="card agent" data-role="${i}" style="--accent:${colors[i]}">${avatar(i)}<div><strong>Luna ${r}</strong><p>${jobs[i]}</p><small class="${active ? "working" : ""}">${active ? "执行中" : "待命"}</small></div></button>`;
      })
      .join("") +
    "</div>"
  );
}
const role = (t, i) => roles[stepRole(t, i)];
const moduleDrafts = new Map();
const automatic = new Set();
function businessModule(moduleId) {
  return me.modules.find((m) => m.kind === "business" && m.id === moduleId);
}
function modulePicker(t) {
  const options = me.modules.filter((m) => m.kind === "business");
  const current = businessModule(
    moduleDrafts.has(id) ? moduleDrafts.get(id) : t?.module_id,
  );
  const empty = options.length === 0;
  const label = current?.name || (empty ? "暂无业务模块" : "选择业务模块");
  return `<label class="modulePicker ${current ? "picked" : ""}" title="${esc(empty ? "暂无获授权的业务模块，可直接发送消息" : label)}">
    ${icon("blocks")}<span>${esc(label)}</span>${icon("chevron-down")}
    <select id="chatModule" aria-label="业务模块" ${empty || upgradeFrom === id || (t?.feature && t.status !== "done") ? "disabled" : ""}>
      <option value="">${empty ? "暂无业务模块" : "不关联业务模块"}</option>
      ${options.map((m) => `<option value="${m.id}" ${current?.id === m.id ? "selected" : ""}>${esc(m.name)}</option>`).join("")}
    </select>
  </label>`;
}
document.addEventListener("change", (e) => {
  if (e.target.matches(".releaseFields select")) {
    const row = e.target.closest(".releaseRow");
    const target = businessModule(Number(e.target.value));
    row.querySelector('[data-action="publish"]').disabled = !target;
    row.querySelector(".gateStatus span").textContent = target
      ? "发布时自动校验"
      : "请选择业务模块";
    return;
  }
  if (e.target.id !== "chatModule") return;
  const selected = businessModule(Number(e.target.value));
  moduleDrafts.set(id, selected?.id ?? null);
  const picker = e.target.closest(".modulePicker");
  picker.classList.toggle("picked", !!selected);
  picker.title = picker.querySelector("span").textContent =
    selected?.name || "选择业务模块";
});
// Older tasks have the three standard handoffs and no development mode.
function progressOf(t) {
  const prepCount = preparationCount(t);
  const planned = t.steps.length > prepCount;
  const start = planned ? prepCount : 0;
  const total = t.steps.length - start;
  const completed = Math.max(0, Math.min(total, t.at - start));
  const phase = planned ? "开发" : "需求准备";
  const done = t.status === "done";
  const index = done ? null : t.at;
  if (!done && t.at === t.steps.length)
    return {
      planned,
      start,
      total,
      completed,
      phase,
      done,
      index,
      headline: "Git 自动提交",
      current: "保存开发成果",
      owner: "技术官",
      percent: 100,
    };
  const headline = done
    ? "开发已完成"
    : phase + "第 " + (completed + 1) + " 步，共 " + total + " 步";
  const current =
    (t.review || t.suite?.triage?.role === 0) && t.status === "waiting"
      ? "请告诉我你希望怎样处理"
      : t.review?.coordinate
        ? "总指挥正在核对你的需求"
        : t.status === "confirming"
          ? "请确认方案 V" + t.proposal_no + (t.dev_mode === "quick" ? " 后开始修改" : " 后开始拆分")
          : done
            ? "全部步骤已完成"
            : t.steps[index];
  const owner = done ? "技术官" : role(t, index);
  const percent = total ? Math.round((100 * completed) / total) : 0;
  return {
    planned,
    start,
    total,
    completed,
    phase,
    done,
    index,
    headline,
    current,
    owner,
    percent,
  };
}
function progressLabel(t, i) {
  if (i < t.at) return "已完成";
  if (t.status === "terminated") return i === t.at ? "已终止" : "未执行";
  if (i > t.at) return "待执行";
  return t.status === "running"
    ? i >= preparationCount(t)
      ? t.suite?.indices.includes(i) ? "测试中" : "开发中"
      : "进行中"
    : statusText[t.status];
}
function stepRows(t, start, end) {
  return (
    '<ol class="planRows">' +
    t.steps
      .slice(start, end)
      .map((name, n) => {
        const i = n + start,
          active = i === t.at,
          past = i < t.at;
        return `<li><button data-step="${i}" ${active ? 'aria-current="step"' : ""} class="step ${past ? "past" : active ? "current " + t.status : ""}">
  <span class="num">${n + 1}</span>
  <span class="stepText"><strong>${esc(name)}</strong><span class="owner">${avatar(stepRole(t, i), 23)}Luna ${role(t, i)}</span></span>
  <em>${past ? icon("check") : ""}${progressLabel(t, i)}</em></button></li>`;
      })
      .join("") +
    "</ol>"
  );
}
function taskControls(t) {
  const running = t.status === "running";
  if (t.status === "done" || (running && t.at === t.steps.length)) return "";
  if (t.status === "terminated")
    return '<div class="taskControls stopped">任务已终止，已保存的进度仍可查看</div>';
  const control =
    t.status === "paused"
      ? '<button data-action="resume">' + icon("play") + "继续</button>"
      : running || t.status === "pausing"
        ? '<button data-action="pause" ' +
          (running ? 'title="完成当前步骤后暂停"' : "disabled") +
          ">" +
          icon("pause") +
          (running ? "暂停" : "暂停中") +
          "</button>"
        : "";
  return `<div class="taskControls">${control}<button class="stopTask">${icon("square")}终止</button></div>`;
}
// Count code changes (including repairs) separately from automated checks.
// Weights describe completed milestones, never elapsed time or a probability.
function internalStop(t) {
  if (t.status !== "failed") return "";
  if (t.suite?.indices.includes(t.at) &&
      (t.suite.triage?.fixes >= 2 || t.suite.triage?.revisions >= 2) &&
      t.suite.triage.events?.at(-1)?.detail.endsWith("已达自动修复上限，停止修改。"))
    return "团队已多次修复并重新检查，仍有项目未通过。我已暂停修改，保留当前版本，不会发布。";
  if (t.review?.coordinated && t.error === "内部评审尚未达成一致，已暂停开发。")
    return "团队还没就方案达成一致。我已暂停开发，保留当前方案。";
  return "";
}
function deliveryOf(t) {
  const tests = new Set(t.suite?.indices);
  const dev = t.steps
    .map((_, i) => i)
    .filter((i) => i >= preparationCount(t) && !tests.has(i));
  const completed = dev.filter((i) => i < t.at).length;
  const report = t.suite?.reports.at(-1);
  const matches =
    report?.results.length > 0 &&
    (!t.build || report.digest === t.build.sha256);
  const results = matches ? report.results : [];
  const passed = results.filter((x) => x.ok).length;
  const released = t.status === "done" ? projects.releaseState(t) : null;
  const live = released === "live",
    history = released === "history";
  const accepted = live || history || released === "approved";
  const rejected = released === "rejected";
  const building = !released && t.at === t.steps.length && dev.length > 0;
  const testing = tests.has(t.at) || building;
  const awaiting = t.status === "confirming" || t.status === "waiting";
  const stopped = t.status === "terminated";
  const blocked = rejected || t.status === "failed" || stopped;
  const mode =
    blocked && !stopped
      ? "failed"
      : t.status === "done" && !live
        ? "pending"
        : t.status;
  // 10% confirmation, 10% planning, 35% development, then 15% per gate.
  const step = accepted
    ? 5
    : released
      ? 4
      : testing
        ? 3
        : t.at >= preparationCount(t) ? 2 : t.at >= 2 ? 1 : 0;
  const development =
    20 + Math.floor((35 * completed) / Math.max(dev.length, 1));
  const percent = [0, 10, development, 55, 70, live ? 100 : 85][step];
  let owner = "Luna " + roles[activeRole(t)];
  if (live || history || stopped) owner = "—";
  else if (released)
    owner = can(accepted ? 4 : 6) ? "你" : accepted ? "发布人员" : "验收人员";
  else if (internalStop(t)) owner = "Luna 总指挥";
  else if (awaiting || t.status === "paused") owner = "你";

  const finishedLabels = {
    live: "已上线",
    history: t.published === false ? "已撤回" : "历史版本",
    approved: "等待正式发布",
    rejected: "验收未通过",
    acceptance: "等待人工验收",
  };
  const runningLabel = building
    ? "构建入库中"
    : ["需求评审中", t.at === 3 ? "计划复核中" : "任务拆分中", "功能开发中", "自动测试中"][step];
  const label =
    finishedLabels[released] ||
    (t.status === "running" ? runningLabel : statusText[t.status]);
  const rows = [
    ["需求确认", t.proposal_no ? "方案 V" + t.proposal_no : ""],
    [t.dev_mode === "complex" ? "拆分与复核" : "任务拆分", ""],
    ["功能开发", dev.length ? completed + " / " + dev.length : ""],
    [
      "自动测试",
      results.length
        ? passed + " / " + results.length
        : released
          ? "无匹配报告"
          : "",
    ],
    [rejected ? "验收未通过" : step === 4 ? "等待人工验收" : "人工验收", ""],
    ["正式发布", live || history ? label : ""],
  ];
  return {
    quick: t.dev_mode === "quick",
    step,
    rows,
    mode,
    label,
    owner,
    percent,
    blocked,
    live,
    history,
    released,
    accepted,
    rejected,
    matches,
  };
}
function deliveryActions(t, d) {
  const link = (nav, text, glyph) =>
    `<button class="primary" data-nav="${nav}" data-locate="${t.id}">${icon(glyph)}${text}</button>`;
  if (d.live)
    return businessModule(t.module_id)
      ? `<button class="primary" data-feature="${t.feature || t.id}" data-nav="${t.module_id}">${icon("external-link")}打开正式功能</button>`
      : "";
  if (d.accepted)
    return can(4)
      ? link(4, d.history ? "查看发布记录" : "前往发布", "rocket")
      : "";
  if (d.released && can(6) && t.build)
    return `<button class="primary" data-action="beta_pin" data-id="${t.id}" title="指定并加载当前 BETA 版本">${icon("clipboard-check")}${d.rejected ? "重新验收" : "立即验收"}</button>`;
  return "";
}
function deliveryStages(d) {
  return (
    '<ol class="deliveryStages">' +
    d.rows
      .map(([name, count], i) => {
        if (i === 1 && d.quick) return "";
        const unknown = i === 3 && d.released && !d.matches;
        const state =
          unknown || (i === 5 && d.history)
            ? "unknown"
            : i < d.step || d.live
              ? "complete"
              : i > d.step
                ? "later"
                : d.blocked
                  ? "blocked"
                  : "active";
        const [glyph, hint] = {
          complete: ["check", "已完成"],
          unknown: ["minus", "无当前状态"],
          later: ["", "待执行"],
          active: ["", "当前阶段"],
          blocked: ["alert-circle", "需处理"],
        }[state];
        return `<li class="${state}" ${state === "active" ? 'aria-current="step"' : ""}><span class="deliveryDot" role="img" aria-label="${hint}">${glyph ? icon(glyph) : ""}</span>${name}<span class="deliveryCount">${count}</span></li>`;
      })
      .join("") +
    "</ol>"
  );
}
function timeline(t, inline = false) {
  const linked = businessModule(t.module_id),
    p = progressOf(t),
    d = deliveryOf(t);
  const previous = t.previous && tasks.find((x) => x.id === t.previous);
  const created = t.chat[previous?.chat.length || 0]?.time ?? t.chat[0]?.time;
  const year = created
    ? new Date(created + 8 * 3600000).getUTCFullYear() + "-"
    : "";
  const req = "REQ-" + year + String(t.id).padStart(3, "0");
  const open =
    $(".handoffs")?.open && $(".handoffs")?.dataset.for === String(t.id);
  const prepCount = preparationCount(t);
  const preparation = stepRows(t, 0, prepCount);
  const steps = p.planned
    ? `${stepRows(t, prepCount, t.steps.length)}<details class="handoffs" data-for="${t.id}" ${open ? "open" : ""}><summary>需求准备 <span>${prepCount} / ${prepCount} 已完成</span></summary>${preparation}</details>`
    : preparation +
      `<p class="notPlanned">${t.dev_mode === "quick" ? "确认后直接交给技术官修改，再由测试官验证。" : t.dev_mode === "complex" ? "总指挥复核计划后，这里会列出各阶段的开发步骤。" : "指挥官完成拆分后，这里会列出开发步骤。"}</p>`;
  const report = t.suite?.reports.length || t.suite?.triage?.events?.length;
  const version = t.build ? "v" + t.id : "尚未构建";
  return `<article class="card progress" id="plan" data-requirement="${t.id}"><h2>${icon("list-tree")}当前需求<span class="spacer"></span><button data-nav="5">全部任务 ${icon("chevron-right")}</button></h2>
  <div class="scroll">
    <div class="taskIdentity"><strong title="${esc(t.title)}">${esc(t.title)}</strong></div>
    <div class="deliveryId"><span>${req}</span>${modeName(t) ? "<span>" + modeName(t) + "</span>" : ""}${linked ? "<span>" + esc(linked.name) + "</span>" : ""}</div>
    <div class="stageBox state-${d.mode}" role="status">
      <div class="stageTitle"><strong>整体交付进度</strong><b>${d.percent}%</b></div>
      <div class="meter" role="progressbar" aria-label="整体交付进度" aria-valuenow="${d.percent}" aria-valuemin="0" aria-valuemax="100"><div style="width:${d.percent}%"></div></div>
      ${!d.released ? `<div class="stageNow">${esc(p.current)}</div><div class="deliveryStatus">${d.label} · ${p.planned && p.completed < p.total ? "执行第 " + (p.completed + 1) + " 步，共 " + p.total + " 步" : p.headline}</div>` : ""}
    </div>
    ${deliveryStages(d)}
    <div class="deliveryMeta"><span>当前负责人</span><strong>${d.owner}</strong><span>当前版本</span><strong>${version}</strong></div>
    <div class="deliveryActions">
    ${deliveryActions(t, d)}
    ${report ? '<button class="outline" id="showReport">' + icon("clipboard-list") + "查看测试报告</button>" : ""}
    ${t.summary && t.status !== "confirming" ? '<button class="outline" id="summary">' + icon("file-text") + (confirmed(t) ? "查看最终方案" : "查看需求草稿") + "</button>" : ""}
    </div>
    ${
      p.done
        ? `<details class="deliverySteps"><summary>执行步骤与负责人</summary>${versionInfo(t)}${steps}</details>`
        : `<div class="planLabel">${p.planned ? "执行步骤" : "需求准备"}</div>${versionInfo(t)}${steps}`
    }
  </div>${inline ? "" : taskControls(t)}</article>`;
}
function progressBrief(t, home = false) {
  const p = progressOf(t),
    d = deliveryOf(t);
  const target = home ? 'data-task="' + t.id + '"' : "data-show-plan";
  return `<button ${target} class="progressBrief state-${d.mode}">
 ${avatar(p.done ? 3 : activeRole(t), 34)}
 <span class="briefText">${home ? `<strong>${esc(t.title)}</strong>` : ""}
 <span>${d.label} · 整体交付 ${d.percent}%</span>
 ${p.done ? "" : `<b>${esc(p.current)}${d.owner === "—" ? "" : " · " + d.owner}</b>`}</span>
 <span class="briefLink">查看步骤${icon("chevron-right")}</span></button>`;
}
function hasPlan(t) {
  return (
    !!t &&
    t.is_task !== false &&
    t.status !== "chat" &&
    !t.chat.at(-1)?.chat_only
  );
}
function ongoing() {
  const work = tasks.filter((t) => t.is_task !== false);
  const active = work.filter((t) =>
    ["running", "confirming", "pausing", "paused"].includes(t.status),
  );
  const visible = active.length ? active : work.slice(0, 1);
  if (!visible.length) return "";
  return `<div class="lastPlans"><div>${active.length ? "正在进行" : "最近任务"}</div>${visible.map((t) => progressBrief(t, true)).join("")}</div>`;
}
const drafts = new Map();
let historyQuery = "",
  progressOpen = true;
function switchThread(next) {
  if (upgradeFrom !== next) upgradeFrom = null;
  if (next !== id) {
    drafts.set(id, draft);
    draft = drafts.get(next) || "";
    id = next;
  }
  historyQuery = "";
  progressOpen = true;
  navigate(0);
  if ($(".messages") && !$(".messages .progress, .messages .proposal"))
    $(".messages").scrollTop = $(".messages").scrollHeight;
  if (!next) $(".composer textarea")?.focus();
}
function historyList() {
  // The API returns the newest version first. Show each conversation only once.
  const latest = new Map();
  for (const t of tasks) {
    const key = t.conversation ?? t.id;
    if (!latest.has(key)) latest.set(key, t);
  }
  const query = historyQuery.trim().toLowerCase();
  const matches = [...latest.values()].filter(
    (t) =>
      !query ||
      [t.title, ...t.chat.map((m) => m.text)].some((s) =>
        s.toLowerCase().includes(query),
      ),
  );
  matches.sort(
    (a, b) =>
      (b.pinned || 0) - (a.pinned || 0) ||
      b.chat.at(-1).time - a.chat.at(-1).time,
  );
  const active = tasks.find((t) => t.id === id);
  const midnight = new Date().setHours(0, 0, 0, 0);
  let group = "";
  return (
    matches
      .map((t) => {
        const ts = t.chat.at(-1).time;
        const label = t.pinned
          ? "置顶"
          : ts >= midnight
            ? "今天"
            : ts >= midnight - 86400000
              ? "昨天"
              : ts >= midnight - 6 * 86400000
                ? "最近 7 天"
                : "更早";
        const heading =
          label !== group ? '<div class="dateGroup">' + label + "</div>" : "";
        group = label;
        return (
          heading +
          `<div class="threadRow ${active && (active.conversation ?? active.id) === (t.conversation ?? t.id) ? "selected" : ""}">
    <button class="thread" data-task="${t.id}" title="${esc(t.title)}">${t.pinned ? icon("pin") : ""}<span>${esc(t.title)}</span>${["confirming", "paused", "pausing", "terminated"].includes(t.status) ? '<small class="pendingLabel">' + statusText[t.status] + "</small>" : t.status === "running" ? '<i class="runningDot" title="进行中"></i>' : t.status === "failed" ? icon("circle-alert") : ""}</button>
    <button class="threadMore" data-more="${t.id}" aria-label="管理对话 ${esc(t.title)}" aria-haspopup="true" title="更多操作">${icon("ellipsis")}</button></div>`
        );
      })
      .join("") ||
    '<p class="noThreads">' + (query ? "未找到对话" : "暂无历史对话") + "</p>"
  );
}
function openThreadMenu(b, t) {
  const menu = $("#threadMenu");
  if (!t || !menu) return;
  menu.innerHTML = `<button data-edit="rename">${icon("pencil")}重命名</button>
  <button data-edit="${t.pinned ? "unpin" : "pin"}">${icon(t.pinned ? "pin-off" : "pin")}${t.pinned ? "取消置顶" : "置顶"}</button>
  <button data-edit="delete" class="danger">${icon("trash-2")}删除</button>`;
  window.lucide?.createIcons();
  const rect = b.getBoundingClientRect();
  menu.showPopover();
  menu.style.left =
    Math.max(8, Math.min(innerWidth - menu.offsetWidth - 8, rect.left)) + "px";
  menu.style.top =
    Math.max(
      8,
      Math.min(innerHeight - menu.offsetHeight - 8, rect.bottom + 3),
    ) + "px";
  menu.querySelector("button").focus();
  menu.onclick = (e) => {
    const op = e.target.closest("button")?.dataset.edit;
    if (!op) return;
    menu.hidePopover();
    if (op === "pin" || op === "unpin") {
      editThread(t, op);
      return;
    }
    const rename = op === "rename";
    modal(
      rename ? "重命名对话" : "删除对话？",
      `<div class="adminEditor" data-thread="${t.conversation}">${
        rename
          ? '<label>对话名称<input id="threadTitle" maxlength="60" autocomplete="off" value="' +
            esc(t.title) +
            '"></label>'
          : "<p>将删除「" +
            esc(t.title) +
            "」及其所有历史版本。相关任务、消息和日志会从列表移除，预览和发布链接失效。若业务模块正在使用其中的正式版，该版本也会下线。</p>"
      }
     <div class="error" role="alert"></div><div class="actions"><button id="cancel">取消</button><button id="applyThread" class="primary ${rename ? "" : "danger"}">${rename ? "保存" : "删除"}</button></div></div>`,
    );
    $("#cancel").onclick = () => $("dialog").close();
    $("#applyThread").onclick = () =>
      editThread(t, op, $("#threadTitle")?.value.trim());
    if (rename) {
      const input = $("#threadTitle");
      input.focus();
      input.select();
      input.onkeydown = (e) => {
        if (e.key === "Enter" && !e.isComposing) $("#applyThread").click();
      };
    } else $("#cancel").focus();
  };
}
async function editThread(t, op, title) {
  const control = $("#applyThread");
  const warning = $("#detail [role=alert]");
  if (control) control.disabled = true;
  try {
    if (op === "rename" && !title) throw Error("请输入对话名称");
    const r = await fetch("/api/conversations", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Luna-Request": "workspace",
        "X-Luna-Account": String(me.id),
      },
      body: JSON.stringify({
        op,
        title,
        id: t.conversation,
        revision: t.editRev,
      }),
    });
    if (r.status === 401) {
      location.reload();
      return;
    }
    if (!r.ok)
      throw Error(
        [400, 404, 409].includes(r.status)
          ? await r.text()
          : "无法更新对话，请重试",
      );
    if (control?.isConnected) $("dialog").close();
    await refresh(true);
    if (op === "pin" && $(".history")) $(".history").scrollTop = 0;
    toast(
      {
        rename: "已重命名",
        pin: "已置顶",
        unpin: "已取消置顶",
        delete: "已删除对话",
      }[op],
    );
  } catch (e) {
    if (warning?.isConnected) warning.textContent = e.message;
    else toast(e.message);
  } finally {
    if (control) control.disabled = false;
  }
}
function sidebar() {
  document.body.classList.toggle("conversation", page === 0);
  $("#threads")?.remove();
  if (page !== 0) return;
  $("nav").insertAdjacentHTML(
    "afterend",
    `<div id="threads"><div class="threadTools"><button class="fresh">${icon("message-square-plus")}开启新对话</button><button class="searchThreads" title="搜索对话" aria-label="搜索对话">${icon("search")}</button></div>
 <input id="query" type="search" value="${esc(historyQuery)}" placeholder="搜索对话" aria-label="搜索历史对话" ${historyQuery ? "" : "hidden"}>
 <div class="history">${historyList()}</div><div id="threadMenu" popover="auto"></div></div>`,
  );
  $("#query").oninput = (e) => {
    historyQuery = e.target.value;
    $(".history").innerHTML = historyList();
    window.lucide?.createIcons();
  };
}
function threadHeader(t) {
  return `<div class="threadHead"><button class="mobileNew fresh" title="开启新对话" aria-label="开启新对话">${icon("message-square-plus")}</button><strong>${esc(t?.title || "")}</strong><span class="spacer"></span>
 <button class="crew" title="查看协作团队">${roles.map((r, i) => avatar(i, 33)).join("")}<span>协作团队</span></button>
 ${hasPlan(t) ? '<button id="toggleProgress" title="切换任务进度" aria-expanded="' + progressOpen + '">' + icon("list-checks") + "任务进度</button>" : ""}</div>`;
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  if (b.dataset.more)
    openThreadMenu(
      b,
      tasks.find((t) => t.id === +b.dataset.more),
    );
  if (b.matches(".fresh")) switchThread(0);
  if (b.matches(".crew")) modal("协作团队", team());
  if (b.matches(".searchThreads")) {
    const input = $("#query");
    input.hidden = !input.hidden;
    if (!input.hidden) input.focus();
    else {
      input.value = "";
      input.dispatchEvent(new Event("input"));
    }
  }
  if (b.hasAttribute("data-show-plan")) {
    progressOpen = true;
    render();
    return;
  }
  if (b.id === "toggleProgress") {
    progressOpen = !progressOpen;
    render();
  }
});

function composer(t) {
  if (t?.suite?.triage?.role === 0 && t.status === "waiting")
    return `<form class="composer"><textarea rows="2" maxlength="3500" aria-label="回复测试争议" placeholder="说说你希望看到的结果…">${esc(draft)}</textarea><div class="tools"><span class="reviewHint">回复后我会继续检查</span><span class="spacer"></span><button class="send" type="submit" aria-label="提交说明" disabled>${icon("arrow-up")}</button></div></form>`;
  if (t?.review && t.status === "waiting")
    return `<form class="composer">
<textarea rows="2" maxlength="3500" aria-label="回复争议事项" placeholder="直接告诉我你的选择，也可以提出其他想法…">${esc(draft)}</textarea>
<div class="tools"><span class="reviewHint">我会按你的选择更新方案，再请你确认</span><span class="spacer"></span><button class="send" type="submit" aria-label="提交决定" disabled>${icon("arrow-up")}</button></div></form>`;
  if (hasPlan(t) && ["running", "paused", "pausing"].includes(t.status))
    return `<form class="composer drafting">
    <textarea rows="1" maxlength="3500" aria-label="补充需求草稿" placeholder="记录补充需求，任务结束后可发送…">${esc(draft)}</textarea>
    <span>${icon("pencil-line")}草稿</span></form>`;
  return `<form class="composer">
 ${upgradeFrom === id ? `<div class="upgradeHint">基于 v${id} 开发同一功能的新版本 <button type="button" id="cancelUpgrade">取消</button></div>` : ""}
 <textarea rows="1" maxlength="3500" aria-label="输入需求" placeholder="${t ? "继续与 Luna 对话…" : "给 Luna 发送消息"}" title="Enter 发送，Shift + Enter 换行">${esc(draft)}</textarea>
 <label class="autoDevelop"><input type="checkbox" id="autoDevelop" ${automatic.has(id) ? "checked" : ""}>本次方案就绪后自动开发</label>
 <div class="tools">
 ${modulePicker(t)}
 <button class="add" type="button" title="插入模板" aria-label="插入模板" aria-expanded="false" aria-controls="templates">${icon("plus")}</button>
 <div id="templates" hidden><button type="button" data-insert="页面修改">${icon("panels-top-left")}页面修改</button><button type="button" data-insert="问题反馈">${icon("bug")}问题反馈</button></div>
 <button type="button" class="templateChip" data-insert="需求模板">${icon("file-text")}需求模板</button><button type="button" class="templateChip" data-insert="验收清单">${icon("list-checks")}验收清单</button>
 <span class="spacer"></span>
 <button class="send" type="submit" aria-label="发送" title="发送 (Enter)" disabled>${icon("arrow-up")}</button>
 </div></form>`;
}
function resizeComposer() {
  const field = $(".composer textarea");
  if (!field) return;
  field.style.height = "auto";
  field.style.height = field.scrollHeight + "px";
  const send = $(".composer .send");
  if (send) send.disabled = busy || !field.value.trim();
}
// Format assistant messages only. All model-provided strings remain escaped.
function inlineReply(text) {
  return esc(text).replace(/`([^`\n]+)`|\*\*([^*\n]+)\*\*/g, (_, code, bold) =>
    code !== undefined
      ? "<code>" + code + "</code>"
      : "<strong>" + bold + "</strong>",
  );
}
function replyText(text) {
  const lines = String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n");
  const blocks = [];
  let list = "",
    code = null;
  function endList() {
    if (list) blocks.push("</" + list + ">");
    list = "";
  }
  function endCode() {
    blocks.push("<pre><code>" + esc(code.join("\n")) + "</code></pre>");
    code = null;
  }
  for (const raw of lines) {
    const line = raw.trim();
    if (line.startsWith("```")) {
      endList();
      if (code) endCode();
      else code = [];
      continue;
    }
    if (code) {
      code.push(raw);
      continue;
    }
    const item = line.match(/^(?:(\d{1,3})[.、)]\s*|[-*•]\s+)(.+)$/);
    if (item && !/^\d+\.\d/.test(line)) {
      const type = item[1] ? "ol" : "ul";
      if (list !== type) {
        endList();
        list = type;
        blocks.push("<" + type + ">");
      }
      blocks.push(
        "<li" +
          (item[1] ? ' value="' + item[1] + '"' : "") +
          ">" +
          inlineReply(item[2]) +
          "</li>",
      );
      continue;
    }
    endList();
    if (!line) continue;
    const title =
      line.match(/^#{1,6}\s+(.+)$/) ||
      line.match(/^\*\*([^*]+)\*\*$/) ||
      line.match(
        /^(目标|需求目标|主要功能|功能清单|本次不包含|验收条件|验收标准|开发步骤)[：:]?$/,
      );
    blocks.push(
      title
        ? "<h4>" + inlineReply(title[1]) + "</h4>"
        : "<p>" + inlineReply(line) + "</p>",
    );
  }
  endList();
  if (code) endCode();
  return blocks.join("");
}

function lookupSources(m) {
  if (m.agent !== 4 || !Array.isArray(m.sources)) return "";
  const links = m.sources
    .filter((item) => item.url?.startsWith("https://"))
    .map((item, index) => {
      let domain;
      try {
        domain = new URL(item.url).hostname.replace(/^www\./, "");
      } catch {
        return "";
      }
      const number = m.weather_city ? "" : "[" + (index + 1) + "] ";
      return `<a href="${esc(item.url)}" target="_blank" rel="noopener noreferrer" title="${esc(item.title)} · ${esc(domain)}">${number}${icon("external-link")}${esc(m.weather_city ? item.title : domain + " · " + item.title)}</a>`;
    })
    .join("");
  return links
    ? `<div class="lookupSources"><span>联网查询 · ${time(m.queried_at, true)}</span>${links}</div>`
    : "";
}
function speaker(agent, size = 34) {
  return (
    avatar(agent, size) +
    '<strong class="speaker">Luna ' +
    roles[agent] +
    "</strong>"
  );
}
function activeSpeaker(t) {
  const notice = internalStop(t);
  if (notice)
    return `<div class="message liveAgent" role="status" aria-label="Luna 总指挥">${speaker(0)}<div class="bubble">${esc(notice)}</div></div>`;
  if (["paused", "pausing", "terminated"].includes(t.status))
    return `<div class="taskNotice" role="status">${icon(t.status === "terminated" ? "square" : "pause")}${t.status === "paused" ? "进度已保存，继续后将从当前步骤执行。" : t.status === "pausing" ? "正在完成当前步骤，完成后暂停。" : "任务已终止。发送新需求可开启下一项任务。"}</div>`;
  if (!["running", "failed"].includes(t.status)) return "";
  if (!hasPlan(t))
    return t.status === "failed"
      ? ""
      : `<div class="message liveAgent" role="status">${speaker(activeRole(t))}<div class="bubble">${t.lookup?.kind === "web" ? "正在搜索公开网页…" : t.lookup?.query ? "正在联网查询…" : t.butler_pending ? "正在回复…" : "正在理解你的问题…"}</div></div>`;
  const agent = activeRole(t);
  if (t.at === t.steps.length)
    return `<div class="message liveAgent">${speaker(3)}<div class="bubble">${t.status === "failed" ? "源码已保存，Git 提交未完成。重试时无需重新生成网页。" : "正在提交源码…"}</div></div>`;
  const work = [
    "正在阅读你的消息…",
    "正在整理功能和验收条件…",
    "正在拆分开发步骤…",
    progressOf(t).headline + " · " + t.steps[t.at],
  ];
  const line =
    t.status === "failed"
      ? "「" + t.steps[t.at] + "」未完成。重试会从这一步继续。"
      : t.suite?.triage?.role != null
        ? {
            0: "正在协调测试争议…",
            1: "正在复核验收条件与需求歧义…",
            6: "正在逐项分析失败原因…",
          }[agent]
        : agent === 6
          ? t.suite.cases.length
            ? "正在使用 Edge 测试网页并检查数据隔离…"
            : "正在根据最终方案生成测试用例…"
          : t.review?.coordinate
            ? "正在协调尚未解决的争议…"
            : t.review
              ? `第 ${t.review.turns + 1} 次评审 · ${agent === 5 ? "正在核对需求与验收条件…" : "正在复核副总指挥的意见…"}`
              : t.dev_mode === "complex" && t.at === 3
                ? "正在复核阶段计划、需求覆盖和步骤依赖…"
                : work[agent];
  return `<div class="message liveAgent" role="status" aria-label="Luna ${roles[agent]}">${speaker(agent)}<div class="bubble">${esc(line)}</div></div>`;
}
function testReport(t) {
  const suite = t.suite;
  if (!suite?.reports.length && !suite?.triage?.events?.length) return "";
  return `<section class="reviewBoard" aria-label="测试报告"><div class="reviewHeading">Luna 测试官 · 测试报告<span>${suite.cases.length} 条用例</span></div>
${suite.triage?.events?.length ? `<details class="diagnoses"><summary>失败分析与处理记录<span>${suite.triage.events.length} 条</span></summary><div>${suite.triage.events.map((e) => `<p><b>${e.round ? "第 " + e.round + " 轮" : "环境检查"} · ${roles[e.agent]}</b>${esc(e.detail)}</p>`).join("")}</div></details>` : ""}
${suite.reports
  .map((r, i) => {
    const passed = r.results.filter((x) => x.ok).length;
    return `<details class="${passed === r.results.length ? "sealed" : "contested"}"><summary>第 ${i + 1} 轮 · ${esc(r.digest.slice(0, 10))}<span>${passed} / ${r.results.length} 通过</span></summary><div>${r.results.map((x) => `<p>${x.ok ? "✓" : "✗"} ${esc(x.name)} ${esc(x.error || "")}</p>`).join("")}</div></details>`;
  })
  .join("")}
${suite.original_cases?.length ? `<details><summary>修订前的原始用例</summary><div>${suite.original_cases.map((c) => `<p><b>${esc(c.name)}</b>${c.steps.map((s) => esc([s.op, s.selector, s.value].join(" "))).join(" → ")}</p>`).join("")}</div></details>` : ""}
<details><summary>用例与条款对应关系</summary><div>${suite.cases.map((c) => `<p><b>${esc(c.kind)}</b>${esc(c.name)} · 条款 ${c.covers.map((id) => esc(t.board?.[id - 1]?.dimension || String(id))).join("、")}<br>${c.steps.map((s) => esc([s.op, s.selector, s.value].join(" "))).join(" → ")}</p>`).join("")}</div></details></section>`;
}
function reviewBoard(t) {
  if (!t.board?.length) return "";
  const locked = t.board.filter((x) => x.locked).length;
  const entries = t.board.map((x, i) => {
    const state = x.locked
      ? x.disputed
        ? "已采纳"
        : "已确认"
      : x.question && t.status === "waiting"
        ? "待你决定"
        : x.disputed
          ? "有争议"
          : "待确认";
    const key = t.id + "-" + i;
    const expanded = $(`[data-clause="${key}"]`)?.open ?? Boolean(x.question);
    return `<details data-clause="${key}" class="${x.locked ? "sealed" : x.disputed ? "contested" : ""}" ${expanded ? "open" : ""}>
<summary>${esc(x.dimension)}<span>${state}</span></summary>
<div>${esc(x.clause)}
${[
  ["副指挥", x.deputy],
  ["副总指挥", x.reviewer],
  ["总指挥", x.chief],
]
  .filter(([, v]) => v)
  .map(([name, v]) => `<p><b>${name}</b>${esc(v)}</p>`)
  .join("")}
${x.question ? `<p class="decision">${esc(x.question)}</p>` : ""}</div></details>`;
  });
  return `<section class="reviewBoard" aria-label="逐项评审"><div class="reviewHeading">逐项评审 <span>已锁定 ${locked} / ${entries.length}</span></div>${entries.join("")}</section>`;
}
function proposalCard(t, review) {
  const quick = t.dev_mode === "quick";
  const expanded = $(`[data-proposal="${t.id}"] > details`)?.open;
  const moduleName =
    businessModule(t.module_id)?.name ||
    (t.module_unavailable ? "模块不可用" : "暂未关联业务模块");
  return `<section class="proposal" aria-label="需求确认" data-proposal="${t.id}">
    <div class="proposalTop">${icon("clipboard-check")}需求确认 <span>V${t.proposal_no}</span><small>待确认</small></div>
    <h3>${esc(t.title)}</h3>
    <div class="proposalModule">${icon("blocks")}${modeName(t) ? modeName(t) + " · " : ""}${esc(moduleName)}</div>
    <div class="reply">${replyText(t.summary)}</div>
    ${quick ? `<div class="reviewed">${avatar(0, 25)}总指挥已整理本次修改范围</div>` :
    `<div class="reviewed">${avatar(1, 25)}${avatar(5, 25)}副指挥与副总指挥已达成一致</div>
    ${reviewBoard(t)}<details ${expanded ? "open" : ""}><summary>查看评审过程</summary>${review}</details>`}
    <div class="proposalActions"><small>${quick ? "确认后直接修改并回归测试" : t.dev_mode === "complex" ? "确认后分阶段拆分，复核通过后开发" : "确认后将拆分任务并开始开发"}</small>
      <button class="outline" id="reviseProposal">修改需求</button>
      <button class="primary" data-action="confirm" data-id="${t.id}">${icon("check")}确认并开发</button>
    </div>
  </section>`;
}
function chat(t) {
  const header = threadHeader(t);
  if (!t)
    return `<article class="card chat">${header}<div class="startChat"><div class="welcome"><h3>你好，我是 Luna</h3><p>今天想和团队一起做点什么？</p></div>${composer()}${ongoing()}</div></article>`;
  const diagnostics = new Set(t.suite?.triage?.events?.map((e) => e.detail));
  const rows = t.chat.map((m, i) =>
    !m.user && diagnostics.has(m.text)
      ? ""
      : `<div class="message ${m.user ? "mine" : m.agent === 0 ? "handoff" : ""}" aria-label="${m.user ? "我" : "Luna " + roles[m.agent ?? 0]}">
 ${m.user ? "" : speaker(m.agent ?? 0, m.agent === 0 ? 24 : 34)}<div class="bubble${m.user ? "" : " reply"}">${m.user ? esc(m.text) : replyText(m.text) + lookupSources(m)}</div>
 <div class="options"><button type="button" data-copy="${i}" aria-label="复制消息" title="复制消息">${icon("copy")}</button><time>${time(m.time)}</time></div>
 </div>`,
  );
  const deciding =
    t.status === "waiting" && (t.review || t.suite?.triage?.role === 0);
  const pending = t.status === "confirming";
  let messages = pending
    ? rows.slice(0, t.review_start).join("") +
      proposalCard(t, rows.slice(t.review_start).join(""))
    : rows.join("") + (t.review ? reviewBoard(t) : "");
  if (t.at >= 2 && t.proposal_no && t.review_start != null) {
    const start = t.review_start;
    const end = t.chat.findIndex(
      (m, i) =>
        i > start + 1 && m.agent === 0 && m.text.includes("**最终方案**"),
    );
    if (end > start + 2) {
      const open = $(`[data-discussion="${t.id}"]`)?.open;
      messages =
        rows.slice(0, start).join("") +
        `<details class="discussion" data-discussion="${t.id}" ${open ? "open" : ""}><summary>${avatar(1, 24)}${avatar(5, 24)}需求整理与双向评审 · ${t.chat.slice(start + 2, end).filter((m) => [1, 5].includes(m.agent)).length} 次评审${icon("chevron-down")}</summary>${reviewBoard(t)}${rows.slice(start, end).join("")}</details>` +
        rows.slice(end).join("");
    }
  }
  if (deciding) {
    // Older tasks may contain raw review notes as their last message.
    const last = t.chat.at(-1);
    const question = last?.decision_prompt
      ? rows.at(-1)
      : `<div class="message handoff" aria-label="Luna 总指挥">${speaker(0, 24)}<div class="bubble reply">我想确认一下，完成这项操作后，你希望看到什么结果？可以举个例子。</div></div>`;
    messages =
      rows
        .slice(0, -1)
        .filter((_, i) => t.chat[i].user || t.chat[i].decision_prompt)
        .join("") + question;
  } else if (t.review && !pending && t.review_start != null) {
    messages =
      rows.slice(0, t.review_start).join("") +
      rows
        .slice(t.review_start)
        .filter(
          (_, i) =>
            t.chat[t.review_start + i].user ||
            t.chat[t.review_start + i].decision_prompt,
        )
        .join("");
  }
  let bottom;
  if (t.status === "done") {
    const next = progressOpen ? "" : deliveryActions(t, deliveryOf(t));
    bottom =
      `<div class="bar">${next}<a class="outline" href="/beta/${t.id}" target="_blank" rel="noopener">${icon("play")}预览成果</a></div>` +
      composer(t);
  } else if (pending || (t.status === "running" && !hasPlan(t))) bottom = "";
  else bottom = composer(t);
  const inline = matchMedia("(max-width:899px)").matches;
  const plan =
    t.summary && !pending && hasPlan(t) && !progressOpen
      ? `<button id="summary" class="planLink">${icon("file-text")}${confirmed(t) ? "查看最终方案" : "查看需求草稿"}${t.proposal_no && confirmed(t) ? " · V" + t.proposal_no : ""}${icon("chevron-right")}</button>`
      : "";
  const controls = inline && hasPlan(t) && progressOpen ? taskControls(t) : "";
  return `<article class="card chat">${header}<div class="messages" role="log">${messages}${deciding ? "" : testReport(t)}${activeSpeaker(t)}
 ${t.error && t.status === "failed" && !internalStop(t) ? '<p class="error">' + esc(t.error) + '</p><button class="outline" data-action="retry">重试</button>' : ""}${hasPlan(t) && inline && progressOpen ? timeline(t, true) : ""}</div>${controls ? `<div class="compactControls">${plan}${controls}</div>` : plan}${progressOpen || !hasPlan(t) ? "" : progressBrief(t)}${bottom}</article>`;
}
document.addEventListener("click", async (e) => {
  const button = e.target.closest("button");
  const menu = $("#templates");
  if (menu) {
    const open = button?.matches(".add") && menu.hidden;
    menu.hidden = !open;
    $(".add").setAttribute("aria-expanded", String(open));
    if (open) menu.querySelector("button").focus();
  }
  if (!button) return;

  if (button.dataset.insert) {
    const field = $(".composer textarea");
    const text = {
      需求模板: "目标：\n使用场景：\n主要功能：",
      验收清单: "验收清单：\n- \n- ",
      页面修改: "修改位置：\n期望效果：\n需要保留的内容：",
      问题反馈: "遇到的问题：\n复现步骤：\n预期行为：",
    }[button.dataset.insert];
    if (
      field.value.length +
        text.length -
        field.selectionEnd +
        field.selectionStart >
      field.maxLength
    ) {
      toast("已达到输入长度限制");
      return;
    }
    field.setRangeText(text, field.selectionStart, field.selectionEnd, "end");
    draft = field.value;
    field.focus();
    resizeComposer();
  }
  if (button.dataset.copy !== undefined) {
    const message = tasks.find((x) => x.id === id)?.chat[
      Number(button.dataset.copy)
    ];
    if (!message) return;
    try {
      await navigator.clipboard.writeText(message.text);
      button.innerHTML = icon("check");
      window.lucide?.createIcons();
      setTimeout(() => {
        button.innerHTML = icon("copy");
        window.lucide?.createIcons();
      }, 1500);
    } catch {
      toast("无法复制，请选择文字手动复制");
    }
  }
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && $("#templates") && !$("#templates").hidden) {
    $("#templates").hidden = true;
    $(".add").setAttribute("aria-expanded", "false");
    $(".add").focus();
  }
});
window.addEventListener("resize", resizeComposer);
async function loadModels() {
  const box = $("#models");
  try {
    const response = await fetch("/api/models");
    if (!response.ok) throw Error();
    const data = await response.json();
    if (!box.isConnected) return;
    box.innerHTML = data.roles
      .map((r) => {
        const i = r.role;
        return `<div class="card model" data-index="${i}">
 <div class="modelhead">${avatar(i, 50)}<div><strong>Luna ${roles[i]}</strong><p>${jobs[i]}</p></div><span class="spacer"></span><span class="source"></span></div>
 <div class="fields"><label>使用模型<select>${i === 5 && data.reviewerModel ? `<option value="${esc(data.reviewerModel)}" ${r.model === data.reviewerModel ? "selected" : ""}>Codex（本机 CLI）</option>` : ""}${data.models.map((m) => `<option ${m === r.model ? "selected" : ""}>${esc(m)}</option>`).join("")}</select></label>
 ${i === 5 ? '<p class="codexInfo" hidden>使用本机 Codex 登录账号。评审内容会发送至 OpenAI，消耗账号额度。</p>' : ""}
 <label>API 密钥<input type="password" autocomplete="new-password" maxlength="512" spellcheck="false" aria-label="Luna ${roles[i]} API 密钥"></label></div>
 <div class="actions"><button class="reset">恢复默认密钥</button><span class="spacer"></span><button class="outline test">${icon("plug-zap")}测试连接</button><button class="primary save">保存</button></div>
 <div class="result" role="status"></div>
 </div>`;
      })
      .join("");
    window.lucide?.createIcons();
    for (const card of box.children) {
      const r = data.roles[+card.dataset.index],
        find = (q) => card.querySelector(q);
      const input = find("input"),
        select = find("select"),
        resetBtn = find(".reset"),
        result = find(".result"),
        source = find(".source");
      let reset = false;
      function update() {
        const local = select.value === data.reviewerModel;
        if (local) {
          input.value = "";
          reset = false;
        }
        input.closest("label").hidden = local;
        if (find(".codexInfo")) find(".codexInfo").hidden = !local;
        const entered = !!input.value.trim();
        source.textContent = local
          ? "本机登录"
          : entered
            ? "新密钥待保存"
            : reset
              ? "待恢复"
              : r.custom
                ? "独立密钥"
                : data.hasDefault
                  ? "默认密钥"
                  : "未配置";
        input.placeholder = reset
          ? "将使用默认密钥"
          : r.custom || data.hasDefault
            ? "留空保留现有密钥"
            : "请输入 API 密钥";
        resetBtn.hidden = local || !r.custom || !data.hasDefault || entered;
        resetBtn.textContent = reset ? "取消恢复" : "恢复默认密钥";
        result.className = "result";
        result.textContent =
          entered || reset || select.value !== r.model ? "更改尚未保存" : "";
      }
      input.oninput = () => {
        reset = false;
        update();
      };
      select.onchange = update;
      resetBtn.onclick = () => {
        reset = !reset;
        update();
      };
      async function send(test) {
        const body = {
          role: r.role,
          revision: r.revision,
          model: select.value,
          key: input.value.trim(),
          reset,
        };
        const controls = card.querySelectorAll("button,input,select");
        controls.forEach((x) => (x.disabled = true));
        result.textContent = test ? "正在测试连接…" : "正在保存…";
        result.className = "result";
        try {
          const res = await fetch("/api/models" + (test ? "/test" : ""), {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-Luna-Request": "workspace",
            },
            body: JSON.stringify(body),
          });
          if (!res.ok)
            throw Error(
              res.status === 400 ? await res.text() : "请求失败，请检查服务",
            );
          const answer = await res.json();
          if (test) {
            const dirty = body.model !== r.model || body.key || reset;
            result.textContent =
              "连接成功 · " +
              answer.ms +
              " ms" +
              (dirty ? " · 更改尚未保存" : "");
          } else {
            r.model = body.model;
            r.revision = answer.revision;
            r.custom = !reset && (!!body.key || r.custom);
            reset = false;
            input.value = "";
            update();
            result.textContent = "已保存，下次调用生效";
          }
          result.classList.add("success");
        } catch (e) {
          result.classList.add("error");
          result.textContent = e.message;
        } finally {
          controls.forEach((x) => (x.disabled = false));
        }
      }
      find(".test").onclick = () => send(true);
      find(".save").onclick = () => send(false);
      update();
    }
  } catch {
    box.innerHTML =
      '<p class="error">无法读取配置 <button data-nav="3">重新加载</button></p>';
  }
}
function settings() {
  return `<div class="configTitle"><h2>${icon("sliders-horizontal")}模型配置</h2><p>每个角色单独保存。测试连接使用当前选择的模型，会消耗少量额度。</p></div><div id="models">正在加载模型配置…</div><article class="card records">${records()}</article>`;
}
function versionInfo(t) {
  const v = t.git;
  if (!v?.branch) return "";
  const hash = (id) => `<code title="${esc(id)}">${esc(id.slice(0, 8))}</code>`;
  return `<div class="versionInfo">${icon("git-branch")}<code>${esc(v.branch)}</code>
    ${v.commit ? icon("git-commit-horizontal") + hash(v.commit) : "开发中"}
    ${v.merged ? icon("git-merge") + "main " + hash(v.merged) : ""}</div>`;
}
function releaseRow(t) {
  const v = t.git || {};
  const pinned = t.beta_pin === t.id;
  const verified = pinned && !!t.build && t.verified === t.build.sha256;
  const pass =
    !!v.commit &&
    v.approved === v.commit &&
    !v.rejected &&
    !!t.build &&
    t.qa_digest === t.build.sha256;
  const eligible = pass && (!!v.merged || verified);
  const feature = t.feature || t.id;
  const target = businessModule(t.module_id);
  const current = target?.releases?.find(
    (r) => r.id === feature && r.build === t.id,
  );
  const options = me.modules.filter((m) => m.kind === "business");
  const canBind = !t.module_id && !t.module_unavailable && options.length > 0;
  const reason =
    !eligible && !t.published
      ? pass
        ? "请重新 Pin 并加载已验收版本"
        : "等待 BETA 加载和测试通过"
      : !target
        ? canBind
          ? "请选择业务模块"
          : "暂无可用业务模块或无访问权限"
        : t.published
          ? current
            ? "已上线 · " + esc(current.label)
            : "历史版本 · 可切换正式 Pin"
          : t.live_pin
            ? "正式 Pin 将从 v" + t.live_pin + " 切换至 v" + t.id
            : "发布时自动校验";
  const fields =
    page === 4 && !t.published && pass && (target || canBind)
      ? `<div class="releaseFields">${canBind ? `<label>发布到<select id="target-${t.id}"><option value="">请选择业务模块</option>${options.map((m) => `<option value="${m.id}">${esc(m.name)}</option>`).join("")}</select></label>` : ""}
     <div class="menuPreview">菜单名称<strong>${esc(t.feature_name || "功能 #" + t.id)}</strong></div></div>`
      : "";
  const state = v.merged
    ? "merged"
    : t.published
      ? "legacy"
      : pass
        ? "pass"
        : v.rejected
          ? "fail"
          : "pending";
  const label = {
    merged: current ? "已上线" : t.published ? "历史版本" : "已合并 · 已撤回",
    legacy: "历史发布",
    pass: "测试通过",
    fail: "测试未通过 · 分支已保留",
    pending: "待测试",
  }[state];
  const actionButton = (op, label, primary = false, disabled = false) =>
    `<button class="${primary ? "primary" : "outline"}" data-id="${t.id}" data-action="${op}" ${disabled ? "disabled" : ""}>${label}</button>`;
  let controls = `<a target="_blank" rel="noopener" href="/beta/${t.id}">查看产物 ${icon("external-link")}</a>`;
  if (page === 6) {
    controls += actionButton(
      "beta_pin",
      pinned ? "重新加载" : "Pin 并加载",
      !verified,
    );
    if (verified && (!v.merged || !t.qa_digest) && !t.published) {
      if (!v.rejected) controls += actionButton("beta_fail", "测试不通过");
      if (!pass)
        controls += actionButton(
          "beta_pass",
          v.rejected ? "复测通过" : "测试通过",
          true,
        );
    }
    if (eligible || t.published)
      controls += '<button class="outline" data-nav="4">前往发布 →</button>';
  } else if (t.published) {
    if (current)
      controls += `<button class="outline" data-feature="${feature}" data-nav="${target.id}">打开业务模块</button>`;
    else if (target && pass && v.merged)
      controls += actionButton("rollback", "切换正式 Pin 至 v" + t.id, true);
    controls +=
      `<a target="_blank" rel="noopener" href="/live/${t.id}">个人链接</a>` +
      actionButton("withdraw", "撤回发布");
  } else {
    if (!eligible)
      controls +=
        '<button class="outline" data-nav="6">前往 BETA 测试</button>';
    controls += actionButton(
      "publish",
      v.merged ? "重新发布正式版" : "发布正式版",
      true,
      !eligible || !target,
    );
  }
  return `<div id="release-${t.id}" class="row releaseRow"><div class="releaseMeta">
  <button data-task="${t.id}"><strong>#${t.id}　${esc(t.title)}</strong></button>
  <p>${time(t.chat.find((m) => !m.chat_only)?.time || t.chat[0].time, true)} <span class="review ${state}">${label}</span></p>
  ${versionInfo(t) || "<p>历史版本 · 首次登记测试时将创建分支并提交</p>"}
  ${buildSummary(t)}${page === 6 ? testReport(t) : ""}
  ${page === 6 ? `<p>${verified ? "运行版本已验证" : pinned ? "待重新加载验证" : "尚未指定此版本"} · ${pass ? "质量测试通过" : "请加载后按需求验收"}</p>` : ""}
  ${page === 4 ? `<div class="gateStatus ${current ? "ready" : ""}" role="status"><b>${esc(target?.name || "发布门控")}</b><span>${reason}</span></div>${fields}` : ""}
  </div><div class="releaseActions">${controls}${upgradeButton(t)}</div></div>`;
}

function emptyRecords() {
  const copy = {
    1: ["暂无运行日志", "团队开始处理需求后，这里会显示每一步的执行记录。"],
    2: ["暂无消息", "任务有新进展时，你会在这里看到通知。"],
    4: ["暂无可发布的网页", "开发完成后，请先在 BETA 平台验收，再合并发布。"],
    5: ["暂无需求与任务", "Luna 识别到业务需求后，会在这里显示任务进度。"],
    6: [
      "暂无待测试的网页",
      "技术官提交网页后，你可以在这里预览并记录测试结果。",
    ],
  }[page];
  return `<div class="empty blankState">${icon(icons[page])}<strong>${copy[0]}</strong><p>${copy[1]}</p></div>`;
}
function records() {
  if (page === 3)
    return [
      ["运行环境", "本机工作空间 · Rust / Axum"],
      ["数据库", "PostgreSQL · 127.0.0.1:15432"],
      ["网页服务", location.origin],
      ["通知", '<button class="outline" id="read">全部标为已读</button>'],
    ]
      .map(
        ([k, v]) =>
          '<div class="row"><b>' +
          k +
          '</b><span class="spacer"></span>' +
          v +
          "</div>",
      )
      .join("");
  if (page <= 2)
    return tasks
      .flatMap((t) =>
        (page === 2 ? t.logs.slice(-1) : t.logs).map((l) => ({ ...l, t })),
      )
      .sort((a, b) => b.time - a.time)
      .map(
        (l) =>
          `<button class="row" data-task="${l.t.id}">${avatar(l.role, 40)}<div><strong>${esc(l.t.title)}</strong><p>Luna ${roles[l.role]} · ${esc(l.text)}</p></div><span class="spacer"></span>${time(l.time, true)}${icon("chevron-right")}</button>`,
      )
      .join("");
  return tasks
    .filter((t) => t.is_task !== false && t.status === "done")
    .map(releaseRow)
    .join("");
}
function moduleTag(kind) {
  return kind === "base"
    ? '<span class="moduleTag">底座</span>'
    : '<span class="moduleTag business">业务</span>';
}
async function loadComponents() {
  const host = $("#componentLibrary");
  try {
    const response = await fetch("/api/components");
    if (!response.ok) throw Error();
    const items = await response.json();
    if (!host.isConnected) return;
    items.sort((a, b) => Number(!!b.library) - Number(!!a.library));
    const categories = ["全部", ...new Set(items.map((item) => item.category))];
    host.innerHTML = `<div class="componentTools"><div class="tabs">${categories.map((name, i) => `<button data-category="${i}" class="${i ? "" : "chosen"}">${esc(name)}</button>`).join("")}</div>
      <input type="search" aria-label="搜索组件" placeholder="搜索组件"></div>
      <div class="componentGrid"></div>`;
    const grid = host.querySelector(".componentGrid"),
      search = host.querySelector("input");
    let category = 0;
    function draw() {
      grid.innerHTML =
        items
          .map(({ name, category: group, html, library }, index) => {
            if (
              (category && group !== categories[category]) ||
              ![name, group, library]
                .join(" ")
                .toLowerCase()
                .includes(search.value.trim().toLowerCase())
            )
              return "";
            const demo = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'"><body style="margin:0;${library ? "" : "display:grid;place-items:center;"}box-sizing:border-box;min-height:100vh;padding:12px">${html}</body>`;
            return `<article class="card componentTile ${library ? "businessTile" : ""}">
          <iframe sandbox="${library === "Grid.js" ? "allow-scripts" : ""}" title="${esc(name)}预览" srcdoc="${esc(demo)}"></iframe>
          <div><strong>${esc(name)}</strong>${library ? `<small>${esc(library)}</small>` : ""}<button data-source="${index}">查看代码</button></div>
        </article>`;
          })
          .join("") || '<p class="empty">没有匹配的组件</p>';
    }
    search.oninput = draw;
    host.onclick = (e) => {
      const button = e.target.closest("button");
      if (!button) return;
      if (button.dataset.category != null) {
        category = Number(button.dataset.category);
        host.querySelector(".chosen").classList.remove("chosen");
        button.classList.add("chosen");
        draw();
      } else if (button.dataset.source != null) {
        const item = items[button.dataset.source];
        modal(
          item.name,
          `${item.library ? `<p><a href="${esc(item.repo)}" target="_blank" rel="noopener noreferrer">${esc(item.library)} ${esc(item.version)} ↗</a> · MIT · 示例数据</p><p>代码包含离线依赖，可直接粘贴到 HTML 页面中。</p>` : ""}
          <textarea id="componentSource" readonly spellcheck="false" aria-label="HTML 代码">${esc(item.html)}</textarea>
          <div class="actions"><button id="copyComponent" class="primary">复制代码</button></div>`,
        );
        $("#copyComponent").onclick = async function () {
          const source = $("#componentSource");
          source.select();
          try {
            if (navigator.clipboard)
              await navigator.clipboard.writeText(source.value);
            else if (!document.execCommand("copy")) throw Error();
            this.textContent = "已复制";
          } catch {
            this.textContent = "已选中，请手动复制";
          }
        };
      }
    };
    draw();
  } catch {
    host.innerHTML =
      '<p class="error">组件加载失败 <button data-nav="-2">重试</button></p>';
  }
}
const selectedFeatures = new Map();
let foldedModule = null;
function activeFeature(m) {
  return (
    m?.releases?.find((r) => r.id === selectedFeatures.get(m.id)) ||
    m?.releases?.[0]
  );
}
function renderNavigation() {
  $("nav").innerHTML = me.modules
    .filter((m) => !desk || m.id === page)
    .map(({ id: i, name, kind, releases }) => {
      const hasMenu = kind === "business" && releases?.length;
      const open = hasMenu && page === i && foldedModule !== i;
      const toggle = hasMenu ? `aria-expanded="${!!open}"` : "";
      const parent = `<button title="${esc(name)}" data-nav="${i}" ${toggle} class="${page === i ? "active" : ""}">${icon(icons[i] || "blocks")}<span class="navName">${esc(name)}</span>${moduleTag(kind)}</button>`;
      if (!open) return parent;
      return (
        parent +
        `<div class="featureMenu" role="group" aria-label="${esc(name)}功能">${releases.map((r) => `<button data-feature="${r.id}" ${selectedFeatures.get(i) === r.id ? 'aria-current="page"' : ""} title="${esc(r.label)} · #${r.id}"><span class="navName">${esc(r.label)}</span></button>`).join("")}</div>`
      );
    })
    .join("");
  window.lucide?.createIcons();
}
function businessPage(m, active) {
  if (!active)
    return `<article class="card businessPage"><h2>${icon("blocks")}模块说明 ${moduleTag(m.kind)}</h2><p>${esc(m.description || "暂无说明")}</p><div class="empty">此模块暂无正式版</div></article>`;
  const url = "/business/" + m.id + "?feature=" + active.id;
  return `<article class="businessPage liveFeature"><iframe title="${esc(active.label)}正式版" sandbox="allow-scripts" src="${url}"></iframe></article>`;
}
function render() {
  const t = tasks.find((x) => x.id === id),
    old = $(".messages"),
    proposalScroll = old?.querySelector(`[data-proposal="${id}"]`)
      ? old.scrollTop
      : null,
    scroll =
      old && old.scrollHeight - old.scrollTop - old.clientHeight > 30
        ? old.scrollTop
        : null,
    focus = document.activeElement?.matches(".chat textarea"),
    pos = $("textarea")?.selectionStart;
  if (!me) return;
  if (!can(page)) {
    if (desk) {
      document.body.replaceChildren();
      desk.desktop();
      return;
    }
    page = me.modules[0]?.id ?? -1;
  }
  if (desk) document.body.classList.toggle("noSide", page !== 0 && page < 7);
  const current = me.modules.find((m) => m.id === page);
  const feature = activeFeature(current);
  if (feature) selectedFeatures.set(page, feature.id);
  $("#page").textContent =
    desk && page === 0
      ? "历史对话"
      : feature?.label || current?.name || "工作空间";
  $("header span.crumb").textContent = feature ? current.name : "工作空间";
  $("#openFeature")?.remove();
  if (feature)
    $("#page").insertAdjacentHTML(
      "afterend",
      `<a id="openFeature" target="_blank" rel="noopener" title="独立打开 · 正式 Pin v${feature.build} · SHA-256 ${esc(feature.digest?.slice(0, 12))}" aria-label="独立打开" href="/business/${page}?feature=${feature.id}">${icon("external-link")}</a>`,
    );
  $("#bell").hidden = !can(2);
  $("header .me").disabled = !can(3);
  const searching = document.activeElement?.id === "query",
    historyScroll = $(".history")?.scrollTop || 0;
  sidebar();
  if ($(".history")) $(".history").scrollTop = historyScroll;
  if (searching) $("#query")?.focus();
  if (page === -1) {
    $("nav").replaceChildren();
    $("main").innerHTML =
      '<article class="card empty">当前角色尚未获分配平台，请联系管理员。</article>';
    window.lucide?.createIcons();
    return;
  }
  renderNavigation();
  $("#bell").classList.toggle(
    "unread",
    tasks.some(
      (t) => t.logs.at(-1)?.time > Number(cache["read-" + me.id] || 0),
    ),
  );
  if (page !== 4) githubPanel.leave();
  const savedPanel =
    t && $(`#plan[data-requirement="${t.id}"] .scroll`)?.scrollTop;
  const panelVisible =
    hasPlan(t) && progressOpen && !matchMedia("(max-width:899px)").matches;
  $("main").innerHTML =
    (page === 0 || page === 5 || feature
      ? ""
      : `<div class="heading"><h1>${esc(current.name)}</h1></div>`) +
    (page === 4 && me.id === 1 && me.admin && location.hostname === "127.0.0.1"
      ? githubPanel.view()
      : current.kind === "business"
      ? businessPage(current, feature)
      : page === WAREHOUSE
        ? '<div id="warehouse">正在读取版本仓库…</div>'
        : page === COMPONENTS
          ? '<div id="componentLibrary">正在加载组件…</div>'
          : page === 5
            ? projects.view()
            : page === 3
              ? settingsPage()
              : page
                ? '<article class="card records">' +
                  (records() || emptyRecords()) +
                  "</article>"
                : `<div class="workspace ${panelVisible ? "withProgress" : ""}">${chat(t)}${panelVisible ? timeline(t) : ""}</div>`);
  window.lucide?.createIcons();
  for (const b of document.querySelectorAll("main [data-nav]"))
    if (!can(+b.dataset.nav)) b.remove();
  if (!can(6))
    document
      .querySelectorAll('main a[href^="/beta/"]')
      .forEach((a) => a.remove());
  if (!can(0) && !can(5))
    document
      .querySelectorAll("[data-task]")
      .forEach((b) => (b.disabled = true));
  if (page === 4) githubPanel.mount();
  if (page === COMPONENTS) loadComponents();
  if (page === 5) projects.restore();
  if (page === WAREHOUSE) loadWarehouse();
  if (page === 3) {
    if (sectionName === "models") loadModels();
    else if (sectionName === "agents" && me.admin) agentHub.load();
    else loadDirectory();
  }
  resizeComposer();
  if ($(".messages"))
    $(".messages").scrollTop = scroll ?? $(".messages").scrollHeight;
  const inlinePlan = $(".messages .progress");
  if (savedPanel && !inlinePlan && $("#plan .scroll"))
    $("#plan .scroll").scrollTop = savedPanel;
  if (
    $(".messages") &&
    t?.status === "waiting" &&
    (t.review || t.suite?.triage?.role === 0)
  ) {
    $(".messages .message.handoff:last-of-type")?.scrollIntoView({
      block: "center",
    });
  } else if ($(".messages .proposal")) {
    if (proposalScroll !== null) $(".messages").scrollTop = proposalScroll;
    else $(".messages .proposal").scrollIntoView({ block: "start" });
  } else if (inlinePlan) {
    const messages = $(".messages");
    const live = $(".messages .liveAgent");
    const anchor =
      (live && t.chat.at(-1)?.agent === 0 && live.previousElementSibling) ||
      $(".messages .message:last-of-type") ||
      inlinePlan;
    messages.scrollTop +=
      anchor.getBoundingClientRect().top -
      messages.getBoundingClientRect().top -
      8;
  }
  if (focus && $("textarea")) {
    $("textarea").focus();
    $("textarea").setSelectionRange(pos, pos);
  }
}
const phone = matchMedia("(max-width:619px)");
function updateNavigation() {
  const compact = phone.matches
    ? !document.body.classList.contains("mobile")
    : document.body.classList.contains("collapse");
  document.body.classList.toggle("rail", compact);
  $("#menu").setAttribute("aria-expanded", String(!compact));
  $("#menu").title = compact ? "展开导航" : "收起为图标栏";
}
phone.addEventListener("change", updateNavigation);
updateNavigation();
function navigate(n) {
  if (!can(n)) return;
  foldedModule = null;
  page = n;
  if (page === 2) cache["read-" + me.id] = Date.now();
  render();
}
let refreshing = 0;
async function refresh(force = false) {
  const request = ++refreshing;
  const who = await fetch("/api/session");
  if (!who.ok) throw Error();
  const session = await who.json();
  if (request !== refreshing) return;
  if (!session.username) {
    loginAgain();
    return;
  }
  if (
    me?.admin &&
    session.admin &&
    me.id === session.id &&
    session.modules.length > me.modules.length
  ) {
    const previous = activeFeature(businessModule(page));
    me = session;
    if (
      previous &&
      previous.version === activeFeature(businessModule(page))?.version
    )
      renderNavigation();
    else render();
  }
  const accountKey = (s) =>
    JSON.stringify(s, (k, v) => (k === "releases" ? undefined : v));
  if (me && accountKey(me) !== accountKey(session)) {
    location.reload();
    return;
  }
  if (me && JSON.stringify(me.modules) !== JSON.stringify(session.modules)) {
    const previous = JSON.stringify(activeFeature(businessModule(page)));
    me = session;
    if (
      page === 4 ||
      previous !== JSON.stringify(activeFeature(businessModule(page)))
    )
      render();
    else renderNavigation();
  }
  if (!me) {
    me = session;
    if (page === 2 && can(2)) cache["read-" + me.id] = Date.now();
    $("header .me").textContent = Array.from(me.username)
      .slice(0, 2)
      .join("")
      .toUpperCase();
    $("header .me").title = me.username;
    render();
  }
  if (page === WAREHOUSE) loadWarehouse();
  if (me.platforms.every((i) => i < 0 || i === 3 || i >= 7)) {
    $("#health").textContent = "本机服务正常";
    return;
  }
  const r = await fetch("/api/tasks", {
    headers: { "X-Luna-Account": String(me.id) },
  });
  if (r.status === 401) {
    loginAgain();
    return;
  }
  if (!r.ok) throw Error("数据库不可用");
  const data = await r.json(),
    v = data
      .map((t) =>
        [t.id, t.rev, t.editRev, t.priority, t.beta_pin, t.live_pin].join("-"),
      )
      .join();
  $("#health").textContent = "本机服务正常";
  $("#health").className = "";
  if (request !== refreshing) return;
  if (v !== version || force) {
    const remaining = new Set(data.map((t) => t.id));
    for (const t of tasks)
      if (!remaining.has(t.id)) {
        drafts.delete(t.id);
        moduleDrafts.delete(t.id);
      }
    if (id && !remaining.has(id)) {
      id = 0;
      draft = drafts.get(0) || "";
      historyQuery = "";
      if ($("dialog").open) $("dialog").close();
    }
    tasks = data;
    version = v;

    if (page >= 0 && page !== 3 && page < 7) render();
  }
}
async function action(op, who = id, change) {
  if (busy) return;
  busy = true;
  const publish =
    ["publish", "rollback"].includes(op) &&
    $(`[data-action="${op}"][data-id="${who}"]`);
  const status =
    publish && publish.closest(".releaseRow").querySelector(".gateStatus span");
  const target = publish && $("#target-" + who);
  const caption = publish && publish.textContent;
  if (publish) {
    publish.disabled = true;
    if (target) target.disabled = true;
    publish.textContent = "发布中…";
    status.textContent = "正在校验并发布…";
  }
  resizeComposer();
  try {
    const r = await fetch("/api/tasks", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Luna-Request": "workspace",
        "X-Luna-Account": String(me.id),
      },
      body: JSON.stringify({
        id: who,
        op,
        expected_live: publish
          ? tasks.find((t) => t.id === who)?.live_pin
          : undefined,
        new_version: op === "ask" && upgradeFrom === who,
        msg: change?.text ?? draft,
        auto_develop: op === "ask" ? automatic.has(who) : undefined,
        module_id:
          op === "ask"
            ? Number($("#chatModule")?.value) || null
            : Number(target?.value) || undefined,
        rev: change?.rev ?? tasks.find((t) => t.id === who)?.rev ?? 0,
      }),
    });
    if (!r.ok) throw Error(await r.text());
    if (op === "terminate") $("dialog").close();
    if (op === "revise") $("dialog").close();
    if (op === "ask") {
      automatic.delete(who);
      upgradeFrom = null;
      const next = await r.json();
      drafts.delete(who);
      moduleDrafts.delete(who);
      if (id === who) {
        id = next;
        draft = "";
        progressOpen = true;
      }
    }
    if (status) status.textContent = "发布成功";
    await refresh(true);
  } catch (e) {
    if (status) status.textContent = e.message;
    toast(e.message);
  } finally {
    if (publish) {
      publish.disabled = false;
      publish.textContent = caption;
      if (target) target.disabled = false;
    }
    busy = false;
    resizeComposer();
  }
}
document.oninput = (e) => {
  if (e.target.id === "autoDevelop") {
    if (e.target.checked) automatic.add(id);
    else automatic.delete(id);
  }
  if (e.target.matches(".chat textarea")) {
    draft = e.target.value;
    resizeComposer();
  }
};
document.onkeydown = (e) => {
  if (desk && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    desk.search();
    return;
  }
  if (
    e.target.matches(".chat textarea") &&
    !e.target.closest(".drafting") &&
    e.key === "Enter" &&
    !e.shiftKey &&
    !e.isComposing
  ) {
    e.preventDefault();
    e.target.form.requestSubmit();
  }
};
document.onsubmit = (e) => {
  e.preventDefault();
  if (e.target.matches(".drafting")) return;
  if (draft.trim()) action("ask");
  else toast("请先输入需求");
};
document.onclick = (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  const d = b.dataset,
    t = tasks.find((t) => t.id === id);
  if (b.matches(".stopTask")) {
    modal(
      "终止当前任务？",
      `<p>「${esc(t.title)}」将停止后续执行，已保存的进度和分支会保留。终止后不能继续，已发出的模型请求可能仍会计费。</p><div class="actions"><button class="outline" id="keepTask">取消</button><button class="primary" id="stopNow">确认终止</button></div>`,
    );
    $("#keepTask").onclick = () => $("dialog").close();
    $("#stopNow").onclick = () => action("terminate", t.id, { rev: t.rev });
    return;
  }
  if (b.id === "reviseProposal" && t?.status === "confirming") {
    modal(
      "修改需求 · V" + t.proposal_no,
      `<p>说明需要调整的内容。总指挥会重新选择开发模式，再交给你确认。</p>
      <textarea id="proposalChange" rows="5" maxlength="3500" aria-label="修改意见" placeholder="例如，库存不足时请保留所有输入，并标出缺少的数量。"></textarea>
      <div class="actions"><button class="outline" id="cancelChange">取消</button><button class="primary" id="submitChange" disabled>提交重新评审</button></div>`,
    );
    const field = $("#proposalChange"),
      submit = $("#submitChange");
    field.oninput = () => (submit.disabled = !field.value.trim());
    $("#cancelChange").onclick = () => $("dialog").close();
    submit.onclick = () =>
      action("revise", t.id, { rev: t.rev, text: field.value.trim() });
    field.focus();
    return;
  }
  if (desk && d.nav != null && +d.nav !== page && can(+d.nav)) {
    desk.open(+d.nav, { feature: d.feature, locate: d.locate });
    return;
  }
  if (desk && (d.task || d.upgrade) && can(0) && page !== 0) {
    desk.open(0, { task: d.task, upgrade: d.upgrade });
    return;
  }
  if (b.id === "menu") {
    document.body.classList.toggle(phone.matches ? "mobile" : "collapse");
    updateNavigation();
  }
  if (b.closest("nav") && b.hasAttribute("aria-expanded")) {
    const compact = document.body.classList.contains("rail");
    if (compact) {
      if (phone.matches) document.body.classList.add("mobile");
      else document.body.classList.remove("collapse");
      updateNavigation();
    }
    if (+d.nav === page) {
      foldedModule = compact || foldedModule === page ? null : page;
      renderNavigation();
      return;
    }
  }
  if (d.feature) {
    const module = Number(d.nav ?? page);
    if (phone.matches) {
      document.body.classList.remove("mobile");
      updateNavigation();
    }
    if (module === page && selectedFeatures.get(module) === +d.feature) return;
    selectedFeatures.set(module, +d.feature);
    navigate(module);
    return;
  }
  if (d.nav != null) navigate(+d.nav);
  if (d.locate) $("#release-" + d.locate)?.scrollIntoView({ block: "center" });
  if (d.upgrade) {
    upgradeFrom = Number(d.upgrade);
    moduleDrafts.delete(upgradeFrom);
    switchThread(upgradeFrom);
    $(".composer textarea")?.focus();
    return;
  }
  if (b.id === "cancelUpgrade") {
    upgradeFrom = null;
    render();
    return;
  }
  if (d.role != null)
    modal(
      "Luna " + roles[d.role],
      avatar(+d.role, 106) +
        "<p>" +
        jobs[d.role] +
        "</p><p>" +
        (+d.role === 4 ? "正在回复的会话" : "当前承接任务数") +
        " · " +
        tasks.filter(
          (t) =>
            (+d.role === 4 || t.is_task !== false) &&
            t.status === "running" &&
            activeRole(t) === +d.role,
        ).length +
        "</p>",
    );
  if (d.task && !can(0)) {
    if (can(5)) {
      const item = tasks.find((t) => t.id === +d.task);
      modal(
        item.title,
        '<div class="reply">' +
          replyText(item.summary || "尚未汇总") +
          "</div><hr><p>" +
          item.steps
            .map((s, i) => esc(i + 1 + ". " + s + " · Luna " + role(item, i)))
            .join("<br>") +
          "</p><hr>" +
          item.chat
            .map((m) =>
              m.user
                ? "<p><strong>用户</strong> · " + esc(m.text) + "</p>"
                : '<div class="reply"><strong>Luna ' +
                  roles[m.agent ?? 0] +
                  "</strong>" +
                  replyText(m.text) +
                  "</div>",
            )
            .join(""),
      );
    }
    return;
  }
  if (d.task) switchThread(+d.task);
  if (d.action === "beta_pin") {
    loadBeta(tasks.find((t) => t.id === Number(d.id)));
    return;
  }
  if (d.action) action(d.action, +(d.id || id));
  if (b.id === "showReport" && t) {
    modal("测试报告 · " + t.title, testReport(t));
    const last = [
      ...document.querySelectorAll(
        "#detail .reviewBoard .sealed, #detail .reviewBoard .contested",
      ),
    ].at(-1);
    if (last) last.open = true;
    return;
  }
  if (b.id === "summary")
    modal(
      (confirmed(t) ? "最终方案" : "需求草稿") +
        (t.proposal_no && confirmed(t) ? " · V" + t.proposal_no : ""),
      '<div class="reply">' + replyText(t.summary) + "</div>" + reviewBoard(t),
    );
  if (d.step != null) {
    let i = +d.step;
    const prepCount = preparationCount(t);
    const n = i < prepCount ? i + 1 : i - prepCount + 1;
    modal(
      (i < prepCount ? "需求准备" : "开发") + "第 " + n + " 步 · " + t.steps[i],
      avatar(stepRole(t, i)) +
        "<p>" +
        progressLabel(t, i) +
        " · Luna " +
        role(t, i) +
        " · " +
        jobs[stepRole(t, i)] +
        "</p><p>" +
        esc(
          t.dev_mode === "quick"
            ? i < 2 ? t.summary : t.error
            : i === 1
            ? t?.summary
            : i === 0
              ? t?.chat.find((m) => m.user && !m.chat_only)?.text
              : i === 2
                ? t.steps
                    .slice(prepCount)
                    .map((name, k) => k + 1 + ". " + name)
                    .join("\n")
                : i === t.at
                  ? t.error
                  : "",
        ) +
        "</p>",
    );
  }
  if (b.id === "read") {
    cache["read-" + me.id] = Date.now();
    $("#bell").classList.remove("unread");
    toast("已全部标为已读");
  }
};
window.activateApp = async function (detail) {
  if (!desk) return;
  if (page === 2) cache["read-" + me.id] = Date.now();
  try {
    await refresh();
    if (!detail) return;
    if (detail.feature) {
      selectedFeatures.set(page, +detail.feature);
      foldedModule = null;
      render();
    }
    if (detail.locate) {
      if (page === 4 && $("#ghReview")) {
        githubPanel.leave();
        render();
      }
      $("#release-" + Number(detail.locate))?.scrollIntoView({
        block: "center",
      });
    }
    if (page === 0 && (detail.task || detail.upgrade)) {
      const next = Number(detail.task || detail.upgrade);
      if (!tasks.some((t) => t.id === next)) return toast("任务已不可用");
      if (detail.upgrade) {
        upgradeFrom = next;
        moduleDrafts.delete(next);
      }
      switchThread(next);
    }
  } catch {
    toast("应用更新失败，请稍后重试");
  }
};
let appReady = false;
function sync() {
  if (desk && appReady && !desk.visible(page)) {
    setTimeout(sync, 1800);
    return;
  }
  refresh()
    .then(() => {
      if (desk && me && !appReady) {
        appReady = true;
        desk.ready(page, window);
      }
    })
    .catch(() => {
      $("#health").textContent = "连接中断";
      $("#health").className = "offline";
    })
    .finally(() => setTimeout(sync, 1800));
}
sync();

$("#logout").onclick = async () => {
  try {
    const r = await fetch("/api/logout", {
      method: "POST",
      headers: { "X-Luna-Request": "workspace" },
    });
    if (!r.ok) throw Error();
    cache["luna.auth"] = String(Date.now());
    loginAgain();
  } catch {
    toast("退出失败，请重试");
  }
};
window.addEventListener("pageshow", (e) => {
  if (e.persisted) location.reload();
});

window.addEventListener("storage", (e) => {
  if (e.key === "luna.auth") {
    document.body.replaceChildren();
    location.reload();
  }
});

matchMedia("(max-width:899px)").addEventListener("change", () => {
  if (page === 0 && me) render();
});
