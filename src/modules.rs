use super::{Api, Db, access::Member, err};
use axum::{Extension, Json, extract::State, http::StatusCode};
use serde::Deserialize;
use serde_json::Value;
use tokio_postgres::{Client, error::SqlState};

pub async fn business_context(db: &Client, me: &Member, id: i32) -> Api<Value> {
    me.check(id)?;
    let row = db.query_opt(
        "SELECT json_build_object('name',name,'description',description) FROM modules WHERE id=$1 AND kind='business'",
        &[&id],
    ).await.map_err(|_|err("无法读取业务模块"))?
        .ok_or_else(||err("对话只能关联业务模块，不能选择底座模块"))?;
    Ok(row.get(0))
}

pub async fn catalog(db: &Client, me: &Member) -> Api<Value> {
    let row = db
        .query_one(
            "SELECT coalesce(json_agg(row_data ORDER BY kind, id<0, abs(id)),'[]') FROM (
              SELECT m.*,coalesce((SELECT json_agg(json_build_object(
                 'id',r.task_id,'label',r.label,'version',r.version,'build',r.active_id,'digest',r.digest)
                 ORDER BY r.released_at DESC,r.task_id DESC)
                 FROM active_module_releases r WHERE r.module_id=m.id),'[]') AS releases
              FROM modules m
              WHERE m.id=ANY($1)) row_data",
            &[&me.platforms],
        )
        .await
        .map_err(|_| err("无法读取模块"))?;
    Ok(row.get(0))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NewModule {
    kind: String,
    name: String,
    description: String,
    roles: Vec<i32>,
}
impl NewModule {
    fn validate(&self) -> Api<()> {
        if self.kind != "business" {
            return Err(err("底座模块由系统内置，只能创建业务模块"));
        }
        let name = self.name.trim();
        if name.is_empty() || name.chars().count() > 30 || name.chars().any(char::is_control) {
            return Err(err("模块名称应为 1 至 30 个字符"));
        }
        if self.description.chars().count() > 240 {
            return Err(err("模块说明不能超过 240 个字符"));
        }
        Ok(())
    }
}
pub async fn create(
    State(db): State<Db>,
    Extension(me): Extension<Member>,
    Json(input): Json<NewModule>,
) -> Api<StatusCode> {
    me.admin()?;
    input.validate()?;
    // The insert and initial role grants must succeed or fail together.
    let count = db
        .execute(
            "WITH created AS (
   INSERT INTO modules(name,description)
   SELECT $1,$2 WHERE NOT EXISTS (
     SELECT unnest($3::integer[]) EXCEPT SELECT id FROM platform_roles
   ) RETURNING id
 )
 UPDATE platform_roles r SET platforms=array_append(r.platforms,c.id), revision=revision+1
 FROM created c WHERE r.id=1 OR r.id=ANY($3)",
            &[&input.name.trim(), &input.description.trim(), &input.roles],
        )
        .await
        .map_err(|e| {
            if e.code() == Some(&SqlState::UNIQUE_VIOLATION) {
                err("模块名称已存在，请更换名称")
            } else {
                err("创建模块失败，请重试")
            }
        })?;
    if count == 0 {
        return Err(err("所选角色已不存在，请刷新后重试"));
    }
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_business_modules_can_be_created() {
        let mut m = NewModule {
            kind: "base".into(),
            name: "测试".into(),
            description: String::new(),
            roles: vec![],
        };
        assert!(m.validate().is_err());
        m.kind = "business".into();
        assert!(m.validate().is_ok());
        m.name = " ".into();
        assert!(m.validate().is_err());
        assert!(
            serde_json::from_str::<NewModule>(
                r#"{"id":1,"name":"a","kind":"business","description":"","roles":[]}"#
            )
            .is_err()
        )
    }
}
