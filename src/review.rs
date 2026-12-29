use super::*;
const DIMENSIONS: [&str; 7] = [
    "需求完整性",
    "业务合理性",
    "技术可行性",
    "异常处理",
    "数据安全",
    "用户体验",
    "可验收性",
];

#[derive(Default, Serialize, Deserialize)]
pub struct Review {
    pub turns: u8,
    #[serde(default)]
    pub coordinate: bool,
    #[serde(default)]
    pub coordinated: bool,
}
#[derive(Default, Serialize, Deserialize, Clone)]
pub struct Item {
    dimension: String,
    clause: String,
    deputy: String,
    reviewer: String,
    chief: String,
    approvals: [bool; 2],
    locked: bool,
    disputed: bool,
    question: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Checks {
    checks: Vec<Check>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SingleCheck {
    checks: Check,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Check {
    dimension: String,
    decision: String,
    reason: String,
    #[serde(default, deserialize_with = "optional_change")]
    change: String,
    #[serde(default)]
    user_question: Option<String>,
    #[serde(default)]
    dispute: Option<String>,
}
fn optional_change<'de, D: serde::Deserializer<'de>>(d: D) -> Result<String, D::Error> {
    Ok(Option::<String>::deserialize(d)?.unwrap_or_default())
}
fn parse(reply: &str) -> Result<Vec<Check>, String> {
    let text = reply.trim().trim_start_matches('\u{feff}').trim();
    let text = text
        .strip_prefix("```")
        .and_then(|s| s.strip_suffix("```"))
        .map(|s| s.trim_start_matches("json").trim())
        .unwrap_or(text);
    // A sole outstanding dimension sometimes comes back as a single check.
    // Keep strict field validation; never infer a vote, reason or dimension.
    let mut checks = match serde_json::from_str::<Checks>(text) {
        Ok(v) => v.checks,
        Err(error) => {
            if let Ok(one) = serde_json::from_str::<Check>(text) {
                vec![one]
            } else if let Ok(items) = serde_json::from_str::<Vec<Check>>(text) {
                items
            } else if let Ok(single) = serde_json::from_str::<SingleCheck>(text) {
                vec![single.checks]
            } else if error.is_syntax() || error.is_eof() {
                return Err(format!(
                    "评审 JSON 无效（第 {} 行，第 {} 列）",
                    error.line(),
                    error.column()
                ));
            } else {
                return Err("评审结构错误：需要 checks 数组，每项提供 dimension、decision、reason，修订须提供 change".into());
            }
        }
    };
    for c in &mut checks {
        c.dimension = c.dimension.trim().into();
        c.decision = c.decision.trim().into();
    }
    if checks.is_empty()
        || checks.iter().any(|c| {
            !DIMENSIONS.contains(&c.dimension.as_str())
                || c.reason.trim().is_empty()
                || !matches!(c.dispute.as_deref(), None | Some("技术" | "业务" | "无"))
                || !matches!(c.decision.as_str(), "通过" | "修订" | "询问")
                || (c.decision == "修订") == c.change.trim().is_empty()
        })
    {
        return Err("评审缺少依据或修订内容与结论不符".into());
    }
    Ok(checks)
}
pub fn validate(reply: &str) -> Result<(), String> {
    parse(reply).map(drop)
}
fn summary(items: &[Item]) -> String {
    let mut s = format!("目标与范围\n{}\n主要功能", items[0].clause);
    for (i, name) in ["业务规则", "技术约束", "异常处理", "数据安全", "用户体验"]
        .iter()
        .enumerate()
    {
        s.push_str(&format!("\n- {name}：{}", items[i + 1].clause));
    }
    format!("{s}\n验收条件\n{}", items[6].clause)
}
pub(super) const QUESTION_RULES: &str = "user_question 是总指挥直接发给用户的一句简短提问，使用用户的语言。只问需要用户决定的实际行为，先点明使用场景，再用日常用语说清不同选择会看到的结果，例如‘库存正好用完时，你希望仍能提交订单，还是提示缺货并阻止提交？’。不要复述技术原因、代码、字段、报错或内部分工，不让用户排查技术问题。不凭空增加限制，不替用户决定。";

pub(super) fn plain_question(text: &str) -> Option<&str> {
    let text = text.trim();
    let lower = text.to_lowercase();
    let internal = [
        "json",
        "http",
        "selector",
        "locator",
        "timeout",
        "playwright",
        "sql",
        "stack",
        "error",
        "css",
        "undefined",
        "assert",
        "api",
        "traceback",
        "缓存策略",
        "框架选型",
        "依赖版本",
        "技术方案",
        "故障排查",
        "排查问题",
        "继续测试",
        "重新运行",
        "测试官",
        "技术问题",
        "测试环境",
        "重新测试",
        "重试",
        "回归测试",
        "继续检查",
        "继续修复",
        "再试一次",
        "技术实现",
        "脚本",
        "javascript",
        "html",
        "浏览器内核",
        "测试工具",
        "定位失效",
        "自动修复",
        "重新定位",
        "实现方式",
        "用例",
        "断言",
        "定位器",
        "选择器",
        "报错",
        "堆栈",
        "接口",
        "数据库",
        "第几轮",
        "技术官",
        "副指挥",
        "总指挥",
        "代码",
        "字段",
        "超时",
        "失败原因",
        "`",
        "{",
        "<",
        "#",
        "\\",
        "/",
    ];
    (text.chars().count() <= 180
        && text.ends_with(['？', '?'])
        && !internal.iter().any(|x| lower.contains(x)))
    .then_some(text)
}

impl Task {
    pub fn review_prompt(&self) -> String {
        if self.board.is_empty() {
            return format!(
                "你是 Luna 副指挥。按 {} 顺序整理七项中文条款，分别写目标与边界、业务功能与规则、单页实现约束、异常、数据保护、交互、可观察的验收条件。以用户最新明确决定为准；历史草稿及助手建议不是用户承诺。修改时保留未被否定的要求，不引入新功能。验收条件按前置条件、操作、可见结果书写，覆盖主流程和关键失败分支。交付物仅限离线单页，不能承诺跨会话存储、真实后端或权限隔离；涉及此类硬性目标时标明差距并询问是否接受原型，禁止擅自降级。不适用项说明原因，未决业务选择标待询问。仅返回 JSON 对象 {{\"clauses\":[七个非空字符串]}}。",
                json!(DIMENSIONS)
            );
        }
        let role = match self.model_role() {
            0 => {
                "总指挥。协调剩余争议，依据用户已给的决定修订条款。涉及未决定的业务选择必须询问用户，不能代为决定"
            }
            5 => {
                "副总指挥。独立审查。分别用正常路径和反例核对副指挥的方案，识别遗漏、越界承诺和无法观察的验收结果"
            }
            _ => {
                "副指挥。核对副总指挥提出的具体风险，采纳有依据的修改；若意见与用户原意冲突，说明依据并给出改进"
            }
        };
        let question_rules = if self.model_role() == 0 {
            format!(
                "总指挥例外：每个检查项另加 dispute（业务、技术、无）和 user_question 字符串。对已有问题和新问题分类，只有业务规则、交付范围或授权必须由用户决定时填业务并提问。技术分歧由你协调解决，按原需求通过或修订，交技术官实现、测试官验证，user_question 留空。{QUESTION_RULES}"
            )
        } else {
            String::new()
        };
        let open: Vec<_> = self
            .board
            .iter()
            .filter(|i| !i.locked)
            .map(|i| &i.dimension)
            .collect();
        let question_rules = format!(
            "{question_rules} 只评审当前版本的条款。历史意见已体现在当前条款中且无其他缺陷时，明确选通过，change 留空。修订必须实际改变条款，提交前逐项比较 change 与当前条款，不能原样复制。"
        );
        format!(
            "你是 Luna {role}。对照原始需求和全案检查一致性，不添加无关功能。仅对 {} 各返回一条，禁止修改锁定项。即使只有一项也须用 checks 数组包裹，dimension 原样复制待审维度名。默认只允许这四个字符串字段，不返回协调说明、intent、reply 或其他字段。仅输出 JSON {{\"checks\":[{{\"dimension\":\"维度原名\",\"decision\":\"通过\",\"reason\":\"具体审查依据\",\"change\":\"\"}}]}}。decision 只能为通过、修订、询问。按用户明确要求、已锁定条款、可实现性依次核对。reason 指出条款依据及影响，不杜撰用户决定。合理时直接通过，不因措辞偏好修订。缺少授权或需改变交付范围时必须询问。修订时 change 必须是该项完整新条款，保留正确部分。其余 change 为空字符串。纯技术问题按既定业务要求修订，不向用户提问。需要用户决定业务规则时选询问，reason 写出具体问题和选项。每条简明扼要，不重复提问已解决的问题。{question_rules}",
            json!(open)
        )
    }
    fn parse_draft(reply: &str) -> Result<[String; 7], String> {
        #[derive(Deserialize)]
        struct Draft {
            clauses: [String; 7],
        }
        let d: Draft = serde_json::from_str(reply).map_err(|_| "需求初稿必须包含七项条款")?;
        if d.clauses.iter().any(|s| s.trim().is_empty()) {
            return Err("需求条款不能为空".into());
        }
        Ok(d.clauses)
    }
    pub fn draft(&mut self, reply: &str) -> Result<(), String> {
        let clauses = Self::parse_draft(reply)?;
        self.board = DIMENSIONS
            .into_iter()
            .zip(clauses)
            .map(|(dimension, s)| Item {
                dimension: dimension.into(),
                clause: s.trim().into(),
                ..Default::default()
            })
            .collect();
        self.summary = summary(&self.board);
        self.review_start = self.chat.len();
        self.report(1, &self.summary.clone());
        self.log("副指挥已提交七项需求条款");
        self.report(0, "请副总指挥逐项独立评审，再与副指挥交叉复核。");
        self.review = Some(Review::default());
        Ok(())
    }
    pub fn resolve(&mut self, msg: &str) -> Result<(), String> {
        if msg.trim().is_empty()
            || msg.len() > 12000
            || self.status != "waiting"
            || self.board.is_empty()
        {
            return Err("请补充争议事项的处理意见".into());
        }
        self.review = Some(Review {
            coordinate: true,
            ..Default::default()
        });
        for i in self.board.iter_mut().filter(|i| !i.locked) {
            i.question.clear();
            i.approvals = [false; 2];
        }
        self.say(true, msg.trim());
        self.log("已收到用户决策，总指挥将协调未锁定条款");
        self.status = "running".into();
        self.auto_develop = false;
        Ok(())
    }
    pub fn validate_review_response(&self, reply: &str) -> Result<(), String> {
        if self.board.is_empty() {
            Self::parse_draft(reply).map(drop)
        } else {
            self.ordered_checks(reply).map(drop)
        }
    }
    fn ordered_checks(&self, reply: &str) -> Result<Vec<Check>, String> {
        let mut checks = parse(reply)?;
        let mut ordered = Vec::new();
        for item in self.board.iter().filter(|i| !i.locked) {
            let n = checks
                .iter()
                .position(|c| c.dimension == item.dimension)
                .ok_or_else(|| format!("缺少评审项：{}", item.dimension))?;
            let c = checks.remove(n);
            if c.decision == "修订" && c.change.trim() == item.clause {
                return Err("修订必须实际改变条款".into());
            }
            ordered.push(c);
        }
        if !checks.is_empty() {
            return Err("存在重复或已锁定的评审项".into());
        }
        Ok(ordered)
    }
    pub fn review_reply(&mut self, reply: &str) -> Result<(), String> {
        if self.status == "waiting" || self.review.is_none() {
            return Err("请先处理待确认事项".into());
        }
        let checks = self.ordered_checks(reply)?;
        let agent = self.model_role();
        let chief = agent == 0;
        // Commit the whole round atomically. An invalid last item must not consume earlier votes.
        let mut board = self.board.clone();
        let changed = checks.iter().any(|c| c.decision == "修订");
        let mut lines = vec![];
        let mut questions = Vec::new();
        for (item, c) in board.iter_mut().filter(|i| !i.locked).zip(checks) {
            let mut opinion = format!("{} · {}", c.decision, c.reason.trim());
            if c.decision == "修订" {
                item.clause = c.change.trim().into();
                opinion.push_str(&format!(" → {}", item.clause));
                item.approvals = [false; 2];
                item.disputed = true;
            }
            if c.decision == "询问" {
                item.question = c.reason.trim().into();
                item.approvals = [false; 2];
                item.disputed = true;
            }
            lines.push(format!("- {} · {opinion}", item.dimension));
            if chief && (!item.question.is_empty() || c.dispute.as_deref() == Some("业务")) {
                let q = c
                    .user_question
                    .as_deref()
                    .and_then(plain_question)
                    .or_else(|| plain_question(&item.question))
                    .or_else(|| (c.dispute.as_deref()==Some("业务")).then_some("这项业务规则还需要你确认。能举个例子，说说希望用户操作后看到什么结果吗？"));
                if c.dispute.as_deref() == Some("技术") || q.is_none() {
                    item.question.clear();
                    item.approvals = [false; 2];
                } else if let Some(q) = q {
                    let q = q.to_owned();
                    item.question = q.clone();
                    item.approvals = [false; 2];
                    if !questions.iter().any(|s| s == &q) {
                        questions.push(q);
                    }
                }
            }
            if chief {
                item.chief = opinion;
            } else {
                if agent == 1 {
                    item.deputy = opinion
                } else {
                    item.reviewer = opinion
                }
                item.approvals[usize::from(agent == 5)] = c.decision == "通过";
                item.locked = item.approvals == [true; 2] && item.question.is_empty();
            }
        }
        self.board = board;
        self.summary = summary(&self.board);
        let r = self.review.as_mut().unwrap();
        let label = if chief {
            r.coordinate = false;
            r.coordinated = true;
            r.turns = 0;
            "总指挥协调".into()
        } else {
            r.turns += 1;
            format!("第 {} 次评审", r.turns)
        };
        let open: Vec<_> = self.board.iter().filter(|i| !i.locked).collect();
        let complete = open.is_empty();
        let question = open.iter().any(|i| !i.question.is_empty());
        let wait = if chief {
            question
        } else if r.turns >= 2 && (question || (changed && r.turns >= 4) || r.turns >= 5) {
            r.coordinate = !r.coordinated;
            r.coordinated
        } else {
            false
        };
        let count = 7 - open.len();
        self.report(
            agent,
            &format!("**{label} · 已锁定 {count}/7**\n{}", lines.join("\n")),
        );
        self.log(&format!("{label} · 已锁定 {count}/7"));
        if complete {
            self.review = None;
            self.proposal_no += 1;
            self.status = "confirming".into();
            self.log(&format!("方案 V{} 双方评审通过", self.proposal_no));
            if self.auto_develop {
                self.decide_proposal(None)?;
            }
        } else if wait {
            if questions.is_empty() {
                return Err("内部评审尚未达成一致，已暂停开发。".into());
            }
            self.ask_decision(&questions.join("\n\n"));
        }
        Ok(())
    }
}
#[cfg(test)]
pub fn draft_fixture(title: &str) -> String {
    json!({"clauses":[title,"展示结果","单页","提示失败","无敏感数据","打开即见","结果可见"]})
        .to_string()
}
#[cfg(test)]
pub fn checks_fixture(t: &Task, change: &str) -> String {
    let checks:Vec<_>=t.board.iter().filter(|i|!i.locked).map(|i|{
 let amend=i.dimension==DIMENSIONS[6] && !change.is_empty();
 json!({"dimension":i.dimension,"decision":if amend{"修订"}else{"通过"},"reason":if amend{"缺少单位"}else{"与原始需求一致"},"change":if amend{change}else{""}})
 }).collect();
    json!({"checks":checks}).to_string()
}
#[cfg(test)]
pub fn coordination_fixture() -> Task {
    let mut t = Task::default();
    t.ask("做页面");
    t.advance(r#"{"intent":"develop","reply":"收到"}"#).unwrap();
    t.advance(&draft_fixture("目标")).unwrap();
    for text in [
        "显示数量",
        "显示剩余数量",
        "显示变动后的数量",
        "显示变动后的剩余数量",
    ] {
        t.advance(&checks_fixture(&t, text)).unwrap();
    }
    assert_eq!(t.model_role(), 0);
    assert_eq!(t.board.iter().filter(|x| x.locked).count(), 6);
    t
}
#[test]
fn coordinator_cannot_bypass_two_reviews() {
    let mut t = coordination_fixture();
    let before = json!(t.board);
    let current = &t.board.iter().find(|item| !item.locked).unwrap().clause;
    assert!(t.review_prompt().contains("修订必须实际改变条款"));
    let unchanged =
        json!({"dimension":"可验收性","decision":"修订","reason":"建议已采纳","change":current});
    let check = json!({"dimension":"可验收性","decision":"通过","reason":"包含可观察结果"});
    for invalid in [
        unchanged,
        json!({"intent":"develop"}),
        json!({"checks":[check,check]}),
        json!({"dimension":"需求完整性","decision":"通过","reason":"已锁定"}),
        json!({"dimension":"可验收性","decision":"修订","reason":"内容缺失"}),
    ] {
        assert!(t.validate_review_response(&invalid.to_string()).is_err());
        assert!(t.advance(&invalid.to_string()).is_err());
        assert_eq!(json!(t.board), before);
        assert!(t.review.as_ref().unwrap().coordinate);
    }
    t.advance(&json!({"checks":check}).to_string()).unwrap();
    assert_eq!(t.model_role(), 5);
    t.advance(&check.to_string()).unwrap();
    assert_eq!(t.model_role(), 1);
    let mut vote = check;
    vote["change"] = Value::Null;
    t.advance(&json!([vote]).to_string()).unwrap();
    assert_eq!(t.status, "confirming");
    assert_eq!(json!(t.board)[0], before[0]);
    assert!(t.board.iter().all(|x| x.locked));
}
#[test]
fn technical_review_returns_to_both_reviewers() {
    let mut t = coordination_fixture();
    t.board.iter_mut().find(|x| !x.locked).unwrap().question = "要使用哪种缓存？".into();
    t.advance(&json!({"checks":[{"dimension":"可验收性","decision":"通过","reason":"采用现有方式","dispute":"技术","user_question":"要使用哪种缓存？"}]}).to_string()).unwrap();
    assert_eq!(t.status, "running");
    assert_eq!(t.model_role(), 5);
    for _ in 0..2 {
        t.advance(&checks_fixture(&t, "")).unwrap();
    }
    assert_eq!(t.status, "confirming");
}
#[test]
fn business_question_requires_user_even_if_chief_agrees() {
    let mut t = Task::default();
    t.ask("做页面");
    t.advance(r#"{"intent":"develop","reply":"收到"}"#).unwrap();
    t.auto_develop = true;
    t.advance(&draft_fixture("目标")).unwrap();
    let yes = checks_fixture(&t, "");
    let mut result: Value = serde_json::from_str(&yes).unwrap();
    result["checks"][1]["decision"] = json!("询问");
    result["checks"][1]["reason"] = json!("允许游客访问吗？");
    t.advance(&result.to_string()).unwrap();
    t.advance(&yes).unwrap();
    assert_eq!(t.model_role(), 0);
    let one = checks_fixture(&t, "");
    t.advance(&one).unwrap();
    assert_eq!(t.status, "waiting");
    assert!(t.advance(&one).is_err());
    assert!(t.resolve(" ").is_err());
    t.resolve("只允许会员").unwrap();
    assert!(t.prompt().contains("只允许会员"));
    t.advance(&one).unwrap();
    t.advance(&one).unwrap();
    assert_eq!(t.at, 1);
    t.advance(&one).unwrap();
    assert_eq!(t.status, "confirming");
    assert_eq!(t.board.iter().filter(|i| i.locked).count(), 7);
}
