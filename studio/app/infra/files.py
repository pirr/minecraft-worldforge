"""Files: reading/writing only inside the allowed roots (anything else raises PermissionError)."""
from __future__ import annotations

import glob as _glob
import os
import tarfile
from dataclasses import dataclass
from typing import Optional, Protocol, Sequence


@dataclass
class FileStat:
    path: str
    size: int
    modified: float
    is_dir: bool


class Files(Protocol):
    def exists(self, path: str) -> bool: ...
    def stat(self, path: str) -> Optional[FileStat]: ...
    def read_text(self, path: str, limit: Optional[int] = None) -> str: ...
    def read_from(self, path: str, offset: int, max_bytes: int = 256_000) -> tuple[str, int]:
        """Text from byte offset; returns (text, new offset). Missing file → ("", offset)."""
    def write_text(self, path: str, text: str) -> None: ...
    def delete(self, path: str) -> None: ...
    def glob(self, pattern: str) -> list[str]: ...
    def listdir(self, path: str) -> list[str]: ...
    def tar_names(self, path: str, limit: int = 2000) -> list[str]: ...


class LocalFiles:
    def __init__(self, roots: Sequence[str]):
        self.roots = [os.path.realpath(r) for r in roots]

    def _p(self, path: str) -> str:
        real = os.path.realpath(path)
        if not any(real == r or real.startswith(r + os.sep) for r in self.roots):
            raise PermissionError(f"path outside the allowed folders: {path}")
        return real

    def exists(self, path):
        return os.path.exists(self._p(path))

    def stat(self, path):
        p = self._p(path)
        try:
            s = os.stat(p)
        except FileNotFoundError:
            return None
        return FileStat(path, s.st_size, s.st_mtime, os.path.isdir(p))

    def read_text(self, path, limit=None):
        with open(self._p(path), encoding="utf-8", errors="replace") as f:
            return f.read(limit) if limit else f.read()

    def read_from(self, path, offset, max_bytes=256_000):
        p = self._p(path)
        try:
            size = os.path.getsize(p)
        except FileNotFoundError:
            return "", offset
        if size < offset:      # file was truncated/rotated
            offset = 0
        with open(p, "rb") as f:
            f.seek(offset)
            data = f.read(max_bytes)
        # do not cut a UTF-8 character or a line in half: stop at the last newline when there is more to read
        if len(data) == max_bytes and b"\n" in data:
            data = data[: data.rindex(b"\n") + 1]
        return data.decode("utf-8", errors="replace"), offset + len(data)

    def write_text(self, path, text):
        p = self._p(path)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        tmp = p + ".tmp-ws"
        with open(tmp, "w", encoding="utf-8") as f:
            f.write(text)
        os.replace(tmp, p)

    def delete(self, path):
        p = self._p(path)
        if os.path.isfile(p):
            os.remove(p)

    def glob(self, pattern):
        self._p(os.path.dirname(pattern) or ".")
        return sorted(_glob.glob(pattern))

    def listdir(self, path):
        p = self._p(path)
        return sorted(os.listdir(p)) if os.path.isdir(p) else []

    def tar_names(self, path, limit=2000):
        names = []
        with tarfile.open(self._p(path), "r:gz") as t:
            for m in t:
                names.append(m.name)
                if len(names) >= limit:
                    break
        return names
