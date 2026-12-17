use super::{Api, Db, auth, err};
use axum::{Extension, Json, extract::State, http::StatusCode};
use serde::Deserialize;
use serde_json::{Value, json};
use tokio_postgres::error::SqlState;

#[derive(Clone)]
pub struct Member {
    pub id: i32,
    pub name: String,
    pub role: i32,
    pub platforms: Vec<i32>,
}
impl Member {
    pub fn check(&self, i: i32) -> Api<()> {
        if self.platforms.contains(&i) {
            Ok(())
        } else {
            Err(denied())
        }
    }
    pub fn admin(&self) -> Api<()> {
        if self.role == 1 {
            Ok(())
        } else {
            Err(denied())
        }
    }
    pub fn info(&self) -> Value {
        json!({"username":self.name,"id":self.id,"admin":self.role==1,"platforms":self.platforms,"setup":false})
    }
}
fn denied() -> (StatusCode, String) {
    (StatusCode::FORBIDDEN, "没有此操作的权限".into())
}
fn database(e: tokio_postgres::Error) -> (StatusCode, String) {
    err(match e.code() {
        Some(&SqlState::UNIQUE_VIOLATION) => "用户名或角色名已存在",
        Some(&SqlState::FOREIGN_KEY_VIOLATION) => "角色仍有用户使用，或所选角色已不存在",
        _ => "保存失败，请刷新后重试",
    })
}
fn label(s: &str) -> Api<&str> {
    let name = s.trim();
    if name.is_empty() || name.chars().count() > 40 || name.chars().any(char::is_control) {
        return Err(err("请输入 1 至 40 个字符的名称"));
    }
    Ok(name)
}
fn permissions(mut v: Vec<i32>, valid: &[i32]) -> Api<Vec<i32>> {
    if v.iter().any(|i| !valid.contains(i)) {
        return Err(err("平台无效"));
    }
    v.sort_unstable();
    v.dedup();
    Ok(v)
}

pub async fn directory(State(db): State<Db>, Extension(me): Extension<Member>) -> Api<Json<Value>> {
    me.admin()?;
    let row = db
        .query_one(
            "SELECT
  (SELECT json_agg(u ORDER BY id) FROM (SELECT id,username,role_id,enabled FROM accounts) u),
  (SELECT json_agg(r ORDER BY id) FROM platform_roles r)",
            &[],
        )
        .await
        .map_err(database)?;
    Ok(Json(
        json!({"users":row.get::<_,Value>(0),"roles":row.get::<_,Value>(1)}),
    ))
}
#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum Change {
    Create {
        username: String,
        password: String,
        role: i32,
    },
    Assign {
        id: i32,
        role: i32,
    },
    Reset {
        id: i32,
        password: String,
    },
    Enable {
        id: i32,
        enabled: bool,
    },
    NewRole {
        name: String,
        platforms: Vec<i32>,
    },
    Rename {
        id: i32,
        name: String,
        revision: i32,
    },
    Permissions {
        id: i32,
        platforms: Vec<i32>,
        revision: i32,
    },
    Remove {
        id: i32,
        revision: i32,
    },
}
pub async fn change(
    State(db): State<Db>,
    Extension(me): Extension<Member>,
    Json(input): Json<Change>,
) -> Api<StatusCode> {
    me.admin()?;
    let count=match input{
 Change::Create{username,password,role}=>{
 let name=label(&username)?;
 let hash=auth::hash(password).await?;
 db.execute("INSERT INTO accounts(username,pass_hash,role_id) VALUES($1,$2,$3)",&[&name,&hash,&role]).await
 },
 Change::Assign{id,role}=>{
 if id==1||id==me.id{return Err(err("不能修改初始管理员或自己的角色"))}
 db.execute("UPDATE accounts SET role_id=$1 WHERE id=$2",&[&role,&id]).await
 },
 Change::Reset{id,password}=>{
 if id==1&&me.id!=1{return Err(denied())}
 let hash=auth::hash(password).await?;
 db.execute("UPDATE accounts SET pass_hash=$1,generation=generation+1 WHERE id=$2",&[&hash,&id]).await
 },
 Change::Enable{id,enabled}=>{
 if id==1||id==me.id{return Err(err("不能禁用初始管理员或自己的账号"))}
 db.execute("UPDATE accounts SET enabled=$1,generation=generation+1 WHERE id=$2 AND enabled<>$1",&[&enabled,&id]).await
 },
 Change::NewRole{name,platforms}=>db.execute("INSERT INTO platform_roles(name,platforms) VALUES($1,$2)",&[&label(&name)?,&permissions(platforms,&me.platforms)?]).await,
 Change::Rename{id,name,revision}=>db.execute("UPDATE platform_roles SET name=$1,revision=revision+1 WHERE id=$2 AND id<>1 AND revision=$3",&[&label(&name)?,&id,&revision]).await,
 Change::Permissions{id,platforms,revision}=>db.execute("UPDATE platform_roles SET platforms=$1,revision=revision+1 WHERE id=$2 AND id<>1 AND revision=$3",&[&permissions(platforms,&me.platforms)?,&id,&revision]).await,
 Change::Remove{id,revision}=>db.execute("DELETE FROM platform_roles WHERE id=$1 AND id<>1 AND revision=$2",&[&id,&revision]).await,
 }.map_err(database)?;
    if count != 1 {
        return Err(err("配置已变更或对象受保护，请刷新后重试"));
    }
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn permissions_are_bounded() {
        assert_eq!(permissions(vec![5, 0, 0], &[0, 5, 9]).unwrap(), vec![0, 5]);
        assert!(permissions(vec![7], &[0, 5, 9]).is_err());
        let member = Member {
            id: 3,
            name: "u".into(),
            role: 2,
            platforms: vec![3],
        };
        assert!(member.check(3).is_ok());
        assert!(member.admin().is_err());
        assert!(member.check(4).is_err());
    }
}
