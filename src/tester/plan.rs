use super::*;

// Parse model input separately from the persisted Suite schema.
#[derive(Deserialize)]
struct RawCase {
    #[serde(alias = "title")]
    name: String,
    #[serde(alias = "type")]
    kind: String,
    covers: Value,
    steps: Vec<Value>,
}

// Ask the planner to reconsider a label-only expectation. Never convert an
// explicit copy requirement or an interaction result into a weaker assertion.
pub(super) fn label_only(doc: &scraper::Html, step: &ActionStep, summary: &str) -> bool {
    if step.op != "text" || summary.contains(step.value.trim()) {
        return false;
    }
    let Ok(selector) = scraper::Selector::parse(&step.selector) else {
        return false;
    };
    let mut elements = doc.select(&selector);
    let Some(el) = elements.next() else {
        return false;
    };
    elements.next().is_none()
        && el.value().attr("aria-label") == Some(step.value.as_str())
        && !el.text().collect::<String>().contains(step.value.trim())
}

pub(super) fn check_labels(cases: &[Case], html: &str, summary: &str) -> Result<(), String> {
    let doc = scraper::Html::parse_document(html);
    for (index, case) in cases.iter().enumerate() {
        for step in &case.steps {
            if matches!(step.op.as_str(), "click" | "fill" | "press" | "select") {
                break;
            }
            if label_only(&doc, step, summary) {
                return Err(format!(
                    "第 {} 条把 aria-label 当成可见正文。按需求分别核对标签和可见内容，检查所有同类断言及降级时应保留的内容。",
                    index + 1
                ));
            }
        }
    }
    Ok(())
}

#[test]
fn distinguish_labels_from_visible_copy() {
    let cases:Vec<Case>=serde_json::from_value(json!([{"kind":"功能","name":"首屏","covers":[1],"steps":[{"op":"text","selector":"section","value":"展示区域"}]}])).unwrap();
    let label = r#"<section aria-label="展示区域">欢迎</section>"#;
    assert!(check_labels(&cases, label, "展示欢迎语").is_err());
    assert!(check_labels(&cases, label, "正文显示展示区域").is_ok());
    assert!(
        check_labels(
            &cases,
            r#"<section aria-label="展示区域">展示区域</section>"#,
            ""
        )
        .is_ok()
    );
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RawStep {
    #[serde(alias = "action")]
    op: String,
    selector: String,
    #[serde(default, alias = "expected")]
    value: Value,
}

fn step(raw: Value) -> Result<ActionStep, &'static str> {
    let raw: RawStep =
        serde_json::from_value(raw).map_err(|_| "需要 op、selector 和可选 value 字段")?;
    let mut op = raw.op.trim().to_ascii_lowercase();
    let selector = raw.selector.trim().to_owned();
    if selector.is_empty() || selector.contains(">>") {
        return Err("需要单个 CSS 定位表达式");
    }
    let value = match raw.value {
        Value::String(s) if op == "press" && matches!(s.as_str(), " " | "Spacebar") => {
            "Space".to_string()
        }
        Value::String(s) => s,
        Value::Number(n) => n.to_string(),
        Value::Bool(v) => v.to_string(),
        Value::Null
            if matches!(
                op.as_str(),
                "click" | "visible" | "hidden" | "disabled" | "empty" | "isolated" | "reload"
            ) =>
        {
            String::new()
        }
        _ => return Err("缺少有效的 value，空输入请明确填写空字符串"),
    };
    match op.as_str() {
        "reload" if selector == "body" && value.is_empty() => {}
        "reload" => return Err("刷新只允许使用 body，value 必须为空"),
        "press"
            if !matches!(
                value.as_str(),
                "Enter" | "Space" | "Escape" | "Tab" | "ArrowDown" | "ArrowUp"
            ) =>
        {
            return Err("press 按键不受支持");
        }
        "draw" | "drawsingle" | "drawempty"
            if value.is_empty()
                || !value.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') =>
        {
            return Err("随机抽取需提供内置数组变量名");
        }
        "draw" | "drawsingle" | "drawempty" => {}
        // A literal empty string means an empty output, never a substring match.
        "text" if value.is_empty() => op = "empty".into(),
        "text" | "nottext" if value.trim().is_empty() => return Err("文案断言不能仅含空白"),
        "click" | "visible" | "hidden" | "disabled" | "empty" | "isolated" if !value.is_empty() => {
            return Err("此操作不接受 value，请用 text 或 value 验证具体结果");
        }
        "click" | "fill" | "press" | "select" | "visible" | "hidden" | "disabled" | "text"
        | "empty" | "isolated" | "value" | "nottext" => {}
        _ => return Err("op 不在允许的操作列表内"),
    }
    Ok(ActionStep {
        op,
        selector,
        value,
    })
}

