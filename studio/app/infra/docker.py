"""Docker: container listing and console commands through the docker CLI (socket mounted into the container)."""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Optional, Protocol

from .shell import Shell


@dataclass
class ContainerInfo:
    name: str
    state: str        # running / exited / created ...
    status: str       # "Up 5 minutes (healthy)"


class Docker(Protocol):
    def containers(self, name_regex: str) -> list[ContainerInfo]:
        """All containers (running or not) whose name fully matches the regex."""
    def exec(self, name: str, argv: list[str], timeout: float = 20) -> tuple[int, str]: ...
    def logs_since(self, name: str, since: str, timeout: float = 20) -> str: ...


class DockerCli:
    def __init__(self, shell: Shell):
        self.sh = shell

    def containers(self, name_regex: str) -> list[ContainerInfo]:
        r = self.sh.run(["docker", "ps", "-a", "--format", "{{.Names}}\t{{.State}}\t{{.Status}}"], timeout=20)
        if not r.ok:
            raise RuntimeError(f"docker ps: {r.text}")
        rx = re.compile(name_regex)
        out = []
        for line in r.out.splitlines():
            parts = line.split("\t")
            if len(parts) == 3 and rx.fullmatch(parts[0]):
                out.append(ContainerInfo(*parts))
        return out

    def exec(self, name, argv, timeout=20):
        r = self.sh.run(["docker", "exec", name, *argv], timeout=timeout)
        return r.rc, r.text

    def logs_since(self, name, since, timeout=20):
        r = self.sh.run(["docker", "logs", "--since", since, name], timeout=timeout)
        return r.text
