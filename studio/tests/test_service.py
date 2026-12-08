"""service layer with fake infra."""
import json
import os

import pytest

from app.domain import (BuildRequest, Invalid, JobKind, JobState, NewSheetRequest,
                        NotFound, Refused, SheetSource, UnitKind)
from app.infra import ContainerInfo
from tests.fakes import SHEET, make_world


@pytest.fixture
def w(tmp_path):
    return make_world(tmp_path)


# ── status ──
def test_status_classifies_units_and_busy(w):
    w.units.run_unit("build")
    w.units.run_unit("something-else")
    st = w.svc.status.get(fresh=True)
    assert [(u.name, u.kind) for u in st.units] == [("build", UnitKind.BUILD)]
    assert st.bench_busy and "собирается" in st.busy_reason
    assert st.strata.state == "ollama: qwen"
    assert st.mem_available_mb == 25000 and st.gpu.used_mb == 1200 and st.gpu.temp_c == 55.0
    assert st.cpu.util_pct == 12.5 and st.cpu.cores == 16 and st.cpu.temp_c == 61.2


def test_experiment_queue_blocks_studio_jobs(w):
    import time as _t
    w.units.run_unit("queue", "/x/pipeline/queue.sh baseline")
    st = w.svc.status.get(fresh=True)
    assert [(u.name, u.kind) for u in st.units] == [("queue", UnitKind.BENCH)] and "эксперимент" in st.busy_reason
    # the build it runs now: its run and stage, as for a build
    w.make_run("1207-2000-world-terem", verdict=None)
    w.write("runs/1207-2000-world-terem/phases.txt", "== 20:00:00 planner: writing the plan\n")
    w.units.finish("queue"); w.units.run_unit("queue", "/x/pipeline/queue.sh baseline", _t.mktime((2026, 12, 7, 19, 59, 0, 0, 0, -1)))
    [u] = w.svc.status.get(fresh=True).units
    assert u.run_dir == "1207-2000-world-terem" and u.stage == "план" and u.stage_detail == "сценарист пишет план"
    with pytest.raises(Refused):
        w.svc.builds.start(_req())


def test_status_free_and_play_server(w):
    w.docker.list = [ContainerInfo("mc-khavroplay-test", "running", "Up"), ContainerInfo("mc-other-test", "running", "Up")]
    st = w.svc.status.get(fresh=True)
    assert not st.bench_busy and st.busy_reason is None
    assert st.play.running and st.play.world_id == "khavro" and st.play.container == "mc-khavroplay-test"


# ── catalog ──
def test_catalog(w):
    ids = [m.id for m in w.svc.catalog.mechanics()]
    assert ids == ["M1", "M2", "M3", "M6", "M11"]
    assert w.svc.catalog.mechanic_name("M6").startswith("загадка")
    assert [t.title for t in w.svc.catalog.tales()] == ["Колобок", "Репка"]


# ── sheets ──
def test_sheet_list_get_save_delete(w):
    [s] = w.svc.sheets.list()
    assert s.name == "khavroshechka" and s.title == "Тестовый мир" and s.mechanics == ["M1", "M2", "M3", "M11"]
    sh = w.svc.sheets.get("khavroshechka")
    assert sh.problems == []
    w.svc.sheets.save("khavroshechka", SHEET.replace("Тестовый", "Новый"))
    assert w.svc.sheets.get("khavroshechka").title == "Новый мир"
    w.svc.sheets.save("mine", "WORLD: x\n", create=True)
    assert "нет поля PITCH:" in w.svc.sheets.get("mine").problems
    with pytest.raises(Invalid):
        w.svc.sheets.save("mine", "x", create=True)
    w.svc.sheets.delete("mine")
    with pytest.raises(NotFound):
        w.svc.sheets.get("mine")


def test_sheet_name_is_checked(w):
    for bad in ("../etc", "Big", "a b", ""):
        with pytest.raises(Invalid):
            w.svc.sheets.get(bad)


