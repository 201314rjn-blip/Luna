use super::{Api, Db, agents, codex, err};
use axum::{Json, extract::State};
use serde::Deserialize;
use serde_json::{Value, json};
use tokio_postgres::Client;

pub const MODELS: [&str; 2] = ["deepseek-flash", "deepseek-v4-pro"];
pub async fn init(db: &Client) -> Result<(), tokio_postgres::Error> {
    db.batch_execute("CREATE TABLE IF NOT EXISTS role_models(
      role_id integer PRIMARY KEY,
      model text NOT NULL, api_key text, revision integer NOT NULL DEFAULT 0);
      DO $migration$ BEGIN
      IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='role_models'::regclass AND conname='role_models_seven_roles') THEN
      ALTER TABLE role_models DROP CONSTRAINT IF EXISTS role_models_role_id_check;
      ALTER TABLE role_models DROP CONSTRAINT IF EXISTS role_models_five_roles;
      ALTER TABLE role_models DROP CONSTRAINT IF EXISTS role_models_six_roles;
      ALTER TABLE role_models ADD CONSTRAINT role_models_seven_roles CHECK(role_id BETWEEN 0 AND 6);
      END IF;
      END $migration$;
      INSERT INTO role_models(role_id,model) SELECT n,CASE WHEN n=5 THEN 'codex-local' ELSE 'deepseek-flash' END FROM generate_series(0,6) n ON CONFLICT DO NOTHING;
      DO $codex$ BEGIN
      IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='role_models'::regclass AND conname='codex_reviewer_only') THEN
        ALTER TABLE role_models ADD CONSTRAINT codex_reviewer_only CHECK(model <> 'codex-local' OR role_id=5);
        UPDATE role_models SET model='codex-local', revision=revision+1 WHERE role_id=5 AND model <> 'codex-local';
      END IF;
      END $codex$;").await
}

#[cfg(test)]
tokio::task_local! { pub static LIVE_TEST_KEY: String; }
#[cfg(test)]
fn default_key() -> String {
    LIVE_TEST_KEY.try_with(Clone::clone).unwrap_or_default()
}
#[cfg(not(test))]
fn default_key() -> String {
    std::fs::read_to_string(".runtime/deepseek.key")
        .unwrap_or_default()
        .trim()
        .to_owned()
}

pub async fn list(State(db): State<Db>) -> Api<Json<Value>> {
    let rows = db
        .query(
            "SELECT role_id,model,api_key IS NOT NULL,revision FROM role_models ORDER BY role_id",
            &[],
        )
        .await
        .map_err(|_| err("读取模型配置失败"))?;
    let roles:Vec<_>=rows.iter().map(|r|json!({"role":r.get::<_,i32>(0),"model":r.get::<_,String>(1),"custom":r.get::<_,bool>(2),"revision":r.get::<_,i32>(3)})).collect();
    Ok(Json(
        json!({"models":MODELS,"reviewerModel":codex::MODEL,"roles":roles,"hasDefault":!default_key().is_empty()}),
    ))
}

pub async fn resolve(db: &Client, role: i32) -> Result<(String, String, i32), String> {
    let r = db
        .query_one(
            "SELECT model,api_key,revision FROM role_models WHERE role_id=$1",
            &[&role],
        )
        .await
        .map_err(|_| "读取角色配置失败")?;
    Ok((
        r.get(0),
        r.get::<_, Option<String>>(1).unwrap_or_else(default_key),
        r.get(2),
    ))
}

#[derive(Deserialize)]
pub struct Edit {
    role: i32,
    model: String,
    key: String,
    reset: bool,
    revision: i32,
}
impl Edit {
    fn validate(&self) -> Result<(), &'static str> {
        if self.role == 5 && self.model == codex::MODEL {
            return if self.key.is_empty() && !self.reset {
                Ok(())
            } else {
                Err("本机 Codex 使用登录凭据，无需修改 API 密钥")
            };
        }
        if !(0..=6).contains(&self.role) || !MODELS.contains(&self.model.as_str()) {
            return Err("角色或模型无效");
        }
        let key = self.key.trim();
        if !key.is_empty()
            && (self.reset || key.len() > 512 || !key.bytes().all(|b| b.is_ascii_graphic()))
        {
            return Err("密钥格式无效");
        }
        Ok(())
    }
    fn effective(&self, old: String) -> Result<String, &'static str> {
        let key = if self.reset {
            default_key()
        } else if self.key.trim().is_empty() {
            old
        } else {
            self.key.trim().to_owned()
        };
        if key.is_empty() {
            return Err("请填写 API 密钥");
        }
        Ok(key)
    }
}
const STALE: &str = "配置已在其他页面更新，请刷新后重试";
pub async fn save(State(db): State<Db>, Json(input): Json<Edit>) -> Api<Json<Value>> {
    input.validate().map_err(err)?;
    let _settings = agents::SETTINGS.lock().await;
    agents::check_primary(&db, input.role as usize, &input.model)
        .await
        .map_err(err)?;
    let (_, old, rev) = resolve(&db, input.role).await.map_err(err)?;
    if rev != input.revision {
        return Err(err(STALE));
    }
    if input.model != codex::MODEL {
        input.effective(old).map_err(err)?;
    }
    let n=db.execute("UPDATE role_models SET model=$1,api_key=CASE WHEN $2 THEN NULL ELSE COALESCE(NULLIF($3,''),api_key) END,revision=revision+1 WHERE role_id=$4 AND revision=$5",
       &[&input.model,&input.reset,&input.key.trim(),&input.role,&input.revision]).await.map_err(|_|err("保存配置失败"))?;
    if n != 1 {
        return Err(err(STALE));
    }
    Ok(Json(json!({"revision":rev+1})))
}
pub async fn test(State(db): State<Db>, Json(input): Json<Edit>) -> Api<Json<Value>> {
    input.validate().map_err(err)?;
    let (_, old, rev) = resolve(&db, input.role).await.map_err(err)?;
    if rev != input.revision {
        return Err(err(STALE));
    }
    let i = input.role as usize;
    let key = if input.model == codex::MODEL {
        String::new()
    } else {
        input.effective(old).map_err(err)?
    };
    let _slot = agents::acquire(&db, i).await.map_err(err)?;
    let start = std::time::Instant::now();
    let body = json!({"messages":[{"role":"user","content":"Reply only OK"}],"thinking":{"type":"disabled"},"max_tokens":16,"stream":false});
    agents::call(&db, i, body, Some((input.model, key)))
        .await
        .map_err(err)?;
    Ok(Json(json!({"ms":start.elapsed().as_millis()})))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn blank_keeps_key_and_override_is_explicit() {
        let mut e = Edit {
            role: 3,
            model: MODELS[1].into(),
            key: String::new(),
            reset: false,
            revision: 0,
        };
        assert_eq!(e.effective("old".into()).unwrap(), "old");
        e.key = "new".into();
        assert_eq!(e.effective("old".into()).unwrap(), "new");
        e.reset = true;
        assert!(e.validate().is_err());
        e.reset = false;
        e.role = 4;
        assert!(e.validate().is_ok());
        e.role = 5;
        assert!(e.validate().is_ok());
        e.model = codex::MODEL.into();
        assert!(e.validate().is_err());
        e.key.clear();
        assert!(e.validate().is_ok());
        e.role = 1;
        assert!(e.validate().is_err());
        e.model = MODELS[0].into();
        e.role = 6;
        assert!(e.validate().is_ok());
        e.role = 7;
        assert!(e.validate().is_err());
    }
}
