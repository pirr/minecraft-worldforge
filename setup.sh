#!/usr/bin/env bash
# worldforge setup: checks the tools, asks which model to use (local or cloud), writes .env, installs the coding
# agent (pi, with its own Node 22 if yours is older) and a Python venv for the web UI, downloads the Minecraft
# reference data, and tests the model. Safe to run again.
#
#   ./setup.sh                 interactive
#   ./setup.sh --check         only check (same as ./wf doctor)
#   ./setup.sh --provider ollama --model qwen3:32b [--base-url URL] [--api-key KEY] [--planner-model M] --yes
#        providers: ollama, lmstudio, llamacpp, vllm, openai, openrouter, anthropic, custom
set -uo pipefail
ROOT=$(cd "$(dirname "$0")" && pwd); cd "$ROOT"
WF_HOME=${WF_HOME:-$ROOT/.wf}
PI_VERSION=1.7.0
ok() { printf '  \033[32mok\033[0m   %s\n' "$*"; }
bad() { printf '  \033[31mFAIL\033[0m %s\n' "$*"; FAILS=$((FAILS + 1)); }
warn() { printf '  \033[33mwarn\033[0m %s\n' "$*"; }
FAILS=0

CHECK=0; YES=0; PROVIDER=""; MODEL=""; PMODEL=""; BASE=""; KEY=""
while [ $# -gt 0 ]; do case $1 in
  --check) CHECK=1;; --yes|-y) YES=1;;
  --provider) PROVIDER=$2; shift;; --model) MODEL=$2; shift;; --planner-model) PMODEL=$2; shift;;
  --base-url) BASE=$2; shift;; --api-key) KEY=$2; shift;;
  -h|--help) sed -n '2,11p' "$0"; exit 0;;
  *) echo "unknown option $1"; exit 1;; esac; shift; done

# ── 1. tools ──
check_tools() {
  echo "Tools:"
  for c in bash git curl jq tar rsync python3 timeout setsid; do command -v $c >/dev/null && ok "$c" || bad "$c is missing - install it with your package manager"; done
  if command -v docker >/dev/null; then
    if docker info >/dev/null 2>&1; then ok "docker ($(docker --version | cut -d' ' -f3 | tr -d ,))"; else bad "docker is installed but not reachable - start it, or add yourself to the docker group"; fi
    docker compose version >/dev/null 2>&1 && ok "docker compose" || bad "docker compose plugin is missing"
  else bad "docker is missing - https://docs.docker.com/engine/install/"; fi
  python3 -c 'import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)' 2>/dev/null && ok "python $(python3 -V | cut -d' ' -f2)" || bad "python 3.10+ is needed"
  python3 -c 'import venv, ensurepip' 2>/dev/null || command -v uv >/dev/null || warn "neither python3-venv nor uv: install one (apt install python3-venv) for the web UI and Claude"
  local nv; nv=$(node -v 2>/dev/null | sed 's/^v//; s/\..*//')
  if [ -n "$nv" ] && [ "$nv" -ge 18 ]; then ok "node v$(node -v | sed 's/^v//') (the agent gets its own Node 22 if this one is older)"
  else warn "no node 18+ on PATH: setup installs Node 22 into .wf/node and uses it for everything"; fi
  local mem; mem=$(awk '/MemTotal/ {print int($2/1024/1024)}' /proc/meminfo 2>/dev/null || echo 0)
  [ "$mem" -ge 8 ] && ok "RAM ${mem} GB" || warn "RAM ${mem} GB: a test server needs ~1.5 GB, a local model needs much more"
  [ "$(uname -s)" = Linux ] || warn "$(uname -s): only Linux is tested (macOS/WSL2 should work with Docker Desktop; see STATUS.md)"
}

# ── 2. model settings ──
preset() {  # $1 provider -> sets API, BASE default, NEEDS_KEY, EFFORT
  API=openai-completions; NEEDS_KEY=0; EFFORT=0
  case $1 in
    ollama)     DEF_BASE=http://localhost:11434/v1 ;;
    lmstudio)   DEF_BASE=http://localhost:1234/v1 ;;
    llamacpp)   DEF_BASE=http://localhost:8080/v1; EFFORT=1 ;;
    vllm)       DEF_BASE=http://localhost:8000/v1 ;;
    openai)     DEF_BASE=https://api.openai.com/v1; NEEDS_KEY=1; EFFORT=1 ;;
    openrouter) DEF_BASE=https://openrouter.ai/api/v1; NEEDS_KEY=1 ;;
    anthropic)  DEF_BASE=""; API=anthropic-messages; NEEDS_KEY=1 ;;
    custom)     DEF_BASE=http://localhost:8000/v1 ;;
    *) echo "unknown provider: $1"; exit 1 ;;
  esac
}
ask() { local q=$1 def=${2:-} a; if [ $YES = 1 ]; then REPLY=$def; return; fi; read -r -p "$q${def:+ [$def]}: " a; REPLY=${a:-$def}; }