def test_new_sheet_from_tale_starts_unit(w):
    job = w.svc.sheets.create(NewSheetRequest("kolobok", SheetSource.TALE, tale_index=0, mechanics=["m6", "M1"]))
    name, argv, _ = w.units.started[0]
    assert name == "sheet"
    assert argv[0].endswith("pipeline/sheet-job.sh") and argv[1].endswith("sheets-user/kolobok.txt")
    assert argv[2:] == ["tale", "0", "M6,M1"]
    assert job.state == JobState.QUEUED and job.kind == JobKind.SHEET
    # while it runs the sheet is listed as busy
    assert any(s.name == "kolobok" and s.busy for s in w.svc.sheets.list())
    # the unit ends: sheet written, log says rc=0 → done
    w.write("sheets-user/kolobok.txt", SHEET)
    with open(job.log_path, "a") as f:
        f.write("== 2026-12-06 20:00:00 done rc=0\n")
    w.units.finish("sheet")
    w.host.t += 60
    w.svc.jobs.refresh()
    j = w.svc.jobs.get(job.id)
    assert j.state == JobState.DONE and j.result == "kolobok"


def test_new_sheet_story_and_book(w):
    text = "Мой рассказ\n" + "Жил-был кот. " * 40
    w.svc.sheets.create(NewSheetRequest("kot", SheetSource.STORY, text=text))
    _, argv, _ = w.units.started[0]
    assert argv[2] == "story" and os.path.exists(argv[3]) and open(argv[3]).read().startswith("Мой рассказ")
    w.units.finish("sheet")
    w.svc.sheets.create(NewSheetRequest("book", SheetSource.BOOK, text=text * 10, episode="глава 3"))
    _, argv, _ = w.units.started[1]
    assert argv[2] == "book" and argv[-1] == "глава 3"


def test_new_sheet_validation(w):
    with pytest.raises(Invalid) as e:
        w.svc.sheets.create(NewSheetRequest("khavroshechka", SheetSource.TALE, tale_index=9, mechanics=["M99"]))
    assert set(e.value.details) == {"name", "tale_index", "mechanics"}
    with pytest.raises(Invalid):
        w.svc.sheets.create(NewSheetRequest("short", SheetSource.STORY, text="коротко"))
    assert not w.units.started


def test_new_sheet_refused_when_bench_busy_or_low_memory(w):
    w.units.run_unit("build")
    with pytest.raises(Refused) as e:
        w.svc.sheets.create(NewSheetRequest("kolobok", SheetSource.TALE, tale_index=0))
    assert e.value.code == "busy"
    w.units.finish("build")
    w.host.mem = (31000, 3000)
    with pytest.raises(Refused) as e:
        w.svc.sheets.create(NewSheetRequest("kolobok", SheetSource.TALE, tale_index=0))
    assert e.value.code == "low_memory"
    w.svc.sheets.create(NewSheetRequest("kolobok", SheetSource.TALE, tale_index=0, force=True))
    assert w.units.started


def test_failed_sheet(w):
    job = w.svc.sheets.create(NewSheetRequest("kolobok", SheetSource.TALE, tale_index=0))
    with open(job.log_path, "a") as f:
        f.write("Strata did not start\n")
    w.units.finish("sheet")
    w.host.t += 60
    w.svc.jobs.refresh()
    assert w.svc.jobs.get(job.id).state == JobState.FAILED


def test_stop_sheet_stops_model_when_idle(w, monkeypatch):
    monkeypatch.setenv("WF_LLM_STOP", "docker stop llm")
    job = w.svc.sheets.create(NewSheetRequest("kolobok", SheetSource.TALE, tale_index=0))
    w.svc.stop_job(job.id)
    assert w.units.stopped == ["sheet"]
    assert (["bash", "-c", "docker stop llm"], {}) in w.shell.calls
    assert w.svc.jobs.get(job.id).state == JobState.STOPPED


