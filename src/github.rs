use super::*;
use axum::http::HeaderMap;
use std::process::Stdio;
use tokio::sync::Mutex;

static ACTIVE: Mutex<Option<Approval>> = Mutex::const_new(None);
pub fn busy() -> bool {
    ACTIVE.try_lock().is_err()
}

#[derive(Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Approval {
    private: String,
    public: String,
}

fn owner(me: &Member, h: &HeaderMap) -> Api<()> {
    me.admin()?;
    me.check(4)?;
    if me.id != 1
        || h.get("x-luna-account").is_none_or(|v| v != "1")
        || h.get("x-luna-request").is_none_or(|v| v != "workspace")
        || h.get("host").is_none_or(|v| v != HOST)
    {
        return Err((
            StatusCode::FORBIDDEN,
            "仅限本机初始管理员审核开源版本".into(),
        ));
    }
    Ok(())
}

fn valid(id: &str) -> bool {
    id.len() == 40 && id.bytes().all(|c| c.is_ascii_hexdigit())
}

async fn execute(approval: Option<Approval>) -> Api<impl IntoResponse> {
    let mut guard = ACTIVE
        .try_lock()
        .map_err(|_| err("正在核对版本或发布，请稍后刷新。"))?;
    if cfg!(test) {
        return Err(err("隔离测试服务禁止访问真实 GitHub 仓库"));
    }
    if let Some(ref decision) = approval
        && guard.as_ref() != Some(decision)
    {
        return Err((StatusCode::CONFLICT, "请先刷新并审核当前版本。".into()));
    }
    *guard = None;
    let reviewing = approval.is_none();
    if !std::path::Path::new(".git/luna-sync/public.json").is_file() {
        return Err(err("当前开发机尚未配置 GitHub 仓库。"));
    }
    let mut cmd = tokio::process::Command::new("python");
    cmd.args(["-I", "scripts/github_release.py"])
        .kill_on_drop(true)
        .stdin(Stdio::null())
        .stderr(Stdio::null());
    if let Some(a) = approval {
        if !valid(&a.private) || !valid(&a.public) {
            return Err(err("无效或不允许的发布请求"));
        }
        cmd.args(["approve", &a.private, &a.public]);
    } else {
        cmd.arg("review");
    }
    let output = tokio::time::timeout(std::time::Duration::from_secs(180), cmd.output())
        .await
        .map_err(|_| err("核验超时，请刷新确认远端状态。"))?
        .map_err(|_| err("无法启动本机 GitHub 同步工具。"))?;
    let data: Value = serde_json::from_slice(&output.stdout)
        .map_err(|_| err("无法读取仓库状态，请检查同步工具。"))?;
    if let Some(reason) = data["error"].as_str() {
        return Err((StatusCode::CONFLICT, reason.into()));
    }
    if !output.status.success() || !data["files"].is_array() {
        return Err(err("版本校验未完成。"));
    }
    if reviewing && data["files"].as_array().is_some_and(|f| !f.is_empty()) {
        *guard = Some(Approval {
            private: data["private"].as_str().unwrap_or_default().into(),
            public: data["public"].as_str().unwrap_or_default().into(),
        });
    }
    Ok(([(header::CACHE_CONTROL, "no-store")], Json(data)))
}
pub async fn review(
    Extension(me): Extension<Member>,
    headers: HeaderMap,
) -> Api<impl IntoResponse> {
    owner(&me, &headers)?;
    execute(None).await
}
pub async fn publish(
    Extension(me): Extension<Member>,
    headers: HeaderMap,
    Json(a): Json<Approval>,
) -> Api<impl IntoResponse> {
    owner(&me, &headers)?;
    execute(Some(a)).await
}
#[test]
fn only_local_owner_with_release_rights() {
    let mut me = Member {
        id: 1,
        name: String::new(),
        role: 1,
        platforms: vec![4],
    };
    let mut h = HeaderMap::new();
    h.insert("host", HOST.parse().unwrap());
    h.insert("x-luna-account", "1".parse().unwrap());
    h.insert("x-luna-request", "workspace".parse().unwrap());
    assert!(owner(&me, &h).is_ok());
    me.id = 2;
    assert!(owner(&me, &h).is_err());
    me.id = 1;
    me.platforms.clear();
    assert!(owner(&me, &h).is_err());
    me.platforms.push(4);
    h.remove("host");
    assert!(owner(&me, &h).is_err());
    assert!(!valid("--help") && !valid(&"z".repeat(40)) && valid(&"a".repeat(40)));
}