# a local setting of the old .env survives a new setup (paths, ports, model server commands); $2 = default, "" = commented out
keep() {
  local v; v=$(grep -E "^$1=" .env.old 2>/dev/null | head -1 | cut -d= -f2-)
  if [ -n "$v" ]; then echo "$1=$v"; elif [ -n "$2" ]; then echo "$1=$2"; else echo "#$1="; fi
}

configure() {
  echo; echo "Model:"
  if [ -f .env ] && [ -z "$PROVIDER" ]; then
    ask "  .env exists ($(grep -E '^WF_PROVIDER=' .env | cut -d= -f2) / $(grep -E '^WF_MODEL_BUILDER=' .env | cut -d= -f2)). Keep it? (y/n)" y
    [ "$REPLY" = y ] && return
  fi
  if [ -z "$PROVIDER" ]; then
    cat <<'EOF'
  Where does the model run?
    local:  1) Ollama   2) LM Studio   3) llama.cpp server   4) vLLM
    cloud:  5) OpenAI   6) OpenRouter  7) Anthropic (Claude)
            8) other OpenAI-compatible endpoint
EOF
    ask "  choose 1-8" 1
    PROVIDER=$(echo "ollama lmstudio llamacpp vllm openai openrouter anthropic custom" | cut -d' ' -f"$REPLY")
    [ -n "$PROVIDER" ] || { echo "no such choice"; exit 1; }
  fi
  preset "$PROVIDER"
  if [ "$API" = openai-completions ]; then ask "  API base URL" "${BASE:-$DEF_BASE}"; BASE=$REPLY; fi
  if [ $NEEDS_KEY = 1 ] && [ -z "$KEY" ]; then ask "  API key (stored only in .env)" ""; KEY=$REPLY; fi
  [ $NEEDS_KEY = 1 ] && [ -z "$KEY" ] && { echo "  a key is needed for $PROVIDER"; exit 1; }
  if [ -z "$MODEL" ]; then
    local hint
    case $PROVIDER in
      ollama) hint=$(curl -s -m 3 "${BASE%/v1}/api/tags" | jq -r '.models[].name' 2>/dev/null | head -8 | paste -sd' ');;
      lmstudio|llamacpp|vllm|custom) hint=$(curl -s -m 3 "$BASE/models" | jq -r '.data[].id' 2>/dev/null | head -8 | paste -sd' ');;
      anthropic) hint="claude-opus-5-5 claude-sonnet-5-5 claude-haiku-5-5";;
    esac
    [ -n "$hint" ] && echo "  available: $hint"
    ask "  model id for the builder agent (writes the world's code)" "$(echo "$hint" | cut -d' ' -f1)"; MODEL=$REPLY
  fi
  [ -n "$MODEL" ] || { echo "  a model id is needed"; exit 1; }
  [ -z "$PMODEL" ] && { ask "  model id for the planner/reviewer (same is fine)" "$MODEL"; PMODEL=$REPLY; }
  local ctx=131072; [ "$API" = anthropic-messages ] && ctx=1000000
  ask "  context window of the model in tokens (64K+ needed, 128K+ recommended)" $ctx; ctx=$REPLY
  rm -f .env.old; [ -f .env ] && cp -p .env .env.old
  cat >.env <<EOF
# worldforge settings (written by ./setup.sh; edit freely, then run ./setup.sh again to apply)
WF_PROVIDER=$PROVIDER
# openai-completions = any OpenAI-compatible server; anthropic-messages = Claude
WF_API=$API
WF_BASE_URL=$BASE
WF_API_KEY=$KEY
# builder = the agent that writes the world's code; planner = writes the plan; writer = sheets; review = reviewer
WF_MODEL_BUILDER=$MODEL
WF_MODEL_PLANNER=$PMODEL
#WF_MODEL_WRITER=
#WF_MODEL_REVIEW=
WF_CONTEXT=$ctx
WF_MAX_TOKENS=32768
# thinking level per role: off|minimal|low|medium|high|xhigh
WF_THINKING_BUILDER=low
WF_THINKING_PLANNER=high
# 1 = the server accepts reasoning_effort (llama.cpp, OpenAI reasoning models); 0 = do not send it
WF_SEND_EFFORT=$EFFORT
# 0 = the model has no thinking mode
WF_REASONING=1
# optional commands to start/stop a local model server around each job, e.g. "docker start llama" / "docker stop llama"
$(keep WF_LLM_START "")
$(keep WF_LLM_STOP "")
# where builds and sheets go (outside the code, so a fresh clone or a second copy of the code does not touch them)
$(keep WF_RUNS "")
$(keep WF_SHEETS "")
# ports: test server of a build, play server for your own games
$(keep WF_TEST_PORT 19242)
$(keep WF_PLAY_PORT 19742)
# web UI: 127.0.0.1 = this computer only; 0.0.0.0 = your network too (no login!)
$(keep WF_STUDIO_HOST 127.0.0.1)
$(keep WF_STUDIO_PORT 8790)
EOF
  chmod 600 .env; rm -f .env.old
  ok ".env written ($PROVIDER, $MODEL)"
}

