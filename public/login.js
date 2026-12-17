const $ = (q) => document.querySelector(q);
let setup = false;
lucide.createIcons();
async function init() {
  const r = await fetch("/api/session");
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
  $("#submit").disabled = false;
}
for (const btn of document.querySelectorAll(".eye")) {
  btn.onclick = () => {
    const input = btn.previousElementSibling,
      show = input.type === "password";
    input.type = show ? "text" : "password";
    btn.setAttribute("aria-label", show ? "隐藏密码" : "显示密码");
    btn.innerHTML = show
      ? '<i data-lucide="eye-off"></i>'
      : '<i data-lucide="eye"></i>';
    lucide.createIcons();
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
    const r = await fetch("/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username,
        password,
        setup,
        remember: $("#remember").checked,
      }),
    });
    if (r.ok) {
      localStorage.setItem("luna.auth", String(Date.now()));
      location.replace("/");
      return;
    }
    $("#error").textContent = await r.text();
  } catch {
    $("#error").textContent = "无法连接本机服务，请稍后重试";
  }
  $("#submit span").textContent = label;
  $("#submit").removeAttribute("aria-busy");
  $("#submit").disabled = false;
};
$("#reload").onclick = () => location.reload();
init().catch(() => {
  $("#error").textContent = "暂时无法连接本机服务";
  $("#reload").hidden = false;
});