# ── builds ──
def _req(**kw):
    d = dict(sheet="khavroshechka", world_id="khavro", name="Khavro", prefix="khv")
    d.update(kw)
    return BuildRequest(**d)


def test_build_validation(w):
    e = w.svc.builds.validate(_req(world_id="Bad id", name="lower", prefix="kh"))
    assert set(e) == {"world_id", "name", "prefix"}
    assert "world_id" in w.svc.builds.validate(_req(world_id="play"))
    assert w.svc.builds.validate(_req()) == {}


def test_build_suggest(w):
    w.make_run("1206-1000-world-khavroshechk")
    s = w.svc.builds.suggest("khavroshechka")
    assert s.world_id == "khavroshec2" and s.name == "Khavroshec2" and len(s.prefix) == 3
    assert "khavroshechk" in s.taken_ids


def test_build_start_progress_finish(w):
    w.make_run("1205-0900-world-khavro")          # an older build of the same id
    job = w.svc.builds.start(_req(builder="staged", play_after=True))
    name, argv, env = w.units.started[-1]
    assert name == "build" and argv[0].endswith("build-world.sh")
    assert argv[1].endswith("sheets-user/khavroshechka.txt") and argv[2:] == ["khavro", "Khavro", "khv"]
    assert env == {"WF_BUILDER": "staged", "WF_PLAY": "1"}
    assert job.log_offset == len("old log line\n")

    p = w.svc.builds.progress(job.id)
    assert p.run_dir is None and p.stage == "запуск"
    # the run starts: planner (the phases are the "== <time> <phase>" lines of build-world.sh in the job log)
    log = os.path.join(w.settings.logs_dir, "build.log")
    mark = lambda text: open(log, "a").write(text + "\n")
    R = "runs/1206-2100-world-khavro"
    w.write(f"{R}/planner/log.txt", "planner 1 exit 0\n")
    mark("== 21:00:00 planner: writing the plan")
    p = w.svc.builds.progress(job.id)
    assert p.run_dir == "1206-2100-world-khavro" and p.stage == "план" and p.stage_detail == "сценарист пишет план"
    assert p.timeline == [{"t": "21:00:00", "text": "сценарист пишет план"}]
    # staged build: the map agent is working; its last tool call is shown
    w.write(f"{R}/plan.json", "{}")
    mark("== 21:03:00 builder (staged): building the world")
    w.write(f"{R}/stages/map-1/prompt.txt", "…")
    call = {"type": "toolCall", "name": "bash", "arguments": {"command": "cd /slot; node tools/worldkit/lint.mjs addon/x_bp"}}
    w.write(f"{R}/stages/map-1/session/a.jsonl", json.dumps({"timestamp": "2026-12-06T21:05:00Z", "message": {"role": "assistant", "content": [call]}}) + "\n")
    w.write(f"{R}/events.jsonl", json.dumps({"event": "new-world"}) + "\n")
    p = w.svc.builds.progress(job.id)
    assert p.stage == "сборка: карта" and p.stage_detail.startswith("попытка 1, агент работает")
    assert p.now == "команда: node tools/worldkit/lint.mjs addon/x_bp"
    # the agent ended: its stage check runs
    w.write(f"{R}/events.jsonl", json.dumps({"event": "new-world"}) + "\n" +
            json.dumps({"stage": "map", "attempt": 1, "event": "agent end", "min": 2.7}) + "\n")
    p = w.svc.builds.progress(job.id)
    assert p.stage == "сборка: карта" and "проверка этапа" in p.stage_detail and p.stages[0]["stage"] == "map"
    # the independent check
    w.write(f"{R}/exit-code.txt", "0")
    w.write(f"{R}/review-auto.txt", "\n===== lint (21:40:00)\n\n===== agent playthrough (one bot) (21:42:00)\n")
    p = w.svc.builds.progress(job.id)
    assert p.stage == "независимая проверка" and p.stage_detail == "бот проходит мир по сценарию"
    # log of this job only
    text, _ = w.svc.jobs.read_log(job.id)
    assert text.startswith("== 21:00:00 planner")
    # done
    w.write(f"{R}/score.json", json.dumps({"verdict": "PASS"}))
    w.units.finish("build")
    w.host.t += 600
    w.svc.jobs.refresh()
    j = w.svc.jobs.get(job.id)
    assert j.state == JobState.DONE and j.result == "PASS" and j.run_dir == "1206-2100-world-khavro"


