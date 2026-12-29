use super::access::Member;
use super::{Api, Db, err};
use argon2::{Argon2, PasswordHash, PasswordHasher, PasswordVerifier, password_hash::SaltString};
use axum::{
    Form, Json,
    extract::{Request, State},
    http::{HeaderMap, StatusCode, header},
    middleware::Next,
    response::{IntoResponse, Redirect, Response},
};
use rand_core::{OsRng, RngCore};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    sync::LazyLock,
    time::{Duration, Instant},
};
use tokio::sync::Mutex;
use tokio_postgres::Client;

pub async fn init(db: &Client) -> Result<(), tokio_postgres::Error> {
    db.batch_execute(include_str!("access.sql")).await
}
fn failure<T>(_: T) -> (StatusCode, String) {
    (
        StatusCode::INTERNAL_SERVER_ERROR,
        "账户服务暂时不可用".into(),
    )
}

fn token(h: &HeaderMap) -> Option<Vec<u8>> {
    let raw = h
        .get(header::COOKIE)?
        .to_str()
        .ok()?
        .split(';')
        .find_map(|pair| pair.trim().strip_prefix("luna_session="))?;
    if raw.len() != 64 {
        return None;
    }
    Some(Sha256::digest(raw.as_bytes()).to_vec())
}
async fn member(db: &Client, h: &HeaderMap) -> Option<Member> {
    let token = token(h)?;
    let row=db.query_opt("SELECT a.id,a.username,a.role_id,r.platforms FROM sessions s JOIN accounts a ON s.account_id=a.id JOIN platform_roles r ON r.id=a.role_id WHERE s.token_hash=$1 AND s.expires>now() AND s.generation=a.generation AND a.enabled",&[&token]).await.ok()??;
    Some(Member {
        id: row.get(0),
        name: row.get(1),
        role: row.get(2),
        platforms: row.get(3),
    })
}
pub async fn require(State(db): State<Db>, mut req: Request, next: Next) -> Response {
    if let Some(me) = member(&db, req.headers()).await {
        if req.uri().path().starts_with("/api/models") && me.check(3).is_err() {
            return StatusCode::FORBIDDEN.into_response();
        }
        if let Some(expected) = req.headers().get("x-luna-account")
            && expected.as_bytes() != me.id.to_string().as_bytes()
        {
            return StatusCode::UNAUTHORIZED.into_response();
        }
        req.extensions_mut().insert(me);
        return next.run(req).await;
    }
    if req.uri().path().starts_with("/api/") {
        StatusCode::UNAUTHORIZED.into_response()
    } else {
        Redirect::to("/login").into_response()
    }
}
pub async fn status(State(db): State<Db>, h: HeaderMap) -> Api<Json<Value>> {
    if let Some(me) = member(&db, &h).await {
        let mut info = me.info();
        info["modules"] = super::modules::catalog(&db, &me).await?;
        return Ok(Json(info));
    }
    let setup = db
        .query_opt("SELECT 1 FROM accounts WHERE id=1", &[])
        .await
        .map_err(failure)?
        .is_none();
    Ok(Json(json!({"setup":setup,"username":null})))
}
pub async fn hash(password: String) -> Api<String> {
    if password.trim().is_empty()
        || password.chars().count() < 10
        || password.encode_utf16().count() > 128
    {
        return Err(err("密码长度应为 10 至 128 个字符"));
    }
    tokio::task::spawn_blocking(move || {
        Argon2::default()
            .hash_password(password.as_bytes(), &SaltString::generate(&mut OsRng))
            .map(|h| h.to_string())
    })
    .await
    .map_err(failure)?
    .map_err(failure)
}
#[derive(Deserialize)]
pub struct Credentials {
    username: String,
    password: String,
    setup: bool,
    remember: bool,
}
static FAILURES: LazyLock<Mutex<Vec<Instant>>> = LazyLock::new(|| Mutex::new(vec![]));
#[derive(Deserialize)]
pub struct LoginForm {
    username: String,
    password: String,
    #[serde(default)]
    remember: bool,
}

