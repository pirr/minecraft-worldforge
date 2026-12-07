"""What every service gets: the infra ports and the settings."""
from __future__ import annotations

import time
from dataclasses import dataclass, field
from typing import Callable

from ..config import Settings
from ..infra import Docker, Files, Host, Shell, Units


@dataclass
class Infra:
    units: Units
    shell: Shell
    files: Files
    docker: Docker
    host: Host
    sleep: Callable[[float], None] = field(default=time.sleep)


@dataclass
class Ctx:
    infra: Infra
    settings: Settings