#[test]
fn keyboard_space_variants_are_limited_to_press() {
    for key in [" ", "Space", "Spacebar"] {
        for op in ["press", "fill"] {
            let action = step(json!({"op":op,"selector":"#field","value":key})).unwrap();
            assert_eq!(action.value, if op == "press" { "Space" } else { key });
        }
    }
    assert!(step(json!({"op":"press","selector":"body","value":"Control+R"})).is_err());
}

fn clause(v: &Value, n: usize) -> Option<usize> {
    let id = match v {
        Value::String(s) => s.trim().parse::<usize>().ok()?,
        _ => usize::try_from(v.as_u64()?).ok()?,
    };
    (1..=n).contains(&id).then_some(id)
}

pub(super) fn parse(text: &str, n: usize) -> Result<Vec<Case>, String> {
    let text = text.trim().trim_start_matches('\u{feff}').trim();
    let text = text
        .strip_prefix("```")
        .and_then(|s| s.strip_suffix("```"))
        .map(|s| s.trim().trim_start_matches("json").trim())
        .unwrap_or(text);
    let value: Value = serde_json::from_str(text).map_err(|e| {
        format!(
            "测试用例 JSON {}（第 {} 行，第 {} 列）",
            if e.is_eof() {
                "不完整"
            } else {
                "语法错误"
            },
            e.line(),
            e.column()
        )
    })?;
    #[derive(Deserialize)]
    struct Plan {
        #[serde(alias = "testCases", alias = "test_cases")]
        cases: Vec<Value>,
    }
    let raw = match value {
        Value::Array(a) => a,
        obj => {
            serde_json::from_value::<Plan>(obj)
                .map_err(|_| "测试计划需要 cases 数组")?
                .cases
        }
    };
    if !(3..=18).contains(&raw.len()) {
        return Err("测试计划应包含 3 至 18 条用例".into());
    }
    let mut cases = Vec::new();
    for (i, item) in raw.into_iter().enumerate() {
        let prefix = format!("测试用例第 {} 条", i + 1);
        let c: RawCase = serde_json::from_value(item)
            .map_err(|_| format!("{prefix}：需要 name、kind、covers 和 steps 数组"))?;
        let kind = c.kind.trim();
        if !matches!(kind, "功能" | "异常" | "边界") || c.name.trim().is_empty() {
            return Err(format!(
                "{prefix}：名称不能为空，kind 必须为功能、异常或边界"
            ));
        }
        let ids = match c.covers {
            Value::Array(a) => a,
            v => vec![v],
        };
        let covers = ids
            .iter()
            .map(|v| clause(v, n))
            .collect::<Option<Vec<_>>>()
            .filter(|a| !a.is_empty())
            .ok_or_else(|| format!("{prefix}：covers 必须引用 1 至 {n} 的条款"))?;
        if !(1..=14).contains(&c.steps.len()) {
            return Err(format!("{prefix}：需要 1 至 14 个步骤"));
        }
        let steps = c
            .steps
            .into_iter()
            .enumerate()
            .map(|(j, s)| step(s).map_err(|e| format!("{prefix}第 {} 步：{e}", j + 1)))
            .collect::<Result<Vec<_>, _>>()?;
        let mut clicked = false;
        let mut draw = None;
        for s in &steps {
            clicked |= s.op == "click";
            if s.op.starts_with("draw") {
                let marker = (&s.op, &s.selector, &s.value);
                if !clicked || draw.is_some_and(|d| d != marker) {
                    return Err(format!(
                        "{prefix}：随机抽取须先点击且每例只能使用一种数据环境和输出"
                    ));
                }
                draw = Some(marker);
            }
        }
        if !matches!(
            steps.last().unwrap().op.as_str(),
            "visible"
                | "empty"
                | "isolated"
                | "hidden"
                | "disabled"
                | "text"
                | "nottext"
                | "value"
                | "draw"
                | "drawempty"
                | "drawsingle"
        ) {
            return Err(format!("{prefix}：末步必须验证结果"));
        }
        cases.push(Case {
            name: c.name,
            kind: kind.into(),
            covers,
            steps,
        });
    }
    for kind in ["功能", "异常", "边界"] {
        if !cases.iter().any(|c| c.kind == kind) {
            return Err(format!("测试计划缺少{kind}用例"));
        }
    }
    let missing: Vec<_> = (1..=n)
        .filter(|id| !cases.iter().any(|c| c.covers.contains(id)))
        .collect();
    if !missing.is_empty() {
        return Err(format!("测试计划未覆盖条款 {missing:?}"));
    }
    Ok(cases)
}
