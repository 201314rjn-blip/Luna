use super::{Api, Db, Task, err};
use serde::{Deserialize, Serialize};
use std::{
    io::Write,
    path::PathBuf,
    process::{Command, Stdio},
};
use tokio::sync::Mutex;

// A single local service owns these refs. Serialize decisions through the DB save.
pub static DECISIONS: Mutex<()> = Mutex::const_new(());
static WRITES: Mutex<()> = Mutex::const_new(());
type Result<T> = std::result::Result<T, String>;

#[derive(Default, Clone, Serialize, Deserialize)]
pub struct Version {
    pub branch: String,
    pub base: String,
    pub commit: String,
    pub approved: String,
    pub rejected: bool,
    pub merged: String,
}

struct Repo(PathBuf);
impl Repo {
    fn git(&self, args: &[&str], input: &str) -> Result<String> {
        let mut command = Command::new("git");
        // Never discover the outer Luna checkout if a business repo is missing.
        command
            .env_remove("GIT_WORK_TREE")
            .env_remove("GIT_DIR")
            .env_remove("GIT_INDEX_FILE")
            .env_remove("GIT_OBJECT_DIRECTORY")
            .env_remove("GIT_COMMON_DIR");
        if args[0] != "init" {
            command.arg("--git-dir=.");
        }
        command
            .current_dir(&self.0)
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", "NUL")
            .env("GIT_TERMINAL_PROMPT", "0")
            .args([
                "-c",
                "user.name=Luna 技术官",
                "-c",
                "user.email=luna@localhost",
                "-c",
                "core.hooksPath=NUL",
            ])
            .args(args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000);
        }
        let mut child = command
            .spawn()
            .map_err(|_| "Git 启动失败，请检查本机 Git 和仓库路径")?;
        let sent = child.stdin.take().unwrap().write_all(input.as_bytes());
        let output = child.wait_with_output().map_err(|_| "Git 运行异常")?;
        if !output.status.success() || sent.is_err() {
            eprintln!(
                "Git {}: {}",
                args[0],
                String::from_utf8_lossy(&output.stderr)
            );
            return Err(format!("Git {} 失败，请检查仓库及分支状态", args[0]));
        }
        String::from_utf8(output.stdout).map_err(|_| "Git 输出编码错误".into())
    }
    fn oid(&self, args: &[&str], input: &str) -> Result<String> {
        Ok(self.git(args, input)?.trim().to_owned())
    }
    fn head(&self, name: &str) -> Result<String> {
        self.oid(&["rev-parse", "--verify", name], "")
    }
    fn start(&self, id: i64) -> Result<Version> {
        std::fs::create_dir_all(&self.0).map_err(|_| "无法创建业务仓库目录")?;
        if !self.0.join("HEAD").exists() {
            self.git(&["init", "--bare", "--initial-branch=main", "."], "")?;
        }
        let mut base = self.oid(
            &["for-each-ref", "--format=%(objectname)", "refs/heads/main"],
            "",
        )?;
        if base.is_empty() {
            let tree = self.oid(&["mktree"], "")?;
            base = self.oid(&["commit-tree", &tree], "初始化 Luna 业务网页")?;
            self.git(&["update-ref", "refs/heads/main", &base, ""], "")?;
        }
        let branch = format!("feature/task-{id}");
        let name = format!("refs/heads/{branch}");
        let existing = self.oid(&["for-each-ref", "--format=%(objectname)", &name], "")?;
        if existing.is_empty() {
            self.git(&["update-ref", &name, &base, ""], "")?;
        } else if existing != base {
            return Err("同名功能分支已存在，已保留原分支".into());
        }
        Ok(Version {
            branch,
            base,
            ..Default::default()
        })
    }
    fn commit(&self, v: &mut Version, html: &str, message: &str) -> Result<()> {
        let name = format!("refs/heads/{}", v.branch);
        let head = self.head(&name)?;
        let blob = self.oid(&["hash-object", "-w", "--stdin"], html)?;
        let tree = self.oid(&["mktree"], &format!("100644 blob {blob}\tindex.html\n"))?;
        if head == v.base {
            let commit = self.oid(&["commit-tree", &tree, "-p", &v.base], message)?;
            self.git(&["update-ref", &name, &commit, &v.base], "")?;
            v.commit = commit;
        } else if self.head(&format!("{head}^"))? == v.base
            && self.head(&format!("{head}^{{tree}}"))? == tree
        {
            v.commit = head;
        } else {
            return Err("功能分支已有其他提交，未覆盖原分支".into());
        }
        Ok(())
    }
    fn verify(&self, v: &Version, html: &str) -> Result<()> {
        if v.commit.is_empty()
            || self.head(&format!("refs/heads/{}", v.branch))? != v.commit
            || self.head(&format!("{}:index.html", v.commit))?
                != self.oid(&["hash-object", "--stdin"], html)?
        {
            return Err("分支或网页与 BETA 版本不一致，已阻止操作".into());
        }
        Ok(())
    }
    fn check(&self, v: &Version, html: &str) -> Result<(String, String)> {
        if v.approved.is_empty() || v.approved != v.commit || v.rejected {
            return Err("请先在 BETA 平台测试通过当前提交".into());
        }
        self.verify(v, html)?;
        let main = self.head("refs/heads/main")?;
        let tree = self.head(&format!("{}^{{tree}}", v.commit))?;
        if main != v.base {
            // Recover a successful ref update if the following SQL save was interrupted.
            let parents = self.oid(&["show", "-s", "--format=%P", &main], "")?;
            if parents == format!("{} {}", v.base, v.commit)
                && self.head(&format!("{main}^{{tree}}"))? == tree
                && (v.merged.is_empty() || v.merged == main)
            {
                return Ok((main, tree));
            }
            return Err("main 已更新，index.html 可能冲突。已保留功能分支，请基于最新 main 新建需求并重新测试。".into());
        }
        if !v.merged.is_empty() {
            return Err("main 已变更，无法重新发布旧版本".into());
        }
        Ok((main, tree))
    }
    fn merge(&self, v: &mut Version, html: &str) -> Result<()> {
        let (main, tree) = self.check(v, html)?;
        if main != v.base {
            v.merged = main;
            return Ok(());
        }
        // With an unchanged first parent the feature tree is the exact merge result.
        let merge = self.oid(
            &["commit-tree", &tree, "-p", &main, "-p", &v.commit],
            &format!("合并 {} · BETA 测试通过", v.branch),
        )?;
        self.git(&["update-ref", "refs/heads/main", &merge, &main], "")?;
        v.merged = merge;
        Ok(())
    }
}

