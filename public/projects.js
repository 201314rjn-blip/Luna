// The task app groups owned requirements by business module. A conversation
// may contain several unrelated features, so only the feature ID links builds.
const projects = (() => {
  const tabs = [
    ["layout-dashboard", "项目概览"],
    ["inbox", "需求池"],
    ["columns-3", "任务看板"],
    ["network", "功能树"],
    ["bug", "缺陷列表"],
    ["history", "版本记录"],
  ];
  const stages = [
    "待补充",
    "评审中",
    "待确认",
    "开发中",
    "测试中",
    "待验收",
    "待发布",
    "已上线",
    "需处理",
    "已暂停",
    "已终止",
    "历史版本",
  ];
  const priorities = ["紧急", "高", "普通", "低"];
  let moduleKey = "",
    query = "",
    tab = 0,
    filter = "",
    order = "priority",
    saved,
    account;
  const key = (t) =>
    t.module_unavailable ? "restricted" : String(t.module_id ?? "none");
  const moduleName = (k) =>
    k === "restricted"
      ? "模块不可用"
      : businessModule(Number(k))?.name || "未关联模块";
  const featureId = (t) => t.feature ?? t.id;
  const release = (t) =>
    businessModule(t.module_id)?.releases?.find((f) => f.id === featureId(t));
  const label = (t) =>
    release(t)?.label || t.feature_name || t.title || "未命名需求";
  // The chat panel and the task board must agree on what is ready to ship.
  function releaseState(t) {
    if (t.live_pin === t.id || release(t)?.build === t.id) return "live";
    if (t.git?.rejected) return "rejected";
    if (t.git?.merged) return "history";
    if (
      t.build?.sha256 &&
      t.git?.commit &&
      t.git.approved === t.git.commit &&
      t.qa_digest === t.build.sha256 &&
      t.beta_pin === t.id &&
      t.verified === t.build.sha256
    )
      return "approved";
    return "acceptance";
  }
  function stage(t) {
    if (t.status === "done")
      return { live: 7, rejected: 8, history: 11, approved: 6, acceptance: 5 }[
        releaseState(t)
      ];
    if (t.status !== "running")
      return (
        {
          waiting: 0,
          confirming: 2,
          failed: 8,
          paused: 9,
          pausing: 9,
          terminated: 10,
        }[t.status] ?? 0
      );
    return t.at < preparationCount(t) ? 1 : t.suite?.indices.includes(t.at) ? 4 : 3;
  }
  const badge = (t) =>
    `<span class="prBadge s${stage(t)}">${t.git?.rejected ? "验收退回" : t.status === "failed" ? "执行失败" : t.status === "pausing" ? "暂停中" : stages[stage(t)]}</span>`;
  const timestamp = (t) => t.chat?.at(-1)?.time || t.build?.built_at || 0;
  function issues(t) {
    const found = new Map(),
      reports = t.suite?.reports || [];
    reports.forEach((r, index) =>
      r.results.forEach((x, i) => {
        const id = i + "-" + x.name;
        if (!x.ok)
          found.set(id, {
            name: x.name,
            error: x.error,
            round: index + 1,
            count: (found.get(id)?.count || 0) + 1,
          });
        else if (found.has(id)) found.get(id).passed = index + 1;
      }),
    );
    if (t.git?.rejected)
      found.set("beta", {
        name: "BETA 人工验收退回",
        error: "等待修改或重新验收",
      });
    return [...found.values()];
  }
  function rows() {
    const q = query.trim().toLowerCase();
    return tasks.filter(
      (t) =>
        t.is_task !== false &&
        (!moduleKey || key(t) === moduleKey) &&
        (!q ||
          [
            `#${t.id}`,
            t.title,
            label(t),
            moduleName(key(t)),
            t.summary,
            t.git?.commit,
            ...(tab === 4 ? issues(t).map((x) => x.name + " " + x.error) : []),
          ]
            .join(" ")
            .toLowerCase()
            .includes(q)),
    );
  }
  const priority = (t) =>
    `<select class="prPriority p${t.priority ?? 2}" data-priority="${t.id}" aria-label="需求 #${t.id} 优先级">${priorities.map((x, i) => `<option value="${i}" ${i === (t.priority ?? 2) ? "selected" : ""}>P${i} · ${x}</option>`).join("")}</select>`;
  function routes(t) {
    const s = stage(t);
    const target =
      t.status === "done" && (s === 5 || s === 8) ? 6 : s === 6 ? 4 : null;
    return `<div class="prLinks">${target !== null && can(target) ? `<button data-nav="${target}" data-locate="${t.id}">${target === 6 ? "去验收" : "去发布"}${icon("arrow-up-right")}</button>` : ""}
   ${s === 7 && release(t) ? `<button data-nav="${t.module_id}" data-feature="${featureId(t)}">打开功能${icon("arrow-up-right")}</button>` : ""}
   <button data-task="${t.id}">${can(0) ? (s === 2 ? "确认需求" : s === 0 ? "补充需求" : "进入会话") : "查看记录"}${icon("arrow-right")}</button></div>`;
  }
  function current(t) {
    if (t.status === "done")
      return t.git?.rejected
        ? "BETA 未通过"
        : t.live_pin === t.id
          ? "正式版 v" + t.id
          : t.beta_pin === t.id
            ? "BETA 已指定 v" + t.id
            : "版本 v" + t.id;
    if (t.status === "failed") return t.error || "执行失败";
    if (t.status === "terminated") return "任务已终止";
    if (!t.steps?.length) return "等待补充需求";
    const p = progressOf(t);
    return (
      (p.current || "等待处理") +
      (t.status === "running" ? " · Luna " + p.owner : "")
    );
  }
  function item(t, compact = false) {
    const p = progressOf(t);
    return `<article class="prItem ${compact ? "compact" : ""}"><div class="prMain">
    <div class="prMeta"><span>#${t.id}</span>${esc(moduleName(key(t)))} ${modeName(t)} ${badge(t)}</div>
    <button class="prTitle" data-inspect="${t.id}">${esc(t.title || label(t))}</button>
    <div class="prSub">${esc(current(t))}</div>
    ${p.planned && !p.done ? `<div class="prMeter" title="已完成 ${p.completed} / ${p.total} 步"><i style="width:${p.percent}%"></i></div>` : ""}</div>
    <div class="prActions">${priority(t)}${routes(t)}</div></article>`;
  }
  const empty = (message) =>
    `<div class="prEmpty">${icon("inbox")}<b>${message}</b>${moduleKey || query || filter ? "<button data-clear>清除筛选</button>" : can(0) ? '<button data-nav="0">前往多人协助平台</button>' : ""}</div>`;
  function group(list, by) {
    const map = new Map();
    for (const t of list) {
      const k = by(t);
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(t);
    }
    return map;
  }
  function overview(list) {
    const groups = group(list, key);
    if (!query.trim())
      for (const m of me.modules)
        if (
          m.kind === "business" &&
          (!moduleKey || moduleKey === String(m.id)) &&
          !groups.has(String(m.id))
        )
          groups.set(String(m.id), []);
    const metrics = [
      ["全部需求", "layers", list.length, 1, ""],
      [
        "待我处理",
        "circle-alert",
        list.filter((t) => [0, 2, 8].includes(stage(t))).length,
        1,
        "attention",
      ],
      [
        "待验收",
        "flask-conical",
        list.filter((t) => stage(t) === 5).length,
        1,
        "5",
      ],
      ["待发布", "rocket", list.filter((t) => stage(t) === 6).length, 1, "6"],
    ];
    return `<div class="prStats">${metrics.map(([name, symbol, n, dest, f]) => `<button data-tab="${dest}" data-filter="${f}"><span>${icon(symbol)}</span><div>${name}<b>${n}</b></div>${icon("chevron-right")}</button>`).join("")}</div>
   ${groups.size ? `<div class="prModules">${[...groups].map(([k, items]) => `<button data-project="${k}">${icon("blocks")}<div><b>${esc(moduleName(k))}</b><small>${items.length} 条需求 · ${items.filter((t) => stage(t) === 7).length} 已上线</small></div>${icon("chevron-right")}</button>`).join("")}</div>` : ""}
   <div class="prCaption">近期需求<button data-tab="1">查看全部 ${icon("arrow-right")}</button></div>
   ${
     list.length
       ? list
           .slice(0, 8)
           .map((t) => item(t))
           .join("")
       : empty("暂无匹配的需求")
   }`;
  }
  function contents() {
    const list = rows().sort(
      (a, b) => timestamp(b) - timestamp(a) || b.id - a.id,
    );
    if (!tab) return overview(list);
    if (tab === 1) {
      const filtered = list.filter(
        (t) =>
          !filter ||
          (filter === "attention"
            ? [0, 2, 8].includes(stage(t))
            : String(stage(t)) === filter),
      );
      if (order === "priority")
        filtered.sort((a, b) => (a.priority ?? 2) - (b.priority ?? 2));
      return `<div class="prCaption"><span>${filtered.length} 条需求</span><select id="prFilter" aria-label="阶段筛选">${[["", "全部阶段"], ["attention", "待我处理"], ...stages.map((v, i) => [String(i), v])].map(([k, v]) => `<option value="${k}" ${k === filter ? "selected" : ""}>${v}</option>`).join("")}</select><select id="prOrder" aria-label="排序"><option value="priority">优先级优先</option><option value="recent" ${order === "recent" ? "selected" : ""}>最近更新</option></select></div>${filtered.map((t) => item(t)).join("") || empty("当前条件下没有需求")}`;
    }
    if (tab === 2) {
      const lanes = [
        ["需求准备", [0, 1, 2]],
        ["开发中", [3]],
        ["测试中", [4]],
        ["待验收", [5]],
        ["待发布", [6]],
        ["已上线", [7]],
        ["需跟进", [8, 9]],
        ["已归档", [10, 11]],
      ];
      const groups = lanes.map(([name, ids]) => [
        name,
        list.filter((t) => ids.includes(stage(t))),
      ]);
      const occupied = groups.filter(([, ts]) => ts.length);
      return list.length
        ? `<div class="prCaption"><span>${list.length} 条需求 · ${occupied.length} 个阶段</span><div class="prScroll"><button data-shift="-1" aria-label="上一列">${icon("chevron-left")}</button><button data-shift="1" aria-label="下一列">${icon("chevron-right")}</button></div></div>
        <div class="prBoard">${occupied.map(([name, ts]) => `<section><h3>${name}<span>${ts.length}</span></h3>${ts.map((t) => item(t, true)).join("")}</section>`).join("")}</div>`
        : empty("暂无任务");
    }
    if (tab === 3)
      return (
        [...group(list, key)]
          .map(
            ([k, ts]) =>
              `<div class="prTree"><h3>${icon("folder-tree")}${esc(moduleName(k))}</h3>${[...group(ts, featureId)].map(([fid, items]) => `<details data-tree="${k}-${fid}"><summary>${esc(label(items[0]))}<span>${items.length} 条需求</span></summary>${items.map((t) => item(t)).join("")}</details>`).join("")}</div>`,
          )
          .join("") || empty("暂无关联功能")
      );
    if (tab === 4) {
      const all = list
        .flatMap((t) => issues(t).map((x) => ({ t, x })))
        .sort((a, b) => Number(!!a.x.passed) - Number(!!b.x.passed));
      return (
        `<div class="prCaption">测试失败与验收退回 · ${all.length} 项</div>` +
        (all
          .map(
            ({ t, x }) =>
              `<article class="prItem"><div class="prMain"><div class="prMeta"><span class="prBadge s${x.passed ? 7 : 8}">${x.passed ? "回归通过" : "待跟进"}</span>${x.round ? "第 " + x.round + " 轮 · 累计失败 " + x.count + " 次" : "人工验收"}</div><button class="prTitle" data-inspect="${t.id}">${esc(x.name)}</button><div class="prSub">#${t.id} · ${esc(t.title)}</div><p>${esc(x.error)}</p></div>${routes(t)}</article>`,
          )
          .join("") || empty("暂无测试失败或验收退回"))
      );
    }
    return (
      list
        .filter((t) => t.build)
        .sort((a, b) => b.build.built_at - a.build.built_at)
        .map(
          (t) =>
            `<article class="prItem"><div class="prMain"><div class="prMeta">${esc(moduleName(key(t)))}${badge(t)}</div><button class="prTitle" data-inspect="${t.id}">${esc(label(t))}</button>${buildSummary(t)}${versionInfo(t)}<small>${time(t.build.built_at, true)}</small></div><div class="prActions">${routes(t)}${upgradeButton(t)}</div></article>`,
        )
        .join("") || empty("暂无入库版本")
    );
  }
  function draw() {
    const host = $("#prBody");
    if (!host) return;
    host.innerHTML = contents();
    window.lucide?.createIcons();
    watchBoard();
  }
  const observer = new ResizeObserver(updateArrows);
  function updateArrows() {
    const board = $(".prBoard");
    if (!board) return;
    const end = board.scrollWidth - board.clientWidth;
    $(".prScroll").hidden = end <= 1;
    $('[data-shift="-1"]').disabled = board.scrollLeft <= 1;
    $('[data-shift="1"]').disabled = board.scrollLeft >= end - 1;
  }
  function watchBoard() {
    observer.disconnect();
    const board = $(".prBoard");
    if (!board) return;
    board.addEventListener("scroll", updateArrows);
    observer.observe(board);
    updateArrows();
  }
  function view() {
    if (account !== me.id) {
      account = me.id;
      query = filter = moduleKey = "";
      tab = 0;
    }
    const selected = document.activeElement;
    saved = {
      focus: selected?.id === "prQuery",
      pos: selected?.selectionStart,
      left: $(".prBoard")?.scrollLeft || 0,
      trees: [...document.querySelectorAll("[data-tree][open]")].map(
        (x) => x.dataset.tree,
      ),
    };
    const keys = new Set(
      me.modules.filter((m) => m.kind === "business").map((m) => String(m.id)),
    );
    tasks.filter((t) => t.is_task !== false).forEach((t) => keys.add(key(t)));
    if (!keys.has(moduleKey)) moduleKey = "";
    return `<div id="projects"><div class="prBar"><h1>需求与任务</h1><select id="prModule" aria-label="业务模块筛选"><option value="">全部项目</option>${[...keys].map((k) => `<option value="${esc(k)}" ${k === moduleKey ? "selected" : ""}>${esc(moduleName(k))}</option>`).join("")}</select><label>${icon("search")}<input id="prQuery" type="search" placeholder="搜索需求、功能或编号" aria-label="搜索需求" value="${esc(query)}"></label></div>
  <div class="prTabs">${tabs.map(([i, name], n) => `<button data-tab="${n}" aria-pressed="${tab === n}">${icon(i)}${name}</button>`).join("")}</div><div id="prBody">${contents()}</div></div>`;
  }
  function restore() {
    if (saved.focus) {
      $("#prQuery").focus({ preventScroll: true });
      $("#prQuery").setSelectionRange(saved.pos, saved.pos);
    }
    if ($(".prBoard")) $(".prBoard").scrollLeft = saved.left;
    watchBoard();
    document
      .querySelectorAll("[data-tree]")
      .forEach((x) => (x.open = saved.trees.includes(x.dataset.tree)));
  }
  document.addEventListener("input", (e) => {
    if (e.target.id === "prQuery") {
      query = e.target.value;
      draw();
    }
  });
  document.addEventListener("change", async (e) => {
    const el = e.target;
    if (el.id === "prModule") {
      moduleKey = el.value;
      draw();
    }
    if (el.id === "prFilter") {
      filter = el.value;
      draw();
    }
    if (el.id === "prOrder") {
      order = el.value;
      draw();
    }
    if (!el.dataset.priority) return;
    const t = tasks.find((t) => t.id === +el.dataset.priority);
    if (!t) return;
    el.disabled = true;
    try {
      const res = await fetch("/api/tasks/priority", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Luna-Request": "workspace",
          "X-Luna-Account": String(me.id),
        },
        body: JSON.stringify({
          id: t.id,
          priority: +el.value,
          previous: t.priority ?? 2,
        }),
      });
      if (!res.ok) throw Error();
      toast("已更新需求优先级");
    } catch {
      toast("优先级未保存，请核对最新任务");
    } finally {
      el.disabled = false;
      el.value = t.priority ?? 2;
      await refresh(true).catch(() => toast("刷新失败"));
    }
  });
  document.addEventListener("click", (e) => {
    const b = e.target.closest("#projects button");
    if (!b) return;
    const d = b.dataset;
    if (d.shift) {
      $(".prBoard").scrollBy({
        left: ($(".prBoard section").offsetWidth + 12) * Number(d.shift),
        behavior: "smooth",
      });
      return;
    }
    if (d.inspect) {
      const t = tasks.find((x) => x.id === +d.inspect);
      if (!t) return;
      modal(
        "#" + t.id + " " + t.title,
        `<div class="prDetail">${badge(t)}<p>${esc(current(t))}</p><div class="reply">${replyText(t.summary || "需求尚未整理")}</div>${reviewBoard(t)}
 <ol>${t.steps.map((s, i) => `<li>${esc(s)} · Luna ${role(t, i)} · ${progressLabel(t, i)}</li>`).join("")}</ol>${testReport(t)}${versionInfo(t)}${buildSummary(t)}</div>`,
      );
      return;
    }
    if (d.tab !== undefined) {
      tab = +d.tab;
      filter = d.filter || "";
    } else if (d.clear !== undefined) {
      query = moduleKey = filter = "";
    } else if (d.project) {
      moduleKey = d.project;
      tab = 1;
      filter = "";
    } else return;
    render();
  });
  return { view, restore, releaseState };
})();
