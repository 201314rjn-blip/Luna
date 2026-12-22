use super::*;

// Recover old plans only when both the requirement and the observable bindings
// identify one random text output. Never infer a new expected string from a run.
pub(super) fn revise(cases: &[Case], html: &str, summary: &str) -> Option<Vec<Case>> {
    if !summary.contains("随机")
        || ![
            "相邻两次不同",
            "相邻两次结果不同",
            "排除当前",
            "不连续重复",
            "不重复",
        ]
        .iter()
        .any(|s| summary.contains(s))
    {
        return None;
    }
    let doc = scraper::Html::parse_document(html);
    let scripts = scraper::Selector::parse("script").ok()?;
    let mut arrays = Vec::new();
    for script in doc.select(&scripts) {
        let code = script.inner_html();
        for stmt in code.split(';') {
            let Some((decl, rhs)) = stmt.trim().split_once('=') else {
                continue;
            };
            let fields = decl.split_whitespace().collect::<Vec<_>>();
            let ["var" | "const" | "let", name] = fields.as_slice() else {
                continue;
            };
            let Ok(items) = serde_json::from_str::<Vec<String>>(rhs.trim()) else {
                continue;
            };
            if items.len() > 1
                && items.iter().all(|s| !s.trim().is_empty())
                && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
            {
                arrays.push((name.to_string(), items));
            }
        }
    }
    let [(source, items)] = arrays.as_slice() else {
        return None;
    };
    let mut binding = None;
    for c in cases {
        let mut button = None;
        for s in &c.steps {
            if s.op == "click" {
                button = Some(&s.selector)
            }
            if let Some(btn) = button
                && s.op == "text"
                && items.contains(&s.value)
                && !summary.contains(&s.value)
            {
                let pair = (btn, &s.selector);
                if binding.is_some_and(|b| b != pair) {
                    return None;
                }
                binding = Some(pair);
            }
        }
    }
    let (button, target) = binding?;
    if !target.starts_with('#')
        || !target[1..]
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-'))
    {
        return None;
    }
    let selector = scraper::Selector::parse(target).ok()?;
    let mut found = doc.select(&selector);
    let initial = found.next()?.text().collect::<String>().trim().to_owned();
    if initial.is_empty() || found.next().is_some() {
        return None;
    }
    let mut revised = cases.to_vec();
    let mut changed = false;
    for c in &mut revised {
        if !c
            .steps
            .iter()
            .any(|s| s.op == "click" && &s.selector == button)
            || !c.steps.iter().any(|s| &s.selector == target)
            || c.steps.iter().any(|s| {
                s.op.starts_with("draw")
                    || matches!(s.op.as_str(), "fill" | "press" | "select")
                    || (s.op == "click" && &s.selector != button)
            })
        {
            continue;
        }
        let mode = if c.name.contains("集合为空") || c.name.starts_with("空集合") {
            "drawempty"
        } else if c.name.contains("仅有一句")
            || c.name.contains("仅一条")
            || c.name.contains("只有一条")
        {
            "drawsingle"
        } else {
            "draw"
        };
        if c.steps.iter().any(|s| {
            &s.selector == target
                && s.op == "text"
                && summary.contains(&s.value)
                && items.contains(&s.value)
        }) {
            continue;
        }
        let mut clicked = false;
        let mut marker = false;
        for s in &mut c.steps {
            clicked |= s.op == "click";
            // Only repair a one-character typo on a missing ID that this same
            // case also references correctly. Never redirect hidden checks.
            if s.op == "visible"
                && s.selector.starts_with('#')
                && s.selector.len() == target.len()
                && s.selector
                    .bytes()
                    .zip(target.bytes())
                    .filter(|(a, b)| a != b)
                    .count()
                    == 1
                && doc
                    .select(&scraper::Selector::parse(&s.selector).ok()?)
                    .next()
                    .is_none()
            {
                s.selector = target.clone();
            }
            if clicked
                && &s.selector == target
                && s.op == "text"
                && mode == "draw"
                && (items.contains(&s.value) || s.value == initial)
                && !summary.contains(&s.value)
            {
                s.op = mode.into();
                s.value = source.clone();
                marker = true;
            }
        }
        if !marker {
            if c.steps.len() >= 14 {
                return None;
            }
            c.steps.push(ActionStep {
                op: mode.into(),
                selector: target.clone(),
                value: source.clone(),
            });
        }
        changed = true;
    }
    changed.then_some(revised)
}

#[test]
fn random_results_preserve_explicit_requirements_and_fallback() {
    let html = r#"<p id="out">默认</p><script>const LIST = ["甲","乙"];</script>"#;
    let cases:Vec<Case>=serde_json::from_value(json!([{"kind":"功能","name":"随机","covers":[1],"steps":[{"op":"click","selector":"button"},{"op":"text","selector":"#out","value":"甲"}]},{"kind":"异常","name":"集合为空","covers":[1],"steps":[{"op":"visible","selector":"#ott"},{"op":"click","selector":"button"},{"op":"text","selector":"#out","value":"默认"}]}])).unwrap();
    assert!(revise(&cases, html, "每次显示甲").is_none());
    assert!(revise(&cases, html, "随机不重复，首次固定甲").is_none());
    let fixed = revise(&cases, html, "随机不重复").unwrap();
    assert_eq!(fixed[0].steps[1].op, "draw");
    assert_eq!(fixed[1].steps[0].selector, "#out");
    assert_eq!(fixed[1].steps[2].value, "默认");
    assert_eq!(fixed[1].steps[3].op, "drawempty");
    assert!(revise(&fixed, html, "随机不重复").is_none());
}
