# Luna 本地 Git 工作流程

在 PowerShell 中进入 项目根目录。主线是 `main`。每项新功能都从已验证的主线创建独立分支。以下以 `feature/chat-search` 为例。

## 开始开发

先用 `git status -sb` 检查当前分支。如果有未完成的修改，先按下一节保存，再切换。

```powershell
git switch main
git switch -c feature/chat-search main
git branch -vv
```

## 保存进度并切回主线

检查变更后按文件暂存。示例中的路径要换成实际改动的文件。未完成的工作也可以提交到功能分支。

```powershell
git status -sb
git diff
git add -- public/app.js public/style.css
git diff --cached
git commit -m "保存对话搜索的开发进度"
git status -sb
```

确认应保留的修改都已提交，再执行下列命令。切换分支会保留功能分支的提交。

```powershell
git switch main
cargo test --locked
npm.cmd run smoke
```

继续开发时执行 `git switch feature/chat-search`。如果临时不想提交，可在功能分支执行 `git stash push -u -m "对话搜索暂存"`，切回该分支后先用 `git stash list` 核对，再用 `git stash apply 'stash@{0}'` 恢复对应条目。

## 验证并合并

在功能分支完成修改并提交，运行相关测试。通过后再切回主线复核差异并合并。

```powershell
git switch main
git diff --stat main...feature/chat-search
git merge --no-ff feature/chat-search -m "合并对话搜索功能"
cargo test --locked
npm.cmd run smoke
git log --graph --oneline --decorate -6
git status -sb
```

遇到冲突时用 `git status` 查看冲突文件。逐处核对双方改动，解决后用 `git add` 暂存已处理的文件，再执行 `git merge --continue`。如果暂时无法确定处理方式，在本次合并开始前工作区干净的前提下，可用 `git merge --abort` 退回合并前。

## 维护者的发布流程

维护者的开发机在合并到 `main` 后，将脱敏快照同步到私有开发仓库的 `main`。本地原始提交和功能分支不会自动公开。同步失败可在开发机执行 `git luna-sync` 重试。

1. 用初始管理员账号在开发机本地登录 Luna，打开「发布平台 → GitHub 开源发布」。此账号需要发布平台权限。
2. 刷新对比，核对私有版和开源版的主线编号，逐个查看文件变更、敏感数据和测试结果。未点击发布前，变更仅保留在私有仓库。
3. 确认后点击「审核通过并发布」。系统重新检查仓库身份、两端主线、脱敏快照及发布基线。检查通过后，以上次公开提交为父提交发布快照，核对远端并更新私有仓库的 `released` 分支。若操作中断，先刷新对比核实结果。

审核已移至 Luna 本机服务。GitHub 评论不再触发发布。任一主线出现独立修改时流程会停止，需先核对差异。此流程依赖开发机的 Git 凭据、Python 3、私有同步钩子和 `.git/luna-sync` 下的仓库配置。克隆源码不会自动授权或启用发布。

## 本机运行注意事项

公开仓库不包含本机同步钩子。合并或提交之前，请检查文件内容及提交历史，确保没有密钥、数据库、个人资料或真实业务数据。请使用虚构数据复现问题。

- 网页文件由本机服务直接读取。切换分支后，刷新浏览器即可看到当前工作区的页面。Rust 服务需重新构建并重启才能切换后端版本。
- `npm.cmd run smoke` 需要服务正在运行，默认验证登录入口和匿名访问限制。完整验证方式见 [README](README.md)。
- Git 保存源码和配置模板。数据库、密钥和运行时文件在忽略范围内，切换分支不会回滚数据库。涉及数据迁移时单独备份。