def test_build_refused_when_busy(w):
    w.units.run_unit("sheet")
    with pytest.raises(Refused) as e:
        w.svc.builds.start(_req())
    assert "лист" in e.value.message
    assert not w.units.started


def test_build_refused_by_script(w):
    w.units.refuse = "bg.sh start build: busy: build is running (pid 42)"
    with pytest.raises(Refused) as e:
        w.svc.builds.start(_req())
    assert e.value.code == "busy"


def test_build_rejects_bad_sheet(w):
    w.svc.sheets.save("bad", "WORLD: x\n", create=True)
    with pytest.raises(Invalid):
        w.svc.builds.start(_req(sheet="bad"))


def test_stop_build_cleans_only_its_things(w):
    job = w.svc.builds.start(_req())
    w.docker.list = [ContainerInfo("mc-khavro-test", "running", "Up"), ContainerInfo("mc-other-test", "running", "Up")]
    w.svc.stop_job(job.id)
    assert "build" in w.units.stopped
    rm = [a for a, _ in w.shell.calls if a[:2] == ["docker", "rm"]]
    assert rm == [["docker", "rm", "-f", "mc-khavro-test"]]
    assert w.svc.jobs.get(job.id).state == JobState.STOPPED


def test_finished_job_is_not_stopped(w):
    w.units.run_unit("build")
    job = w.svc.jobs.add(JobKind.BUILD, "build", {"world_id": "x"}, "/dev/null")
    job.state = JobState.DONE
    with pytest.raises(Refused):
        w.svc.stop_job(job.id)
    assert w.units.stopped == []


def test_jobs_survive_restart(w, tmp_path):
    job = w.svc.sheets.create(NewSheetRequest("kolobok", SheetSource.TALE, tale_index=0))
    from app.service import build_services
    svc2 = build_services(w.svc.status.ctx.infra, w.settings)
    j = svc2.jobs.get(job.id)
    assert j.kind == JobKind.SHEET and j.active


# ── worlds ──
REVIEW = {"mean_step": 15.5, "review": {"creativity": {"score": 5, "why": "колорит"}, "verdict": "ok",
                                         "steps": [{"id": "klyuch", "total": 15, "why": "мнимый поиск"}],
                                         "issues": [{"severity": "high", "stage": "story", "what": "коротко", "fix": "добавить"}]}}


def test_worlds_list_and_card(w):
    w.make_run("1206-1739-strata-low-v7a-khavro-r1", reviews=[REVIEW])
    w.make_run("1206-2100-world-sadko", verdict="BUILDS", world_id="sadko", tar=False)
    lst = w.svc.worlds.list()
    assert [r.dir for r in lst] == ["1206-2100-world-sadko", "1206-1739-strata-low-v7a-khavro-r1"]
    assert lst[0].studio and lst[0].world_id == "sadko" and not lst[0].playable
    assert lst[1].verdict == "PASS" and lst[1].minutes == 20.0 and lst[1].review_score == 15.5
    assert [r.dir for r in w.svc.worlds.list(studio_only=True)] == ["1206-2100-world-sadko"]
    d = w.svc.worlds.get("1206-1739-strata-low-v7a-khavro-r1")
    assert d.title == "Хаврошечка" and d.steps[0].mechanic_name == "замок и ключ" and d.steps[0].reward == "меч"
    assert d.steps[1].needs_two and d.riddles[0]["answer"] == "Ёлка" and d.twist["what"]
    assert d.reviews[0].creativity == 5 and d.reviews[0].issues[0]["severity"] == "high"
    with pytest.raises(NotFound):
        w.svc.worlds.get("../../etc")


