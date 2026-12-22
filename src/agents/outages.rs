use super::*;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
tokio::task_local! {pub static LOCAL:String;}

#[tokio::test]
#[ignore = "Uses local PostgreSQL and loopback HTTP only"]
async fn outage_matrix() {
    let (client, conn) = tokio_postgres::Config::new()
        .host("127.0.0.1")
        .port(15432)
        .user("luna")
        .dbname("postgres")
        .password(std::fs::read(".runtime/key").unwrap())
        .connect(NoTls)
        .await
        .unwrap();
    tokio::spawn(conn);
    let db = &client;
    db.batch_execute("CREATE TEMP TABLE marker(id int); SET search_path TO pg_temp")
        .await
        .unwrap();
    config::init(db).await.unwrap();
    init(db).await.unwrap();
    let key = "test-only-backup";
    for (i, code) in [(0, 0), (1, 429), (4, 402), (2, 503)] {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let hits = Arc::new(AtomicUsize::new(0));
        let seen = hits.clone();
        let server = tokio::spawn(async move {
            loop {
                let (mut stream, _) = listener.accept().await.unwrap();
                let mut b = [0; 4096];
                if stream.read(&mut b).await.unwrap() == 0 {
                    continue;
                }
                let backup = String::from_utf8_lossy(&b).contains("Bearer test-only-backup");
                let (status, body) = if backup {
                    (
                        200,
                        json!({"choices":[{"finish_reason":"stop","message":{"content":"OK"}}],"usage":{"total_tokens":10}}),
                    )
                } else {
                    seen.fetch_add(1, Ordering::SeqCst);
                    if code == 0 {
                        continue;
                    }
                    (
                        code,
                        if code == 429 {
                            json!({"usage":{"prompt_tokens":5,"completion_tokens":1}})
                        } else {
                            json!({})
                        },
                    )
                };
                let delay = if code == 503 { 60 } else { 1 };
                let response = format!(
                    "HTTP/1.1 {status} Test\r\nRetry-After: {delay}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.to_string().len()
                );
                stream.write_all(response.as_bytes()).await.unwrap();
            }
        });
        let mut p = defaults(i);
        p.retries = 1;
        p.timeout = 40;
        p.budget = if code == 402 || code == 503 { 2 } else { 3 };
        p.fallback = "deepseek-v4-pro".into();
        let role = i as i32;
        db.execute(
            "UPDATE agent_rules SET settings=$1,backup_key=$2 WHERE role=$3",
            &[&json!(p), &key.trim(), &role],
        )
        .await
        .unwrap();
        db.execute(
            "UPDATE role_models SET api_key='test-only-outage' WHERE role_id=$1",
            &[&role],
        )
        .await
        .unwrap();
        let body = json!({"messages":[{"role":"system","content":"Reply only OK."},{"role":"user","content":"OK"}],"stream":false,"thinking":{"type":"disabled"},"max_tokens":16});
        println!("scenario={code}");
        let result = LOCAL
            .scope(url.clone(), call(db, i, body.clone(), None))
            .await
            .unwrap();
        assert!(!result.is_empty());
        assert!(
            LOCAL
                .scope(url, call(db, i, body, None))
                .await
                .unwrap_err()
                .contains("预算")
        );
        server.abort();
        assert_eq!(hits.load(Ordering::SeqCst), p.budget as usize - 1);
        let rows=db.query("SELECT kind,status,tokens,extract(epoch from started-min(started) over())::float8,model FROM agent_calls WHERE role=$1 ORDER BY id",&[&role]).await.unwrap();
        assert_eq!(rows.len(), p.budget as usize);
        for (j, row) in rows.iter().enumerate() {
            let backup = j == rows.len() - 1;
            let kind: String = row.get(0);
            let status: String = row.get(1);
            let tokens: Option<i64> = row.get(2);
            let time: f64 = row.get(3);
            let model: String = row.get(4);
            println!(
                "{model} {kind} {status} tokens={tokens:?} offset={time} budget={}/{}",
                j + 1,
                p.budget
            );
            assert_eq!(
                kind,
                if backup {
                    "备用"
                } else if j == 0 {
                    "主模型"
                } else {
                    "重试"
                }
            );
            assert_eq!(status, if backup { "成功" } else { "失败" });
            assert_eq!(
                tokens,
                if backup {
                    Some(10)
                } else if code == 429 {
                    Some(6)
                } else {
                    None
                }
            );
            if j == 1 && code == 429 {
                assert!(time >= 1.0)
            }
        }
    }
}
