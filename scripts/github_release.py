"""GitHub review bridge. Credentials and repository bindings stay on this host."""
import contextlib
import json
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HOME = Path(__file__).resolve().parents[1] / ".git/luna-sync"
sys.path.insert(0, str(HOME))


class Stop(Exception):
    pass


def check(condition, message):
    if not condition:
        raise Stop(message)


def read(path):
    return json.loads(path.read_text(encoding="utf8"))


def record(path, state):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(state), encoding="ascii")
    tmp.replace(path)


class Gateway:
    def __init__(self, sync):
        self.s = sync
        self.config = read(sync.HOME / "public.json")
        self.dest = "https://github.com/" + self.config["name"] + ".git"
        self.release = sync.HOME / "release.json"

    def git(self, *args):
        return self.s.rev(self.s.COPY, *args)

    def refs(self, url):
        rows = self.git("ls-remote", url, "refs/heads/main", "refs/heads/released")
        return {ref.split("/")[-1]: sha for sha, ref in map(str.split, rows.splitlines())}

    def verify_remote(self):
        s = self.s
        check(self.git("remote", "get-url", "--push", "--all", "origin") == s.URL
              and self.git("ls-remote", "--get-url", self.dest) == self.dest,
              "仓库地址已变化，请检查本机配置。")
        with ThreadPoolExecutor(4) as pool:
            private = pool.submit(s.private)
            public = pool.submit(s.api, self.config["name"])
            dev = pool.submit(self.refs, s.URL)
            live = pool.submit(self.refs, self.dest)
            private.result()
            info = public.result()
            check(info["id"] == self.config["id"] and info["full_name"] == self.config["name"]
                  and info["visibility"] == "public" and info["private"] is False,
                  "开源仓库身份或可见性不符。")
            return dev.result(), live.result()["main"]

    def changes(self, base, tip):
        s = self.s
        old, new = [s.files(s.COPY, sha) for sha in (base, tip)]
        names = sorted(k for k in old.keys() | new.keys() if old.get(k) != new.get(k))
        check(len(names) <= 300, "变更文件过多，请分批审核。")
        result = []
        total = 0
        for name in names:
            raw = s.git(s.COPY, "--literal-pathspecs", "diff", "--no-color", "--no-ext-diff",
                        "--no-textconv", "--no-renames", base, tip, "--", name)
            total += len(raw)
            check(total <= 2_000_000 and b"\nBinary files " not in raw,
                  "包含二进制或超大差异，无法完整展示，已禁止发布。")
            lines = raw.decode("utf8").split("\n")
            start = next((i for i, line in enumerate(lines) if line.startswith("@@")), len(lines))
            result.append(dict(name=name, kind="新增" if name not in old else "删除" if name not in new else "修改",
                               added=sum(line.startswith("+") for line in lines[start:]),
                               removed=sum(line.startswith("-") for line in lines[start:]),
                               patch="\n".join(lines[start:] if start < len(lines) else lines)))
        return result

    def run(self, approval=None):
        s = self.s
        state, last = read(s.STATE), read(self.release)
        dev, live = self.verify_remote()
        tip, base = state["target"], last["public"]
        # A previous push may have succeeded even if the network reply was lost.
        if last.get("candidate") == live:
            self.finish(last["for"], live, dev)
            last, base = read(self.release), live
            dev["released"] = last["private"]
        check(live == base, "开源主线有独立修改，已阻止覆盖。请先核对并同步基线。")
        check(dev.get("released") == last["private"], "上次发布记录不一致，请核对发布基线。")
        check("pending" not in state and dev.get("main") == tip == self.git("rev-parse", "main")
              and s.rev(s.ROOT, "rev-parse", "refs/heads/main") == state["source"],
              "私有主线尚未同步，请在开发机执行 git luna-sync 后刷新。")
        files = self.changes(base, tip)
        if approval is None:
            return dict(private=tip, public=base, source=s.REPO, destination=self.config["name"], files=files)
        check(approval == (tip, base) and files, "版本已变化或没有可发布的变更，请刷新后重新审核。")
        tree = s.snapshot(state["source"])
        check(tree == self.git("rev-parse", tip+"^{tree}"), "脱敏结果与审核版本不一致，禁止发布。")
        new = self.git("commit-tree", tree, "-p", base, "-m", "Release reviewed Luna snapshot")
        record(self.release, {**last, "candidate":new, "for":tip})
        check(self.refs(s.URL) == dev and self.refs(self.dest)["main"] == base
              and s.rev(s.ROOT,"rev-parse","refs/heads/main") == state["source"],
              "审核期间版本已变化，请刷新后重新审核。")
        s.log("Luna owner #1 approved "+tip+" against "+base)
        self.git("push", "--porcelain", self.dest, new+":refs/heads/main")
        check(self.refs(self.dest)["main"] == new, "公开提交尚未核实，请刷新检查结果。")
        self.finish(tip, new, dev)
        return dict(private=tip,public=new,source=s.REPO,destination=self.config["name"],files=[])

    def finish(self, tip, live, dev):
        check(self.git("rev-parse",live+"^{tree}") == self.git("rev-parse",tip+"^{tree}"),
              "发布快照校验失败。")
        if dev.get("released") != tip:
            self.git("push", "--porcelain", "origin", tip+":refs/heads/released")
            check(self.refs(self.s.URL).get("released") == tip, "公开版本已更新，发布记录待恢复。")
        record(self.release, {"public":live,"private":tip})
        self.s.log("verified public release "+live+" from "+tip)


if __name__ == "__main__":
    try:
        import msvcrt
        import sync
        args=sys.argv[1:]
        check(args == ["review"] or (len(args)==3 and args[0]=="approve"), "操作无效。")
        with (HOME/"lock").open("a+b") as lock, contextlib.redirect_stdout(sys.stderr):
            msvcrt.locking(lock.fileno(),msvcrt.LK_LOCK,1)
            result=Gateway(sync).run(None if args==["review"] else tuple(args[1:]))
    except Stop as e:
        result={"error":str(e)}
    except Exception:
        result={"error":"无法核实 GitHub 状态，请检查联网、Git 登录和同步配置后刷新。"}
    print(json.dumps(result))
