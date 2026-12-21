use super::{Api, Db, Member, Task, err, now};
use axum::{Extension, Json, extract::State};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::path::PathBuf;
use tokio::fs;
use tokio_postgres::Client;

pub const WAREHOUSE: i32 = -3;
#[derive(Serialize, Deserialize)]
pub struct Build {
    pub sha256: String,
    bytes: usize,
    built_at: u64,
}

pub fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn root() -> PathBuf {
    #[cfg(test)]
    return PathBuf::from(format!(".runtime/test-versions-{}", std::process::id()));
    #[cfg(not(test))]
    PathBuf::from(".runtime/versions")
}
fn file(hash: &str) -> Api<PathBuf> {
    if hash.len() != 64 || !hash.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err(err("版本摘要无效"));
    }
    Ok(root().join(format!("{hash}.html")))
}
pub async fn read(hash: &str) -> Api<String> {
    let bytes = fs::read(file(hash)?)
        .await
        .map_err(|_| err("版本文件缺失，请从备份恢复"))?;
    if digest(&bytes) != hash {
        return Err(err("版本文件 SHA-256 不匹配，已阻止加载"));
    }
    String::from_utf8(bytes).map_err(|_| err("版本文件编码错误"))
}
async fn store(html: &str) -> Api<Build> {
    let sha256 = digest(html.as_bytes());
    let path = file(&sha256)?;
    fs::create_dir_all(root()).await.map_err(err)?;
    // Publish only a complete file. A concurrent identical build may win the link.
    if !path.exists() {
        let tmp = root().join(format!(
            "{}.partial",
            rand_core::RngCore::next_u64(&mut rand_core::OsRng)
        ));
        fs::write(&tmp, html).await.map_err(err)?;
        let link = fs::hard_link(&tmp, &path).await;
        let _ = fs::remove_file(&tmp).await;
        if let Err(e) = link
            && e.kind() != std::io::ErrorKind::AlreadyExists
        {
            return Err(err(e));
        }
    }
    read(&sha256).await?;
    Ok(Build {
        sha256,
        bytes: html.len(),
        built_at: now(),
    })
}

pub async fn build(t: &mut Task) -> Api<()> {
    let build = store(&t.html).await?;
    t.log(&format!(
        "v{} 已入库 · SHA-256 {}",
        t.id,
        &build.sha256[..12]
    ));
    t.build = Some(build);
    Ok(())
}

pub async fn migrate(db: &Client) -> Result<(), Box<dyn std::error::Error>> {
    // Only import pre-warehouse tasks. Never regenerate a missing registered file.
    for row in db.query("SELECT id,body->>'html',EXISTS(SELECT 1 FROM active_module_releases r WHERE r.active_id=t.id)
        FROM tasks t WHERE body->>'status'='done' AND body->>'build' IS NULL AND body->>'html' IS NOT NULL",&[]).await?{
        let id:i64=row.get(0);
        let artifact=store(row.get(1)).await.map_err(|e|e.1)?;
        let live:bool=row.get(2);
        let mut patch=json!({"build":artifact});
        if live {patch["qa_digest"]=json!(artifact.sha256);patch["legacy_live"]=json!(true);}
        db.execute("UPDATE tasks SET body=body||$2::jsonb WHERE id=$1 AND body->>'build' IS NULL",&[&id,&patch]).await?;
    }
    Ok(())
}

pub fn hash(t: &Task) -> Api<&str> {
    t.build
        .as_ref()
        .map(|b| b.sha256.as_str())
        .ok_or_else(|| err("该任务尚未构建入库"))
}
pub async fn verify(t: &Task) -> Api<()> {
    if read(hash(t)?).await? != t.html {
        return Err(err("版本仓库与任务源码不一致，已阻止操作"));
    }
    Ok(())
}
pub async fn ticket(db: &Client, t: &Task) -> Api<String> {
    db.query_opt(
        "SELECT ticket FROM beta_pins WHERE feature_id=$1 AND task_id=$2",
        &[&t.feature_id(), &t.id],
    )
    .await
    .map_err(err)?
    .map(|r| r.get(0))
    .ok_or_else(|| err("BETA Pin 已变化，请重新指定并加载该版本"))
}
pub async fn current(db: &Client, t: &Task) -> Api<Option<i64>> {
    Ok(db
        .query_opt(
            "SELECT active_id FROM active_module_releases WHERE task_id=$1",
            &[&t.feature_id()],
        )
        .await
        .map_err(err)?
        .map(|r| r.get(0)))
}
pub async fn warehouse(State(db): State<Db>, Extension(me): Extension<Member>) -> Api<Json<Value>> {
    me.check(WAREHOUSE)?;
    let rows=db.query("SELECT json_build_object('id',t.id,'feature',coalesce((body->>'feature')::bigint,t.id),
        'name',body->>'feature_name','build',body->'build','commit',body#>>'{git,commit}',
        'qa',body->>'qa_digest'=body#>>'{build,sha256}','legacy',body->>'legacy_live'='true',
        'beta',p.task_id,'live',r.active_id,'module_id',CASE WHEN (body->>'module_id')::int=ANY($2) THEN body->'module_id' END)
        FROM tasks t JOIN conversations c ON c.id=t.conversation_id
        LEFT JOIN beta_pins p ON p.feature_id=coalesce((body->>'feature')::bigint,t.id)
        LEFT JOIN active_module_releases r ON r.task_id=coalesce((body->>'feature')::bigint,t.id)
        WHERE c.owner_id=$1 AND c.deleted_at IS NULL AND body->>'status'='done' AND body->>'build' IS NOT NULL ORDER BY t.id DESC",&[&me.id,&me.platforms]).await.map_err(err)?;
    Ok(Json(Value::Array(rows.iter().map(|r| r.get(0)).collect())))
}

pub async fn check_build(
    State(db): State<Db>,
    Extension(me): Extension<Member>,
    axum::extract::Path(id): axum::extract::Path<i64>,
) -> Api<Json<Value>> {
    me.check(WAREHOUSE)?;
    let t = super::load(&db, me.id, id).await?;
    if t.status != "done" {
        return Err(err("版本尚未入库"));
    }
    verify(&t).await?;
    Ok(Json(json!({"id":id,"sha256":hash(&t)?})))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn modified_bytes_never_load() {
        let html = format!("<html>test-{}</html>", now());
        let artifact = store(&html).await.unwrap();
        let path = file(&artifact.sha256).unwrap();
        fs::write(&path, "modified").await.unwrap();
        assert!(read(&artifact.sha256).await.is_err());
        assert!(store(&html).await.is_err());
        fs::remove_file(path).await.unwrap();
        assert!(read(&artifact.sha256).await.is_err());
    }
}