# ── play ──
def test_play_starts_unit(w):
    w.make_run("1206-1739-strata-low-v7a-khavro-r1")
    job = w.svc.play.play("1206-1739-strata-low-v7a-khavro-r1")
    name, argv, _ = w.units.started[0]
    assert name == "play" and argv[0].endswith("play-world.sh") and argv[1].endswith("khavro-r1")
    assert job.params["world_id"] == "khavro"
    with open(job.log_path, "a") as f:
        f.write('play server mc-khavroplay-test is up: on the LAN look for "KhavroTest" (port 19742).\n')
    w.units.finish("play")
    w.host.t += 300
    w.docker.list = [ContainerInfo("mc-khavroplay-test", "running", "Up")]
    st = w.svc.status.get(fresh=True)
    assert st.play.run_dir == "1206-1739-strata-low-v7a-khavro-r1" and st.play.lan_name == "KhavroTest"


def test_play_asks_when_players_online(w):
    w.make_run("1206-1739-strata-low-v7a-khavro-r1")
    w.docker.list = [ContainerInfo("mc-oldplay-test", "running", "Up")]
    w.docker.log_text = "[INFO] There are 2/10 players online:\nAlex, Masha\n"
    with pytest.raises(Refused) as e:
        w.svc.play.play("1206-1739-strata-low-v7a-khavro-r1")
    assert e.value.code == "players_online" and e.value.details["names"] == ["Alex", "Masha"]
    assert w.docker.execs == [("mc-oldplay-test", ["send-command", "list"])]
    with pytest.raises(Refused):
        w.svc.play.stop()
    w.svc.play.play("1206-1739-strata-low-v7a-khavro-r1", confirm=True)
    assert w.units.started


def test_play_stop_when_nobody_online(w):
    w.docker.list = [ContainerInfo("mc-oldplay-test", "running", "Up")]
    w.docker.log_text = "There are 0/10 players online:\n"
    w.svc.play.stop()
    assert any(a[0].endswith("play-world.sh") and a[1] == "stop" for a, _ in w.shell.calls)


def test_play_refuses_low_memory_and_no_world(w):
    w.make_run("1206-1739-strata-low-v7a-khavro-r1")
    w.make_run("1206-1800-world-notar", tar=False)
    with pytest.raises(Invalid):
        w.svc.play.play("1206-1800-world-notar")
    w.host.mem = (31000, 1000)
    with pytest.raises(Refused) as e:
        w.svc.play.play("1206-1739-strata-low-v7a-khavro-r1")
    assert e.value.code == "low_memory"


# ── infra: host readings from fake /proc and /sys ──
def test_linux_host_cpu_and_temps(tmp_path):
    from app.infra import LinuxHost, ShellResult
    proc, sys_ = tmp_path / "proc", tmp_path / "sys"
    proc.mkdir()
    (proc / "cpuinfo").write_text("processor\t: 0\nmodel name\t: AMD Ryzen 7 5800X 8-Core Processor\n")
    for i, (name, temps) in enumerate([("nvme", {"temp1": ("Composite", 49850)}),
                                       ("k10temp", {"temp1": ("Tctl", 65250), "temp3": ("Tccd1", 56000)})]):
        h = sys_ / "class" / "hwmon" / f"hwmon{i}"
        h.mkdir(parents=True)
        (h / "name").write_text(name + "\n")
        for t, (label, v) in temps.items():
            (h / f"{t}_label").write_text(label + "\n")
            (h / f"{t}_input").write_text(f"{v}\n")

    class Sh:
        def run(self, argv, **kw):
            return ShellResult(0, "15250, 89, 68, 16311\n")
    host = LinuxHost(Sh(), proc=str(proc), sys=str(sys_))
    (proc / "stat").write_text("cpu  100 0 100 800 0 0 0 0 0 0\n")
    pct, cores, temp, model = host.cpu()
    assert pct is None and temp == 65.2 and model.startswith("AMD Ryzen") and cores >= 1
    (proc / "stat").write_text("cpu  150 0 150 900 0 0 0 0 0 0\n")   # +100 busy, +100 idle
    assert host.cpu()[0] == 50.0
    assert host.gpu() == (15250, 89, 68.0, 16311)