#[derive(Clone, Copy)]
pub enum Op {
    Start,
    Commit,
    Pass,
    Fail,
    Check,
    Publish,
}

#[derive(Serialize, Deserialize, PartialEq, Eq)]
pub struct Gate {
    module_id: i32,
    commit: String,
    previous: Option<String>,
}

pub async fn gate(db: &Db, me: &super::access::Member, t: &mut Task, publish: bool) -> Api<()> {
    let module_id = t
        .module_id
        .ok_or_else(|| err("请先在对话中选择业务模块并完成开发"))?;
    let module = super::modules::business_context(db, me, module_id).await?;
    let html = t.html.trim().to_ascii_lowercase();
    if t.at != t.steps.len()
        || t.steps.len() < 4
        || !t.error.is_empty()
        || !html.contains("<html")
        || !html.ends_with("</html>")
    {
        return Err(err("开发步骤或网页源码不完整，无法发布"));
    }
    let v = &t.git;
    if v.branch != format!("feature/task-{}", t.id)
        || v.commit.is_empty()
        || v.approved != v.commit
        || v.rejected
    {
        return Err(err("请先在 BETA 平台测试通过当前提交"));
    }
    let previous = db
        .query_opt(
            "SELECT version FROM active_module_releases WHERE module_id=$1",
            &[&module_id],
        )
        .await
        .map_err(err)?
        .map(|row| row.get(0));
    let candidate = Gate {
        module_id,
        commit: v.commit.clone(),
        previous,
    };
    if publish && t.gate.as_ref() != Some(&candidate) {
        return Err(err("请先检查发布门控，目标版本变化后需重新检查"));
    }
    apply(db, me.id, t, if publish { Op::Publish } else { Op::Check }).await?;
    t.gate = Some(candidate);
    if publish {
        t.published = true;
        t.log(&format!(
            "正式版已发布至「{}」",
            module["name"].as_str().unwrap_or_default()
        ));
    }
    Ok(())
}

