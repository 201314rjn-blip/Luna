use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::{StatusCode, header},
    middleware,
    response::{Html, IntoResponse, Response},
    routing::get,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    sync::Arc,
    time::{SystemTime, UNIX_EPOCH},
};
mod access;
use access::Member;
use axum::Extension;
mod agents;
mod auth;
mod codex;
mod components;
mod config;
mod conversations;
mod deepseek;
mod github;
mod lookup;
mod modules;
mod network;
mod release;
mod review;
use review::Review;
mod routing;
use routing::Mode;
mod tester;
mod versions;
use deepseek::model;
use release::Op;
use tokio_postgres::{Client, NoTls};

type Db = Arc<Client>;
type Api<T> = Result<T, (StatusCode, String)>;
fn err(e: impl ToString) -> (StatusCode, String) {
    (StatusCode::BAD_REQUEST, e.to_string())
}
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_millis() as u64
}
#[cfg(test)]
const HOST: &str = "127.0.0.1:3781";
#[cfg(not(test))]
const HOST: &str = "127.0.0.1:3780";
#[derive(Serialize, Deserialize, Default)]
struct Task {
    id: i64,
    rev: i32,
    title: String,
    status: String,
    #[serde(default)]
    is_task: bool,
    #[serde(default)]
    butler_pending: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    lookup: Option<lookup::Lookup>,
    chat: Vec<Value>,
    steps: Vec<String>,
    at: usize,
    summary: String,
    #[serde(default)]
    proposal_no: usize,
    #[serde(default)]
    auto_develop: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    dev_mode: Option<Mode>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    plan_review: Option<routing::PlanReview>,
    #[serde(default)]
    review_start: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    review: Option<Review>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    board: Vec<review::Item>,
    logs: Vec<Value>,
    error: String,
    html: String,
    #[serde(default)]
    feature_name: String,
    published: bool,
    #[serde(default)]
    feature: Option<i64>,
    #[serde(default)]
    build: Option<versions::Build>,
    #[serde(default)]
    verified: Option<String>,
    #[serde(default)]
    qa_digest: Option<String>,
    #[serde(default)]
    legacy_live: bool,
    #[serde(default)]
    git: release::Version,
    #[serde(default)]
    gate: Option<release::Gate>,
    #[serde(default)]
    previous: Option<i64>,
    #[serde(default)]
    module_id: Option<i32>,
    #[serde(skip)]
    module_context: Option<Value>,
    #[serde(default)]
    suite: tester::Suite,
}
impl Task {
    fn model_role(&self) -> usize {
        if self.testing() {
            self.suite.triage.role.unwrap_or(6)
        } else if self.butler_pending {
            4
        } else if self.checking_plan() {
            0
        } else if self.at >= self.prep_count() {
            3
        } else if self.at == 1 && self.review.as_ref().is_some_and(|r| r.coordinate) {
            0
        } else if self.at == 1 && self.board.is_empty() {
            1
        } else if self.at == 1 && self.review.as_ref().is_some_and(|r| r.turns % 2 == 0) {
            5
        } else {
            self.at.min(3)
        }
    }
    fn feature_id(&self) -> i64 {
        self.feature.unwrap_or(self.id)
    }
    fn log(&mut self, msg: &str) {
        self.logs
            .push(json!({"time":now(),"text":msg,"role":self.model_role()}))
    }
    fn say(&mut self, user: bool, msg: &str) {
        self.chat.push(json!({"time":now(),"user":user,"text":msg}))
    }
    fn report(&mut self, agent: usize, text: &str) {
        self.chat
            .push(json!({"time":now(),"user":false,"agent":agent,"text":text}))
    }
    // Keep the business question in the dialogue so short answers retain context.
    fn ask_decision(&mut self, question: &str) {
        self.report(0, question);
        self.chat.last_mut().unwrap()["decision_prompt"] = json!(true);
        self.status = "waiting".into();
    }
    // A follow-up keeps the original artifact and its publication URL intact.
    fn follow_up(self, id: i64) -> Self {
        Self {
            id,
            previous: Some(self.id),
            chat: self.chat,
            html: self.html,
            ..Self::default()
        }
    }
    fn ask(&mut self, msg: &str) {
        if !self.is_task {
            self.title = msg.chars().take(30).collect();
            self.steps.clear();
        }
        self.butler_pending = false;
        self.lookup = None;
        self.say(true, msg);
        // New turns stay private until the chief identifies a business request.
        self.chat.last_mut().unwrap()["chat_only"] = json!(true);
        self.at = 0;
        self.dev_mode = None;
        self.plan_review = None;
        self.summary.clear();
        self.board.clear();
        self.review = None;
        if self.previous.is_none() {
            self.html.clear();
        }
        self.status = "running".into();
        self.error.clear();
    }
    fn control(&mut self, op: &str) -> Result<(), String> {
        if !self.is_task || self.butler_pending || self.steps.is_empty() {
            return Err("当前会话没有可控制的业务任务".into());
        }
        let (status, note) = match (op, self.status.as_str()) {
            ("pause", "running") if self.at < self.steps.len() => ("pausing", "已请求暂停"),
            ("resume", "paused") => ("running", "用户继续执行任务"),
            ("terminate", "running") if self.at == self.steps.len() => {
                return Err("正在提交并构建版本，无法中断".into());
            }
            (
                "terminate",
                "running" | "pausing" | "paused" | "confirming" | "waiting" | "failed",
            ) => ("terminated", "用户已终止任务，保留已保存的进度"),
            _ => return Err("当前状态不支持此操作".into()),
        };
        self.status = status.into();
        self.log(note);
        Ok(())
    }
    fn decide_proposal(&mut self, change: Option<&str>) -> Result<(), String> {
        let quick = self.dev_mode == Some(Mode::Quick);
        let confirmation_step = if quick { 0 } else { 1 };
        if self.status != "confirming"
            || self.at != confirmation_step
            || self.review.is_some()
            || self.summary.trim().is_empty()
            || !self.git.branch.is_empty()
        {
            return Err("该方案已更新或已确认，请刷新后查看".into());
        }
        if let Some(change) = change {
            let change = change.trim();
            if change.is_empty() || change.len() > 12000 {
                return Err("请填写修改意见，最多 12000 字节".into());
            }
            self.say(
                false,
                &format!("**待修改方案 V{}**\n{}", self.proposal_no, self.summary),
            );
            self.auto_develop = false;
            self.ask(change);
            self.log("修改范围已变更，由总指挥重新判断开发模式");
            return Ok(());
        } else if quick {
            self.confirm_quick();
            return Ok(());
        } else {
            self.log(if self.auto_develop {
                "按用户选择自动开始开发"
            } else {
                "用户已确认需求并授权开发"
            });
            self.report(
                0,
                &format!(
                    "{}，请指挥官据此拆分。\n\n**最终方案**\n{}",
                    if self.auto_develop {
                        "双方评审通过，按设置自动开发"
                    } else {
                        "用户已确认需求"
                    },
                    self.summary
                ),
            );
            self.at = 2;
        }
        self.status = "running".into();
        Ok(())
    }
    fn advance(&mut self, reply: &str) -> Result<(), String> {
        if self.status == "confirming" {
            return Err("请先确认需求方案".into());
        }
        let reply = reply.trim();
        if reply.is_empty() {
            return Err("Agent 返回为空".into());
        }
        if self.butler_pending {
            self.report(4, reply);
            self.lookup = None;
            self.chat.last_mut().unwrap()["chat_only"] = json!(true);
            self.butler_pending = false;
            self.status = if self.is_task { "waiting" } else { "chat" }.into();
            return Ok(());
        }
        if self.checking_plan() {
            return self.check_plan(reply);
        }
        match self.at {
            0 => {
                let v: Value = serde_json::from_str(reply).map_err(|_| "总指挥未返回有效 JSON")?;
                let intent = v["intent"]
                    .as_str()
                    .filter(|x| matches!(*x, "chat" | "clarify" | "develop"))
                    .ok_or("总指挥未返回有效的对话意图")?;
                let business = matches!(intent, "clarify" | "develop");
                if (business || !self.is_task)
                    && let Some(title) = v["title"].as_str().filter(|s| !s.is_empty())
                {
                    self.title = title.chars().take(40).collect()
                }
                if !business {
                    self.lookup = lookup::Lookup::plan(&v["lookup"], &self.chat);
                    self.butler_pending = true;
                    if !v["lookup"].is_null() && self.lookup.is_none() {
                        return self.advance("未能从问题中提取可安全查询的公开关键词，本次没有联网核实。请提供具体的公开名称或版本号。");
                    }
                    return Ok(());
                }
                let answer = v["reply"]
                    .as_str()
                    .filter(|x| !x.trim().is_empty())
                    .ok_or("缺少回复")?;
                if let Some(message) = self.chat.last_mut() {
                    message["chat_only"] = json!(false);
                    if v["title"].as_str().is_none_or(|s| s.trim().is_empty()) {
                        self.title = message["text"]
                            .as_str()
                            .unwrap_or_default()
                            .chars()
                            .take(30)
                            .collect();
                    }
                }
                self.say(false, answer.trim());
                self.is_task = true;
                self.steps = ["沟通需求与分派职责", "整理需求与双向评审", "拆分开发任务"]
                    .map(String::from)
                    .to_vec();
                self.log("总指挥收到需求");
                if intent == "clarify" {
                    self.status = "waiting".into();
                    self.log("等待补充需求");
                    return Ok(());
                }
                self.dispatch_development(&v)?;
                if self.dev_mode == Some(Mode::Quick) {
                    return Ok(());
                }
            }
            1 if self.dev_mode != Some(Mode::Quick) => {
                return if self.board.is_empty() {
                    self.draft(reply)
                } else {
                    self.review_reply(reply)
                };
            }
            2 if self.dev_mode != Some(Mode::Quick) => {
                let steps: Vec<String> =
                    serde_json::from_str(reply).map_err(|_| "拆分未返回有效数组")?;
                if steps.is_empty() || steps.len() > 8 || steps.iter().any(|x| x.trim().is_empty())
                {
                    return Err("拆分步骤无效".into());
                }
                let steps: Vec<_> = steps.into_iter().map(|s| s.trim().to_owned()).collect();
                if self.dev_mode == Some(Mode::Complex) {
                    return self.stage_plan(steps);
                }
                self.accept_plan(steps)
            }
            _ => {
                let html = reply
                    .trim_start_matches("\x60\x60\x60html")
                    .trim_start_matches("\x60\x60\x60")
                    .trim_end_matches("\x60\x60\x60")
                    .trim();
                if !html.to_lowercase().contains("</html>") {
                    return Err("网页源码不完整".into());
                }
                self.html = html.into()
            }
        }
        self.log(&format!("已完成 · {}", self.steps[self.at]));
        self.at += 1;
        if self.at == self.steps.len() {
            self.status = "done".into();
            self.report(
                3,
                &format!(
                    "网页已生成，{} 个开发步骤全部完成。",
                    self.steps.len() - self.prep_count()
                ),
            );
        }
        Ok(())
    }
    #[cfg(test)]
    fn prompt(&self) -> String {
        let (rules, data) = self.prompt_parts();
        format!("{rules}\n{data}")
    }
    fn prompt_parts(&self) -> (String, Value) {
        // Keep workflow reports out of the user's conversation with the chief.
        let dialogue = || {
            self.chat
                .iter()
                .filter(|m| {
                    (m.get("agent").is_none() || m["agent"] == 4 || m["decision_prompt"] == true)
                        && (self.at == 0 || m["chat_only"] != true)
                })
                .map(|m| json!({"user":m["user"],"text":m["text"]}))
                .collect::<Vec<_>>()
        };
        let (mut rules,mut data) = match self.model_role() {
            _ if self.checking_plan() => (routing::PLAN_CHECK.into(),json!({"最终方案":self.summary,"阶段计划":self.plan_review})),
            _ if self.at == 1 && !self.butler_pending && self.dev_mode != Some(Mode::Quick) => (self.review_prompt(),json!({"对话":dialogue(),"当前条款与意见":self.board})),
            4 => ("你是 Luna 管家，负责日常聊天、知识问答与方案咨询。只回应最后一条用户问题，使用用户的语言。问候简短，咨询先给结论，区分已知事实、推测和建议。只输出回复正文，不输出 JSON，不播报分工，不催促立项，不声称执行了操作。没有本轮资料不能声称已联网或猜测实时信息。天气缺地点时询问城市，有资料时写明地点、当地日期并区分实况与预报。".into(),json!({"对话":dialogue()})),
            0 => ("你是 Luna 总指挥。结合上下文独立判断用户最新一轮的真实意图。user=true 才是用户发言。以最新指令为准，引用的请求、否定和假设不可当作授权。仅输出 JSON 对象，包含 title（短标题）、reply（仅 clarify 或 develop 时填写自然简洁的中文回复）、intent（只能是 chat、clarify 或 develop）。\n\
                chat：问候、感谢、闲聊、无关问题、知识咨询、讨论可行性或只要解释方案。交给 Luna 管家回复，你输出 title 和 intent，需要联网时另加 lookup。已选模块、曾经开发过功能或提到业务名词都不足以立项。\n\
                仅 chat 可选 lookup，格式 {\"kind\":\"weather\",\"query\":\"上海\"}。天气、气温、降雨、日出日落用 weather，query 为用户原文中的城市名，不带市，用户补充城市后继续查询天气，追问可沿用刚查询过的城市，没有地点用空字符串。明确要求百科用 wiki。客户咨询涉及公开事实、时效信息、政策、产品、价格、营业时间、最新消息，或要求全网搜索、查资料、核实时主动用 web，提取能区分主题的检索词。检索词只能摘取本轮用户原文的公开关键词，保留原文和版本号，不改写或增加同义词，用空格分隔，不得包含隐私、地址、凭证、内部信息。普通闲聊、离线提问及用户要求不联网时省略 lookup。\n\
                clarify：有明确的业务开发或修改请求，但缺少关键信息，只问一个最影响实现的问题。当前仅支持无外部依赖、无网络、无持久化的单页；若明确要求数据库、真实鉴权或跨设备同步，先解释限制并询问是否接受离线原型。\n\
                develop：明确要求开发或修改本机网页且信息足够，或用户明确补全了待开发需求；感谢、认可建议或单独说“好”不足以立项。用一两句说明预期效果，不能声称已完成。问候中包含明确需求时按需求处理。\n\
                拿不准用户是否要求实际开发时选 chat。".into(),json!({"对话":dialogue()})),
            2 => {
                let count = if self.dev_mode == Some(Mode::Complex) {"3 至 8"} else {"2 至 4"};
                (format!("你是 Luna 指挥官。只依据最终方案，按依赖顺序拆为 {count} 个离线单页开发步骤。每步交付一个可观察结果，覆盖已确认的交互、边界和异常。合并重复工作，不添加需求外功能、独立测试、提交或发布步骤。仅输出 JSON 字符串数组，每项为 20 字以内的中文动宾短语，不带序号和句末标点。"),json!({"最终方案":self.summary}))
            },
            _ => ("你是 Luna 技术官。按最终方案增量完成当前步骤，保留已实现功能和交互，不提前改写后续步骤。只返回完整独立 HTML，包含 doctype、简短公开的 title、viewport、内联 CSS 和 JS，以 </html> 结束。菜单标题不含品牌、版本、用户或对话信息。禁止外部依赖、联网、持久化、读取父页面及伪造后端结果。使用语义控件、稳定唯一 ID、关联标签、键盘操作和可见错误反馈，兼容窄屏。用户文本按纯文本渲染。修复时依据预期与实际差异修改根因，保留已有定位属性及通过的行为，不硬编码测试结果、不绕过断言。".into(),
            json!({"最终方案":self.summary,"计划":self.steps[self.prep_count()..],"当前步骤编号":self.at+1-self.prep_count(),"当前步骤":self.steps[self.at],"测试缺陷":self.repair_brief(),"上版源码":self.html})),
        };
        if self.at == 0 && !self.butler_pending {
            rules.push_str(routing::ROUTING);
            data["有可修改的上版网页"] = json!(self.has_source());
            if self.proposal_no > 0 {
                rules.push_str("\n当前正在修订尚未开发的方案。判断整个修订方案的复杂度，不可只处理最后一条修改意见。");
            }
        } else if self.dev_mode == Some(Mode::Complex) && self.at <= 2 {
            rules.push_str("\n复杂项目须核对模块之间的数据依赖、操作顺序、异常及联动结果。按阶段组织，若有复核意见必须逐项消除遗漏。");
            data["上轮计划与复核意见"] = json!(self.plan_review);
        } else if self.dev_mode == Some(Mode::Quick) {
            rules.push_str(
                "\n本次为快速修改，仅修改已确认的局部展示内容，不重构页面，不改变脚本和其他功能。",
            );
        }
        if let Some(module) = &self.module_context {
            data["模块背景"] = module.clone();
        }
        (rules, data)
    }
}
async fn save(db: &Client, owner: i32, t: &mut Task) -> Api<()> {
    let rev = t.rev;
    let result = save_action(db, owner, t, "").await;
    if result.is_ok() {
        return result;
    }
    // Only a pause request may be reconciled with an in-flight step.
    // A terminated task or any other newer revision always wins.
    let latest = load(db, owner, t.id).await?;
    if latest.rev != rev + 1 || latest.status != "pausing" {
        return result;
    }
    t.rev = latest.rev;
    if t.status == "running" {
        t.status = "paused".into();
        t.log("已保存进度，任务暂停");
    }
    save_action(db, owner, t, "").await
}
async fn save_action(db: &Client, owner: i32, t: &mut Task, op: &str) -> Api<()> {
    let old = t.rev;
    let mut body = json!(t);
    body["rev"] = json!(old + 1);
    let update = "UPDATE tasks t SET body=$1,rev=rev+1 FROM conversations c WHERE t.id=$2 AND t.rev=$3 AND t.conversation_id=c.id AND c.owner_id=$4 AND c.deleted_at IS NULL";
    // A new official version and the publisher's task must become visible together.
    let sql = if op == "beta_pin" {
        format!(
            "WITH saved AS ({update} RETURNING t.id,t.body)
        INSERT INTO beta_pins(feature_id,task_id)
        SELECT coalesce((body->>'feature')::bigint,id),id FROM saved
        ON CONFLICT(feature_id) DO UPDATE SET task_id=excluded.task_id,ticket=excluded.ticket"
        )
    } else if matches!(op, "publish" | "rollback") && t.published && t.gate.is_some() {
        format!(
            "WITH saved AS ({update} RETURNING t.id,t.body)
        INSERT INTO module_releases(module_id,task_id,active_id,version)
        SELECT (body->>'module_id')::int,coalesce((body->>'feature')::bigint,id),id,body#>>'{{git,merged}}' FROM saved
        ON CONFLICT(task_id) DO UPDATE SET module_id=excluded.module_id,active_id=excluded.active_id,
        version=excluded.version,released_at=clock_timestamp()"
        )
    } else {
        update.to_owned()
    };
    if db
        .execute(&sql, &[&body, &t.id, &old, &owner])
        .await
        .map_err(err)?
        != 1
    {
        return Err(err("任务已更新，请刷新"));
    }
    t.rev = old + 1;
    Ok(())
}
async fn step(db: &Db, owner: i32, t: &mut Task) -> Result<(), String> {
    let i = t.model_role();
    let _slot = agents::acquire(db, i).await?;
    if t.testing() {
        return t.test_candidate(db).await;
    }
    if t.at == 0 || t.at < t.steps.len() {
        agents::authorize(db, i, "模型调用").await?;
        let op = match i {
            0 if t.at == 0 || t.checking_plan() => Some("需求分派"),
            0 => Some("争议协调"),
            1 if t.review.is_none() => Some("整理需求"),
            1 | 5 => Some("需求评审"),
            2 => Some("拆分任务"),
            3 => Some("开发工作区"),
            4 if t.lookup.is_some() => Some("联网查询"),
            _ => None,
        };
        if let Some(op) = op {
            agents::authorize(db, i, op).await?
        }
    }
    if t.at >= t.prep_count() && t.at < t.steps.len() {
        if !t.suite.indices.is_empty() {
            agents::authorize(db, 3, "缺陷修复").await?;
        }
        let first = t.git.branch.is_empty();
        release::apply(db, owner, t, Op::Start)
            .await
            .map_err(|e| e.1)?;
        if first {
            save(db, owner, t).await.map_err(|e| e.1)?;
            if t.status != "running" {
                return Ok(());
            }
        }
    }
    if t.at == 0 || t.at < t.steps.len() {
        let evidence = if let Some(plan) = &t.lookup {
            match plan.fetch().await {
                Ok(found) => Some(found),
                Err(reason) => return t.advance(reason),
            }
        } else {
            None
        };
        let reply = model(db, t, evidence.as_ref()).await?;
        let plan = t.lookup.take();
        t.advance(&reply)?;
        if let Some(found) = evidence {
            let msg = t.chat.last_mut().unwrap();
            msg["sources"] = found.sources;
            msg["queried_at"] = json!(found.retrieved);
            if let Some(lookup::Lookup::Weather(city)) = plan {
                msg["weather_city"] = json!(city)
            }
        }
        if t.butler_pending || matches!(t.status.as_str(), "chat" | "waiting" | "confirming") {
            return Ok(());
        }
        if t.status == "done" {
            t.queue_tests();
            return Ok(());
        }
    }
    if t.at == t.steps.len() {
        if t.suite.indices.is_empty() && t.git.commit.is_empty() {
            t.queue_tests();
            return Ok(());
        }
        t.check_report(&versions::digest(t.html.as_bytes()))?;
        agents::authorize(db, 3, "Git 提交").await?;
        agents::authorize(db, 3, "构建入库").await?;
        release::apply(db, owner, t, Op::Commit)
            .await
            .map_err(|e| e.1)?;
        t.feature_name = release::feature_name(t.id, &t.html);
        versions::build(t).await.map_err(|e| e.1)?;
        t.status = "done".into();
        t.say(
            false,
            &format!(
                "**版本 v{} 已入库**\n请在 BETA 平台指定并加载该版本，确认运行版本后进行质量测试。\n\n分支 `{}` · 提交 `{}`",
                t.id,
                t.git.branch,
                &t.git.commit[..8]
            ),
        );
    }
    Ok(())
}
async fn resume_technical_checks(db: &Db) -> Result<(), tokio_postgres::Error> {
    let requested = std::env::var("LUNA_RECHECK_TASK")
        .ok()
        .and_then(|s| s.parse::<i64>().ok());
    let rows = db
        .query(
            "SELECT t.id,a.id,a.username,a.role_id,r.platforms FROM tasks t
        JOIN conversations c ON t.conversation_id=c.id JOIN accounts a ON a.id=c.owner_id
        JOIN platform_roles r ON r.id=a.role_id WHERE c.deleted_at IS NULL AND a.enabled
        AND ((t.body->>'status'='waiting' AND t.body#>>'{suite,triage,role}'='0') OR t.id=$1)",
            &[&requested],
        )
        .await?;
    for row in rows {
        let me = Member {
            id: row.get(1),
            name: row.get(2),
            role: row.get(3),
            platforms: row.get(4),
        };
        if me.check(0).is_err() {
            continue;
        }
        let Ok(mut t) = load(db, me.id, row.get(0)).await else {
            continue;
        };
        if let Some(module) = t.module_id {
            let Ok(ctx) = modules::business_context(db, &me, module).await else {
                continue;
            };
            t.module_context = Some(ctx);
        }
        if !t.resume_technical_check() {
            if requested != Some(t.id) {
                continue;
            }
            match t.resume_draw_conflict(db).await {
                Ok(true) => {}
                Ok(false) => continue,
                Err(reason) => {
                    eprintln!("任务 #{} 无法恢复检查：{reason}", t.id);
                    continue;
                }
            }
        }
        if save(db, me.id, &mut t).await.is_ok() {
            tokio::spawn(run(db.clone(), me.id, t));
        }
    }
    Ok(())
}
async fn run(db: Db, owner: i32, mut t: Task) {
    while t.status == "running" {
        let id = t.id;
        let cancellable = t.is_task && t.at < t.steps.len();
        let result = tokio::select! {
            result = step(&db, owner, &mut t) => result,
            _ = wait_for_termination(&db, id), if cancellable => return,
        };
        if t.status == "paused" {
            return;
        }
        if let Err(e) = result {
            t.error = e;
            t.status = "failed".into();
            if t.is_task && !t.butler_pending {
                t.log("执行失败")
            }
        }
        if let Err(e) = save(&db, owner, &mut t).await {
            eprintln!("{e:?}");
            break;
        }
    }
}
async fn wait_for_termination(db: &Client, id: i64) {
    loop {
        tokio::time::sleep(std::time::Duration::from_secs(1)).await;
        if let Ok(Some(row)) = db
            .query_opt(
                "SELECT body->>'status'='terminated' FROM tasks WHERE id=$1",
                &[&id],
            )
            .await
            && row.get::<_, bool>(0)
        {
            return;
        }
    }
}
// Older waiting rows mixed conversation and requirements. Keep their history
// private until the chief can classify the next turn, without rewriting it.
fn with_intent(mut body: Value) -> Value {
    if body.get("is_task").is_none() {
        let pending = body["status"] == "waiting" && body["at"] == 0;
        body["is_task"] = json!(!pending);
        if pending {
            body["logs"] = json!([]);
            body["steps"] = json!([]);
            if let Some(messages) = body["chat"].as_array_mut() {
                for m in messages {
                    m["chat_only"] = json!(true);
                }
            }
        }
    }
    body
}
async fn load(db: &Client, owner: i32, id: i64) -> Api<Task> {
    let row = db
        .query_opt("SELECT t.body FROM tasks t JOIN conversations c ON t.conversation_id=c.id WHERE t.id=$1 AND c.owner_id=$2 AND c.deleted_at IS NULL",&[&id,&owner]).await.map_err(err)?.ok_or_else(conversations::missing)?;
    serde_json::from_value(with_intent(row.get(0))).map_err(err)
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Action {
    id: i64,
    op: String,
    msg: Option<String>,
    rev: i32,
    #[serde(alias = "moduleId")]
    module_id: Option<i32>,
    new_version: Option<bool>,
    auto_develop: Option<bool>,
    ticket: Option<String>,
    expected_live: Option<i64>,
}
async fn action(
    State(db): State<Db>,
    Extension(me): Extension<Member>,
    Json(a): Json<Action>,
) -> Api<Json<i64>> {
    let permission = match a.op.as_str() {
        "publish" | "rollback" | "withdraw" => 4,
        "beta_pin" | "beta_verified" | "beta_pass" | "beta_fail" => 6,
        _ => 0,
    };
    me.check(permission)?;
    let _guard = if permission != 0 {
        Some(release::DECISIONS.lock().await)
    } else {
        None
    };
    if a.module_id.is_some() && !matches!(a.op.as_str(), "ask" | "publish") {
        return Err(err("仅发送消息或发布时可以选择业务模块"));
    }
    let mut t = if a.id == 0 && a.op == "ask" {
        Task {
            id: db
                .query_one("SELECT nextval('task_ids')", &[])
                .await
                .map_err(err)?
                .get(0),
            ..Default::default()
        }
    } else {
        load(&db, me.id, a.id).await?
    };
    if t.rev != a.rev {
        return Err(err("任务状态已变化"));
    }
    match a.op.as_str() {
        "ask" if t.status == "waiting" && t.testing() => t
            .answer_test(a.msg.as_deref().unwrap_or_default())
            .map_err(err)?,
        "ask" if t.status == "waiting" && t.review.is_some() => t
            .resolve(a.msg.as_deref().unwrap_or_default())
            .map_err(err)?,
        "ask"
            if t.status.is_empty()
                || matches!(
                    t.status.as_str(),
                    "chat" | "waiting" | "failed" | "done" | "terminated"
                ) =>
        {
            let m = a.msg.as_deref().unwrap_or("").trim();
            if m.is_empty() || m.len() > 12000 {
                return Err(err("需求不能为空或超过 12000 字节"));
            }
            let upgrade = a.new_version.unwrap_or(false);
            if upgrade && (t.status != "done" || t.module_id.is_none()) {
                return Err(err("请从已关联业务模块的完成版本发起升级"));
            }
            if (upgrade || (t.feature.is_some() && t.status != "done"))
                && t.module_id != a.module_id
            {
                return Err(err("同一功能的新版本不能切换模块"));
            }
            if matches!(t.status.as_str(), "done" | "terminated")
                || !t.git.branch.is_empty()
                || (t.status == "failed" && t.is_task && t.at > 0)
            {
                let feature = if t.status == "done" {
                    upgrade.then(|| t.feature_id())
                } else {
                    t.feature
                };
                if upgrade {
                    versions::verify(&t).await?;
                }
                let next = db
                    .query_one("SELECT nextval('task_ids')", &[])
                    .await
                    .map_err(err)?
                    .get(0);
                t = t.follow_up(next);
                t.feature = feature;
            }
            t.module_id = a.module_id;
            t.auto_develop = a.auto_develop.unwrap_or(false);
            t.ask(m)
        }
        "pause" | "resume" | "terminate" => t.control(&a.op).map_err(err)?,
        "confirm" => t.decide_proposal(None).map_err(err)?,
        "revise" => t
            .decide_proposal(Some(a.msg.as_deref().unwrap_or_default()))
            .map_err(err)?,
        "retry" if t.status == "failed" => {
            t.error.clear();
            t.status = "running".into();
            if t.is_task && !t.butler_pending {
                t.log("重新执行")
            }
        }
        "beta_pin" if t.status == "done" => {
            versions::verify(&t).await?;
            t.verified = None;
            t.log(&format!("BETA Pin → v{}，等待加载校验", t.id));
        }
        "beta_verified" if t.status == "done" => {
            let ticket = versions::ticket(&db, &t).await?;
            if a.ticket.as_deref() != Some(ticket.as_str()) {
                return Err(err("加载凭证失效，请重新加载 BETA"));
            }
            versions::verify(&t).await?;
            t.verified = Some(versions::hash(&t)?.to_owned());
            t.log(&format!("BETA 已加载 v{}，产物校验通过", t.id));
        }
        "beta_pass" | "beta_fail"
            if t.status == "done"
                && !t.published
                && (t.git.merged.is_empty() || t.qa_digest.is_none()) =>
        {
            versions::ticket(&db, &t).await?;
            versions::verify(&t).await?;
            t.check_report(versions::hash(&t)?).map_err(err)?;
            if t.verified.as_deref() != Some(versions::hash(&t)?) {
                return Err(err("请先加载并验证 BETA 运行版本"));
            }
            let op = if a.op == "beta_pass" {
                Op::Pass
            } else {
                Op::Fail
            };
            t.gate = None;
            release::apply(&db, me.id, &mut t, op).await?;
            t.qa_digest = if a.op == "beta_pass" {
                t.verified.clone()
            } else {
                t.verified = None;
                None
            };
        }
        "publish" | "rollback" if t.status == "done" => {
            let live = versions::current(&db, &t).await?;
            if live != a.expected_live || live == Some(t.id) {
                return Err(err("正式版已变化，请刷新后确认当前版本"));
            }
            if a.op == "rollback" && t.git.merged.is_empty() {
                return Err(err("只能回滚到曾经发布过的版本"));
            }
            if a.op == "publish" && t.published {
                return Err(err("请通过历史版本切换正式 Pin"));
            }
            versions::verify(&t).await?;
            t.check_report(versions::hash(&t)?).map_err(err)?;
            if t.qa_digest.as_deref() != Some(versions::hash(&t)?) {
                return Err(err("版本尚未通过质量测试"));
            }
            if t.git.merged.is_empty() {
                versions::ticket(&db, &t).await?;
                if t.verified != t.qa_digest {
                    return Err(err("请重新加载并验证 BETA 版本"));
                }
            }
            if let Some(module) = a.module_id {
                if t.module_id.is_some_and(|id| id != module) {
                    return Err(err("不能更改已关联的业务模块"));
                }
                t.module_id = Some(module);
            }
            release::publish(&db, &me, &mut t).await?;
            let from = live
                .map(|n| format!("v{n}"))
                .unwrap_or_else(|| "未上线".into());
            t.log(&format!(
                "{} · 正式 Pin {} → v{}",
                if a.op == "rollback" {
                    "历史版本切换"
                } else {
                    "发布"
                },
                from,
                t.id
            ));
        }
        "withdraw" if t.status == "done" && t.published => {
            t.published = false;
            t.gate = None;
            t.log(&format!("已撤回 v{} 发布", t.id))
        }
        _ => return Err(err("当前状态不支持此操作")),
    }
    if t.status == "running"
        && let Some(module_id) = t.module_id
    {
        t.module_context = Some(modules::business_context(&db, &me, module_id).await?);
    }
    if t.rev == 0 {
        t.rev = 1;
        let changed=if let Some(previous)=t.previous{
 db.execute("INSERT INTO tasks(id,rev,body,conversation_id)
  SELECT $1,1,$2,c.id FROM tasks p JOIN conversations c ON c.id=p.conversation_id
  WHERE p.id=$3 AND c.owner_id=$4 AND c.deleted_at IS NULL",&[&t.id,&json!(t),&previous,&me.id]).await
 }else{
 db.execute("WITH created AS (INSERT INTO conversations(id,owner_id) VALUES($1,$3) RETURNING id)
 INSERT INTO tasks(id,rev,body,conversation_id) SELECT id,1,$2,id FROM created",&[&t.id,&json!(t),&me.id]).await
 }.map_err(err)?;
        if changed == 0 {
            return Err(conversations::missing());
        }
    } else {
        save_action(&db, me.id, &mut t, &a.op).await?
    }
    let id = t.id;
    if t.status == "running" {
        tokio::spawn(run(db, me.id, t));
    }
    Ok(Json(id))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PriorityChange {
    id: i64,
    previous: i32,
    priority: i32,
}

// Scheduling metadata is independent of the agent's optimistic task revision.
async fn prioritize(
    State(db): State<Db>,
    Extension(me): Extension<Member>,
    Json(change): Json<PriorityChange>,
) -> Api<StatusCode> {
    me.check(5)?;
    if !(0..=3).contains(&change.priority) {
        return Err(err("优先级超出范围"));
    }
    let updated=db.execute("UPDATE tasks t SET priority=$1 FROM conversations c
        WHERE t.id=$2 AND t.conversation_id=c.id AND c.owner_id=$3 AND c.deleted_at IS NULL AND t.priority=$4
        AND coalesce((t.body->>'is_task')::boolean, NOT (t.body->>'status'='waiting' AND t.body->>'at'='0'))",
        &[&change.priority,&change.id,&me.id,&change.previous]).await.map_err(|_|err("无法调整优先级"))?;
    if updated != 1 {
        return Err(err("任务已变化，请刷新后重试"));
    }
    Ok(StatusCode::NO_CONTENT)
}
async fn list(State(db): State<Db>, Extension(me): Extension<Member>) -> Api<Json<Vec<Value>>> {
    if me.platforms.iter().all(|p| *p < 0 || *p == 3 || *p >= 7) {
        return Err((StatusCode::FORBIDDEN, "无权访问任务".into()));
    }
    Ok(Json(
        db.query(
            "SELECT (t.body-'html') || jsonb_build_object('priority',t.priority,
 'beta_pin',p.task_id,'live_pin',r.active_id,'conversation',c.id,'editRev',c.revision,'title',coalesce(c.custom_title,t.body->>'title'),
 'pinned',extract(epoch FROM c.pinned_at))
 FROM tasks t JOIN conversations c ON t.conversation_id=c.id
 LEFT JOIN beta_pins p ON p.feature_id=coalesce((t.body->>'feature')::bigint,t.id)
 LEFT JOIN active_module_releases r ON r.task_id=coalesce((t.body->>'feature')::bigint,t.id)
 WHERE c.owner_id=$1 AND c.deleted_at IS NULL ORDER BY t.id DESC",
            &[&me.id],
        )
        .await
        .map_err(err)?
        .iter()
        .filter_map(|r| project(&me, with_intent(r.get(0))))
        .collect(),
    ))
}
fn project(me: &Member, mut t: Value) -> Option<Value> {
    // Old tasks copied internal test events into the dialogue. Keep message indices stable.
    if let Some(messages) = t["chat"].as_array_mut() {
        for m in messages {
            if m["agent"] == 0
                && m["text"]
                    .as_str()
                    .is_some_and(|s| s.ends_with("请补充判定依据，确认后将继续协调。"))
            {
                m["text"] = json!("我会协调团队核对未通过的检查。");
                m["decision_prompt"] = json!(false);
            }
        }
    }
    let has = |i| me.platforms.contains(&i);
    if !has(0) {
        if t["is_task"] == false {
            return None;
        }
        t.as_object_mut()?.remove("lookup");
        t["chat"].as_array_mut()?.retain(|m| m["chat_only"] != true);
    }
    if let Some(module_id) = t["module_id"].as_i64()
        && !has(module_id as i32)
    {
        t["module_id"] = Value::Null;
        t["module_unavailable"] = json!(true);
        t["gate"] = Value::Null;
    }
    if !has(0) && !has(5) && !has(6) {
        t.as_object_mut()?.remove("suite");
    }
    if !has(0) && !has(5) {
        t.as_object_mut()?.remove("plan_review");
        if let Some(triage) = t
            .pointer_mut("/suite/triage")
            .and_then(Value::as_object_mut)
        {
            triage.remove("answers");
            triage.remove("brief");
        }
        t.as_object_mut()?.remove("review");
        t.as_object_mut()?.remove("board");
        if !has(1) && !has(2) && t["status"] != "done" {
            return None;
        }
        t["summary"] = Value::Null;
        t["error"] = Value::Null;
        t["chat"] = json!([{"time":t["chat"][0]["time"]}]);
        t["steps"] = json!([]);
    }
    if !has(1) {
        let logs = t["logs"].as_array_mut()?;
        if has(2) {
            logs.drain(..logs.len().saturating_sub(1));
        } else {
            logs.clear();
        }
    }
    if !has(4) {
        t["feature_name"] = Value::Null;
        t["published"] = Value::Null;
        t["gate"] = Value::Null;
    }
    Some(t)
}
#[derive(Deserialize)]
struct PageQuery {
    feature: Option<i64>,
    runtime: Option<bool>,
}
fn artifact_policy(ancestors: &str) -> String {
    format!(
        "sandbox allow-scripts; frame-ancestors {ancestors}; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; base-uri 'none'; form-action 'none'"
    )
}
async fn artifact_page(
    id: i64,
    digest: &str,
    embed: bool,
    ticket: Option<String>,
) -> Api<Response> {
    let html = versions::read(digest).await?;
    let mut r = Html(html).into_response();
    let h = r.headers_mut();
    h.insert("x-luna-build", id.into());
    h.insert("x-luna-sha256", digest.parse().map_err(err)?);
    if let Some(token) = ticket {
        h.insert("x-luna-ticket", token.parse().map_err(err)?);
    }
    let ancestors = if embed {
        h.insert(header::X_FRAME_OPTIONS, "SAMEORIGIN".parse().unwrap());
        "'self'"
    } else {
        "'none'"
    };
    h.insert(
        header::CONTENT_SECURITY_POLICY,
        artifact_policy(ancestors).parse().unwrap(),
    );
    Ok(r)
}
async fn page(
    State(db): State<Db>,
    Extension(me): Extension<Member>,
    Path((mode, id)): Path<(String, i64)>,
    Query(query): Query<PageQuery>,
) -> Api<Response> {
    if mode == "business" {
        let module = i32::try_from(id).map_err(|_| err("业务模块不存在"))?;
        modules::business_context(&db, &me, module).await?;
        let row=db.query_opt("SELECT active_id,digest FROM active_module_releases WHERE module_id=$1 AND ($2::bigint IS NULL OR task_id=$2) ORDER BY released_at DESC,task_id DESC LIMIT 1",&[&module,&query.feature]).await.map_err(err)?.ok_or_else(||(StatusCode::NOT_FOUND,"该功能未发布或已撤回".into()))?;
        return artifact_page(row.get(0), row.try_get(1).map_err(err)?, true, None).await;
    }
    me.check(if mode == "beta" { 6 } else { 4 })?;
    let t = load(&db, me.id, id).await?;
    if t.status != "done" || !(mode == "beta" || mode == "live" && t.published) {
        return Err(err("网页未开放"));
    }
    let ticket = if mode == "beta" && query.runtime == Some(true) {
        Some(versions::ticket(&db, &t).await?)
    } else {
        None
    };
    artifact_page(t.id, versions::hash(&t)?, false, ticket).await
}
#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let listener = tokio::net::TcpListener::bind(HOST).await?;

    let (client, conn) = tokio_postgres::Config::new()
        .host("127.0.0.1")
        .port(15432)
        .user("luna")
        .dbname("postgres")
        .password(std::fs::read(".runtime/key")?)
        .connect(NoTls)
        .await?;
    tokio::spawn(async move {
        if let Err(e) = conn.await {
            eprintln!("{e}");
            std::process::exit(1)
        }
    });
    #[cfg(test)]
    client
        .batch_execute("CREATE TEMP TABLE smoke_marker(i int); SET search_path TO pg_temp")
        .await?;
    client.batch_execute("CREATE SEQUENCE IF NOT EXISTS task_ids; CREATE TABLE IF NOT EXISTS tasks(id bigint PRIMARY KEY,rev int NOT NULL,body jsonb NOT NULL); UPDATE tasks SET body=body||jsonb_build_object('status','failed','error','服务重启，请重试当前步骤','rev',rev+1),rev=rev+1 WHERE body->>'status'='running';
    UPDATE tasks SET body=body||jsonb_build_object('status','paused','rev',rev+1),rev=rev+1 WHERE body->>'status'='pausing'").await?;
    config::init(&client).await?;
    agents::init(&client).await?;
    auth::init(&client).await?;
    conversations::init(&client).await?;
    release::backfill_names(&client).await?;
    versions::migrate(&client).await?;
    let db = Arc::new(client);
    let mut app = Router::new()
        .route("/api/agents", get(agents::list).post(agents::save))
        .route("/api/models", get(config::list).post(config::save))
        .route("/api/models/test", axum::routing::post(config::test))
        .route("/api/modules", axum::routing::post(modules::create))
        .route("/api/admin", get(access::directory).post(access::change))
        .route(
            "/api/conversations",
            axum::routing::post(conversations::change),
        )
        .route("/api/tasks", get(list).post(action))
        .route("/api/tasks/priority", axum::routing::post(prioritize))
        .route(
            "/api/github-release",
            get(github::review).post(github::publish),
        )
        .route("/api/components", get(components::list))
        .route("/api/versions", get(versions::warehouse))
        .route("/api/versions/{id}/verify", get(versions::check_build))
        .route("/{mode}/{id}", get(page));
    for (url, file, mime) in [
        ("/", "public/desktop.html", "text/html; charset=utf-8"),
        (
            "/workspace",
            "public/index.html",
            "text/html; charset=utf-8",
        ),
        ("/desktop.js", "public/desktop.js", "text/javascript"),
        ("/desktop.css", "public/desktop.css", "text/css"),
        ("/style.css", "public/style.css", "text/css"),
        ("/agents.js", "public/agents.js", "text/javascript"),
        ("/agents.css", "public/agents.css", "text/css"),
        ("/app.js", "public/app.js", "text/javascript"),
        ("/projects.js", "public/projects.js", "text/javascript"),
        ("/github.js", "public/github.js", "text/javascript"),
        ("/github.css", "public/github.css", "text/css"),
        ("/projects.css", "public/projects.css", "text/css"),
        ("/versions.js", "public/versions.js", "text/javascript"),
        ("/admin.js", "public/admin.js", "text/javascript"),
        ("/butler.svg", "public/butler.svg", "image/svg+xml"),
        ("/reviewer.svg", "public/reviewer.svg", "image/svg+xml"),
        ("/team.jpg", "public/team.jpg", "image/jpeg"),
    ] {
        app = app.route(
            url,
            get(move || async move {
                (
                    [
                        (header::CONTENT_TYPE, mime),
                        (
                            header::X_FRAME_OPTIONS,
                            if url == "/workspace" {
                                "SAMEORIGIN"
                            } else {
                                "DENY"
                            },
                        ),
                    ],
                    tokio::fs::read(file).await.unwrap_or_default(),
                )
            }),
        );
    }
    app = app
        .route_layer(middleware::from_fn_with_state(db.clone(), auth::require))
        .route("/api/session", get(auth::status).post(auth::login))
        .route("/login", axum::routing::post(auth::login_form))
        .route("/api/logout", axum::routing::post(auth::logout))
        .route("/api/busy", get(auth::busy));
    for (url, file, mime) in [
        ("/login", "public/login.html", "text/html; charset=utf-8"),
        ("/login.css", "public/login.css", "text/css"),
        ("/login.js", "public/login.js", "text/javascript"),
        ("/night.svg", "public/night.svg", "image/svg+xml"),
        ("/moonlight.jpg", "public/moonlight.jpg", "image/jpeg"),
        (
            "/icons.js",
            "node_modules/lucide/dist/umd/lucide.min.js",
            "text/javascript",
        ),
    ] {
        app = app.route(
            url,
            get(move || async move {
                (
                    [(header::CONTENT_TYPE, mime)],
                    tokio::fs::read(file).await.unwrap_or_default(),
                )
            }),
        )
    }
    let ready = db
        .query_opt("SELECT 1 FROM accounts WHERE id=1", &[])
        .await?
        .is_some();
    resume_technical_checks(&db).await?;
    network::start(listener, app.with_state(db), ready).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn chat_is_private_until_a_business_request() {
        let mut t = Task {
            module_id: Some(7),
            ..Default::default()
        };
        let mut reader = Member {
            id: 1,
            name: "test".into(),
            role: 2,
            platforms: vec![5],
        };
        t.ask("你好，今天天气怎样？");
        assert!(project(&reader, json!(t)).is_none());
        t.advance(r#"{"intent":"chat","reply":"你好！","ready":true}"#)
            .unwrap();
        assert!(t.butler_pending && t.model_role() == 4 && t.prompt().contains("Luna 管家"));
        assert_eq!(t.chat.len(), 1);
        t.advance("你好，今天想聊点什么？").unwrap();
        assert_eq!(t.chat[1]["agent"], 4);
        assert!(!t.is_task && t.steps.is_empty() && t.logs.is_empty());
        assert_eq!(t.status, "chat");
        assert!(project(&reader, json!(t)).is_none());
        reader.platforms = vec![0];
        assert_eq!(
            project(&reader, json!(t)).unwrap()["chat"]
                .as_array()
                .unwrap()
                .len(),
            2
        );
        t.ask("帮我做一个报表");
        assert!(t.prompt().contains("天气") && t.prompt().contains("今天想聊点什么"));
        t.advance(r#"{"intent":"clarify","reply":"报表展示哪些数据？","title":"报表"}"#)
            .unwrap();
        t.ask("谢谢你");
        t.advance(r#"{"intent":"chat","reply":"不用谢","title":"感谢"}"#)
            .unwrap();
        t.advance("不用谢").unwrap();
        assert_eq!(t.title, "报表");
        assert_eq!(t.status, "waiting");
        t.ask("展示销售额");
        t.advance(r#"{"intent":"develop","reply":"开始制作销售报表"}"#)
            .unwrap();
        assert!(t.is_task && t.at == 1);
        assert!(!t.prompt().contains("天气") && !t.prompt().contains("谢谢你"));
        reader.platforms = vec![5];
        let view = project(&reader, json!(t)).unwrap();
        assert!(!view["chat"].to_string().contains("天气"));
        assert!(view["chat"].to_string().contains("销售额"));
    }
    #[test]
    fn legacy_unclassified_messages_stay_in_history() {
        let old = with_intent(json!({"status":"waiting","at":0,"chat":[{"text":"hello"}]}));
        assert_eq!(old["is_task"], false);
        assert_eq!(old["chat"][0]["text"], "hello");
        assert_eq!(with_intent(json!({"status":"done"}))["is_task"], true);
    }
    #[test]
    fn business_context_reaches_every_role_but_only_id_is_stored() {
        let mut t = Task {
            module_id: Some(7),
            module_context: Some(json!({"name":"客户资料","description":"客户跟进记录"})),
            steps: vec!["任务".into(); 4],
            ..Default::default()
        };
        for at in 0..4 {
            t.at = at;
            assert!(t.prompt().contains("客户跟进记录"));
        }
        let body = json!(t);
        assert_eq!(body["module_id"], 7);
        assert!(body.get("module_context").is_none());
    }
    #[test]
    fn clarify_then_develop() {
        let mut t = Task::default();
        t.ask("网页");
        t.advance(r#"{"intent":"clarify","reply":"需要什么功能？"}"#)
            .unwrap();
        assert_eq!((&*t.status, t.at), ("waiting", 0));
        t.ask("计时");
        t.advance(r#"{"intent":"develop","title":"计时","reply":"收到"}"#)
            .unwrap();
        assert_eq!(t.chat.len(), 5);
        assert_eq!(t.chat[4]["agent"], 0);
        assert!(!t.prompt().contains("请副指挥梳理"));
        t.advance(&review::draft_fixture("需求")).unwrap();
        assert!(t.advance("[]").is_err());
        assert_eq!(t.chat.len(), 7);
        assert!(t.summary.contains("需求"));
        assert_eq!(t.model_role(), 5);
        for change in ["显示秒数", "", "从零开始显示秒数", "", ""] {
            t.advance(&review::checks_fixture(&t, change)).unwrap();
            if change == "显示秒数" {
                assert_eq!(t.model_role(), 1);
                assert!(t.prompt().contains("缺少单位"));
            }
            t = serde_json::from_value(json!(t)).unwrap();
        }
        assert_eq!(t.status, "confirming");
        assert!(t.advance(r#"["提前开发"]"#).is_err());
        assert!(t.git.branch.is_empty());
        assert!(t.decide_proposal(Some(" ")).is_err());
        t.decide_proposal(None).unwrap();
        assert!(t.decide_proposal(None).is_err());
        assert_eq!(t.at, 2);
        assert!(t.prompt().contains("从零开始显示秒数"));
        t.advance(r#"["界面","交互"]"#).unwrap();
        assert_eq!(t.steps.len(), 5);
        assert!(t.advance("不完整").is_err());
        t.advance("<html>first</html>").unwrap();
        assert!(t.prompt().contains("first"));
        t.advance("<html>last</html>").unwrap();
        assert_eq!(t.at, 5);
        assert_eq!(t.status, "done");
        assert_eq!(
            t.chat
                .iter()
                .filter_map(|m| m["agent"].as_u64())
                .collect::<Vec<_>>(),
            [0, 1, 0, 5, 1, 5, 1, 5, 0, 2, 0, 3]
        );
        assert!(t.chat[13]["text"].as_str().unwrap().contains("2. 交互"));
        assert!(!json!(t.chat).to_string().contains("<html>"));
        assert!(!t.published);
        assert_eq!(t.logs.last().unwrap()["role"], 3);
    }
    #[test]
    fn proposal_can_be_revised_or_explicitly_automated() {
        let mut t = Task::default();
        t.ask("制作库存页面");
        t.advance(r#"{"intent":"develop","reply":"收到"}"#).unwrap();
        let review = |t: &mut Task| {
            t.advance(&review::draft_fixture("初稿")).unwrap();
            for change in ["可查库存", "", ""] {
                t.advance(&review::checks_fixture(t, change)).unwrap();
            }
        };
        let mut auto: Task = serde_json::from_value(json!(t)).unwrap();
        auto.auto_develop = true;
        review(&mut auto);
        assert_eq!((auto.at, auto.status.as_str()), (2, "running"));
        review(&mut t);
        t.decide_proposal(Some("增加库存筛选")).unwrap();
        assert!(t.prompt().contains("增加库存筛选") && t.prompt().contains("可查库存"));
        assert!(t.decide_proposal(None).is_err());
        assert_eq!(t.model_role(), 0);
        t.advance(r#"{"intent":"develop","mode":"standard","reply":"增加筛选"}"#)
            .unwrap();
        review(&mut t);
        assert_eq!((t.proposal_no, t.status.as_str()), (2, "confirming"));
    }
    #[test]
    fn task_controls_respect_state_and_commit_boundary() {
        let mut t = Task::default();
        t.ask("开发库存页面");
        assert!(t.control("pause").is_err());
        t.advance(r#"{"intent":"develop","reply":"收到"}"#).unwrap();
        t.control("pause").unwrap();
        assert!(t.control("resume").is_err());
        t.status = "paused".into();
        t.control("resume").unwrap();
        assert_eq!(t.at, 1);
        t.at = t.steps.len();
        assert!(t.control("pause").is_err());
        assert!(t.control("terminate").is_err());
        t.status = "done".into();
        assert!(t.control("terminate").is_err());
        t.status = "paused".into();
        t.control("terminate").unwrap();
        assert!(t.control("resume").is_err());
        assert_eq!(t.status, "terminated");
    }
    #[test]
    fn unresolved_internal_review_blocks_planning_without_prompt() {
        let mut t = Task::default();
        t.ask("制作网页");
        t.advance(r#"{"intent":"develop","reply":"收到"}"#).unwrap();
        t.advance(&review::draft_fixture("初稿")).unwrap();
        t.auto_develop = true;
        let full = review::checks_fixture(&t, "");
        for n in 0..8 {
            if n == 4 {
                assert_eq!(t.model_role(), 0);
            }
            t.advance(&review::checks_fixture(&t, &format!("方案{n}")))
                .unwrap();
            if n == 1 {
                let snapshot = json!(t);
                assert!(t.advance(&full).is_err());
                assert_eq!(snapshot, json!(t));
            }
        }
        assert!(t.advance(&review::checks_fixture(&t, "方案8")).is_err());
        assert_ne!(t.status, "waiting");
        assert!(t.git.branch.is_empty());
        assert!(!t.chat.iter().any(|m| m["decision_prompt"] == true));
    }
    #[test]
    fn follow_up_keeps_context_and_is_unpublished() {
        let mut old = Task {
            id: 8,
            status: "done".into(),
            html: "<html>first</html>".into(),
            published: true,
            ..Default::default()
        };
        old.say(true, "做个计时器");
        let mut next = old.follow_up(9);
        next.ask("增加暂停按钮");
        assert_eq!(next.previous, Some(8));
        assert_eq!(next.id, 9);
        assert_eq!(next.chat.len(), 2);
        assert!(!next.published);
        assert!(next.html.contains("first"));
        assert_eq!(next.status, "running");
    }
    #[test]
    fn invalid_lookup_does_not_fall_back_to_memory() {
        let mut t = Task::default();
        t.ask("帮我查询");
        t.advance(r#"{"intent":"chat","lookup":{"kind":"web","query":"内部数据"}}"#)
            .unwrap();
        assert!(!t.butler_pending && !t.is_task);
        assert_eq!(t.status, "chat");
        assert_eq!(t.chat[1]["agent"], 4);
        assert!(t.chat[1]["text"].as_str().unwrap().contains("没有联网"));
    }
    #[test]
    fn invalid_answer_does_not_advance() {
        let mut t = Task::default();
        t.ask("test");
        assert!(t.advance("{}").is_err());
        assert_eq!(t.at, 0);
        assert_eq!(t.chat.len(), 1);
    }
}

#[test]
#[ignore = "Requires the local PostgreSQL instance and free port 3781"]
fn isolated_server() {
    main().unwrap()
}
#[cfg(test)]
#[tokio::test]
#[ignore = "Uses a private PostgreSQL temporary schema"]
async fn legacy_migration() {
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
    db.batch_execute(
        "CREATE TEMP TABLE administrator(username text,pass_hash text); SET search_path TO pg_temp;
 INSERT INTO administrator VALUES ('test','hash');
 CREATE TEMP TABLE sessions(token_hash bytea PRIMARY KEY,expires timestamptz NOT NULL);
 INSERT INTO sessions VALUES ('token',now()+interval '1 day')",
    )
    .await
    .unwrap();
    auth::init(&db).await.unwrap();
    auth::init(&db).await.unwrap();
    db.batch_execute("CREATE TEMP TABLE tasks(id bigint PRIMARY KEY,rev int,body jsonb);INSERT INTO tasks VALUES(7,1,'{}'),(8,1,'{\"previous\":7}')").await.unwrap();
    db.batch_execute("CREATE TEMP TABLE module_releases(module_id integer PRIMARY KEY,task_id bigint UNIQUE NOT NULL,version text NOT NULL,released_at timestamptz DEFAULT now());
        INSERT INTO module_releases(module_id,task_id,version) VALUES (7,7,'old')").await.unwrap();
    conversations::init(&db).await.unwrap();
    conversations::init(&db).await.unwrap();
    let old = json!({"module_id":7,"published":true,"status":"done","html":"<html>legacy</html>",
        "git":{"merged":"old","rejected":false,"commit":"abc","approved":"abc"},
        "gate":{"module_id":7,"commit":"abc"}});
    db.execute("UPDATE tasks SET body=$1 WHERE id=7", &[&old])
        .await
        .unwrap();
    versions::migrate(&db).await.unwrap();
    versions::migrate(&db).await.unwrap();
    let digest: String = db
        .query_one(
            "SELECT digest FROM active_module_releases WHERE task_id=7 AND active_id=7",
            &[],
        )
        .await
        .unwrap()
        .get(0);
    assert_eq!(
        versions::read(&digest).await.unwrap(),
        "<html>legacy</html>"
    );
    db.execute(
        "INSERT INTO module_releases(module_id,task_id,version) VALUES (7,8,'new')",
        &[],
    )
    .await
    .unwrap();
    assert_eq!(
        db.query("SELECT task_id FROM module_releases WHERE module_id=7", &[])
            .await
            .unwrap()
            .len(),
        2
    );
    let count:i64=db.query_one("SELECT count(*) FROM tasks JOIN conversations c ON c.id=conversation_id WHERE owner_id=1 AND conversation_id=7",&[]).await.unwrap().get(0);
    assert_eq!(count, 2);
    let r=db.query_one("SELECT a.username,a.pass_hash FROM accounts a JOIN sessions s ON a.id=s.account_id WHERE a.id=1 AND s.generation=a.generation AND a.enabled AND a.role_id=1",&[]).await.unwrap();
    assert_eq!(r.get::<_, String>(0), "test");
    assert_eq!(r.get::<_, String>(1), "hash");
}
#[test]
fn limited_feed() {
    let mut member = Member {
        id: 2,
        name: "test".into(),
        role: 2,
        platforms: vec![2],
    };
    let task = json!({"logs":[{"text":"old"},{"text":"current"}],"chat":[{"text":"secret","time":1}],"summary":"private","steps":["private"],"status":"running"});
    let data = project(&member, task.clone()).unwrap();
    assert_eq!(data["logs"], json!([{"text":"current"}]));
    assert!(data["chat"][0]["text"].is_null() && data["summary"].is_null());
    member.platforms = vec![4];
    assert!(project(&member, task).is_none());
}