def test_status_details_of_host_units(w):
    import time as _t
    since = _t.mktime((2026, 12, 6, 20, 0, 0, 0, 0, -1))
    w.make_run("1206-1959-world-terem")                      # finished before (has score.json)
    w.make_run("1206-2027-world-terem2", verdict=None)       # in progress
    w.make_run("1205-0900-old-crash", verdict=None)          # old, never scored: not this job's
    # a build started from the command line (./wf build --bg): no studio job, but its run is found
    w.units.run_unit("build", "/x/pipeline/build-world.sh sheets/t.txt terem2 Terem trm", since)
    [u] = w.svc.status.get(fresh=True).units
    assert u.what == "build-world.sh" and u.since == since and u.run_dir == "1206-2027-world-terem2"
    assert u.job_id is None and u.stage == "план"
    # its stage comes from the run: the phases build-world.sh keeps there, the stage agent of now
    R = "runs/1206-2027-world-terem2"
    w.write(f"{R}/phases.txt", "== 20:27:00 planner: writing the plan\n== 20:31:00 builder (staged): building the world\n")
    w.write(f"{R}/stages/structures-2/prompt.txt", "…")
    w.svc.status.invalidate()
    [u] = w.svc.status.get(fresh=True).units
    assert u.stage == "сборка: постройки" and u.stage_detail.startswith("попытка 2") and u.now == "агент запускается"
    # a studio build: the job points at it
    w.units.finish("build")
    job = w.svc.builds.start(_req())
    [u] = w.svc.status.get(fresh=True).units
    assert u.kind == UnitKind.BUILD and u.job_id == job.id


def test_unit_working_on_a_finished_run(w):
    """A review of an already built world: no new run dir, the job writes into an old one."""
    import time as _t
    old = _t.time() - 3600
    for name in ("1207-0813-world-bremen", "1207-0200-world-bremen0"):
        p = w.make_run(name)
        for x in ["", *os.listdir(p)]:
            os.utime(os.path.join(p, x), (old, old))
    since = _t.time() - 60
    assert w.svc.worlds.run_in_progress(since) is None
    w.write("runs/1207-0813-world-bremen/review.log", "review…")
    w.units.run_unit("build", "/x/pipeline/build-world.sh", since)
    [u] = w.svc.status.get(fresh=True).units
    assert u.run_dir == "1207-0813-world-bremen"


# ── infra: background jobs of pipeline/lib/bg.sh, for real ──
def test_process_units_with_bg_sh(tmp_path, monkeypatch):
    import time as _t
    from app.config import REPO
    from app.infra import ProcessUnits, SubprocessShell
    monkeypatch.setenv("WF_HOME", str(tmp_path / "wfhome"))
    u = ProcessUnits(SubprocessShell(), os.path.join(REPO, "pipeline", "lib", "bg.sh"), str(tmp_path / "wfhome" / "jobs"))
    log = str(tmp_path / "job.log")
    u.start("build", ["bash", "-c", "echo hello; sleep 30"], cwd=str(tmp_path), log_path=log)
    assert [x.name for x in u.list_active("build")] == ["build"] and u.state("build").running
    with pytest.raises(RuntimeError):
        u.start("build", ["true"], cwd=str(tmp_path), log_path=log)      # one at a time
    u.stop("build")
    st = u.state("build")
    assert not st.running and st.result != "success" and u.list_active("*") == []
    u.start("sheet", ["bash", "-c", "echo done"], cwd=str(tmp_path), log_path=log)
    for _ in range(50):
        if not u.state("sheet").running:
            break
        _t.sleep(0.1)
    assert u.state("sheet").result == "success" and "hello" in open(log).read() and "done" in open(log).read()
    assert u.state("nothing") is None