pub async fn apply(db: &Db, owner: i32, t: &mut Task, op: Op) -> Api<()> {
    let id = t.id;
    let conversation: i64 = db
        .query_one("SELECT conversation_id FROM tasks WHERE id=$1", &[&id])
        .await
        .map_err(err)?
        .get(0);
    #[cfg(test)]
    let root = format!(".runtime/test-git-{}", std::process::id());
    #[cfg(not(test))]
    let root = ".runtime/git".to_string();
    let repo =
        Repo(PathBuf::from(root).join(format!("user-{owner}/conversation-{conversation}.git")));
    let mut v = t.git.clone();
    let html = t.html.clone();
    let message = format!(
        "任务 #{id} · {}",
        t.title.lines().next().unwrap_or_default()
    );
    let _guard = WRITES.lock().await;
    let (version, source) = tokio::task::spawn_blocking(move || -> Result<_> {
        let mut source = None;
        if v.branch.is_empty() {
            v = repo.start(id)?;
            if matches!(op, Op::Start) {
                source = Some(
                    if repo
                        .git(&["ls-tree", &v.base, "index.html"], "")?
                        .is_empty()
                    {
                        String::new()
                    } else {
                        repo.git(&["show", &format!("{}:index.html", v.base)], "")?
                    },
                );
            }
        }
        if !matches!(op, Op::Start) && v.commit.is_empty() {
            repo.commit(&mut v, &html, &message)?;
        }
        match op {
            Op::Pass | Op::Fail => {
                repo.verify(&v, &html)?;
                v.rejected = matches!(op, Op::Fail);
                v.approved = if v.rejected {
                    String::new()
                } else {
                    v.commit.clone()
                };
            }
            Op::Check => {
                repo.check(&v, &html)?;
            }
            Op::Publish => repo.merge(&mut v, &html)?,
            _ => {}
        }
        Ok((v, source))
    })
    .await
    .map_err(err)?
    .map_err(err)?;
    if let Some(html) = source
        && t.at == 3
    {
        t.html = html;
    }
    t.git = version;
    let event = match op {
        Op::Start => format!("从 main 创建 {}", t.git.branch),
        Op::Commit => format!("自动提交 {} · {}", t.git.branch, &t.git.commit[..8]),
        Op::Pass => "BETA 测试通过".into(),
        Op::Fail => "BETA 测试未通过，保留功能分支".into(),
        Op::Check => format!("发布门控通过 · {}", &t.git.commit[..8]),
        Op::Publish => format!("已合并到 main · {}", &t.git.merged[..8]),
    };
    t.log(&event);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn release_only_the_reviewed_tree() {
        let dir = std::env::temp_dir().join(format!(
            "luna-release-{}-{}",
            std::process::id(),
            super::super::now()
        ));
        let repo = Repo(dir.clone());
        let mut a = repo.start(11).unwrap();
        let mut b = repo.start(12).unwrap();
        assert_eq!(a.base, b.base);
        let page = "<html>第一版\r\n</html>";
        repo.commit(&mut a, page, "第一版").unwrap();
        let mut interrupted = a.clone();
        interrupted.commit.clear();
        repo.commit(&mut interrupted, page, "重试").unwrap();
        assert_eq!(interrupted.commit, a.commit);
        repo.commit(&mut b, "other", "另一个分支").unwrap();
        assert!(repo.merge(&mut a, page).is_err());
        a.rejected = true;
        a.approved = a.commit.clone();
        assert!(repo.merge(&mut a, page).is_err());
        assert_eq!(repo.head("main").unwrap(), a.base);
        assert_eq!(repo.head(&a.branch).unwrap(), a.commit);
        a.rejected = false;
        assert!(repo.merge(&mut a, "tampered").is_err());
        repo.check(&a, page).unwrap();
        assert_eq!(repo.head("main").unwrap(), a.base);
        repo.merge(&mut a, page).unwrap();
        assert_eq!(repo.git(&["show", "main:index.html"], "").unwrap(), page);
        assert_eq!(repo.head("main^1").unwrap(), a.base);
        assert_eq!(repo.head("main^2").unwrap(), a.commit);
        repo.merge(&mut a, page).unwrap();
        b.approved = b.commit.clone();
        assert!(repo.merge(&mut b, "other").is_err());
        assert_eq!(repo.head(&b.branch).unwrap(), b.commit);
        assert_eq!(repo.start(13).unwrap().base, a.merged);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
