"""Units: systemd --user units (systemctl / systemd-run). Works from the container through the session D-Bus."""
from __future__ import annotations

import fnmatch
from dataclasses import dataclass
from typing import Mapping, Optional, Protocol, Sequence

from .shell import Shell


@dataclass
class UnitState:
    name: str
    active_state: str        # active / activating / deactivating / inactive / failed
    sub_state: str = ""
    result: str = ""         # success / exit-code / signal ...
    exit_status: Optional[int] = None
    description: str = ""
    since: Optional[float] = None        # when it became active (unix time)

    @property
    def running(self) -> bool:
        return self.active_state in ("active", "activating", "deactivating", "reloading")


class Units(Protocol):
    def list_active(self, pattern: str) -> list[UnitState]: ...

    def state(self, name: str) -> Optional[UnitState]:
        """None when systemd does not know the unit (e.g. finished and collected)."""

    def start(self, name: str, argv: Sequence[str], *, cwd: str, log_path: str,
              env: Optional[Mapping[str, str]] = None) -> None:
        """Start argv as a transient unit; stdout+stderr appended to log_path. Raises RuntimeError on failure."""

    def stop(self, name: str) -> None: ...


class SystemdUnits:
    def __init__(self, shell: Shell):
        self.sh = shell

    def list_active(self, pattern: str) -> list[UnitState]:
        r = self.sh.run(["systemctl", "--user", "list-units", pattern, "--state=active,activating,deactivating",
                         "--no-legend", "--plain", "--all"], timeout=15)
        if not r.ok:
            raise RuntimeError(f"systemctl list-units: {r.text}")
        units = []
        for line in r.out.splitlines():
            parts = line.split(None, 4)
            if len(parts) < 4:
                continue
            name = parts[0].removesuffix(".service")
            if not fnmatch.fnmatch(name, pattern.removesuffix(".service")):
                continue
            units.append(UnitState(name, parts[2], parts[3], description=parts[4] if len(parts) > 4 else ""))
        return units

    def state(self, name: str) -> Optional[UnitState]:
        r = self.sh.run(["systemctl", "--user", "show", name + ".service", "--no-pager", "--timestamp=unix",
                         "-p", "LoadState,ActiveState,SubState,Result,ExecMainStatus,Description,ActiveEnterTimestamp"],
                        timeout=15)
        if not r.ok:
            raise RuntimeError(f"systemctl show {name}: {r.text}")
        kv = dict(line.split("=", 1) for line in r.out.splitlines() if "=" in line)
        if kv.get("LoadState") == "not-found" and kv.get("ActiveState") == "inactive":
            return None
        st = kv.get("ExecMainStatus", "")
        ts = kv.get("ActiveEnterTimestamp", "").lstrip("@")
        return UnitState(name, kv.get("ActiveState", ""), kv.get("SubState", ""), kv.get("Result", ""),
                         int(st) if st.isdigit() else None, kv.get("Description", ""),
                         float(ts) if ts.isdigit() else None)

    def start(self, name, argv, *, cwd, log_path, env=None) -> None:
        cmd = ["systemd-run", "--user", "--unit", name, "--collect", "-p", f"WorkingDirectory={cwd}"]
        for k, v in (env or {}).items():
            cmd += ["-E", f"{k}={v}"]
        # bash on the host appends the output to the log; "$@" keeps the arguments intact
        cmd += ["bash", "-c", 'log=$1; shift; exec "$@" >>"$log" 2>&1', "_", log_path, *argv]
        r = self.sh.run(cmd, timeout=30)
        if not r.ok:
            raise RuntimeError(f"systemd-run {name}: {r.text}")

    def stop(self, name: str) -> None:
        r = self.sh.run(["systemctl", "--user", "stop", name + ".service"], timeout=120)
        if not r.ok:
            raise RuntimeError(f"systemctl stop {name}: {r.text}")


class ProcessUnits:
    """Background jobs of pipeline/lib/bg.sh (no systemd needed): state files in <WF_HOME>/jobs/<name>.{pid,rc,started,cmd}.
    Jobs started here or with `./wf ... --bg` are the same jobs."""

    def __init__(self, shell: Shell, bg_script: str, jobs_dir: str):
        self.sh, self.bg, self.dir = shell, bg_script, jobs_dir

    def _read(self, name: str, ext: str) -> Optional[str]:
        import os
        try:
            with open(os.path.join(self.dir, f"{name}.{ext}")) as f:
                return f.read().strip()
        except OSError:
            return None

    def _alive(self, name: str) -> bool:
        import os
        pid = self._read(name, "pid")
        if not pid or not pid.isdigit():
            return False
        try:
            os.kill(int(pid), 0)
            return True
        except (ProcessLookupError, PermissionError):
            return False

    def list_active(self, pattern: str) -> list[UnitState]:
        import glob
        import os
        out = []
        for p in glob.glob(os.path.join(self.dir, "*.pid")):
            name = os.path.basename(p)[:-4]
            if fnmatch.fnmatch(name, pattern) and self._alive(name):
                out.append(self.state(name))
        return [u for u in out if u]

    def state(self, name: str) -> Optional[UnitState]:
        if self._read(name, "pid") is None:
            return None
        started = self._read(name, "started")
        since = float(started) if started and started.isdigit() else None
        desc = self._read(name, "cmd") or ""
        if self._alive(name):
            return UnitState(name, "active", "running", description=desc, since=since)
        rc = self._read(name, "rc")
        code = int(rc) if rc and rc.lstrip("-").isdigit() else None
        return UnitState(name, "inactive", "dead", "success" if code == 0 else "exit-code", code, desc, since)

    def start(self, name, argv, *, cwd, log_path, env=None) -> None:
        r = self.sh.run([self.bg, "start", name, log_path, *argv], cwd=cwd, env=dict(env or {}), timeout=30)
        if not r.ok:
            raise RuntimeError(f"bg.sh start {name}: {r.text}")

    def stop(self, name: str) -> None:
        r = self.sh.run([self.bg, "stop", name], timeout=60)
        if not r.ok:
            raise RuntimeError(f"bg.sh stop {name}: {r.text}")