def test_play_lan_note():
    from app.service.play import lan_note
    log = ("stopped mc-sifstep-test: it held LAN discovery (consoles see one server at a time); start it again: docker start mc-sifstep-test\n"
           "play server mc-teremplay-test is up: ...\n")
    assert lan_note(log) == ". остановлен mc-sifstep-test: он занимал поиск по сети (вернуть: docker start mc-sifstep-test)"
    assert "сборка закончит проверку" in lan_note("warning: LAN discovery is held by mc-sadko-test, the test server of the running build - ...")
    assert lan_note("play server mc-x-test is up") == ""


def test_experiment_queue_builds_and_waiting(w):
    """The "queue" job's experiment: plan lines from `queue.sh <name> --dry`, the builds made so far from run-info.json."""
    import json, os, time
    from app.infra import ShellResult
    since = time.mktime((2026, 12, 8, 17, 50, 0, 0, 0, -1))
    w.units.run_unit("queue", description="/x/worldforge-exp/pipeline/queue.sh prompt-lang", since=since)
    dry = ("experiment prompt-lang: 3 builds, code abc\n"
           "  1. examples/sheets/teremok.txt terem Terem trm  WF_BUILDER=single WF_PROMPT_LANG=ru WF_REPEAT=1\n"
           "  2. examples/sheets/teremok.txt terem Terem trm  WF_BUILDER=single WF_PROMPT_LANG=en WF_REPEAT=1\n"
           "  3. examples/sheets/sadko.txt sadko Sadko sdk  WF_BUILDER=single WF_PROMPT_LANG=ru WF_REPEAT=1\n")
    w.shell.handlers.append((lambda a: a[0].endswith("queue.sh") and a[-1] == "--dry", lambda a, e: ShellResult(0, dry)))
    w.make_run("1208-1753-world-terem", verdict="PASS", tar=False)
    w.write("runs/1208-1753-world-terem/run-info.json", json.dumps({"experiment": "prompt-lang"}))
    w.make_run("1208-1931-world-terem", verdict=None, tar=False)
    w.write("runs/1208-1931-world-terem/run-info.json", json.dumps({"experiment": "prompt-lang"}))
    w.make_run("1208-1733-world-sadko", verdict="BUILDS", tar=False)          # before the queue: another experiment
    w.write("runs/1208-1733-world-sadko/run-info.json", json.dumps({"experiment": "staged-split-sheets"}))
    os.makedirs(w.settings.jobs_dir, exist_ok=True)
    with open(os.path.join(w.settings.jobs_dir, "queue.next"), "w") as f:
        f.write("# after prompt-lang\nwordless\n")
    e = w.svc.experiments.current()
    assert e.name == "prompt-lang" and e.running and e.next == ["wordless"]
    assert [(b.n, b.sheet, b.state, b.verdict, b.run_dir) for b in e.builds] == [
        (1, "teremok.txt", "done", "PASS", "1208-1753-world-terem"),
        (2, "teremok.txt", "running", "", "1208-1931-world-terem"),
        (3, "sadko.txt", "waiting", "", "")]
    assert e.builds[1].settings == "WF_BUILDER=single WF_PROMPT_LANG=en"
    w.units.finish("queue")                       # no queue job, only the waiting list
    e = w.svc.experiments.current()
    assert e.name == "" and e.next == ["wordless"]
