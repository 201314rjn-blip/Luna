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
struct Check {
    dimension: String,
    decision: String,
    reason: String,
    change: String,
}
fn parse(reply: &str) -> Result<Vec<Check>, String> {
    let Checks { checks } = serde_json::from_str(reply).map_err(|_| "评审格式错误，请重试")?;
    if checks.is_empty()
        || checks.iter().any(|c| {
            !DIMENSIONS.contains(&c.dimension.as_str())
                || c.reason.trim().is_empty()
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
        let open: Vec<_> = self
            .board
            .iter()
            .filter(|i| !i.locked)
            .map(|i| &i.dimension)
            .collect();
        format!(
            "你是 Luna {role}。对照原始需求和全案检查一致性，不添加无关功能。仅对 {} 各返回一条，禁止修改锁定项。仅输出 JSON {{\"checks\":[{{\"dimension\":\"维度原名\",\"decision\":\"通过\",\"reason\":\"具体审查依据\",\"change\":\"\"}}]}}。decision 只能为通过、修订、询问。按用户明确要求、已锁定条款、可实现性依次核对。reason 指出条款依据及影响，不杜撰用户决定。合理时直接通过，不因措辞偏好修订。缺少授权或需改变交付范围时必须询问。修订时 change 必须是该项完整新条款，保留正确部分。其余 change 为空字符串。需要用户决定时选询问，reason 写出具体问题和选项。每条简明扼要，不重复提问已解决的问题。",
            json!(open)
        )
    }
    pub fn draft(&mut self, reply: &str) -> Result<(), String> {
        #[derive(Deserialize)]
        struct Draft {
            clauses: [String; 7],
        }
        let d: Draft = serde_json::from_str(reply).map_err(|_| "需求初稿必须包含七项条款")?;
        if d.clauses.iter().any(|s| s.trim().is_empty()) {
            return Err("需求条款不能为空".into());
        }
        self.board = DIMENSIONS
            .into_iter()
            .zip(d.clauses)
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
    pub fn review_reply(&mut self, reply: &str) -> Result<(), String> {
        if self.status == "waiting" || self.review.is_none() {
            return Err("请先处理待确认事项".into());
        }
        let mut checks = parse(reply)?;
        let agent = self.model_role();
        let chief = agent == 0;
        // Commit the whole round atomically. An invalid last item must not consume earlier votes.
        let mut board = self.board.clone();
        let changed = checks.iter().any(|c| c.decision == "修订");
        let mut lines = vec![];
        for item in board.iter_mut().filter(|i| !i.locked) {
            let n = checks
                .iter()
                .position(|c| c.dimension == item.dimension)
                .ok_or_else(|| format!("缺少评审项：{}", item.dimension))?;
            let c = checks.remove(n);
            let mut opinion = format!("{} · {}", c.decision, c.reason.trim());
            if c.decision == "修订" {
                if c.change.trim() == item.clause {
                    return Err("修订必须实际改变条款".into());
                }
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
        if !checks.is_empty() {
            return Err("存在重复或已锁定的评审项".into());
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
            self.status = "waiting".into();
            let questions = self
                .board
                .iter()
                .filter(|i| !i.locked)
                .map(|i| {
                    format!(
                        "- {}：{}",
                        i.dimension,
                        if i.question.is_empty() {
                            &i.clause
                        } else {
                            &i.question
                        }
                    )
                })
                .collect::<Vec<_>>()
                .join("\n");
            self.say(
                false,
                &format!(
                    "**请确认剩余争议**\n{questions}\n请在下方说明你的决定，已锁定条款保持不变。"
                ),
            );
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
