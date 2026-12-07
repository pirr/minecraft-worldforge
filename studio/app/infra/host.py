"""Host: CPU, memory, GPU, temperatures and the clock."""
from __future__ import annotations

import glob
import os
import threading
import time
from typing import Optional, Protocol

from .shell import Shell

# hwmon drivers and the sensor label that means "the CPU package", best first
CPU_SENSORS = [("k10temp", "Tctl"), ("k10temp", "Tdie"), ("coretemp", "Package id 0"), ("zenpower", "Tdie"),
               ("cpu_thermal", None), ("acpitz", None)]


class Host(Protocol):
    def memory_mb(self) -> tuple[int, int]:
        """(total, available) in MB."""
    def cpu(self) -> tuple[Optional[float], int, Optional[float], str]:
        """(busy % since the previous call or None, cores, package temperature °C or None, model name)."""
    def gpu(self) -> Optional[tuple[int, int, Optional[float], Optional[int]]]:
        """(memory used MB, utilisation %, temperature °C, memory total MB) or None when there is no GPU."""
    def now(self) -> float: ...


class LinuxHost:
    def __init__(self, shell: Shell, proc: str = "/proc", sys: str = "/sys"):
        self.sh = shell
        self.proc, self.sys = proc, sys
        self._prev: Optional[tuple[int, int]] = None
        self._lock = threading.Lock()
        self._model: Optional[str] = None

    def memory_mb(self):
        kv = {}
        with open(os.path.join(self.proc, "meminfo")) as f:
            for line in f:
                k, v = line.split(":", 1)
                kv[k] = int(v.split()[0])
        return kv.get("MemTotal", 0) // 1024, kv.get("MemAvailable", 0) // 1024

    def _cpu_times(self) -> tuple[int, int]:
        with open(os.path.join(self.proc, "stat")) as f:
            v = [int(x) for x in f.readline().split()[1:]]
        idle = v[3] + (v[4] if len(v) > 4 else 0)          # idle + iowait
        total = sum(v[:8])                                  # guest time is already in user/nice
        return total - idle, total

    def cpu(self):
        busy, total = self._cpu_times()
        with self._lock:
            prev, self._prev = self._prev, (busy, total)
        pct = None
        if prev and total > prev[1]:
            pct = round(100.0 * (busy - prev[0]) / (total - prev[1]), 1)
        return pct, os.cpu_count() or 0, self._cpu_temp(), self._cpu_model()

    def _cpu_model(self) -> str:
        if self._model is None:
            self._model = ""
            try:
                with open(os.path.join(self.proc, "cpuinfo")) as f:
                    for line in f:
                        if line.startswith("model name"):
                            self._model = line.split(":", 1)[1].strip()
                            break
            except OSError:
                pass
        return self._model

    def _cpu_temp(self) -> Optional[float]:
        mons = {}
        for h in glob.glob(os.path.join(self.sys, "class", "hwmon", "hwmon*")):
            try:
                with open(os.path.join(h, "name")) as f:
                    mons.setdefault(f.read().strip(), h)
            except OSError:
                continue
        for driver, label in CPU_SENSORS:
            h = mons.get(driver)
            if not h:
                continue
            for inp in sorted(glob.glob(os.path.join(h, "temp*_input"))):
                lab = inp[: -len("_input")] + "_label"
                try:
                    if label is not None:
                        with open(lab) as f:
                            if f.read().strip() != label:
                                continue
                    with open(inp) as f:
                        return round(int(f.read().strip()) / 1000, 1)
                except (OSError, ValueError):
                    continue
        return None

    def gpu(self):
        r = self.sh.run(["nvidia-smi", "--query-gpu=memory.used,utilization.gpu,temperature.gpu,memory.total",
                         "--format=csv,noheader,nounits"], timeout=10)
        if not r.ok or not r.out.strip():
            return None
        parts = [x.strip() for x in r.out.splitlines()[0].split(",")]
        num = lambda x: float(x) if x.replace(".", "", 1).isdigit() else None
        try:
            used, util = int(parts[0]), int(parts[1])
        except (ValueError, IndexError):
            return None
        temp = num(parts[2]) if len(parts) > 2 else None
        total = num(parts[3]) if len(parts) > 3 else None
        return used, util, temp, int(total) if total else None

    def now(self):
        return time.time()
