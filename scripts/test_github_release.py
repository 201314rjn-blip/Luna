"""Offline tests. Both remotes are disposable local bare repositories."""
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from github_release import Gateway, Stop, record


class Sandbox:
    REPO = "demo/dev"

    def __init__(self, home):
        self.HOME = home
        self.STATE = home / "state.json"
        self.ROOT = self.COPY = home / "copy"
        self.URL = str(home / "dev.git")
        self.live = str(home / "live.git")
        self.rev(home, "init", "-q", "-b", "main", "copy")
        self.rev(home, "init", "--bare", "-q", "-b", "main", self.URL)
        self.rev(home, "init", "--bare", "-q", "-b", "main", self.live)
        self.rev(self.COPY, "remote", "add", "origin", self.URL)

    def git(self, repo, *args):
        return subprocess.check_output(["git","-c","user.name=Tester","-c","user.email=test@localhost",
            "-c","core.hooksPath=NUL","-c","core.autocrlf=false",*args],cwd=repo,
            env={k:v for k,v in os.environ.items() if not k.startswith("GIT_")},stderr=subprocess.PIPE)

    def rev(self, repo, *args):
        return self.git(repo,*args).decode().strip()

    def files(self, repo, ref):
        return {"demo.txt": self.rev(repo,"rev-parse",ref+":demo.txt")}

    def log(self, line):
        pass

    def snapshot(self, source):
        return self.rev(self.COPY,"rev-parse",source+"^{tree}")

    def commit(self, text):
        (self.COPY/"demo.txt").write_text(text,encoding="utf8")
        self.rev(self.COPY,"add","demo.txt")
        self.rev(self.COPY,"commit","-m","fixture")
        return self.rev(self.COPY,"rev-parse","main")


class ReviewTest(unittest.TestCase):
    def test_snapshot(self):
        with tempfile.TemporaryDirectory() as d:
            s=Sandbox(Path(d))
            base=s.commit("old\n")
            s.rev(s.COPY,"push",s.live,"main")
            s.rev(s.COPY,"push","origin","main:released")
            binary=s.commit("private intermediate\0\n")
            tip=s.commit("new Binary files marker inside source\n")
            s.rev(s.COPY,"push","origin","main")
            record(s.STATE,dict(source=tip,target=tip))
            record(s.HOME/"public.json",dict(name="demo/live",id=1))
            g=Gateway(s)
            g.dest=s.live
            with self.assertRaises(Stop):
                g.changes(base,binary)
            record(g.release,dict(public=base,private=base))
            g.verify_remote=lambda:(g.refs(s.URL),g.refs(s.live)["main"])
            diff=g.run()["files"][0]
            self.assertEqual((diff["added"],diff["removed"]),(1,1))
            self.assertIn("+new",diff["patch"])
            self.assertNotIn("private intermediate",diff["patch"])
            for args in [(base,base),(tip,tip)]:
                with self.assertRaises(Stop):
                    g.run(args)
            with patch.object(s,"snapshot",return_value="mismatch"),self.assertRaises(Stop):
                g.run((tip,base))
            self.assertEqual(g.refs(s.live)["main"],base)
            with patch.object(g,"finish",side_effect=OSError),self.assertRaises(OSError):
                g.run((tip,base))
            live=g.refs(s.live)["main"]
            self.assertNotEqual(live,tip)
            self.assertEqual(s.rev(s.live,"rev-parse","main^"),base)
            self.assertEqual(s.rev(s.live,"rev-parse","main^{tree}"),s.snapshot(tip))
            self.assertEqual(g.run()["files"],[])
            self.assertEqual(g.refs(s.URL)["released"],tip)
            with self.assertRaises(Stop):
                g.run((tip,base))
            self.assertEqual(g.refs(s.live)["main"],live)


if __name__=="__main__":
    unittest.main()
