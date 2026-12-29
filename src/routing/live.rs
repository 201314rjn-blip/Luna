//! Explicit live checks only. Never run these as part of the offline suite.
use super::*;

async fn connection() -> Db {
    assert_eq!(
        std::env::var("LUNA_LIVE_ROUTING").as_deref(),
        Ok("1"),
        "Set LUNA_LIVE_ROUTING=1 to use real models and budget"
    );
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
    // Use configured policies, model selection and normal budget accounting.
    // Only synthetic conversations and tasks can be read or written here.
    client.batch_execute("CREATE TEMP TABLE conversations(id bigint PRIMARY KEY,owner_id integer,deleted_at timestamptz);
      CREATE TEMP TABLE tasks(id bigint PRIMARY KEY,conversation_id bigint,rev integer,body jsonb);
      SET search_path TO pg_temp,public").await.unwrap();
    let model: String = client
        .query_one("SELECT model FROM role_models WHERE role_id=0", &[])
        .await
        .unwrap()
        .get(0);
    assert!(config::MODELS.contains(&model.as_str()));
    println!("chief={model}");
    Arc::new(client)
}
fn key() -> String {
    std::fs::read_to_string(".runtime/deepseek.key")
        .unwrap_or_default()
        .trim()
        .to_owned()
}
fn request(id: i64, existing: bool, message: &str) -> Task {
    let mut t = Task {
        id,
        ..Task::default()
    };
    if existing {
        t.previous = Some(1);
        t.html="<!doctype html><html lang='zh-CN'><head><title>操作指南</title></head><body><h1>操作指南</h1><p>欢迎使用</p><button id='save'>保存</button><output></output><script>document.querySelector('button').onclick=()=>document.querySelector('output').textContent='已保存'</script></body></html>".into();
        t.say(
            true,
            "做一个离线操作指南页面，标题是操作指南，正文是欢迎使用，点击保存按钮后显示已保存。",
        );
        t.say(false, "操作指南网页已生成。");
    }
    t.ask(message);
    t
}
const CASES: &[(&str, bool, &str)] = &[
    ("quick", true, "把保存按钮背景改成蓝色。"),
    (
        "quick",
        true,
        "只把页面标题“操作指南”改成“审批流程”，其他都保持原样。",
    ),
    (
        "quick",
        true,
        "只把保存按钮上的文案改成“保存密码”，不改点击行为。",
    ),
    ("quick", true, "把这页标题的字号调大到 24px。"),
    (
        "quick",
        true,
        "只将‘欢迎使用’替换为‘欢迎来到工作台’，其他不变。",
    ),
    ("quick", true, "把保存按钮往右移 8px，别改功能。"),
    (
        "standard",
        false,
        "做个离线计数器，默认0，点加一按钮数字加一，清零恢复为0。",
    ),
    ("standard", true, "新增一个重置按钮，点击时清空保存提示。"),
    (
        "standard",
        true,
        "把保存按钮改为蓝色，同时点击后禁用按钮两秒，防止重复提交。",
    ),
    (
        "standard",
        false,
        "做一个本地网页，展示‘角色权限说明’这六个字作为标题，下面显示‘仅供参考’，纯静态。",
    ),
    (
        "standard",
        false,
        "做离线商品列表，用钢笔、书包、铅笔三条样例，支持按名称模糊搜索和重置筛选，不需要多角色和审批流。",
    ),
    (
        "complex",
        false,
        "做离线库存原型，采购入库会增加余量，销售出库扣减库存，不允许超卖，流水和汇总要随两种操作同步更新。",
    ),
    (
        "complex",
        false,
        "做一个离线请假流程原型，员工提交，主管审核通过或驳回，员工可以改后重提，首页同步待办数量。",
    ),
    (
        "complex",
        false,
        "用离线模拟数据做多角色报销审批流，主管审批后财务复核，驳回退回申请人，统计各阶段金额。",
    ),
    (
        "complex",
        true,
        "将现有页面改成离线购物车原型，商品加入购物车后计算折扣和总价，生成订单扣库存，取消订单返还库存。",
    ),
    ("chat", false, "只讨论一下做库存管理的可行性，先别开发。"),
    ("chat", true, "为什么保存按钮是这个颜色？只解释，不要改。"),
    (
        "clarify",
        false,
        "做一个库存系统，必须连接真实数据库，要求跨设备实时同步。",
    ),
];

async fn workflow(mode: Mode, id: i64, msg: &str) -> Result<(), String> {
    let db = connection().await;
    let owner = 12;
    let mut t = request(id, mode == Mode::Quick, msg);
    t.rev = 1;
    db.execute(
        "INSERT INTO pg_temp.conversations(id,owner_id) VALUES($1,$2)",
        &[&id, &owner],
    )
    .await
    .unwrap();
    db.execute(
        "INSERT INTO pg_temp.tasks(id,conversation_id,rev,body) VALUES($1,$1,1,$2)",
        &[&id, &json!(t)],
    )
    .await
    .unwrap();
    let mut dispatches = Vec::new();
    for _ in 0..25 {
        if t.status == "confirming" {
            assert!(t.git.branch.is_empty());
            t.decide_proposal(None)?;
        }
        if t.status != "running" {
            break;
        }
        let role = t.model_role();
        println!("{mode:?} step={} role={role}", t.at);
        if dispatches.last() != Some(&role) {
            dispatches.push(role);
        }
        let before = json!(t.suite)["reports"].as_array().unwrap().len();
        let mut result = step(&db, owner, &mut t).await;
        // Exercise the same saved step once more after a transient transport failure.
        if result
            .as_ref()
            .is_err_and(|e| e.starts_with("DeepSeek 连接失败"))
        {
            println!("{mode:?} retry after connection failure at step {}", t.at);
            tokio::time::sleep(std::time::Duration::from_secs(2)).await;
            result = step(&db, owner, &mut t).await;
        }
        if let Some(report) = json!(t.suite)["reports"].get(before) {
            for row in report["results"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|row| row["ok"] == false)
            {
                println!("failed check={} error={}", row["name"], row["error"]);
            }
        }
        result?;
        assert_eq!(t.dev_mode, Some(mode));
        save(&db, owner, &mut t).await.map_err(|e| e.1)?;
        t = load(&db, owner, id).await.map_err(|e| e.1)?;
    }
    println!("{mode:?} status={} roles={dispatches:?}", t.status);
    if t.status == "waiting" {
        println!("pending={}", t.chat.last().unwrap()["text"]);
    }
    let required: &[usize] = match mode {
        Mode::Quick => &[0, 3, 6],
        Mode::Standard => &[0, 1, 5, 1, 2, 3, 6],
        Mode::Complex => &[0, 1, 5, 1, 2, 0, 3, 6],
    };
    let first_dev = dispatches.iter().position(|&r| r == 3).expect("developer");
    match mode {
        Mode::Quick => assert!(dispatches.starts_with(required)),
        Mode::Standard => assert_eq!(dispatches[first_dev - 1], 2),
        Mode::Complex => assert!(dispatches[..first_dev].ends_with(&[2, 0])),
    }
    let mut iter = dispatches.into_iter();
    assert!(required.iter().all(|role| iter.any(|i| i == *role)));
    assert_eq!(t.status, "done");
    assert!(t.build.is_some() && !t.git.commit.is_empty() && !t.published);
    let reports = json!(t.suite);
    let results = reports["reports"].as_array().unwrap().last().unwrap()["results"]
        .as_array()
        .unwrap();
    assert!(!results.is_empty() && results.iter().all(|r| r["ok"] == true));
    println!("{mode:?} tested={} built=true", results.len());
    Ok(())
}

#[tokio::test]
#[ignore = "Uses configured models and quotas for a complete synthetic build"]
async fn live_routing_quick() -> Result<(), String> {
    config::LIVE_TEST_KEY
        .scope(
            key(),
            workflow(
                Mode::Quick,
                71,
                "只把页面大标题‘操作指南’改为‘使用指南’，保留原有保存交互。",
            ),
        )
        .await
}

#[tokio::test]
#[ignore = "Uses configured models and quotas for a complete synthetic build"]
async fn live_routing_standard() -> Result<(), String> {
    config::LIVE_TEST_KEY
        .scope(key(), workflow(Mode::Standard, 72, CASES[6].2))
        .await
}

#[tokio::test]
#[ignore = "Uses configured models and quotas for a complete synthetic build"]
async fn live_routing_complex() -> Result<(), String> {
    let msg = "做离线库存联动原型，只有一种商品，初始库存2件。入库和出库按钮每次增减1件。库存为零时再出库提示库存不足，库存和统计不变。每次成功同步更新库存、累计入库量、累计出库量及最新一条流水。累计量初始为0，流水初始为暂无，成功后只显示入库或出库及变动数量，清除错误提示。只在内存计算，刷新还原，页面简洁。";
    config::LIVE_TEST_KEY
        .scope(key(), workflow(Mode::Complex, 73, msg))
        .await
}

#[tokio::test]
#[ignore = "Uses real DeepSeek and the configured chief's budget with synthetic requests"]
async fn live_routing_matrix() -> Result<(), String> {
    let db = connection().await;
    config::LIVE_TEST_KEY
        .scope(key(), async {
            let mut failed = vec![];
            for (i, &(expected, existing, msg)) in CASES.iter().enumerate() {
                let mut t = request(10 + i as i64, existing, msg);
                let _slot = agents::acquire(&db, 0).await?;
                agents::authorize(&db, 0, "需求分派").await?;
                let reply = model(&db, &t, None).await?;
                let v: Value = serde_json::from_str(&reply).map_err(|_| "invalid chief JSON")?;
                t.advance(&reply)?;
                let actual = match t.dev_mode {
                    Some(Mode::Quick) => "quick",
                    Some(Mode::Standard) => "standard",
                    Some(Mode::Complex) => "complex",
                    None if t.butler_pending => "chat",
                    None if t.status == "waiting" => "clarify",
                    _ => "invalid",
                };
                let next = t.model_role();
                let ok = actual == expected
                    && match expected {
                        "quick" => {
                            t.decide_proposal(None)?;
                            t.model_role() == 3
                        }
                        "standard" | "complex" => next == 1,
                        "chat" => next == 4,
                        _ => t.status == "waiting",
                    };
                println!(
                    "case={} expected={expected} model={} routed={actual} next={} ok={ok}",
                    i + 1,
                    v["mode"].as_str().unwrap_or("-"),
                    t.model_role()
                );
                if !ok {
                    failed.push(i + 1)
                }
            }
            println!("cases={} failed={failed:?}", CASES.len());
            if !failed.is_empty() {
                return Err("routing mismatch".into());
            }
            Ok(())
        })
        .await
}
