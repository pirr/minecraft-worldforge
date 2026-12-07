"""api layer on the FastAPI test client (services wired to fake infra)."""
import json

import pytest
from fastapi.testclient import TestClient

from app.api import create_app
from app.infra import ContainerInfo, ShellResult
from tests.fakes import SHEET, make_world


@pytest.fixture
def w(tmp_path):
    return make_world(tmp_path)


@pytest.fixture
def c(w):
    return TestClient(create_app(w.svc))


def test_status(c, w):
    w.units.run_unit("build")
    r = c.get("/api/status?fresh=1").json()
    assert r["bench_busy"] and r["units"][0]["kind"] == "build" and r["play"]["running"] is False


def test_catalog(c):
    assert c.get("/api/mechanics").json()[0] == {"id": "M1", "name": "замок и ключ", "name_en": "lock and key",
                                                 "family": "EXPLORE"}
    assert c.get("/api/tales").json()[1]["title"] == "Репка"


def test_sheets_crud(c):
    assert [s["name"] for s in c.get("/api/sheets").json()] == ["khavroshechka"]
    assert c.get("/api/sheets/khavroshechka").json()["text"] == SHEET
    assert c.put("/api/sheets/khavroshechka", json={"text": SHEET + "\n"}).status_code == 200
    r = c.post("/api/sheets", json={"name": "mine", "text": "WORLD: x\n"})
    assert r.status_code == 200 and r.json()["problems"]
    assert c.post("/api/sheets", json={"name": "mine", "text": "x"}).status_code == 400
    assert c.delete("/api/sheets/mine").json() == {"ok": True}
    r = c.get("/api/sheets/mine")
    assert r.status_code == 404 and r.json()["error"] == "not_found"


def test_generate_refused_has_reason(c, w):
    w.units.run_unit("build")
    r = c.post("/api/sheets/generate", json={"name": "kolobok", "source": "tale", "tale_index": 0})
    assert r.status_code == 409 and r.json()["error"] == "busy" and "собирается" in r.json()["message"]


def test_generate_invalid(c):
    r = c.post("/api/sheets/generate", json={"name": "k", "source": "story", "text": "мало"})
    assert r.status_code == 400 and "text" in r.json()["details"]
    assert c.post("/api/sheets/generate", json={"name": "k", "source": "poem"}).status_code == 422


def test_build_flow_and_sse(c, w):
    sug = c.get("/api/builds/suggest?sheet=khavroshechka").json()
    body = {"sheet": "khavroshechka", "world_id": sug["world_id"], "name": sug["name"], "prefix": sug["prefix"]}
    assert c.post("/api/builds/validate", json=body).json() == {"errors": {}}
    r = c.post("/api/builds", json=body)
    assert r.status_code == 202
    job = r.json()
    assert job["kind"] == "build" and job["active"]
    assert c.get(f"/api/builds/{job['id']}/progress").json()["stage"].startswith("запуск")
    assert c.get("/api/jobs").json()[0]["id"] == job["id"]
    # finish, then the SSE stream ends by itself
    with open(w.settings.logs_dir + "/build.log", "a") as f:
        f.write("plan ok\n")
    w.units.finish("build")
    w.host.t += 100
    with c.stream("GET", f"/api/jobs/{job['id']}/events") as s:
        body = "".join(s.iter_text())
    events = [blk.split("\n") for blk in body.strip().split("\n\n")]
    names = [e[0].removeprefix("event: ") for e in events]
    assert names[0] == "log" and "end" == names[-1]
    assert json.loads(events[0][1].removeprefix("data: "))["text"] == "plan ok\n"
    assert c.get(f"/api/jobs/{job['id']}/log").json()["text"] == "plan ok\n"


def test_build_invalid_fields(c):
    r = c.post("/api/builds", json={"sheet": "khavroshechka", "world_id": "X", "name": "x", "prefix": "1"})
    assert r.status_code == 400 and set(r.json()["details"]) == {"world_id", "name", "prefix"}


def test_worlds_and_play(c, w):
    w.make_run("1206-1739-strata-low-v7a-khavro-r1")
    assert c.get("/api/worlds").json()[0]["verdict"] == "PASS"
    assert c.get("/api/worlds/1206-1739-strata-low-v7a-khavro-r1").json()["steps"][0]["mechanic"] == "M1"
    assert c.get("/api/worlds/nope").status_code == 404
    w.docker.list = [ContainerInfo("mc-oldplay-test", "running", "Up")]
    w.docker.log_text = "There are 1/10 players online:\nAlex\n"
    assert c.get("/api/play/online").json() == {"count": 1, "names": ["Alex"], "known": True}
    r = c.post("/api/play", json={"run": "1206-1739-strata-low-v7a-khavro-r1"})
    assert r.status_code == 409 and r.json()["error"] == "players_online"
    r = c.post("/api/play", json={"run": "1206-1739-strata-low-v7a-khavro-r1", "confirm": True})
    assert r.status_code == 202 and r.json()["kind"] == "play"
    assert c.post("/api/play/stop", json={}).status_code == 409


def test_host_error_is_502(c, w):
    def boom(pattern):
        raise RuntimeError("Failed to connect to bus")
    w.units.list_active = boom
    r = c.get("/api/status?fresh=1")
    assert r.status_code == 502 and "bus" in r.json()["message"]
