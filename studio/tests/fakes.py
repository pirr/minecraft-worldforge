"""In-memory fakes of the infra ports: no background jobs, docker or real pipeline needed."""
from __future__ import annotations

import io
import json
import os
import tarfile
from dataclasses import dataclass, field

from app.config import Settings
from app.infra import ContainerInfo, FileStat, LocalFiles, ShellResult, UnitState
from app.service import Infra, build_services


class FakeUnits:
    def __init__(self):
        self.units: dict[str, UnitState] = {}
        self.started: list[tuple[str, list, dict]] = []
        self.stopped: list[str] = []
        self.on_start = None          # callback(name, argv, log_path)
        self.refuse = None            # error text: start() fails like bg.sh would

    def list_active(self, pattern):
        import fnmatch
        p = pattern.removesuffix(".service")
        return [u for n, u in self.units.items() if fnmatch.fnmatch(n, p) and u.running]

    def state(self, name):
        return self.units.get(name)

    def start(self, name, argv, *, cwd, log_path, env=None):
        if name in self.units and self.units[name].running:
            raise RuntimeError(f"busy: {name} is running")
        if self.refuse:
            raise RuntimeError(self.refuse)
        self.units[name] = UnitState(name, "active", "running")
        self.started.append((name, list(argv), dict(env or {})))
        if self.on_start:
            self.on_start(name, argv, log_path)

    def stop(self, name):
        self.stopped.append(name)
        self.units.pop(name, None)

    # test helpers
    def run_unit(self, name, description="", since=None):
        self.units[name] = UnitState(name, "active", "running", description=description, since=since)

    def finish(self, name):
        self.units.pop(name, None)


class FakeShell:
    def __init__(self):
        self.calls: list[tuple[list, dict]] = []
        self.handlers = []      # (predicate(argv) -> bool, fn(argv, env) -> ShellResult)

    def run(self, argv, *, cwd=None, env=None, timeout=60):
        self.calls.append((list(argv), dict(env or {})))
        for pred, fn in self.handlers:
            if pred(argv):
                return fn(argv, env or {})
        return ShellResult(0, "")


class FakeDocker:
    def __init__(self):
        self.list: list[ContainerInfo] = []
        self.execs: list[tuple[str, list]] = []
        self.log_text = ""

    def containers(self, name_regex):
        import re
        return [c for c in self.list if re.fullmatch(name_regex, c.name)]

    def exec(self, name, argv, timeout=20):
        self.execs.append((name, argv))
        return 0, ""

    def logs_since(self, name, since, timeout=20):
        return self.log_text


class FakeHost:
    def __init__(self):
        self.t = 1_765_000_000.0
        self.mem = (31000, 25000)
        self.gpu_v = (1200, 0, 55.0, 16311)
        self.cpu_v = (12.5, 16, 61.2, "Fake CPU")

    def memory_mb(self):
        return self.mem

    def gpu(self):
        return self.gpu_v

    def cpu(self):
        return self.cpu_v

    def now(self):
        return self.t


SHEET = """WORLD: Тестовый мир   SOURCE: сказка   LANGUAGE: ru
PITCH: про тест.
SIZE: один регион.
FINALE: бой.

REGION 1: Поляна (~12 min)  FAMILIES: EXPLORE
  Arrival: поляна.
  1. Ключ — M1: найти ключ.
  2. Мост — M2: два рычага.
  3. Река — M11: прыжки.
  Twist: поворот.
  4. Бой — M3: волны.
  Side: колоски.
  Payoff: броня.
"""

MECH_SRC = '''
MECH = {
    "M1": ("lock and key", "EXPLORE"), "M2": ("two levers", "COOP"), "M3": ("hold the zone", "FIGHT"),
    "M6": ("riddle", "PUZZLE"), "M11": ("parkour", "MOVE"),
}
'''


@dataclass
class World:
    """A temporary bench tree + fakes + wired services."""
    root: str
    settings: Settings
    units: FakeUnits = field(default_factory=FakeUnits)
    shell: FakeShell = field(default_factory=FakeShell)
    docker: FakeDocker = field(default_factory=FakeDocker)
    host: FakeHost = field(default_factory=FakeHost)
    svc: object = None

    def write(self, rel, text):
        p = os.path.join(self.settings.bench, rel)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "w", encoding="utf-8") as f:
            f.write(text)
        return p

    def make_run(self, name, verdict="PASS", plan=None, world_id="khavro", tar=True, reviews=()):
        R = f"runs/{name}"
        if verdict:
            self.write(f"{R}/score.json", json.dumps({"verdict": verdict, "checks": {"playthrough": "6 passed, 0 failed"}}))
        self.write(f"{R}/plan.json", json.dumps(plan or {
            "world": {"title": "Хаврошечка", "pitch": "pitch"},
            "steps": [{"id": "klyuch", "sheet": "1", "mechanic": "M1", "short": "Найди ключ", "needsTwo": False},
                      {"id": "most", "sheet": "2", "mechanic": "M2", "short": "Два рычага", "needsTwo": True}],
            "riddles": [{"question": "Что растёт вверх корнями?", "answer": "Ёлка"}],
            "twist": {"what": "яблоко сорвано"}, "rewards": {"klyuch": "меч"},
            "finale": {"victory": "Победа!"}, "side": [{"id": "koloski"}]}, ensure_ascii=False))
        self.write(f"{R}/wall-seconds.txt", "1200")
        for i, r in enumerate(reviews, 1):
            self.write(f"{R}/review-world-{i}.json", json.dumps(r, ensure_ascii=False))
        if tar:
            p = os.path.join(self.settings.runs_dir, name, "world.tar.gz")
            with tarfile.open(p, "w:gz") as t:
                for d in (f"addon/{world_id}_bp/",):
                    ti = tarfile.TarInfo(d.rstrip("/"))
                    ti.type = tarfile.DIRTYPE
                    t.addfile(ti)
                data = b"{}"
                ti = tarfile.TarInfo(f"addon/{world_id}_bp/manifest.json")
                ti.size = len(data)
                t.addfile(ti, io.BytesIO(data))
        return os.path.join(self.settings.runs_dir, name)


def make_world(tmp_path) -> World:
    bench = os.path.join(tmp_path, "pipeline")
    data = os.path.join(tmp_path, "data")
    s = Settings(bench=bench, data=data, status_ttl=0, min_mem_model_mb=16000, model_label="ollama: qwen")
    w = World(str(tmp_path), s)
    w.write("sheets/sheetgen.py", MECH_SRC)
    w.write("sheets/tales.txt", "# comment\nКолобок | уходит от зверей\nРепка | тянут репку\n")
    w.write("sheets-user/khavroshechka.txt", SHEET)
    os.makedirs(s.logs_dir, exist_ok=True)
    with open(os.path.join(s.logs_dir, "build.log"), "w") as f:
        f.write("old log line\n")
    os.makedirs(s.runs_dir, exist_ok=True)
    infra = Infra(units=w.units, shell=w.shell, files=LocalFiles([bench, data]), docker=w.docker, host=w.host,
                  sleep=lambda _s: None)
    w.svc = build_services(infra, s)
    return w