# ── 3. install ──
node_for_pi() {  # prints a node binary >= 22.19 (system or .wf/node), installing it if needed
  local v; v=$(node -v 2>/dev/null | sed 's/^v//')
  if [ -n "$v" ] && python3 -c "import sys; a=[int(x) for x in '$v'.split('.')[:2]]; sys.exit(0 if a>=[22,19] else 1)"; then command -v node; return; fi
  if [ ! -x "$WF_HOME/node/bin/node" ]; then
    local os arch f; os=$(uname -s | tr A-Z a-z); arch=$(uname -m); case $arch in x86_64) arch=x64;; aarch64|arm64) arch=arm64;; esac
    f=$(curl -fsSL https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt | awk '{print $2}' | grep -E "^node-v[0-9.]+-$os-$arch\.tar\.gz$" | head -1)
    [ -n "$f" ] || { echo "no Node 22 build for $os-$arch" >&2; return 1; }
    echo "  downloading $f ..." >&2
    mkdir -p "$WF_HOME/node" && curl -fsSL "https://nodejs.org/dist/latest-v22.x/$f" | tar -xz -C "$WF_HOME/node" --strip-components=1 || return 1
  fi
  echo "$WF_HOME/node/bin/node"
}

install() {
  echo; echo "Install (into $WF_HOME):"
  mkdir -p "$WF_HOME/bin"
  local NODE; NODE=$(node_for_pi) || { bad "Node 22 for the agent"; return; }
  local NPM; NPM="$(dirname "$NODE")/npm"; [ -x "$NPM" ] || NPM=npm
  if [ ! -f "$WF_HOME/pi-pkg/node_modules/@earendil-works/pi-coding-agent/package.json" ] || ! grep -q "\"version\": \"$PI_VERSION\"" "$WF_HOME/pi-pkg/node_modules/@earendil-works/pi-coding-agent/package.json"; then
    mkdir -p "$WF_HOME/pi-pkg"
    PATH="$(dirname "$NODE"):$PATH" "$NPM" install --prefix "$WF_HOME/pi-pkg" --no-audit --no-fund --loglevel=error "@earendil-works/pi-coding-agent@$PI_VERSION" >/dev/null || { bad "npm install pi"; return; }
  fi
  cat >"$WF_HOME/bin/pi" <<EOF
#!/usr/bin/env bash
# the pi coding agent with its own Node; the agent's shell commands keep the system node
export PI_CODING_AGENT_DIR=\${PI_CODING_AGENT_DIR:-$WF_HOME/pi-agent} PI_OFFLINE=1 PI_SKIP_VERSION_CHECK=1
exec "$NODE" "$WF_HOME/pi-pkg/node_modules/@earendil-works/pi-coding-agent/dist/cli.js" "\$@"
EOF
  chmod +x "$WF_HOME/bin/pi"; ok "pi $("$WF_HOME/bin/pi" --version 2>/dev/null | tail -1)"
  # no usable system node: the downloaded one goes on PATH for the tools as well
  if ! node -v >/dev/null 2>&1; then ln -sf "$WF_HOME/node/bin/node" "$WF_HOME/bin/node"; ln -sf "$WF_HOME/node/bin/npm" "$WF_HOME/bin/npm"; fi
  python3 pipeline/lib/gen-models.py | sed 's/^/  /'
  local pkgs=(-r studio/requirements.txt) what="web UI"
  grep -q '^WF_API=anthropic-messages' .env 2>/dev/null && { pkgs+=(anthropic); what="$what, anthropic"; }
  if command -v uv >/dev/null; then   # uv works without python3-venv/pip
    { [ -x "$WF_HOME/venv/bin/python" ] || uv venv -q "$WF_HOME/venv"; } && uv pip install -q --python "$WF_HOME/venv/bin/python" "${pkgs[@]}" \
      && ok "python venv via uv ($what)" || bad "uv pip install"
  elif { [ -x "$WF_HOME/venv/bin/pip" ] || python3 -m venv "$WF_HOME/venv" >/dev/null 2>&1; }; then
    "$WF_HOME/venv/bin/pip" install -q --disable-pip-version-check "${pkgs[@]}" && ok "python venv ($what)" || bad "pip install"
  else rm -rf "$WF_HOME/venv"; warn "no python venv: the web UI and Claude support are not installed (apt install python3-venv, or install uv; then ./setup.sh)"; fi
  if [ ! -f engine/docs/worldbuilding/reference/vanilla/mojang-blocks.json ]; then
    echo "  downloading Minecraft reference data (Script API types, vanilla block/item/mob lists) ..."
    PATH="$WF_HOME/bin:$(dirname "$NODE"):$PATH" engine/tools/worldkit/fetch-reference.sh >"$WF_HOME/fetch-reference.log" 2>&1 && ok "reference data" || bad "reference data (see $WF_HOME/fetch-reference.log)"
  else ok "reference data"; fi
  docker image inspect itzg/minecraft-bedrock-server:latest >/dev/null 2>&1 || { echo "  pulling the Bedrock server image ..."; docker pull -q itzg/minecraft-bedrock-server:latest >/dev/null && ok "bedrock server image" || bad "docker pull itzg/minecraft-bedrock-server"; }
}

