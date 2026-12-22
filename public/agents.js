const agentHub = (() => {
  let selected = 0,
    period = "today",
    data,
    dirty = false;
  function numbers(list) {
    const sum = (field) => list.reduce((n, x) => n + (x[field] || 0), 0);
    const count = sum("count"),
      ok = sum("ok");
    return {
      count,
      ok,
      missing: count - sum("measured"),
      ratio: count ? Math.round((100 * ok) / count) + "%" : "—",
      tokens: sum("measured") ? sum("tokens").toLocaleString() : "—",
    };
  }
  const name = (m) => (m === "codex-local" ? "Codex（本机）" : m);
  const accountHeaders = () => ({
    "Content-Type": "application/json",
    "X-Luna-Account": String(me.id),
    "X-Luna-Request": "workspace",
  });
  function stats() {
    const rows = data.stats.filter(
      (x) => x.role === selected && (period === "week" || x.today),
    );
    const summary = numbers(rows);
    const groups = new Map();
    for (const row of rows) {
      const k = row.model + row.kind;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(row);
    }
    return `<div class="ahHeading"><b>模型调用统计</b><select id="ahPeriod" aria-label="统计周期"><option value="today">今天</option><option value="week" ${period === "week" ? "selected" : ""}>近 7 天</option></select></div>
 <div class="ahMetrics">${[
   ["调用次数", summary.count],
   ["成功率", summary.ratio],
   ["未成功", summary.count - summary.ok],
   ["已记录 Token", summary.tokens],
 ]
   .map(([k, v]) => `<div>${k}<strong>${v}</strong></div>`)
   .join("")}</div>
 ${[...groups.values()]
   .map((group) => {
     const totals = numbers(group),
       x = group[0];
     const timed = group.filter((r) => r.ms != null),
       n = timed.reduce((s, r) => s + r.count, 0);
     const ms = n
       ? Math.round(timed.reduce((s, r) => s + r.ms * r.count, 0) / n) + " ms"
       : "—";
     return `<div class="ahLine"><span>${esc(name(x.model))} · ${x.kind}</span><span>成功 ${totals.ok} / ${totals.count} · ${totals.tokens} Token · 平均 ${ms}</span></div>`;
   })
   .join("")}
 <p>按北京时间统计请求。未成功包含失败、未完成和中断。Token 仅累计已返回的用量。${summary.missing ? `有 ${summary.missing} 次未返回用量，实际消耗未知。` : ""}</p>`;
  }
  function show(box) {
    dirty = false;
    const r = data.roles[selected],
      p = r.settings;
    const models =
      selected === 5 ? [...data.models, "codex-local"] : data.models;
    const budget = numbers(
      data.stats.filter((x) => x.role === selected && x.today),
    ).count;
    const fields = [
      ["parallel", "最大并发数", 1, 16],
      ["retries", "主模型重试次数", 0, 3],
      ["timeout", "单次超时（秒）", 5, 1800],
      ["budget", "每日调用预算（次）", 0, 1000000],
    ];
    box.innerHTML = `<div class="ahHeading"><h2>Agent 管理</h2><button class="outline" id="ahRefresh">${icon("refresh-cw")}刷新数据</button></div>
 <div class="ahGrid"><div class="ahRoster">${data.roles.map((x) => `<button data-agent="${x.role}" aria-pressed="${x.role === selected}">${avatar(x.role, 37)}<span><b>${roles[x.role]}</b><em>${!x.settings.enabled ? "已停用" : x.running ? "执行中 " + x.running : "已启用"}</em></span></button>`).join("")}</div>
 <div class="ahContent">
 <section class="ahPanel"><div class="ahHeading"><h3>Luna ${roles[selected]}</h3><label class="ahSwitch"><input type="checkbox" id="ahEnabled" ${p.enabled ? "checked" : ""}>启用 Agent</label></div>
 <p>保存后对后续步骤生效。停用或撤销权限会阻止相应步骤，恢复后可在原任务重试。</p>
 <label>角色职责<textarea id="ahDuty" maxlength="500" rows="2" required>${esc(p.duty)}</textarea></label>
 <label>补充提示词 · V${r.ver}<textarea id="ahPrompt" maxlength="8000" rows="4" placeholder="例如，优先列明验收条件。请勿填写密钥或登录凭证。">${esc(p.prompt)}</textarea></label>
 <p>补充提示词与内置指令一起使用，平台保留流程、输出格式和权限约束。</p>
 <details id="ahVersions"><summary>提示词历史 · ${r.history.length} 个版本</summary>
 ${r.history.map((v) => `<details><summary>V${v.ver} · ${esc(v.author)} · ${new Date(v.time).toLocaleString("zh-CN")}${r.ver === v.ver ? " · 当前" : ""}</summary><div class="ahCopy">${esc(v.duty)}\n\n${esc(v.prompt || "未添加补充提示词")}</div><button class="outline" data-restore="${v.ver}">载入 V${v.ver}</button></details>`).join("")}
 <p>只载入职责与提示词。修改后保存为新版本，不覆盖历史。</p></details></section>
 <section class="ahPanel"><div class="ahHeading"><b>调用策略</b><span>今日已用 ${budget} / ${p.budget || "不限"}</span></div>
 <div class="ahForm"><label>主模型<span class="ahPrimary">${esc(name(r.model))}</span></label>
 <label>备用模型<select id="ahFallback"><option value="">不使用备用模型</option>${models
   .filter((m) => m !== r.model)
   .map(
     (m) =>
       `<option value="${m}" ${m === p.fallback ? "selected" : ""}>${esc(name(m))}</option>`,
   )
   .join("")}</select></label>
 ${fields.map(([k, label, min, max]) => `<label>${label}<input type="number" data-limit="${k}" required min="${min}" max="${max}" value="${p[k]}"></label>`).join("")}</div>
 <div id="ahBackup" ${data.models.includes(p.fallback) ? "" : "hidden"}>
 <label>备用 DeepSeek API 密钥（可选）<input id="ahBackupKey" type="password" autocomplete="new-password" maxlength="512" placeholder="${r.hasBackupKey ? "已单独配置，留空保留" : "默认使用角色密钥"}"></label>
 ${r.hasBackupKey ? '<label class="ahSwitch"><input type="checkbox" id="ahClearBackup">清除独立密钥，改用角色密钥</label>' : ""}
 <p>要在主账户余额不足时继续调用，请使用另一有余额账户的密钥。取消 DeepSeek 备用模型并保存会清除独立密钥。</p></div>
 <p>在「模型配置」维护主模型与密钥。网络中断和限流按设置重试。余额不足或服务端要求等待超过 30 秒时跳过重试。主模型失败后最多调用一次备用模型。</p>
 ${selected === 5 ? "<p>启用跨服务备用模型后，评审内容可能发送至另一服务。Codex 使用本机登录凭据。</p>" : ""}
 <p>预算为该角色所有用户共享，0 表示不限。每次请求含重试、备用及连接测试均计入，每日北京时间零点重置。并发达到上限时排队。</p>
 </section>
 <section class="ahPanel"><b>操作权限</b><div class="ahChecks">${r.actions.map((a) => `<label><input data-grant="${esc(a)}" type="checkbox" ${p.permissions.includes(a) ? "checked" : ""}>${esc(a)}</label>`).join("")}</div><p>仅能在此角色的内置能力范围内授权。调整权限不会授予用户新的平台访问权。</p></section>
 <section class="ahPanel" id="ahStats">${stats()}</section>
 <div class="ahSave"><span id="ahMessage" role="status">配置已同步</span><button class="outline" id="ahReset">撤销更改</button><button class="primary" id="ahSave">保存设置</button></div>
 </div></div>`;
    window.lucide?.createIcons();
  }
  async function load() {
    const box = $("#agentHub");
    if (!box) return;
    box.textContent = "正在读取 Agent 设置…";
    try {
      const res = await fetch("/api/agents", { headers: accountHeaders() });
      if (!res.ok) throw Error();
      const next = await res.json();
      if (!box.isConnected) return;
      data = next;
      show(box);
      box.oninput = (e) => {
        if (e.target.id === "ahPeriod") return;
        dirty = true;
        $("#ahMessage").textContent = "有未保存的更改";
      };
      box.onchange = (e) => {
        if (e.target.id === "ahFallback")
          $("#ahBackup").hidden = !data.models.includes(e.target.value);
        if (e.target.id === "ahPeriod") {
          period = e.target.value;
          $("#ahStats").innerHTML = stats();
        }
      };
      box.onclick = async (e) => {
        const b = e.target.closest("button");
        if (!b) return;
        const role = b.dataset.agent;
        if (role != null || b.id === "ahRefresh") {
          if (dirty && !confirm("放弃当前未保存的更改？")) return;
          if (role != null) {
            selected = Number(role);
            show(box);
          } else await load();
          return;
        }
        if (b.id === "ahReset") {
          show(box);
          return;
        }
        const r = data.roles[selected];
        if (b.dataset.restore) {
          const v = r.history.find((x) => x.ver === Number(b.dataset.restore));
          $("#ahDuty").value = v.duty;
          $("#ahPrompt").value = v.prompt;
          $("#ahVersions").open = false;
          $("#ahDuty").focus();
          dirty = true;
          $("#ahMessage").textContent = "已载入 V" + v.ver + "，保存后生效";
          return;
        }
        if (b.id !== "ahSave") return;
        for (const el of box.querySelectorAll("input,textarea"))
          if (!el.reportValidity()) return;
        const settings = {
          enabled: $("#ahEnabled").checked,
          duty: $("#ahDuty").value.trim(),
          prompt: $("#ahPrompt").value.trim(),
          fallback: $("#ahFallback").value,
          permissions: [...box.querySelectorAll("[data-grant]:checked")].map(
            (x) => x.dataset.grant,
          ),
        };
        for (const input of box.querySelectorAll("[data-limit]"))
          settings[input.dataset.limit] = Number(input.value);
        if (!settings.duty) {
          $("#ahMessage").textContent = "请填写角色职责";
          return;
        }
        if (
          selected === 5 &&
          settings.fallback &&
          settings.fallback !== r.settings.fallback &&
          !confirm(
            "主模型失败时，评审内容将发送至备用模型服务并可能消耗额度。确认启用？",
          )
        )
          return;
        const revision = r.revision;
        box.inert = true;
        try {
          const res = await fetch("/api/agents", {
            method: "POST",
            headers: accountHeaders(),
            body: JSON.stringify({
              role: selected,
              revision,
              settings,
              backup_key: $("#ahBackup").hidden
                ? ""
                : $("#ahBackupKey").value.trim(),
              clear_backup: !!$("#ahClearBackup")?.checked,
            }),
          });
          if (!res.ok)
            throw Error(
              res.status === 400 ? await res.text() : "保存失败，请检查权限",
            );
          if (box.isConnected) {
            await load();
            toast("Agent 设置已保存");
          }
        } catch (error) {
          if (box.isConnected) $("#ahMessage").textContent = error.message;
        } finally {
          box.inert = false;
        }
      };
    } catch {
      box.textContent = "未能读取 Agent 设置，请检查管理员权限并刷新。";
    }
  }
  return { load };
})();
