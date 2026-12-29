const githubPanel = (() => {
  let open = false, result, loading = "", failure = "", published = false, selected = 0;
  function view() {
    return `<div class="ghTabs">
      <button data-gh="business" aria-pressed="${!open}">${icon("boxes")}业务发布</button>
      <button data-gh="review" aria-pressed="${open}">${icon("git-compare")}GitHub 开源发布</button></div>` +
      (open ? '<article class="ghReview card" id="ghReview"></article>'
        : '<article class="card records">' + (records() || emptyRecords()) + '</article>');
  }

  function version(title,name,sha,glyph) {
    return `<div class="ghVersion">${icon(glyph)}<div><small>${title} · main</small>
      <strong>${esc(name)}</strong><code title="${esc(sha)}">${esc(sha.slice(0,10))}</code></div></div>`;
  }

  function patch(file) {
    return `<div class="ghCode"><div class="ghPath">${esc(file.name)}</div>
      <pre tabindex="0" aria-label="代码差异">${file.patch.split("\n").map(line => {
        const kind = line.startsWith("+") ? "add" : line.startsWith("-") ? "del" : line.startsWith("@@") ? "range" : "";
        return `<span class="${kind}">${esc(line) || " "}</span>`;
      }).join("")}</pre></div>`;
  }

  function paint() {
    const panel = document.getElementById("ghReview");
    if (!panel) return;
    const refresh = `<button class="outline" data-gh="refresh" ${loading ? "disabled" : ""}>${icon("refresh-cw")}刷新对比</button>`;
    let html = `<div class="ghBar"><h2>版本审核</h2>${refresh}</div>`;
    if (loading || failure) {
      html += `<p role="status" class="ghNotice">${esc(loading || failure)}</p>`;
    } else if (result) {
      const {files,source,destination} = result;
      html += `<div class="ghFlow">${version("私有开发版",source,result.private,"lock-keyhole")}
        ${icon("arrow-right")}${version("当前开源版",destination,result.public,"globe")}</div>`;
      if (!files.length) {
        html += `<p role="status" class="ghNotice">${icon("circle-check")}${published ? "发布成功，已核实 GitHub 公开版本。" : "两个版本的文件一致，暂无待发布内容。"}</p>`;
      } else {
        const sum = key => files.reduce((n,f)=>n+f[key],0);
        html += `<div class="ghBar"><strong>${files.length} 个文件变更</strong><span class="ghStats">新增 ${sum("added")} 行 · 删除 ${sum("removed")} 行</span></div>
          <div class="ghDiff"><div class="ghList">${files.map((f,i) =>
          `<button data-gh="file" data-index="${i}" aria-pressed="${i===selected}"><small>${esc(f.kind)}</small><span>${esc(f.name)}</span></button>`).join("")}</div>
          ${patch(files[selected])}</div>
          <div class="ghBar ghBottom"><p>发布后，以上全部变更将对所有人公开。请确认没有密钥或个人资料。</p>
          <button class="primary" data-gh="publish">${icon("rocket")}审核通过并发布</button></div>`;
      }
    }
    panel.innerHTML = html;
    window.lucide?.createIcons();
  }

  async function request(publish) {
    if (loading || !open || (publish && !result?.files.length)) return;
    loading = publish ? "正在复核版本、检查敏感信息并发布…" : "正在核对 GitHub 两个仓库的主线…";
    failure = "";
    paint();
    try {
      const response = await fetch("/api/github-release", {
        method:publish ? "POST":"GET", cache:"no-store",
        headers:{"X-Luna-Request":"workspace","X-Luna-Account":String(me.id),"Content-Type":"application/json"},
        body:publish ? JSON.stringify({private:result.private,public:result.public}) : undefined,
      });
      if (!response.ok) throw new Error((await response.text()).slice(0,240) || "审核权限已失效，请重新登录。");
      result = await response.json();
      published = publish;
      selected = 0;
    } catch(e) {
      result = null;
      failure = e.message;
    } finally {
      loading = "";
      if (!open) result = null;
      paint();
    }
  }
  function leave() { open = false; result = null; failure = ""; }
  document.addEventListener("click", ev => {
    const button = ev.target.closest("[data-gh]");
    if (!button || page!==4) return;
    switch (button.dataset.gh) {
      case "business": leave();render();break;
      case "review": if (!open) {open=true;render();} break;
      case "refresh": request(false); break;
      case "publish": request(true); break;
      case "file": selected = Number(button.dataset.index);paint();break;
    }
  });
  return {view,leave,mount(){
    if (!open || !document.getElementById("ghReview")) return;
    if (!result && !failure && !loading) request(false);
    else paint();
  }};
})();
