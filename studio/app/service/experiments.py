"""The experiment a queue runs (./wf queue → pipeline/queue.sh), seen from the studio: every build of its plan with its
state and verdict, and the experiments waiting after it (<jobs>/queue.next, one name per line).

The queue is the bg.sh job "queue" (also registered by a copy's queue.sh through WF_STUDIO_JOBS): its command line names
queue.sh and the experiment. The plan comes from `queue.sh <experiment> --dry`; the builds already made are the run
folders whose run-info.json names the experiment, started since the queue, in order.
"""
from __future__ import annotations

import json
import os
import re
import time
from typing import Optional

from ..domain import Experiment, ExperimentBuild
from .context import Ctx
from .worlds import RUN_RX

QUEUE_JOB = "queue"
# "  3. examples/sheets/koschei.txt koschei Koschei ksh  WF_BUILDER=staged WF_REPEAT=1 ..."
PLAN_RX = re.compile(r"^\s*(\d+)\.\s+(\S+)\s+(\S+)\s+\S+\s+\S+\s*(.*)$")


class ExperimentsService:
    def __init__(self, ctx: Ctx):
        self.ctx = ctx
        self._plans: dict[tuple, list[ExperimentBuild]] = {}

    def current(self) -> Optional[Experiment]:
        """The running (or last) experiment and the ones waiting; None when there is neither."""
        nxt = self._waiting()
        st = self.ctx.infra.units.state(QUEUE_JOB)
        script, name = _script_and_name(st.description if st else "")
        if not st or not name:
            return Experiment(next=nxt, next_info=[self._about("", n) for n in nxt]) if nxt else None
        builds = [ExperimentBuild(**b.__dict__) for b in self._plan(script, name, st.since)]
        runs = self._runs(name, st.since)
        for i, b in enumerate(builds):
            if i < len(runs):
                b.run_dir, b.verdict = runs[i]
                b.state = "done" if b.verdict else ("running" if st.running else "not run")
            else:
                b.state = "waiting" if st.running else "not run"
        waiting = [n for n in nxt if n != name or not st.running]
        return Experiment(name, st.running, st.since, builds, waiting, [self._about(script, n) for n in waiting])

    def _about(self, script: str, name: str) -> dict:
        """A waiting experiment in one line: how many builds, which sheets (from its plan, by the same queue.sh)."""
        bs = self._plan(script or os.path.join(self.ctx.settings.bench, "queue.sh"), name, "next")
        sheets = list(dict.fromkeys(b.sheet.removesuffix(".txt") for b in bs))
        return {"name": name, "builds": len(bs), "sheets": sheets}

    # ── parts ──
    def _waiting(self) -> list[str]:
        f, p = self.ctx.infra.files, os.path.join(self.ctx.settings.jobs_dir, "queue.next")
        if not f.exists(p):
            return []
        try:
            lines = f.read_text(p).splitlines()
        except OSError:
            return []
        return [l.strip() for l in lines if l.strip() and not l.strip().startswith("#")]

    def _plan(self, script: str, name: str, since: Optional[float]) -> list[ExperimentBuild]:
        """The builds of `queue.sh <name> --dry` (asked once per queue start)."""
        key = (script, name, since)
        now = self.ctx.infra.host.now()
        if key in self._plans and now - self._plans[key][0] > 60:      # a plan edited while its queue runs shows within a minute
            del self._plans[key]
        if key not in self._plans:
            r = self.ctx.infra.shell.run([script, name, "--dry"], timeout=30) if script else None  # by name: the copy's experiments/
            out = []
            for line in (r.out.splitlines() if r and r.ok else []):
                m = PLAN_RX.match(line)
                if m:
                    out.append(ExperimentBuild(int(m.group(1)), os.path.basename(m.group(2)), m.group(3),
                                               " ".join(w for w in m.group(4).split() if not w.startswith("WF_REPEAT="))))
            if len(self._plans) > 20:
                self._plans.clear()
            self._plans[key] = (now, out)
        return self._plans[key][1]

    def _runs(self, name: str, since: Optional[float]) -> list[tuple[str, str]]:
        """(run folder, verdict or "") of this experiment's builds since the queue started, oldest first."""
        f, root = self.ctx.infra.files, self.ctx.settings.runs_dir
        year = time.localtime(since or self.ctx.infra.host.now()).tm_year
        out = []
        for d in sorted(f.listdir(root)):
            m = RUN_RX.match(d)
            if not m:
                continue
            if since:
                try:
                    t = time.mktime((year, int(m.group(1)), int(m.group(2)), int(m.group(3)), int(m.group(4)), 0, 0, 0, -1))
                except (OverflowError, ValueError):
                    continue
                if t < since - 120:
                    continue
            try:
                info = json.loads(f.read_text(os.path.join(root, d, "run-info.json")))
            except (OSError, ValueError):
                continue
            if info.get("experiment") != name:
                continue
            verdict = ""
            sp = os.path.join(root, d, "score.json")
            if f.exists(sp):
                try:
                    verdict = str(json.loads(f.read_text(sp)).get("verdict") or "?")
                except (OSError, ValueError):
                    verdict = "?"
            out.append((d, verdict))
        return out


def _script_and_name(cmd: str) -> tuple[str, str]:
    """'…/pipeline/queue.sh wordless' → ('…/pipeline/queue.sh', 'wordless')."""
    parts = cmd.split()
    for i, p in enumerate(parts):
        if p.endswith("queue.sh") and i + 1 < len(parts):
            arg = parts[i + 1]          # a name, an experiment folder or a plan file (named as pipeline/queue.sh names it)
            if "/" in arg:
                arg = os.path.basename(os.path.dirname(arg)) if arg.endswith("/plan.txt") else os.path.basename(arg.rstrip("/")).removesuffix(".txt")
            return p, arg
    return "", ""
