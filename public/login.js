const $ = (q) => document.querySelector(q);
let setup = false;
async function session(options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    return await fetch("/api/session", {
      ...options,
      signal: controller.signal,
      credentials: "same-origin",
    });
  } finally {
    clearTimeout(timer);
  }
}
async function init() {
  const r = await session();
  if (!r.ok) throw Error();
  const data = await r.json();
  if (data.username) {
    location.replace("/");
    return;
  }
  setup = data.setup;
  if (setup) {
    $("h2").textContent = "欢迎使用 Luna";
    $("#hint").textContent = "首次使用，请创建本机管理员账号";
    $("#repeat").hidden = false;
    $("#confirm").required = true;
    $("#password").minLength = 10;
    $("#password").autocomplete = "new-password";
    $("#password").placeholder = "请设置至少 10 个字符的密码";
    $("#submit span").textContent = "创建账号并登录";
  }
}
for (const btn of document.querySelectorAll(".eye")) {
  btn.onclick = () => {
    const input = btn.previousElementSibling,
      show = input.type === "password";
    input.type = show ? "text" : "password";
    btn.setAttribute("aria-label", show ? "隐藏密码" : "显示密码");
    btn.setAttribute("aria-pressed", String(show));
  };
}
$("form").oninput = () => ($("#error").textContent = "");
$("form").onsubmit = async (e) => {
  e.preventDefault();
  if ($("#submit").disabled) return;
  const username = $("#user").value.trim(),
    password = $("#password").value;
  if (!username) {
    $("#error").textContent = "请输入用户名";
    return;
  }
  if (setup && password !== $("#confirm").value) {
    $("#error").textContent = "两次输入的密码不一致";
    return;
  }
  $("#submit").disabled = true;
  const label = $("#submit span").textContent;
  $("#submit span").textContent = setup ? "正在创建账号…" : "正在登录…";
  $("#submit").setAttribute("aria-busy", "true");
  $("#error").textContent = "";
  try {
    const r = await session({
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Luna-Request": "workspace",
      },
      body: JSON.stringify({
        username,
        password,
        setup,
        remember: $("#remember").checked,
      }),
    });
    if (r.ok) {
      const check = await session();
      if (!check.ok || !(await check.json()).username) {
        $("#error").textContent =
          "浏览器未保存登录状态，请允许此网站使用 Cookie 后重试。";
        return;
      }
      try {
        localStorage.setItem("luna.auth", String(Date.now()));
      } catch {
        /* Cross-tab notification is optional. */
      }
      location.replace("/");
      return;
    }
    $("#error").textContent =
      (await r.text()).trim() ||
      (r.status === 403
        ? "登录来源未通过验证，请直接使用浏览器打开本站。"
        : "登录失败，状态码 " + r.status);
  } catch (error) {
    $("#error").textContent =
      error.name === "AbortError"
        ? "登录请求超时，请检查 Wi-Fi 后重试。"
        : "无法连接 Luna 服务，请检查网络后重试。";
  } finally {
    $("#submit span").textContent = label;
    $("#submit").removeAttribute("aria-busy");
    $("#submit").disabled = false;
  }
};
$("#reload").onclick = () => location.reload();
if (window.fetch && window.AbortController) {
  init().catch(() => {
    $("#error").textContent = "无法检查会话，请重新连接或直接登录。";
    $("#reload").hidden = false;
  });
} else {
  $("form").onsubmit = null;
}
