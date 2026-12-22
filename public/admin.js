let sectionName = "models",
  directory,
  selectedRole = 0;
function settingsPage() {
  const tabs = [
    ["models", "sliders-horizontal", "模型配置"],
    ["agents", "bot", "Agent 管理"],
    ["modules", "blocks", "模块管理"],
    ["users", "users", "用户管理"],
    ["roles", "contact", "角色管理"],
    ["permissions", "shield-check", "权限管理"],
  ];
  return (
    `<div class="tabs">${tabs
      .filter(([id]) => me.admin || id === "models")
      .map(
        ([id, i, title]) =>
          `<button data-section="${id}" class="${sectionName === id ? "chosen" : ""}">${icon(i)}${title}</button>`,
      )
      .join("")}</div>` +
    (sectionName === "models"
      ? settings()
      : sectionName === "agents" && me.admin
        ? '<div id="agentHub">正在读取 Agent 设置…</div>'
        : '<article id="management" class="card">正在读取…</article>')
  );
}
async function loadDirectory() {
  const box = $("#management");
  try {
    const r = await fetch("/api/admin");
    if (!r.ok) throw Error("读取失败，请刷新后重试");
    const data = await r.json();
    if (!box.isConnected) return;
    directory = data;
    drawDirectory();
  } catch (e) {
    box.textContent = e.message;
  }
}
function drawDirectory() {
  const { users, roles: groups } = directory;
  const count = (id) => users.filter((u) => u.role_id === id).length;
  const role = (id) => groups.find((r) => r.id === id);
  const heading = (title, desc, button = "") =>
    `<div class="managementTitle"><div><h2>${title}</h2><p>${desc}</p></div>${button}</div>`;
  const table = (titles, rows) =>
    `<div class="tableScroll"><table><thead><tr>${titles.map((t) => "<th>" + t + "</th>").join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
  const btn = (action, id, title, cls = "") =>
    `<button class="${cls}" data-manage="${action}" data-target="${id}">${title}</button>`;
  let html;
  if (sectionName === "modules") {
    const modules = me.modules;
    const business = modules.filter((m) => m.kind === "business").reverse();
    const base = modules.filter((m) => m.kind === "base");
    html = heading(
      "模块管理",
      base.length +
        " 个底座模块 · " +
        business.length +
        " 个业务模块。底座模块由系统内置。",
      btn("new_module", 0, icon("plus") + "新建业务模块", "primary"),
    );
    html += table(
      ["模块名称", "类型", "模块说明", "授权角色", "操作"],
      [...business, ...base].map(
        (m) =>
          `<tr><td><div class="moduleName">${icon(icons[m.id] || "blocks")}<b>${esc(m.name)}</b></div></td><td>${moduleTag(m.kind)}</td><td class="moduleDesc">${esc(m.description || "—")}</td><td>${groups.filter((g) => g.platforms.includes(m.id)).length} 个角色</td><td>${m.kind === "base" ? '<span class="builtIn">' + icon("lock-keyhole") + "系统内置</span>" : '<button data-nav="' + m.id + '">进入模块 →</button>'}</td></tr>`,
      ),
    );
  } else if (sectionName === "users") {
    html = heading(
      "用户管理",
      "共 " +
        users.length +
        " 个账号 · " +
        users.filter((u) => u.enabled).length +
        " 个已启用",
      btn("create", 0, icon("user-plus") + "新建用户", "primary"),
    );
    html += table(
      ["用户名", "角色", "状态", "操作"],
      users.map((u) => {
        const locked = u.id === 1 || u.id === me.id;
        return `<tr><td><div class="person"><span class="me">${esc(Array.from(u.username)[0])}</span><b>${esc(u.username)}</b>${u.id === me.id ? '<span class="source">我</span>' : ""}</div></td><td>${esc(role(u.role_id).name)}</td><td><small class="${u.enabled ? "" : "offline"}">${u.enabled ? "已启用" : "已禁用"}</small></td><td>${locked ? "" : btn("assign", u.id, "分配角色")}${u.id === 1 && me.id !== 1 ? "初始管理员" : btn("reset", u.id, "重置密码")}${locked ? "" : btn("enable", u.id, u.enabled ? "禁用" : "启用", u.enabled ? "warn" : "")}</td></tr>`;
      }),
    );
  } else if (sectionName === "roles") {
    html = heading(
      "角色管理",
      "每个账号使用一个角色。已有成员的角色需先转移成员才能删除。",
      btn("new_role", 0, icon("plus") + "新建角色", "primary"),
    );
    html += table(
      ["角色名称", "用户数", "授权平台", "操作"],
      groups.map(
        (g) =>
          `<tr><td><b>${esc(g.name)}</b></td><td>${count(g.id)}</td><td>${g.platforms.length} / ${me.modules.length}</td><td>${btn("open", g.id, g.id === 1 ? "查看权限" : "配置权限")}${g.id === 1 ? "" : btn("rename", g.id, "重命名") + (count(g.id) ? "" : btn("remove", g.id, "删除", "warn"))}</td></tr>`,
      ),
    );
  } else {
    const g = role(selectedRole) || groups.find((r) => r.id !== 1) || groups[0];
    selectedRole = g.id;
    html = heading(
      "权限管理",
      "按角色分配可访问的平台。保存后对该角色的所有账号生效。",
    );
    html += `<div class="grant"><label>当前角色 <select id="roleChoice">${groups.map((r) => `<option value="${r.id}" ${r.id === g.id ? "selected" : ""}>${esc(r.name)}（${count(r.id)} 人）</option>`).join("")}</select></label>
 ${platformFields(g.platforms, g.id === 1)}
 <div class="actions"><p>${g.id === 1 ? "管理员固定拥有全部平台权限。" : "仅管理员能管理用户、角色和权限。"}</p><span class="spacer"></span>${g.id === 1 ? "" : btn("permissions", g.id, "保存权限", "primary")}</div><div class="error" role="alert"></div></div>`;
  }
  $("#management").innerHTML = html;
  if ($("#roleChoice"))
    $("#roleChoice").onchange = (e) => {
      selectedRole = +e.target.value;
      drawDirectory();
    };
  window.lucide?.createIcons();
}
function platformFields(ids, locked = false) {
  return (
    '<div class="grants">' +
    me.modules
      .map(
        ({ id: i, name, description, kind }) =>
          `<label><input type="checkbox" value="${i}" ${ids.includes(i) ? "checked" : ""} ${locked ? "disabled" : ""}>${icon(icons[i] || "blocks")}<span>${esc(name)} ${moduleTag(kind)}<p>${esc(description || "业务模块")}</p></span></label>`,
      )
      .join("") +
    "</div>"
  );
}
function checked(box) {
  return [...box.querySelectorAll(".grants input:checked")].map((el) =>
    Number(el.value),
  );
}
async function mutate(body, box, button) {
  const warning = box.querySelector('[role="alert"]');
  warning.textContent = "";
  button.disabled = true;
  try {
    const r = await fetch(body.kind ? "/api/modules" : "/api/admin", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Luna-Request": "workspace",
      },
      body: JSON.stringify(body),
    });
    if (!r.ok)
      throw Error(r.status === 400 ? await r.text() : "操作失败，请刷新后重试");
    if (body.op === "reset" && body.id === me.id) {
      loginAgain();
      return;
    }
    if (box.id === "detail") $("dialog").close();
    if (body.kind) {
      toast("业务模块已创建");
      await refresh();
      return;
    }
    toast("已保存");
    if ($("#management")) await loadDirectory();
  } catch (e) {
    warning.textContent = e.message;
  } finally {
    button.disabled = false;
  }
}
function manage(button) {
  const op = button.dataset.manage,
    id = Number(button.dataset.target);
  const u = directory.users.find((u) => u.id === id),
    g = directory.roles.find((r) => r.id === id);
  if (op === "open") {
    selectedRole = id;
    sectionName = "permissions";
    render();
    return;
  }
  if (op === "permissions") {
    mutate(
      { op, id, platforms: checked($("#management")), revision: g.revision },
      $("#management"),
      button,
    );
    return;
  }
  const user = esc(u?.username),
    roleName = esc(g?.name);
  const password =
    '<label>新密码<input id="newPass" type="password" maxlength="128" autocomplete="new-password" placeholder="至少 10 个字符"></label>';
  const group =
    '<label>角色<select id="group">' +
    (op === "create" ? '<option value="">请选择角色</option>' : "") +
    directory.roles
      .map(
        (r) =>
          `<option value="${r.id}" ${u?.role_id === r.id ? "selected" : ""}>${esc(r.name)}</option>`,
      )
      .join("") +
    "</select></label>";
  const name = (value = "") =>
    '<label>角色名称<input id="groupName" maxlength="40" value="' +
    value +
    '" placeholder="输入角色名称"></label>';
  const [title, fields] = {
    new_module: [
      "新建业务模块",
      `<p>创建独立的导航入口和说明页。底座模块不可新建。</p><label>模块名称<input id="moduleName" maxlength="30" placeholder="例如：客户管理" autocomplete="off"></label><label>模块说明（选填）<textarea id="moduleDesc" maxlength="240" placeholder="描述模块用途"></textarea></label><p>授权角色</p><div class="grants">${directory.roles.map((r) => '<label><input type="checkbox" value="' + r.id + '" ' + (r.id === 1 ? "checked disabled" : "") + ">" + esc(r.name) + "</label>").join("")}</div>`,
    ],
    create: [
      "新建用户",
      '<label>用户名<input id="account" maxlength="40" autocomplete="off" placeholder="输入用户名"></label>' +
        group +
        password,
    ],
    assign: ["分配角色", "<p>用户　" + user + "</p>" + group],
    reset: [
      "重置密码",
      "<p>重置后，" + user + " 的所有会话将立即失效。</p>" + password,
    ],
    enable: [
      u?.enabled ? "禁用账号" : "启用账号",
      "<p>确认" +
        (u?.enabled ? "禁用" : "启用") +
        "用户「" +
        user +
        "」？" +
        (u?.enabled ? "该用户将立即退出登录。" : "") +
        "</p>",
    ],
    new_role: [
      "新建角色",
      name() + "<p>选择可访问的平台</p>" + platformFields([]),
    ],
    rename: ["重命名角色", name(roleName)],
    remove: ["删除角色", "<p>确认删除角色「" + roleName + "」？</p>"],
  }[op];
  modal(
    title,
    '<div class="adminEditor">' +
      fields +
      '<div role="alert" class="error"></div><div class="actions"><button id="cancel">取消</button><button class="primary" id="confirmChange">确认</button></div></div>',
  );
  $("#cancel").onclick = () => $("dialog").close();
  $("#confirmChange").onclick = () => {
    if (op === "new_module") {
      return mutate(
        {
          kind: "business",
          name: $("#moduleName").value,
          description: $("#moduleDesc").value,
          roles: checked($("#detail")),
        },
        $("#detail"),
        $("#confirmChange"),
      );
    }
    const body = { op, id };
    if (op === "create") body.username = $("#account").value;
    if (["create", "assign"].includes(op)) body.role = +$("#group").value;
    if (["create", "reset"].includes(op)) body.password = $("#newPass").value;
    if (op === "enable") body.enabled = !u.enabled;
    if (["new_role", "rename"].includes(op)) body.name = $("#groupName").value;
    if (op === "new_role") body.platforms = checked($("#detail"));
    if (["remove", "rename"].includes(op)) body.revision = g.revision;
    if (body.role === 0) {
      $(".adminEditor .error").textContent = "请选择角色";
      return;
    }
    mutate(body, $("#detail"), $("#confirmChange"));
  };
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (b?.dataset.section) {
    sectionName = b.dataset.section;
    render();
  }
  if (b?.dataset.manage) manage(b);
});
$("dialog").addEventListener("close", () => $("#detail").replaceChildren());
