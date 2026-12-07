"""Shell: run a program with a timeout and capture its output."""
from __future__ import annotations

import os
import subprocess
from dataclasses import dataclass
from typing import Mapping, Optional, Protocol, Sequence


@dataclass
class ShellResult:
    rc: int
    out: str
    err: str = ""

    @property
    def ok(self) -> bool:
        return self.rc == 0

    @property
    def text(self) -> str:
        return (self.out + ("\n" + self.err if self.err else "")).strip()


class Shell(Protocol):
    def run(self, argv: Sequence[str], *, cwd: Optional[str] = None, env: Optional[Mapping[str, str]] = None,
            timeout: float = 60) -> ShellResult: ...


class SubprocessShell:
    def run(self, argv, *, cwd=None, env=None, timeout=60) -> ShellResult:
        full_env = dict(os.environ)
        if env:
            full_env.update(env)
        try:
            p = subprocess.run(list(argv), cwd=cwd, env=full_env, capture_output=True, text=True, timeout=timeout,
                               stdin=subprocess.DEVNULL)
            return ShellResult(p.returncode, p.stdout, p.stderr)
        except subprocess.TimeoutExpired as e:
            out = e.stdout.decode() if isinstance(e.stdout, bytes) else (e.stdout or "")
            return ShellResult(124, out, f"timeout after {timeout:.0f} s")
        except FileNotFoundError as e:
            return ShellResult(127, "", str(e))