// Existing accounts can submit directly if the login script fails to load.
pub async fn login_form(db: State<Db>, Form(form): Form<LoginForm>) -> Api<Response> {
    let response = login(
        db,
        Json(Credentials {
            username: form.username,
            password: form.password,
            remember: form.remember,
            setup: false,
        }),
    )
    .await?;
    let mut redirect = Redirect::to("/").into_response();
    redirect.headers_mut().insert(
        header::SET_COOKIE,
        response.headers()[header::SET_COOKIE].clone(),
    );
    Ok(redirect)
}
pub async fn login(State(db): State<Db>, Json(input): Json<Credentials>) -> Api<Response> {
    let user = input.username.trim().to_owned();
    if user.is_empty() || user.chars().count() > 40 || user.chars().any(char::is_control) {
        return Err(err("请输入 1 至 40 个字符的用户名"));
    }
    if input.password.len() > 512 || input.password.trim().is_empty() {
        return Err(err("请输入有效密码"));
    }
    let mut attempts = FAILURES.lock().await;
    attempts.retain(|x| x.elapsed() < Duration::from_secs(60));
    if attempts.len() >= 6 {
        return Err((
            StatusCode::TOO_MANY_REQUESTS,
            "尝试次数过多，请一分钟后重试".into(),
        ));
    }

    let (id, generation): (i32, i32) = if input.setup {
        let hashed = hash(input.password).await?;
        if db.execute("INSERT INTO accounts(id,username,pass_hash,role_id) VALUES(1,$1,$2,1) ON CONFLICT DO NOTHING",&[&user,&hashed]).await.map_err(failure)?!=1{return Err(err("管理员已创建，请刷新后登录"))}
        (1, 0)
    } else {
        let row = db
            .query_opt(
                "SELECT id,pass_hash,enabled,generation FROM accounts WHERE username=$1",
                &[&user],
            )
            .await
            .map_err(failure)?;
        let stored: Option<String> = row.as_ref().map(|r| r.get(1));
        let ok = tokio::task::spawn_blocking(move || match stored {
            Some(hash) => PasswordHash::new(&hash).is_ok_and(|v| {
                Argon2::default()
                    .verify_password(input.password.as_bytes(), &v)
                    .is_ok()
            }),
            None => {
                let _ = Argon2::default()
                    .hash_password(input.password.as_bytes(), &SaltString::generate(&mut OsRng));
                false
            }
        })
        .await
        .map_err(failure)?;
        let Some(r) = row.filter(|r| ok && r.get::<_, bool>(2)) else {
            attempts.push(Instant::now());
            return Err((
                StatusCode::UNAUTHORIZED,
                "用户名或密码错误，或账号已禁用".into(),
            ));
        };
        (r.get(0), r.get(3))
    };
    attempts.clear();
    let mut bytes = [0u8; 32];
    OsRng.fill_bytes(&mut bytes);
    let raw = bytes.iter().map(|x| format!("{x:02x}")).collect::<String>();
    let hash = Sha256::digest(raw.as_bytes()).to_vec();
    db.execute("DELETE FROM sessions WHERE expires<=now()", &[])
        .await
        .map_err(failure)?;
    db.execute("INSERT INTO sessions(account_id,generation,token_hash,expires) VALUES($3,$4,$1,now()+CASE WHEN $2 THEN interval '7 days' ELSE interval '12 hours' END)",&[&hash,&input.remember,&id,&generation]).await.map_err(failure)?;
    let age = if input.remember {
        "; Max-Age=604800"
    } else {
        ""
    };
    Ok((
        [(
            header::SET_COOKIE,
            format!("luna_session={raw}; HttpOnly; SameSite=Strict; Path=/{age}"),
        )],
        StatusCode::NO_CONTENT,
    )
        .into_response())
}
pub async fn logout(State(db): State<Db>, h: HeaderMap) -> Api<Response> {
    if let Some(hash) = token(&h) {
        db.execute("DELETE FROM sessions WHERE token_hash=$1", &[&hash])
            .await
            .map_err(failure)?;
    }
    Ok((
        [(
            header::SET_COOKIE,
            "luna_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0",
        )],
        StatusCode::NO_CONTENT,
    )
        .into_response())
}
pub async fn busy(State(db): State<Db>) -> Api<Json<bool>> {
    if super::github::busy() {
        return Ok(Json(true));
    }
    Ok(Json(
        db.query_opt(
            "SELECT 1 FROM tasks t JOIN conversations c ON c.id=t.conversation_id WHERE c.deleted_at IS NULL AND body->>'status' IN ('running','pausing') LIMIT 1",
            &[],
        )
        .await
        .map_err(failure)?
        .is_some(),
    ))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cookie_parsing() {
        let mut h = HeaderMap::new();
        assert!(token(&h).is_none());
        h.insert(header::COOKIE, "luna_session=x".parse().unwrap());
        assert!(token(&h).is_none());
        h.insert(
            header::COOKIE,
            format!("a=b; luna_session={}; other=c", "a".repeat(64))
                .parse()
                .unwrap(),
        );
        assert_eq!(token(&h).unwrap().len(), 32)
    }
}
