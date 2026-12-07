"""One chat call to the configured model, for the scripts that talk to the model directly (no tools):
sheet writer, book digest, plan/world reviewer. The coding agents go through pi (lib/gen-models.py).

  from llm import chat
  text, usage = chat([{"role": "system", ...}, {"role": "user", ...}], role="review", effort="high", max_tokens=8000)

Settings (.env): WF_API = openai-completions (Ollama, LM Studio, llama.cpp, vLLM, OpenAI, OpenRouter, ...) or
anthropic-messages (Claude; needs the `anthropic` package, ./setup.sh installs it); WF_BASE_URL; WF_API_KEY;
WF_MODEL_<ROLE>; WF_SEND_EFFORT=1 sends reasoning_effort to OpenAI-compatible servers that support it."""
import json
import os
import sys
import time
import urllib.error
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import wfenv  # noqa: E402,F401  (loads .env)

E = os.environ
ROLE_MODEL = {"builder": "WF_MODEL_BUILDER", "planner": "WF_MODEL_PLANNER", "writer": "WF_MODEL_WRITER", "review": "WF_MODEL_REVIEW"}


def model_for(role: str) -> str:
    for k in (ROLE_MODEL.get(role, ""), "WF_MODEL_PLANNER", "WF_MODEL_BUILDER"):
        if k and E.get(k):
            return E[k]
    sys.exit("no model configured: run ./setup.sh (or set WF_MODEL_BUILDER in .env)")


def chat(messages, *, role="review", effort=None, max_tokens=8000, temperature=None, timeout=3600, model=None, tries=3):
    """Returns (text, usage dict). effort: off|low|medium|high|xhigh|None. Retries network errors (tries)."""
    model = model or model_for(role)
    api = E.get("WF_API", "openai-completions")
    for attempt in range(tries):
        try:
            if api == "anthropic-messages":
                return _anthropic(model, messages, effort, max_tokens, timeout)
            return _openai(model, messages, effort, max_tokens, temperature, timeout)
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            if attempt == tries - 1:
                raise
            print(f"llm: {e} - retrying in 20 s", file=sys.stderr)
            time.sleep(20)


def _openai(model, messages, effort, max_tokens, temperature, timeout):
    body = {"model": model, "messages": messages, "max_tokens": max_tokens, "stream": False}
    if temperature is not None:
        body["temperature"] = temperature
    if effort and E.get("WF_SEND_EFFORT", "0") == "1":
        body["reasoning_effort"] = effort
    headers = {"content-type": "application/json"}
    if E.get("WF_API_KEY"):
        headers["authorization"] = "Bearer " + E["WF_API_KEY"]
    url = E.get("WF_BASE_URL", "http://localhost:11434/v1").rstrip("/") + "/chat/completions"
    r = urllib.request.urlopen(urllib.request.Request(url, json.dumps(body).encode(), headers), timeout=timeout)
    j = json.load(r)
    m = j["choices"][0]["message"]
    return (m.get("content") or "").strip(), j.get("usage", {})


def _anthropic(model, messages, effort, max_tokens, timeout):
    try:
        import anthropic
    except ImportError:
        sys.exit("WF_API=anthropic-messages needs the anthropic package: run ./setup.sh again")
    client = anthropic.Anthropic(api_key=E.get("WF_API_KEY") or None, timeout=timeout,
                                 **({"base_url": E["WF_BASE_URL"]} if E.get("WF_BASE_URL") else {}))
    system = "\n\n".join(m["content"] for m in messages if m["role"] == "system")
    rest = [m for m in messages if m["role"] != "system"]
    kw = {"model": model, "max_tokens": max(max_tokens, 16000), "messages": rest}
    if system:
        kw["system"] = system
    # thinking is adaptive on current Claude models; depth is set by effort ("off" -> the lowest level)
    kw["thinking"] = {"type": "adaptive"}
    if effort:
        kw["output_config"] = {"effort": {"off": "low", "minimal": "low"}.get(effort, effort)}
    with client.messages.stream(**kw) as s:
        msg = s.get_final_message()
    if msg.stop_reason == "refusal":
        raise RuntimeError(f"the model declined the request ({getattr(msg.stop_details, 'category', None)})")
    text = "".join(b.text for b in msg.content if b.type == "text").strip()
    u = msg.usage
    return text, {"prompt_tokens": u.input_tokens, "completion_tokens": u.output_tokens}


if __name__ == "__main__" and "--stdin" in sys.argv:  # {"messages", "role", "effort", "max_tokens"} on stdin -> the answer on stdout
    req = json.load(sys.stdin)
    try:
        print(chat(req["messages"], role=req.get("role", "review"), effort=req.get("effort"), max_tokens=int(req.get("max_tokens", 8000)))[0])
    except Exception as e:  # noqa: BLE001  the caller treats an empty answer as "no review"
        print(f"llm: {e}", file=sys.stderr)
    sys.exit(0)

if __name__ == "__main__":  # python3 pipeline/lib/llm.py  -> a quick connection test
    t0 = time.time()
    text, usage = chat([{"role": "user", "content": "Reply with one word: ready"}], role="builder", max_tokens=2000, tries=1)
    print(f"model {model_for('builder')} answered in {time.time() - t0:.1f} s: {text[:80]!r}")
