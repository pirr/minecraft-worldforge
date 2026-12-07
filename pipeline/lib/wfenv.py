"""worldforge settings for every Python script: the same values as lib/env.sh (reads <repo>/.env).
Import it first: it puts the paths into os.environ, so tools started from Python see them too."""
import os

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def _load_dotenv(path):
    if not os.path.exists(path):
        return
    for line in open(path, encoding="utf-8"):
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        k, v = k.strip().removeprefix("export ").strip(), v.strip()
        if len(v) >= 2 and v[0] == v[-1] and v[0] in "'\"":
            v = v[1:-1]
        os.environ.setdefault(k, v)


_load_dotenv(os.path.join(ROOT, ".env"))
E = os.environ
E.setdefault("WF_ROOT", ROOT)
HOME = E.setdefault("WF_HOME", os.path.join(ROOT, ".wf"))
ENGINE = E.setdefault("WF_ENGINE", os.path.join(ROOT, "engine"))
PIPELINE = E.setdefault("WF_PIPELINE", os.path.join(ROOT, "pipeline"))
RUNS = E.setdefault("WF_RUNS", os.path.join(ROOT, "runs"))
SHEETS = E.setdefault("WF_SHEETS", os.path.join(ROOT, "sheets"))
SLOT = E.setdefault("PB_SLOT", os.path.join(HOME, "work", "slot"))
TEST_PORT = E.setdefault("TEST_PORT", E.get("WF_TEST_PORT", "19242"))
E.setdefault("PB_PORT", TEST_PORT)
E.setdefault("WORLDKIT_CACHE", os.path.join(HOME, "cache", "build"))
PI = E.setdefault("PI", os.path.join(HOME, "bin", "pi"))
E.setdefault("PI_CODING_AGENT_DIR", os.path.join(HOME, "pi-agent"))
E.setdefault("PI_OFFLINE", "1")
E.setdefault("PI_SKIP_VERSION_CHECK", "1")
MODEL_BUILDER = E.get("WF_MODEL_BUILDER", "")
MODEL_PLANNER = E.get("WF_MODEL_PLANNER") or MODEL_BUILDER
MODEL_WRITER = E.get("WF_MODEL_WRITER") or MODEL_PLANNER
MODEL_REVIEW = E.get("WF_MODEL_REVIEW") or MODEL_PLANNER
THINKING_BUILDER = E.get("WF_THINKING_BUILDER", "low")
THINKING_PLANNER = E.get("WF_THINKING_PLANNER", "high")
ID = E.setdefault("PB_ID", "terem")
NAME = E.setdefault("PB_NAME", "Terem")
PFX = E.setdefault("PB_PFX", "trm")


def pi_model(model: str) -> str:
    """The --model argument for pi: everything goes through the generated provider "wf"."""
    return f"wf/{model}"
