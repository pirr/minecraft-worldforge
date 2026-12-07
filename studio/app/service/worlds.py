"""Worlds: the runs in pibench/runs — list and a card per run (verdict, plan, reviews)."""
from __future__ import annotations

import json
import os
import re
import time
from typing import Optional

from ..domain import NotFound, PlanStep, Review, RunDetail, RunSummary
from .catalog import Catalog
from .context import Ctx

RUN_RX = re.compile(r"^(\d{2})(\d{2})-(\d{2})(\d{2})-([a-zA-Z0-9._-]+)$")


class WorldsService:
    def __init__(self, ctx: Ctx, catalog: Catalog):
        self.ctx, self.catalog = ctx, catalog
        self._cache: dict[str, tuple[tuple, RunSummary]] = {}

    def _path(self, run: str) -> str:
        if not RUN_RX.match(run or ""):
            raise NotFound(f"Нет прогона «{run}»")
        p = os.path.join(self.ctx.settings.runs_dir, run)
        st = self.ctx.infra.files.stat(p)
        if not st or not st.is_dir:
            raise NotFound(f"Нет прогона «{run}»")
        return p

    def _json(self, path: str) -> Optional[dict]:
        f = self.ctx.infra.files
        if not f.exists(path):
            return None
        try:
            d = json.loads(f.read_text(path))
            return d if isinstance(d, dict) else None
        except ValueError:
            return None

    def _txt(self, path: str) -> str:
        f = self.ctx.infra.files
        return f.read_text(path).strip() if f.exists(path) else ""

    def run_in_progress(self, since: float) -> Optional[str]:
        """Newest run dir started at/after `since` (by its name, local time) that has no score.json yet."""
        f = self.ctx.infra.files
        year = time.localtime(since).tm_year
        best = None
        for name in f.listdir(self.ctx.settings.runs_dir):
            m = RUN_RX.match(name)
            if not m:
                continue
            try:
                t = time.mktime((year, int(m.group(1)), int(m.group(2)), int(m.group(3)), int(m.group(4)), 0, 0, 0, -1))
            except (OverflowError, ValueError):
                continue
            if t < since - 120 or f.exists(os.path.join(self.ctx.settings.runs_dir, name, "score.json")):
                continue
            if best is None or name > best:
                best = name
        return best or self._touched_since(since)

    def _touched_since(self, since: float, last: int = 30) -> Optional[str]:
        """The run a unit is working on without creating a new one (e.g. a review of a finished world):
        among the newest `last` runs, the one whose own files changed most recently, after `since`."""
        f = self.ctx.infra.files
        best, best_t = None, since
        for name in sorted((n for n in f.listdir(self.ctx.settings.runs_dir) if RUN_RX.match(n)), reverse=True)[:last]:
            p = os.path.join(self.ctx.settings.runs_dir, name)
            for x in ["", *f.listdir(p)]:
                st = f.stat(os.path.join(p, x))
                if st and st.modified >= best_t:
                    best, best_t = name, st.modified
        return best

    def run_path(self, run: str) -> str:
        return self._path(run)

    # ── list ──
    def list(self, studio_only: bool = False) -> list[RunSummary]:
        f = self.ctx.infra.files
        out = []
        for name in f.listdir(self.ctx.settings.runs_dir):
            if not RUN_RX.match(name):
                continue
            p = os.path.join(self.ctx.settings.runs_dir, name)
            key = tuple((s.modified if (s := f.stat(os.path.join(p, x))) else 0)
                        for x in ("", "score.json", "plan.json", "world.tar.gz", "wall-seconds.txt"))
            hit = self._cache.get(name)
            if hit and hit[0] == key:
                summ = hit[1]
            else:
                summ = self._summary(name, p)
                self._cache[name] = (key, summ)
            if studio_only and not summ.studio:
                continue
            out.append(summ)
        return sorted(out, key=lambda r: r.dir, reverse=True)

    def _summary(self, name: str, p: str) -> RunSummary:
        f = self.ctx.infra.files
        m = RUN_RX.match(name)
        st = f.stat(p)
        year = time.localtime(st.modified).tm_year if st else time.localtime().tm_year
        date = f"{year}-{m.group(1)}-{m.group(2)} {m.group(3)}:{m.group(4)}"
        tag = m.group(5)
        wid = tag[len("world-"):] if tag.startswith("world-") else None
        score = self._json(os.path.join(p, "score.json")) or {}
        plan = self._json(os.path.join(p, "plan.json")) or {}
        title = ((plan.get("world") or {}).get("title") or "").strip()
        if not title:
            sheet = self._txt(os.path.join(p, "sheet.txt"))
            mm = re.search(r"^WORLD:\s*(.+?)(?:\s{2,}SOURCE:.*)?$", sheet, re.M)
            title = mm.group(1).strip() if mm else tag
        minutes = None
        ws = self._txt(os.path.join(p, "wall-seconds.txt"))
        if ws.isdigit():
            minutes = round(int(ws) / 60, 1)
            pws = self._txt(os.path.join(p, "planner", "wall-seconds.txt"))
            if pws.isdigit():
                minutes = round(minutes + int(pws) / 60, 1)
        reviews = self._reviews(p)
        rs = reviews[-1].mean_step if reviews else None
        return RunSummary(name, date, title, wid, wid is not None, score.get("verdict") or ("идёт…" if not score else "?"),
                          minutes, f.exists(os.path.join(p, "world.tar.gz")), rs)

    def _reviews(self, p: str) -> list[Review]:
        out = []
        for rp in self.ctx.infra.files.glob(os.path.join(p, "review-world-*.json")):
            d = self._json(rp) or {}
            rv = d.get("review") or {}
            cr = rv.get("creativity") or {}
            out.append(Review(
                file=os.path.basename(rp),
                creativity=cr.get("score") if isinstance(cr, dict) else None,
                creativity_why=(cr.get("why") or "") if isinstance(cr, dict) else "",
                verdict=str(rv.get("verdict") or ""),
                mean_step=d.get("mean_step"),
                steps=[{"id": s.get("id"), "total": s.get("total"), "why": s.get("why")}
                       for s in rv.get("steps") or [] if isinstance(s, dict)],
                issues=[{k: i.get(k) for k in ("severity", "stage", "what", "fix")}
                        for i in rv.get("issues") or [] if isinstance(i, dict)],
            ))
        return sorted(out, key=lambda r: int(re.sub(r"\D", "", r.file) or 0))

    # ── card ──
    def get(self, run: str) -> RunDetail:
        p = self._path(run)
        s = self._summary(run, p)
        score = self._json(os.path.join(p, "score.json")) or {}
        plan = self._json(os.path.join(p, "plan.json")) or {}
        rewards = plan.get("rewards") or {}
        steps = []
        for st in plan.get("steps") or []:
            if not isinstance(st, dict):
                continue
            mid = str(st.get("mechanic") or "")
            steps.append(PlanStep(str(st.get("id") or ""), str(st.get("sheet") or ""), mid,
                                  self.catalog.mechanic_name(mid), str(st.get("short") or ""), str(st.get("story") or ""),
                                  bool(st.get("needsTwo")), rewards.get(st.get("id")) if isinstance(rewards, dict) else None))
        side = plan.get("side") or []
        sheet = self._txt(os.path.join(p, "sheet.txt")) or None
        return RunDetail(**vars(s), pitch=str((plan.get("world") or {}).get("pitch") or ""),
                         checks=score.get("checks") or {}, steps=steps,
                         riddles=[r for r in plan.get("riddles") or [] if isinstance(r, dict)],
                         twist=plan.get("twist") if isinstance(plan.get("twist"), dict) else None,
                         side=side if isinstance(side, list) else [side],
                         finale=plan.get("finale") if isinstance(plan.get("finale"), dict) else None,
                         reviews=self._reviews(p), sheet_text=sheet)