check_install() {
  echo; echo "Installation:"
  [ -f .env ] && ok ".env ($(grep -E '^WF_PROVIDER=' .env | cut -d= -f2), builder $(grep -E '^WF_MODEL_BUILDER=' .env | cut -d= -f2))" || bad ".env missing - run ./setup.sh"
  [ -x "$WF_HOME/bin/pi" ] && ok "pi agent" || bad "pi agent not installed - run ./setup.sh"
  if [ ! -f "$WF_HOME/pi-agent/models.json" ]; then bad "agent model list missing - run ./setup.sh"
  elif python3 -c "
import json,sys,re
e={}
for l in open(sys.argv[2]):
    m=re.match(r'\s*(?:export\s+)?([A-Za-z_]\w*)=(.*)',l)
    if m: e.setdefault(m.group(1),m.group(2).strip().strip('\'\"'))
m=json.load(open(sys.argv[1]))['providers']['wf']; ids={x['id'] for x in m['models']}
sys.exit(0 if m.get('baseUrl','').rstrip('/')==e.get('WF_BASE_URL','').rstrip('/') and e.get('WF_MODEL_BUILDER') in ids else 1)" "$WF_HOME/pi-agent/models.json" "$ROOT/.env" 2>/dev/null
  then ok "agent model list"; else bad "agent model list does not match .env (URL or model) - run: python3 pipeline/lib/gen-models.py"; fi
  [ -x "$WF_HOME/venv/bin/uvicorn" ] && ok "web UI" || warn "web UI not installed"
  # the pipeline runs with the venv's python when there is one (lib/env.sh puts it first on PATH): every file must compile with it
  # (2026-12-07: staged.py used 3.12 f-string syntax, the venv had 3.11, and a staged build failed after the 8-minute planner)
  local py=python3; [ -x "$WF_HOME/venv/bin/python" ] && py=$WF_HOME/venv/bin/python
  local bad_py; bad_py=$(for f in pipeline/*.py pipeline/*/*.py studio/*.py; do [ -f "$f" ] && { "$py" -c "import ast,sys;ast.parse(open(sys.argv[1]).read())" "$f" 2>/dev/null || echo "$f"; }; done)
  [ -z "$bad_py" ] && ok "pipeline compiles with $("$py" -V 2>&1)" || bad "these files do not compile with $("$py" -V 2>&1): $(echo $bad_py)"
  [ -f engine/docs/worldbuilding/reference/vanilla/mojang-blocks.json ] && ok "reference data" || warn "reference data missing: lint cannot check block/item ids"
  docker image inspect itzg/minecraft-bedrock-server:latest >/dev/null 2>&1 && ok "bedrock server image" || warn "bedrock server image not pulled yet (first build pulls it)"
}

test_model() {
  echo; echo "Model test:"
  [ -f .env ] || return
  local o; o=$(timeout 600 env PATH="$WF_HOME/venv/bin:$PATH" python3 pipeline/lib/llm.py 2>&1 | tail -1)
  case $o in "model "*answered*) ok "$o";; *) bad "the model did not answer: $o";; esac
}

check_tools
if [ $CHECK = 1 ]; then check_install; test_model
else
  [ $FAILS -gt 0 ] && { echo; echo "Fix the FAIL lines above first, then run ./setup.sh again."; exit 1; }
  configure; install; test_model
fi
echo
if [ $FAILS = 0 ]; then
  echo "Ready. Next:"
  echo "  ./wf build examples/sheets/teremok.txt terem Terem trm      # build a small example world (30-120 min)"
  echo "  ./wf studio                                                 # or use the web UI"
else echo "$FAILS problem(s) - see the FAIL lines above."; exit 1; fi
