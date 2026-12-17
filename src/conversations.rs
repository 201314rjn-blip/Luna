use super::{Api, Db, access::Member, err};
use axum::{Extension, Json, extract::State, http::StatusCode};
use serde::Deserialize;
use tokio_postgres::Client;

pub async fn init(db: &Client) -> Result<(), tokio_postgres::Error> {
    db.batch_execute(include_str!("conversations.sql")).await
}
pub fn missing() -> (StatusCode, String) {
    (StatusCode::NOT_FOUND, "对话不存在".into())
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
enum Operation {
    Rename { title: String },
    Pin,
    Unpin,
    Delete,
}

#[derive(Deserialize)]
pub struct Edit {
    id: i64,
    revision: i32,
    #[serde(flatten)]
    op: Operation,
}

fn title(input: &str) -> Api<&str> {
    let s = input.trim();
    if s.is_empty() || s.chars().count() > 60 || s.chars().any(char::is_control) {
        return Err(err("请输入 1 至 60 个字符的对话名称"));
    }
    Ok(s)
}

pub async fn change(
    State(db): State<Db>,
    Extension(me): Extension<Member>,
    Json(edit): Json<Edit>,
) -> Api<StatusCode> {
    me.check(0)?;
    let _guard = if matches!(edit.op, Operation::Delete) {
        Some(super::release::DECISIONS.lock().await)
    } else {
        None
    };
    let mut params: Vec<&(dyn tokio_postgres::types::ToSql + Sync)> =
        vec![&edit.id, &me.id, &edit.revision];
    let value;
    let assignment = match &edit.op {
        Operation::Rename { title: name } => {
            value = title(name)?;
            params.push(&value);
            "custom_title=$4"
        }
        Operation::Pin => "pinned_at=clock_timestamp()",
        Operation::Unpin => "pinned_at=NULL",
        Operation::Delete => "deleted_at=clock_timestamp()",
    };
    let sql = format!(
        "UPDATE conversations SET {assignment}, revision=revision+1 WHERE id=$1 AND owner_id=$2 AND revision=$3 AND deleted_at IS NULL"
    );
    let changed = db
        .execute(&sql, &params)
        .await
        .map_err(|_| err("未能更新对话"))?;
    if changed == 0 {
        if db
            .query_opt(
                "SELECT 1 FROM conversations WHERE id=$1 AND owner_id=$2 AND deleted_at IS NULL",
                &[&edit.id, &me.id],
            )
            .await
            .map_err(err)?
            .is_none()
        {
            return Err(missing());
        }
        return Err((StatusCode::CONFLICT, "对话已更新，请刷新后重试".into()));
    }
    Ok(StatusCode::NO_CONTENT)
}

#[test]
fn title_validation() {
    assert_eq!(title("  会议纪要  ").unwrap(), "会议纪要");
    for s in [" ", "a\nb", &"字".repeat(61)] {
        assert!(title(s).is_err());
    }
}
