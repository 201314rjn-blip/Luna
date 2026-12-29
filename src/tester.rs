use super::*;
mod draw;
mod plan;
mod triage;
use plan::parse;
use std::{process::Stdio, time::Duration};
use tokio::io::AsyncWriteExt;
static SLOTS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);
#[derive(Default, Serialize, Deserialize)]
pub struct Suite {
    #[serde(default)]
    pub triage: triage::Triage,
    pub indices: Vec<usize>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    original_cases: Vec<Case>,
    cases: Vec<Case>,
    reports: Vec<Report>,
}
#[derive(Clone, Serialize, Deserialize)]
struct Case {
    name: String,
    kind: String,
    covers: Vec<usize>,
    steps: Vec<ActionStep>,
}
#[derive(Clone, Serialize, Deserialize)]
struct ActionStep {
    op: String,
    selector: String,
    #[serde(default)]
    value: String,
}
#[derive(Serialize, Deserialize)]
struct Report {
    digest: String,
    results: Vec<Outcome>,
    time: u64,
}
#[derive(Serialize, Deserialize)]
struct Outcome {
    name: String,
    ok: bool,
    #[serde(default)]
    error: String,
}
async fn plan(db: &Client, t: &Task) -> Result<Vec<Case>, String> {
    let n = t.board.len().max(1);
    #[cfg(test)]
    if t.chat[0]["text"]
        .as_str()
        .is_some_and(|s| s.starts_with("isolated-history-"))
    {
        let regression = t.chat[0]["text"] == "isolated-history-regression";
        let cases: Vec<_> = [
            ("功能", "4", "正确"),
            ("异常", "abc", "错误"),
            ("边界", "0", "正确"),
        ]
        .iter()
        .map(|(k, input, expected)| {
            let steps = if regression {
                json!([
                    {"op":"fill","selector":if *k=="功能"{"#old-input"}else{"input"},"value":input},
                    {"op":"click","selector":"button"},
                    {"op":"text","selector":"output","value":expected}
                ])
            } else {
                json!([{"op":"text","selector":"body","value":"isolated"}])
            };
            json!({"kind":k,"name":k,"covers":(1..=n).collect::<Vec<_>>(),"steps":steps})
        })
        .collect();
        return parse(&json!({"cases":cases}).to_string(), n);
    }
    let prompt = format!(
        r#"你是 Luna 测试官。只输出 JSON {{"cases":[{{"name":"具体操作和预期","kind":"功能","covers":[1],"steps":[{{"op":"text","selector":".result","value":"预期"}}]}}]}}。从最终需求独立推导预期，逐条检查所有功能及验收点，代码仅用于找定位器，缺失功能也写出会失败的断言。从可观察的状态变化验证结果，不能只断言按钮存在、整页含关键词或隐藏了从未出现的元素。先验证操作前提，再验证结果。需求中的示例值不等于固定答案。随机抽取且相邻不重复时，禁止写死点击后的某一句。若脚本使用内置 JSON 字符串数组，使用 draw（每次点击验证属于集合且与上次不同）、drawsingle（模拟仅首条）、drawempty（模拟空集合并验证默认文案不变）作为点击后的断言，selector 指向唯一可见输出，value 只填数组变量名。三种场景分开，不混用。covers 只写断言实际验证的条款序号，必须完整覆盖 1 到 {n}。3 至 18 个用例，kind 必须包含功能、异常、边界。仅对实际要求的行为检查可见性、错误输入与临界值；纯展示页验证内容和不应出现的状态，不虚构输入控件或业务规则。默认桌面环境。确需特定环境时，用例名必须以以下前缀之一加中文冒号开头：移动视口、极矮横幅视口、减少动画偏好、禁用 JavaScript、脚本初始化失败、禁用非必要视觉效果、requestAnimationFrame 不可用。不要声称模拟其他环境。text 不包含 aria-label 等属性内容。检查标签时用 visible 配合 [aria-label='名称']，正文须另行验证。降级场景中必须保留的内容用 visible，hidden 仅用于明确应消失的对象。逐条核对用例标题与断言方向。每例从全新网页开始，最多14步，selector 使用源码中实际存在的稳定 CSS，操作必须唯一定位，不要猜测 ID。文本、visible 至少一个可见匹配，hidden 所有匹配均不可见。严格确认内容在目标区域内，多值属性按词匹配。press 自带聚焦，测试键盘切换时先断言初始状态，不能用 click 聚焦造成重复触发。使用确定的合成输入，禁止使用真实个人资料或外部依赖。操作 click、fill、press（仅 Enter/Space/Escape/Tab/ArrowDown/ArrowUp，空格写 Space；只有明确的键盘需求才使用 press，验证按钮点击用 click）、select，末步必须断言 draw、drawsingle、drawempty、visible、hidden、disabled、text（包含可见文本）、value（输入值相等）。每步只写 op、selector、value。value 一律使用 JSON 字符串，数字也要加双引号；click、visible、hidden、disabled 的 value 用空字符串。CSS 属性优先使用单引号避免 JSON 转义错误。covers 为整数数组，从 1 编号。避免重复步骤，优先生成简短、完整的测试计划，禁止在 JSON 前后添加说明。"#,
    );
    let clauses = if t.board.is_empty() {
        json!([{"编号":1,"条款":t.summary}])
    } else {
        json!(t.board)
            .as_array()
            .unwrap()
            .iter()
            .enumerate()
            .map(|(i, v)| json!({"编号":i+1,"维度":v["dimension"],"条款":v["clause"]}))
            .collect::<Value>()
    };
    let mut prompt = format!(
        "{prompt}\n附加断言：empty 检查唯一存在的输出元素文本或输入框值确实为空；isolated 检查浏览器确实禁止站点存储、独立上下文无打开者窗口，selector 用 body。这两种断言可作末步，value 为空字符串。非空可见文案用 text。页面含交互控件时，至少一例实际操作控件并验证效果。输出前按条款编号逐条核对，covers 的并集必须精确包含 1 到 {n}。不遗漏技术约束和数据安全；针对离线存储隔离要求用 isolated 实测，业务行为仍须独立验证。"
    );
    prompt.push_str("\n初始为空的 output、提示区只用 empty，不能先断言 visible，因为没有内容时它可能没有尺寸。需要交互后再验证输出的用例必须在同一例中先操作。只检查已确认的异常与边界，不推断新提示或键盘快捷键。每个用例从初始状态独立运行，避免重复测试，优先 3 至 8 条精确用例。");
    if t.dev_mode == Some(Mode::Quick) {
        prompt.push_str("\n快速修改也必须独立输出至少三个对象。第一条 kind 功能验证改动后效果，第二条 kind 异常排除错误状态或旧文案残留，第三条 kind 边界检查相邻内容或原交互仍正常。只有一条需求时每条均填 covers:[1]。");
        prompt.push_str("\n快速修改只核对修改目标和已有交互。页面大标题指可见主标题，head、title、meta 不是可见正文。修改文案后用 text 断言新文字。如需检查旧文案不残留，用 nottext 断言同一可见非空目标不含旧文字，value 填需排除的旧文字。绝不能用 text 匹配旧文字或用 hidden 检查已换文字的元素。");
    }
    prompt.push_str("\n需要验证刷新重置时，先操作并验证变化，再用 {\"op\":\"reload\",\"selector\":\"body\",\"value\":\"\"} 重新加载候选页，最后验证初始状态。仅以下 op 合法，禁止创造或缩写操作名。操作可选 click、fill、press、select、reload。断言可选 text、nottext、empty、visible、hidden、disabled、value、isolated、draw、drawsingle、drawempty。禁止脚本、等待指令、外链、任意导航。");
    let data = json!({"最终需求":t.summary,"条款":clauses,"源码":t.html});
    let body = json!({"messages":deepseek::messages(&prompt,data),"response_format":{"type":"json_object"},"thinking":{"type":"disabled"},"max_tokens":16384,"stream":false});

    let controls =
        scraper::Selector::parse("button,input:not([type=hidden]),select,textarea,[role=button]")
            .unwrap();
    let interactive = scraper::Html::parse_document(&t.html)
        .select(&controls)
        .next()
        .is_some();
    checked_plan(db, body, n, interactive, &t.html, &t.summary).await
}
async fn checked_plan(
    db: &Client,
    body: Value,
    n: usize,
    interactive: bool,
    html: &str,
    summary: &str,
) -> Result<Vec<Case>, String> {
    fn feedback(reason: &str, invalid: bool) -> Option<String> {
        let hint = if invalid {
            reason
        } else if reason.contains("（length") {
            "输出被截断，请缩短用例名称、简化选择器并合并重复步骤"
        } else {
            return None;
        };
        Some(format!(
            "上次测试计划未通过校验：{hint}。请按原始需求重新生成完整 cases JSON，不得删减覆盖范围。"
        ))
    }
    agents::call_decoded(db, 6, body, None, Some(feedback), |text| {
        let cases = parse(&text, n)?;
        plan::check_labels(&cases, html, summary)?;
        if interactive
            && !cases
                .iter()
                .flat_map(|c| &c.steps)
                .any(|s| matches!(s.op.as_str(), "click" | "fill" | "select" | "press"))
        {
            return Err("测试用例未实际操作页面控件，请重新生成".into());
        }
        Ok(cases)
    })
    .await
}
async fn browser(t: &Task) -> Result<Vec<Outcome>, String> {
    let _slot = SLOTS.acquire().await.map_err(|_| "浏览器不可用")?;
    let mut child = tokio::process::Command::new("node")
        .arg("tester.mjs")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .map_err(|_| "无法启动 Node.js")?;
    let input = json!({"html":t.html,"cases":t.suite.cases,"csp":artifact_policy("'none'")});
    let out = tokio::time::timeout(Duration::from_secs(150), async move {
        child
            .stdin
            .take()
            .unwrap()
            .write_all(input.to_string().as_bytes())
            .await?;
        child.wait_with_output().await
    })
    .await
    .map_err(|_| "浏览器测试超时")?
    .map_err(|_| "浏览器测试中断")?;
    let results: Vec<Outcome> = serde_json::from_slice(&out.stdout)
        .map_err(|_| "无法运行浏览器测试，请检查 Edge 与 Playwright")?;
    if !out.status.success() || results.len() != t.suite.cases.len() + 3 {
        return Err("浏览器测试报告不完整".into());
    }
    Ok(results)
}
impl Task {
    pub fn testing(&self) -> bool {
        self.suite.indices.contains(&self.at)
    }
    pub fn queue_tests(&mut self) {
        self.status = "running".into();
        self.suite.indices.push(self.at);
        self.steps.push(
            if self.suite.reports.is_empty() {
                "自动功能测试"
            } else {
                "修复后回归测试"
            }
            .into(),
        );
    }
    pub fn check_report(&self, digest: &str) -> Result<(), String> {
        if !self.suite.indices.is_empty()
            && !self.suite.reports.last().is_some_and(|r| {
                r.digest == digest
                    && !self.suite.cases.is_empty()
                    && r.results.len() == self.suite.cases.len() + 4
                    && r.results.iter().all(|x| x.ok)
            })
        {
            return Err("当前源码未通过测试官验证".into());
        }
        Ok(())
    }
    pub fn repair_brief(&self) -> String {
        if self.suite.triage.brief.is_empty() {
            return self.defects();
        }
        format!(
            "{}\n用户补充：{}",
            self.suite.triage.brief,
            json!(self.suite.triage.answers)
        )
    }
    pub fn defects(&self) -> String {
        self.suite
            .reports
            .last()
            .map(|r| {
                r.results
                    .iter()
                    .filter(|x| !x.ok)
                    .map(|x| format!("{}：{}", x.name, x.error))
                    .collect::<Vec<_>>()
                    .join("\n")
            })
            .unwrap_or_default()
    }
    pub async fn test_candidate(&mut self, db: &Client) -> Result<(), String> {
        if self.suite.cases.is_empty() {
            self.suite.cases = plan(db, self).await?;
            self.log(&format!("已生成 {} 条测试用例", self.suite.cases.len()));
            return Ok(());
        }
        if self.model_role() == 6 && self.revise_draw_plan(db).await? {
            return Ok(());
        }
        if let Some(agent) = self.suite.triage.role {
            return self.diagnose(db, agent).await;
        }
        agents::authorize(db, 6, "浏览器测试").await?;
        let mut results = match browser(self).await {
            Ok(r) => r,
            Err(e) => return self.recover_browser(&e),
        };
        if results.iter().any(|x| {
            !x.ok
                && (x
                    .error
                    .contains("Target page, context or browser has been closed")
                    || x.error.contains("Target crashed"))
        }) {
            return self.recover_browser("浏览器会话已关闭");
        }
        let guest = Member {
            id: -1,
            name: String::new(),
            role: 0,
            platforms: vec![],
        };
        if !matches!(
            load(db, guest.id, self.id).await,
            Err((StatusCode::NOT_FOUND, _))
        ) || guest.check(6).is_ok()
            || guest.check(4).is_ok()
        {
            return Err("跨用户读取或平台权限隔离校验未通过".into());
        }
        results.push(Outcome {
            name: "非所有者读取拦截与 BETA、发布权限".into(),
            ok: true,
            error: String::new(),
        });
        let failed = results.iter().filter(|x| !x.ok).count();
        let total = results.len();
        self.suite.reports.push(Report {
            digest: versions::digest(self.html.as_bytes()),
            results,
            time: now(),
        });
        let round = self.suite.reports.len();
        let result = if failed == 0 {
            "通过，准备提交"
        } else {
            "正在分析失败原因"
        };
        self.report(
            6,
            &format!("**第 {round} 轮测试 · {result}**\n共 {total} 项，失败 {failed} 项。"),
        );
        self.log(&format!("测试 {total} 项，失败 {failed} 项 · {result}"));
        if failed > 0 {
            self.suite.triage.role = Some(6)
        } else {
            self.at += 1;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn examples() -> Value {
        let cases:Vec<_>=["功能","异常","边界"].iter().map(|k|json!({"kind":k,"name":k,"covers":[1],"steps":[{"op":"visible","selector":"button"}]})).collect();
        json!({"cases":cases})
    }
    #[test]
    fn incomplete_and_executable_plans_are_rejected() {
        let mut plan = examples();
        assert!(parse(&plan.to_string(), 2).is_err());
        for action in ["evaluate", "click", "navigate"] {
            plan["cases"][0]["steps"][0]["op"] = json!(action);
            assert!(parse(&plan.to_string(), 1).is_err());
        }
    }
    #[test]
    fn compatible_plans_normalize_without_changing_expectations() {
        let mut cases = examples()["cases"].clone();
        cases[0]["steps"] = json!([{"op":"fill","selector":"input","value":0},{"op":"click","selector":"button","value":null},{"op":"text","selector":"output","value":42}]);
        cases[0]["covers"] = json!(["1", 2]);
        let wrapper = json!({"test_cases":cases});
        for text in [cases.to_string(), format!("```json\n{wrapper}\n```")] {
            let parsed = parse(&text, 2).unwrap();
            assert_eq!(parsed[0].steps[0].value, "0");
            assert_eq!(parsed[0].steps[2].value, "42");
            assert_eq!(parsed[0].covers, [1, 2]);
        }
    }
    #[test]
    fn explicit_blank_assertions_are_checked_and_storage_is_not_implicit_coverage() {
        let mut plan = examples();
        plan["cases"][0]["steps"] = json!([{"op":"text","selector":"output","value":""}]);
        plan["cases"][1]["steps"] = json!([{"op":"isolated","selector":"body"}]);
        plan["cases"][2]["steps"] = json!([{"op":"nottext","selector":"h1","value":"旧标题"}]);
        assert!(parse(&plan.to_string(), 2).is_err());
        plan["cases"][1]["covers"] = json!([2]);
        let cases = parse(&plan.to_string(), 2).unwrap();
        assert_eq!(cases[0].steps[0].op, "empty");
        assert_eq!(cases[1].steps[0].op, "isolated");
        assert_eq!(cases[2].steps[0].op, "nottext");
        plan["cases"][1]["steps"][0]["value"] = json!("unexpected");
        assert!(parse(&plan.to_string(), 2).is_err());
    }
    #[test]
    fn malformed_steps_are_not_silently_dropped() {
        for bad in [
            json!({"op":"text","selector":"#out","value":null}),
            json!({"op":"nottext","selector":"h1","value":""}),
            json!({"op":"text","selector":"#out","value":" "}),
            json!({"op":"reload","selector":"body","value":"example"}),
            json!({"op":"reload","selector":"#out"}),
            json!({"op":"press","selector":"input","value":"F1"}),
            json!({"op":"hidden","selector":"a >> b"}),
            json!({"op":"value","selector":"#out"}),
        ] {
            let mut plan = examples();
            plan["cases"][1]["steps"] = json!([bad,{"op":"visible","selector":"button"}]);
            assert!(
                parse(&plan.to_string(), 1)
                    .err()
                    .unwrap()
                    .contains("第 2 条第 1 步")
            );
        }
        assert!(parse("{\"cases\":[", 1).err().unwrap().contains("不完整"));
    }
    #[tokio::test]
    #[ignore = "Local PostgreSQL and synthetic test plans, no external model"]
    async fn tester_plan_recovery() {
        let (db, conn) = tokio_postgres::Config::new()
            .host("127.0.0.1")
            .port(15432)
            .user("luna")
            .dbname("postgres")
            .password(std::fs::read(".runtime/key").unwrap())
            .connect(NoTls)
            .await
            .unwrap();
        tokio::spawn(conn);
        db.batch_execute("CREATE TEMP TABLE marker(id int); SET search_path TO pg_temp")
            .await
            .unwrap();
        config::init(&db).await.unwrap();
        agents::init(&db).await.unwrap();
        db.batch_execute(r#"UPDATE agent_rules SET settings=settings || '{"fallback":"deepseek-v4-pro","retries":1,"budget":3}'::jsonb WHERE role=6"#).await.unwrap();
        let mut valid = examples();
        for c in valid["cases"].as_array_mut().unwrap() {
            c["covers"] = json!([1, 2, 3, 4, 5, 6, 7]);
            c["steps"] = json!([{"op":"click","selector":"button","value":null},{"op":"text","selector":"output","value":42}]);
        }
        let body = json!({"messages":deepseek::messages("测试",json!({})),"_mock":{"primary":"reply:{\"cases\":[","backup":format!("reply:{valid}")}});
        let cases = checked_plan(&db, body.clone(), 7, true, "", "")
            .await
            .unwrap();
        assert!(
            checked_plan(&db, body, 7, true, "", "")
                .await
                .err()
                .unwrap()
                .contains("预算")
        );
        let calls = db
            .query("select kind,status from agent_calls order by id", &[])
            .await
            .unwrap();
        assert_eq!(calls.len(), 3);
        for (row, (kind, status)) in
            calls
                .iter()
                .zip([("主模型", "失败"), ("重试", "失败"), ("备用", "成功")])
        {
            assert_eq!(row.get::<_, String>(0), kind);
            assert_eq!(row.get::<_, String>(1), status);
        }
        let mut t=Task{html:"<html><body><button onclick=\"document.querySelector('output').textContent='42'\">Run</button><output></output></body></html>".into(),..Default::default()};
        t.suite.cases = cases;
        let results = browser(&t).await.unwrap();
        for result in results {
            assert!(result.ok, "{}", result.error)
        }
    }
    #[test]
    fn only_complete_matching_report_unlocks_build() {
        let mut t = Task::default();
        t.queue_tests();
        t.suite.cases = parse(&examples().to_string(), 1).unwrap();
        assert!(t.check_report("a").is_err());
        let results = (0..7)
            .map(|_| Outcome {
                name: "test".into(),
                ok: true,
                error: String::new(),
            })
            .collect();
        t.suite.reports.push(Report {
            digest: "a".into(),
            results,
            time: now(),
        });
        assert!(t.check_report("a").is_ok());
        assert!(t.check_report("b").is_err());
        t.suite.reports[0].results[0].ok = false;
        assert!(t.check_report("a").is_err());
    }
}
