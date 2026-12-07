# worldforge settings for every shell script (sourced). Reads <repo>/.env (written by ./setup.sh), then sets
# the paths, ports and model references the pipeline and the worldkit tools use. Nothing here is machine-specific:
# everything lives under the repo (or WF_HOME) unless .env says otherwise.
#   . "$(dirname "$0")/lib/env.sh"        (from pipeline/)
WF_ROOT=${WF_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}
# .env fills in only what the environment does not already set (WF_TEST_PORT=19842 ./wf build ... wins over .env)
if [ -f "$WF_ROOT/.env" ]; then
  while IFS= read -r _l || [ -n "$_l" ]; do
    case $_l in ''|\#*) continue;; esac
    _k=${_l%%=*}; _k=${_k#export }; _v=${_l#*=}
    [[ $_k =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || continue
    [ -n "${!_k+x}" ] && continue
    case $_v in \"*\") _v=${_v:1:${#_v}-2};; \'*\') _v=${_v:1:${#_v}-2};; esac
    export "$_k=$_v"
  done <"$WF_ROOT/.env"
  unset _l _k _v
fi
export WF_ROOT
export WF_HOME=${WF_HOME:-$WF_ROOT/.wf}                 # pi install, workspaces, caches, job state
export WF_ENGINE=$WF_ROOT/engine                         # the clean engine + guide + worldkit (never edited by agents)
export WF_PIPELINE=$WF_ROOT/pipeline
export WF_RUNS=${WF_RUNS:-$WF_ROOT/runs}                 # one folder per build: plan, transcripts, verdict, world.tar.gz
export WF_SHEETS=${WF_SHEETS:-$WF_ROOT/sheets}           # your scenario sheets
export WF_LOGS=$WF_HOME/logs

# workspaces: copies of engine/ the agents work in
export PB_SLOT=${PB_SLOT:-$WF_HOME/work/slot}            # the builder's project
export WF_PLAN_WS=$WF_HOME/work/plan                     # the planner's folder
export WF_PLAY_WS=$WF_HOME/work/play                     # the play server's project

# test server (builds) and play server; caches of worldkit (test copies of worlds, the bot binary)
export TEST_PORT=${WF_TEST_PORT:-19242} PB_PORT=${WF_TEST_PORT:-19242}
export WF_PLAY_PORT=${WF_PLAY_PORT:-19742}
export WORLDKIT_CACHE=${WORLDKIT_CACHE:-$WF_HOME/cache/build}
export WF_PLAY_CACHE=$WF_HOME/cache/play

# the coding agent (pi) and its config (models.json generated from .env by lib/gen-models.py)
export PI=$WF_HOME/bin/pi
export PI_CODING_AGENT_DIR=$WF_HOME/pi-agent PI_OFFLINE=1 PI_SKIP_VERSION_CHECK=1

# models: one provider "wf" (lib/gen-models.py); thinking level per role
export WF_API=${WF_API:-openai-completions}
export WF_MODEL_BUILDER=${WF_MODEL_BUILDER:-}
export WF_MODEL_PLANNER=${WF_MODEL_PLANNER:-$WF_MODEL_BUILDER}
export WF_MODEL_WRITER=${WF_MODEL_WRITER:-$WF_MODEL_PLANNER}     # sheets and book digests (no tools)
export WF_MODEL_REVIEW=${WF_MODEL_REVIEW:-$WF_MODEL_PLANNER}     # plan/world reviewer and the stuck-agent reviewer
export WF_THINKING_BUILDER=${WF_THINKING_BUILDER:-low}
export WF_THINKING_PLANNER=${WF_THINKING_PLANNER:-high}
# the agent's model list follows .env: regenerate it when .env is newer (2026-12-07: a stale list from the tests sent every
# agent call to 127.0.0.1:59999 and the planner failed three times in 30 seconds)
if [ -f "$WF_ROOT/.env" ] && [ -n "$WF_MODEL_BUILDER" ] && { [ ! -f "$PI_CODING_AGENT_DIR/models.json" ] || [ "$WF_ROOT/.env" -nt "$PI_CODING_AGENT_DIR/models.json" ]; }; then
  python3 "$WF_ROOT/pipeline/lib/gen-models.py" >/dev/null || echo "env.sh: could not regenerate the agent's model list (pipeline/lib/gen-models.py)" >&2
fi

# world being built (set per build by build-world.sh; defaults only for tools run by hand)
export PB_ID=${PB_ID:-terem} PB_NAME=${PB_NAME:-Terem} PB_PFX=${PB_PFX:-trm}

# Python packages (studio, anthropic) live in a venv made by setup.sh
[ -d "$WF_HOME/venv/bin" ] && export PATH="$WF_HOME/venv/bin:$PATH"
# no system node: setup.sh links its own Node 22 here
[ -e "$WF_HOME/bin/node" ] && export PATH="$WF_HOME/bin:$PATH"
mkdir -p "$WF_HOME" "$WF_RUNS" "$WF_LOGS" 2>/dev/null || true

wf_need_model() {
  [ -n "$WF_MODEL_BUILDER" ] || { echo "no model configured: run ./setup.sh (or set WF_MODEL_BUILDER in .env)" >&2; exit 1; }
  [ -x "$PI" ] || { echo "the coding agent is not installed: run ./setup.sh" >&2; exit 1; }
}

# optional: start/stop a local model server around a job (WF_LLM_START / WF_LLM_STOP commands in .env)
wf_llm_start() { [ -n "${WF_LLM_START:-}" ] || return 0; echo "starting the model server: $WF_LLM_START"; bash -c "$WF_LLM_START"; }
wf_llm_stop() { [ -n "${WF_LLM_STOP:-}" ] || return 0; bash -c "$WF_LLM_STOP" || true; }

# delete a folder; files written by Bedrock containers may belong to another uid (rootful docker): retry through docker
wf_rm() {
  local d
  for d in "$@"; do
    [ -e "$d" ] || continue
    rm -rf "$d" 2>/dev/null || docker run --rm -v "$(dirname "$d"):/p" alpine rm -rf "/p/$(basename "$d")"
  done
}

# a fresh workspace = a copy of engine/ (reference data included); $1 = target folder
wf_fresh_workspace() {
  wf_rm "$1"; mkdir -p "$1"
  cp -a "$WF_ENGINE/." "$1/"
}
