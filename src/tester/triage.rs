use super::*;

#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Triage {
    pub role: Option<usize>,
    events: Vec<Event>,
    pub(super) answers: Vec<String>,
    fixes: usize,
    recheck_round: usize,
    revisions: usize,
    restarts: usize,
    pub(super) brief: String,
}
#[derive(Serialize, Deserialize)]
struct Event {
    round: usize,
    agent: usize,
    detail: String,
}
#[derive(Deserialize)]
pub(super) struct Analysis {
    #[serde(default)]
    user_question: Option<String>,
    issues: Vec<Issue>,
}
#[derive(Deserialize)]
struct Issue {
    id: usize,
    kind: String,
    reason: String,
    #[serde(default)]
    step: usize,
    #[serde(default)]
    selector: String,
}
impl Task {
    // Only the old, machine-generated test handoff is eligible. Never synthesize a user reply.
    pub(crate) fn resume_technical_check(&mut self) -> bool {
        let triage = &self.suite.triage;
        if self.status!="waiting" || !self.testing() || triage.role != Some(0)
            || !triage.events.last().is_some_and(|e| e.agent==0 && e.round==self.suite.reports.len()
                && e.detail.ends_with("请补充判定依据，确认后将继续协调。")
                && !e.detail.contains("需求歧义"))
            || !self.chat.last().is_some_and(|m| m["agent"]==0 && m["text"].as_str().is_some_and(|s|
                s.ends_with("请补充判定依据，确认后将继续协调。") ||
                s=="这次检查还有几项没通过，暂时不能发布。你希望我按原要求继续检查，还是想调整一下页面效果？"))
        {return false}
        self.chat.pop();
        self.report(0, "我会安排团队重新检查并处理发现的问题。");
        self.status = "running".into();
        self.suite.triage.role = None;
        true
    }
    pub(super) async fn revise_draw_plan(&mut self, db: &Client) -> Result<bool, String> {
        if self.suite.triage.revisions >= 2 {
            return Ok(false);
        }
        let Some(cases) = draw::revise(&self.suite.cases, &self.html, &self.summary) else {
            return Ok(false);
        };
        agents::authorize(db, 6, "修订用例").await?;
        if self.suite.original_cases.is_empty() {
            self.suite.original_cases = self.suite.cases.clone()
        }
        self.suite.cases = cases;
        self.suite.triage.revisions += 1;
        self.suite.triage.role = None;
        self.trace(
            6,
            "按需求修订随机抽取检查，逐次验证候选范围与相邻结果，单条和空集合在独立副本中验证。"
                .into(),
        );
        if !self.suite.reports.is_empty() {
            self.at += 1;
            self.queue_tests()
        }
        Ok(true)
    }
    pub(crate) async fn resume_draw_conflict(&mut self, db: &Client) -> Result<bool, String> {
        if self.status != "failed"
            || !self.testing()
            || self.suite.triage.role != Some(6)
            || self.error != "测试标准仍有冲突，已暂停检查并阻止发布。"
            || !self.git.commit.is_empty()
            || !self.suite.reports.last().is_some_and(|r| {
                r.digest == versions::digest(self.html.as_bytes())
                    && r.results.iter().any(|x| !x.ok)
            })
        {
            return Ok(false);
        }
        if !self.revise_draw_plan(db).await? {
            return Ok(false);
        }
        self.error.clear();
        self.report(0, "我已按随机抽取规则修正检查方式，正在重新验证页面。");
        Ok(true)
    }
    fn trace(&mut self, agent: usize, detail: String) {
        self.suite.triage.events.push(Event {
            round: self.suite.reports.len(),
            agent,
            detail,
        });
        self.log("团队正在核对功能表现");
    }
    pub fn answer_test(&mut self, text: &str) -> Result<(), String> {
        if self.status != "waiting"
            || !self.testing()
            || self.suite.triage.role != Some(0)
            || text.trim().is_empty()
            || text.len() > 12000
        {
            return Err("请补充测试争议的处理意见".into());
        }
        let answer = self
            .chat
            .last()
            .filter(|m| m["decision_prompt"] == true)
            .and_then(|m| m["text"].as_str())
            .map(|q| format!("总指挥问：{q}\n用户答：{}", text.trim()))
            .unwrap_or_else(|| text.trim().to_string());
        self.say(true, text.trim());
        self.suite.triage.answers.push(answer);
        self.status = "running".into();
        Ok(())
    }
    pub(super) fn recover_browser(&mut self, reason: &str) -> Result<(), String> {
        if self.suite.triage.restarts >= 1 {
            self.trace(
                6,
                format!("环境恢复失败 · {reason}。保留现场，检查环境后可重试。"),
            );
            return Err(format!("{reason}，重建浏览器后仍失败"));
        }
        self.suite.triage.restarts += 1;
        self.trace(
            6,
            format!("运行环境异常 · {reason}。系统将重新启动独立浏览器并完整回归。"),
        );
        Ok(())
    }
    pub(super) async fn diagnose(&mut self, db: &Client, agent: usize) -> Result<(), String> {
        let last = self.suite.reports.last().ok_or("缺少失败报告")?;
        let failed:Vec<_>=last.results.iter().enumerate().filter(|(_,r)|!r.ok).map(|(id,r)|json!({"id":id,"failure":r,"case":id.checked_sub(3).and_then(|i|self.suite.cases.get(i))})).collect();
        #[cfg(test)]
        if self.chat[0]["text"]
            .as_str()
            .is_some_and(|s| s.starts_with("isolated-history-"))
        {
            return self.dispatch(
                agent,
                Analysis {
                    user_question: None,
                    issues: failed
                        .iter()
                        .map(|v| Issue {
                            id: v["id"].as_u64().unwrap() as usize,
                            kind: if self.suite.triage.events.is_empty() {
                                "无法判断"
                            } else if v["id"] == 3 {
                                "定位失效"
                            } else {
                                "功能缺陷"
                            }
                            .into(),
                            reason: if v["id"] == 3 {
                                "控件标识已变化"
                            } else {
                                "边界输入结果不符"
                            }
                            .into(),
                            step: 1,
                            selector: "#n".into(),
                        })
                        .collect(),
                },
            );
        }
        let role = match agent {
            1 => {
                "副指挥。对照已确认条款重新评审歧义，不能替用户做决定。仍不明确时说明需要用户决定的问题"
            }
            0 => {
                "总指挥。综合各方意见与用户答复协调处理，不能擅自改变已确认需求。纯技术问题由团队解决，只有使用规则确实未明确时才向用户询问"
            }
            _ => "测试官。先检查环境、动作顺序、定位器和需求证据，再判断是否为真实缺陷",
        };
        let question_rules = if agent == 0 {
            format!(
                "在 issues 同级另加 user_question。只有需求歧义且需要用户选择业务规则时才提问。无法判断、环境、定位、用例、实现方式、是否重试均由你协调测试官和技术官，不得询问用户。明确的需求已足够时按原标准修复，其他情况为空字符串。{} 结合用户澄清中的问答，不重复已回答的问题。",
                review::QUESTION_RULES
            )
        } else {
            String::new()
        };
        let prompt = format!(
            r##"你是 Luna {role}。严格只输出 JSON {{"issues":[{{"id":3,"kind":"定位失效","reason":"证据及处理建议","step":1,"selector":"#new"}}]}}。逐条返回所有失败 id，保持原编号。kind 只能是 功能缺陷、用例错误、定位失效、环境异常、需求歧义、无法判断。只有原需求没有说明且不同选择会改变业务行为或范围才算需求歧义。技术实现和测试方法的分歧不算需求歧义。禁止根据源码降低验收标准，页面缺少所需功能应判功能缺陷，不得用其他区域的内容凑通过。定位失效时 step 为用例中从1起的步骤号，selector 必须是等价、稳定、唯一的现存 CSS 控件或文本容器。把 aria-label 当可见正文且需求未要求该文案时归为用例错误，step 指向该断言。用例错误时 step 指误操作的序号，可自动删除键盘激活前多余的同控件点击或连续重复的点击，其他情况交总指挥。draw 检查每次点击只显示一条候选文案且与上次不同，drawsingle 模拟仅首条，drawempty 模拟空集合。禁止删除这些用例的连续点击。脚本异常和溢出属于页面问题；单纯超时不等于环境故障。reason 简述预期、观测、判断依据和建议；证据不足选无法判断，不猜测原因。非定位问题 selector 留空，不涉及操作时 step 为 0。不要重复已经失败且无新证据的修复。{question_rules}"##,
        );
        let data = json!({"需求":self.summary,"失败":failed,"历次诊断":self.suite.triage.events,"用户澄清":self.suite.triage.answers,"页面":self.html});
        agents::authorize(
            db,
            agent,
            if agent == 0 {
                "争议协调"
            } else {
                "失败诊断"
            },
        )
        .await?;
        let body = json!({"messages":deepseek::messages(&prompt,data),"response_format":{"type":"json_object"},"thinking":{"type":"disabled"},"max_tokens":4096,"stream":false});
        let reply = agents::call(db, agent, body, None).await?;
        let analysis: Analysis =
            serde_json::from_str(&reply).map_err(|_| "失败原因分析格式无效，请重试")?;
        if agent == 6
            && analysis
                .issues
                .iter()
                .any(|x| matches!(x.kind.as_str(), "定位失效" | "用例错误"))
        {
            agents::authorize(db, 6, "修订用例").await?
        }
        self.dispatch(agent, analysis)
    }
    fn dispatch(&mut self, agent: usize, a: Analysis) -> Result<(), String> {
        let report = self.suite.reports.last().ok_or("缺少报告")?;
        let mut ids: Vec<_> = report
            .results
            .iter()
            .enumerate()
            .filter(|(_, r)| !r.ok)
            .map(|(i, _)| i)
            .collect();
        let mut cases = self.suite.cases.clone();
        let question = a.user_question.as_deref().and_then(review::plain_question);
        let mut consult = false;
        let mut test_error = false;
        let mut notes = vec![];
        let mut bugs = vec![];
        let (mut unclear, mut unknown, mut env, mut changed) = (false, false, false, false);
        for i in a.issues {
            let at = ids
                .iter()
                .position(|id| *id == i.id)
                .ok_or("诊断含重复或无效编号")?;
            ids.remove(at);
            if i.reason.trim().is_empty() {
                return Err("缺少诊断依据".into());
            }
            let result = &report.results[i.id];
            let mut note = format!("{} · {}：{}", i.kind, result.name, i.reason);
            match i.kind.as_str() {
                "功能缺陷" => bugs.push(format!("{} · {}", note, result.error)),
                "环境异常" => env = true,
                "需求歧义" => unclear = true,
                "无法判断" => unknown = true,
                "定位失效" | "用例错误" => {
                    let case = i.id.checked_sub(3).and_then(|index| cases.get_mut(index));
                    if agent == 6 && case.is_some_and(|c| repair(c, &i, &self.html, &self.summary))
                    {
                        changed = true;
                        note.push_str(&format!(
                            "（第 {} 步 {}）",
                            i.step,
                            if cases[i.id - 3]
                                .steps
                                .get(i.step.saturating_sub(1))
                                .is_some_and(|s| s.op == "visible")
                            {
                                "验证可见元素的 aria-label"
                            } else if i.kind == "定位失效" {
                                i.selector.as_str()
                            } else {
                                "移除重复激活"
                            }
                        ));
                    } else if agent != 6
                        && self.suite.triage.recheck_round != self.suite.reports.len()
                    {
                        consult = true;
                    } else {
                        test_error = true;
                        note.push_str("（无法安全自动修订）");
                    }
                }
                _ => return Err("未识别的失败分类".into()),
            }
            notes.push(note);
        }
        if !ids.is_empty() || notes.is_empty() {
            return Err("失败项未全部分析，请重试".into());
        }
        let round = self.suite.reports.len();
        let diagnosis = notes.join("\n");
        let reviewed = self
            .suite
            .triage
            .events
            .iter()
            .any(|e| e.round == round && e.agent == 1);
        if unclear && agent != 1 && !reviewed {
            self.trace(agent, format!("{diagnosis}\n交副指挥复核需求。"));
            self.suite.triage.role = Some(1);
        } else if consult {
            self.trace(agent, format!("{diagnosis}\n请测试官复核"));
            self.suite.triage.recheck_round = round;
            self.suite.triage.role = Some(6);
        } else if (unclear || unknown || test_error) && agent != 0 {
            self.trace(agent, format!("{diagnosis}\n交总指挥协调。"));
            self.suite.triage.role = Some(0);
        } else if unclear && let Some(q) = question {
            self.trace(0, format!("{diagnosis}\n等待确认业务规则。"));
            self.ask_decision(q);
        } else if env {
            self.trace(agent, diagnosis);
            self.suite.triage.role = None;
            self.recover_browser("测试运行环境异常")?;
        } else {
            // A rejected test edit is not evidence of a product defect.
            if test_error && bugs.is_empty() && !unknown && !unclear {
                self.trace(
                    agent,
                    format!("{diagnosis}\n测试依据需要复核，保留原断言，未修改网页。"),
                );
                self.suite.triage.role = Some(6);
                return Err("测试标准仍有冲突，已暂停检查并阻止发布。".into());
            }
            if unknown || unclear {
                bugs.push(format!("总指挥协调：按原需求复现以下问题，保留验收标准，只修复实际缺陷，不为测试硬编码。修复后交测试官完整回归。\n{diagnosis}"));
            }
            if changed && self.suite.triage.revisions >= 2
                || !bugs.is_empty() && self.suite.triage.fixes >= 2
            {
                self.trace(agent, format!("{diagnosis}\n已达自动修复上限，停止修改。"));
                self.suite.triage.role = None;
                return Err("自动修复后仍未通过检查，已停止修改并阻止发布。".into());
            }
            if changed {
                if self.suite.original_cases.is_empty() {
                    self.suite.original_cases = self.suite.cases.clone()
                }
                self.suite.cases = cases;
                self.suite.triage.revisions += 1;
            }
            self.suite.triage.brief = bugs.join("\n");
            self.trace(
                agent,
                format!(
                    "{diagnosis}\n{}",
                    if bugs.is_empty() {
                        "测试官已修订用例，开始完整回归。"
                    } else if changed {
                        "测试官已修订用例，功能缺陷交技术官修复后完整回归。"
                    } else {
                        "交技术官修复后完整回归。"
                    }
                ),
            );
            self.suite.triage.role = None;
            self.at += 1;
            if bugs.is_empty() {
                self.queue_tests()
            } else {
                self.suite.triage.fixes += 1;
                self.steps.push(format!("修复第 {round} 轮测试缺陷"));
            }
        }
        Ok(())
    }
}
// Keep every assertion and expected value. Do not retarget absence checks.
fn repair(c: &mut Case, i: &Issue, html: &str, summary: &str) -> bool {
    let Some(k) = i.step.checked_sub(1) else {
        return false;
    };
    let Some(s) = c.steps.get(k) else {
        return false;
    };
    // Keep both the target and the exact label. Explicit text requirements
    // and post-interaction results cannot be replaced with attribute checks.
    if s.op == "text"
        && !s.value.contains(['\'', '\\', '\n', '\r'])
        && !s.selector.contains([',', ':'])
        && !s.value.trim().is_empty()
        && c.steps[..k].iter().all(|p| {
            matches!(
                p.op.as_str(),
                "text" | "visible" | "hidden" | "disabled" | "value"
            )
        })
        && plan::label_only(&scraper::Html::parse_document(html), s, summary)
    {
        c.steps[k] = ActionStep {
            op: "visible".into(),
            selector: format!("{}[aria-label='{}']", s.selector, s.value),
            value: String::new(),
        };
        return true;
    }
    if i.kind == "用例错误" {
        if s.op == "click"
            && !c.steps.iter().any(|p| p.op.starts_with("draw"))
            && c.steps.get(k + 1).is_some_and(|n| {
                n.selector == s.selector
                    && (n.op == "click" || n.op == "press" && n.value == "Enter")
            })
        {
            c.steps.remove(k);
            return true;
        }
        return false;
    }
    if !matches!(
        s.op.as_str(),
        "fill" | "press" | "click" | "select" | "text"
    ) || i.selector == s.selector
        || i.selector.contains(">>")
        || i.selector.len() > 256
    {
        return false;
    }
    let Ok(sel) = scraper::Selector::parse(&i.selector) else {
        return false;
    };
    let doc = scraper::Html::parse_document(html);
    let mut found = doc.select(&sel);
    let Some(target) = found.next() else {
        return false;
    };
    if found.next().is_some()
        || matches!(target.value().name(), "html" | "body" | "script" | "style")
    {
        return false;
    }
    if s.op == "text"
        && (s.selector.split_whitespace().next() != i.selector.split_whitespace().next()
            || !i.selector.contains(' '))
    {
        return false;
    }
    c.steps[k].selector = i.selector.clone();
    true
}
#[cfg(test)]
mod tests {
    use super::*;
    fn failed() -> Task {
        let mut t = Task {
            status: "running".into(),
            html: "<button id='new'>切换</button>".into(),
            ..Default::default()
        };
        t.queue_tests();
        t.suite.triage.role = Some(6);
        t.suite.cases=serde_json::from_value(json!([{"kind":"功能","covers":[1],"name":"切换","steps":[{"op":"click","selector":"#old"},{"op":"press","selector":"#old","value":"Enter"},{"op":"text","selector":"#msg","value":"展开"}]}])).unwrap();
        t.suite.reports.push(Report {
            digest: "a".into(),
            time: now(),
            results: (0..4)
                .map(|i| Outcome {
                    ok: i != 3,
                    name: format!("检查{i}"),
                    error: "失败".into(),
                })
                .collect(),
        });
        t
    }
    fn plan(k: &str) -> Analysis {
        Analysis {
            user_question: None,
            issues: vec![Issue {
                id: 3,
                kind: k.into(),
                reason: "依据".into(),
                selector: "#new".into(),
                step: 1,
            }],
        }
    }
    #[test]
    fn tester_repairs_keep_expectations() {
        for k in ["定位失效", "用例错误"] {
            let mut t = failed();
            t.dispatch(6, plan(k)).unwrap();
            assert!(t.testing());
            assert_eq!(t.suite.original_cases.len(), 1);
            let steps = &t.suite.cases[0].steps;
            assert_eq!(steps.last().unwrap().value, "展开");
            if k == "定位失效" {
                assert_eq!(steps[0].selector, "#new")
            } else {
                assert_eq!(steps[0].op, "press")
            }
            assert!(t.check_report("a").is_err());
        }
    }
    #[test]
    fn ambiguity_waits_for_coordination() {
        let mut t = failed();
        t.dispatch(6, plan("需求歧义")).unwrap();
        assert_eq!(t.model_role(), 1);
        t.dispatch(1, plan("无法判断")).unwrap();
        assert_eq!(t.model_role(), 0);
        let mut analysis = plan("需求歧义");
        analysis.user_question = Some("数量为零时，你希望允许提交还是提醒重新填写？".into());
        analysis.issues[0].reason = "selector #new".into();
        t.dispatch(0, analysis).unwrap();
        assert_eq!(t.status, "waiting");
        assert_eq!(t.chat.last().unwrap()["agent"], 0);
        assert!(
            t.chat.last().unwrap()["text"]
                .as_str()
                .unwrap()
                .contains("数量为零")
        );
        assert!(!json!(t.chat).to_string().contains("#new"));
        t.answer_test("零也应通过").unwrap();
        t.dispatch(0, plan("功能缺陷")).unwrap();
        assert!(t.repair_brief().contains("零也应通过"));
        assert!(!t.testing());
    }
    #[test]
    fn legacy_recovery_skips_business_questions() {
        let mut t = failed();
        t.suite.triage.role = Some(0);
        let suffix = "请补充判定依据，确认后将继续协调。";
        t.trace(0, format!("需求歧义 · 场景\n{suffix}"));
        t.ask_decision(suffix);
        assert!(!t.resume_technical_check());
        t.trace(0, format!("定位失效 · 场景\n{suffix}"));
        assert!(t.resume_technical_check());
        assert!(!t.resume_technical_check());
        assert_eq!(t.model_role(), 6);
        assert!(t.suite.triage.answers.is_empty());
    }
    #[test]
    fn unknown_is_coordinated_without_asking() {
        let mut t = failed();
        t.dispatch(6, plan("无法判断")).unwrap();
        assert_eq!(t.suite.triage.role, Some(0));
        let mut analysis = plan("无法判断");
        analysis.user_question = Some("还要再试一次吗？".into());
        t.dispatch(0, analysis).unwrap();
        assert_eq!(t.status, "running");
        assert!(t.chat.is_empty());
        assert_eq!(t.suite.triage.fixes, 1);
        assert!(!t.testing());
        assert!(t.repair_brief().contains("依据"));
        assert!(t.check_report("a").is_err());
    }
    #[test]
    fn technical_questions_never_escape_or_loop() {
        let mut t = failed();
        t.dispatch(6, plan("需求歧义")).unwrap();
        t.dispatch(1, plan("无法判断")).unwrap();
        t.suite.triage.fixes = 2;
        let mut analysis = plan("需求歧义");
        analysis.user_question = Some("如何修改 CSS 选择器 #new？".into());
        assert!(t.dispatch(0, analysis).is_err());
        assert!(t.chat.is_empty());
        assert!(t.check_report("a").is_err());
    }
    #[test]
    fn label_repair_preserves_target_and_explicit_copy() {
        let mut t = failed();
        let c = &mut t.suite.cases[0];
        c.steps = vec![ActionStep {
            op: "text".into(),
            selector: "#stage".into(),
            value: "场景".into(),
        }];
        let issue = &plan("用例错误").issues[0];
        let html = r#"<section id="stage" aria-label="场景">节日快乐</section>"#;
        assert!(!repair(c, issue, html, "必须显示场景"));
        assert!(repair(c, issue, html, "展示节日图案"));
        assert_eq!(c.steps[0].selector, "#stage[aria-label='场景']");
        assert_eq!(c.steps[0].op, "visible");
    }
    #[test]
    fn test_only_errors_do_not_spend_development_retries() {
        let mut t = failed();
        t.suite.triage.recheck_round = 1;
        let mut a = plan("用例错误");
        a.issues[0].step = 3;
        assert!(t.dispatch(0, a).is_err());
        assert_eq!(t.suite.triage.fixes, 0);
        assert_eq!(t.model_role(), 6);
        assert!(t.chat.is_empty());
    }
    #[test]
    fn environment_retry_is_bounded() {
        let mut t = failed();
        t.dispatch(6, plan("环境异常")).unwrap();
        assert!(t.testing());
        assert_eq!(t.suite.triage.role, None);
        assert!(t.recover_browser("断开").is_err());
        assert_eq!(t.suite.triage.fixes, 0);
    }
    #[test]
    fn duplicate_or_unsafe_edits_never_pass() {
        let mut t = failed();
        let mut a = plan("定位失效");
        a.issues.extend(plan("用例错误").issues);
        assert!(t.dispatch(6, a).is_err());
        let mut a = plan("定位失效");
        a.issues[0].step = 3;
        t.dispatch(6, a).unwrap();
        assert_eq!(t.suite.triage.role, Some(0));
        assert!(t.suite.original_cases.is_empty());
    }
}
