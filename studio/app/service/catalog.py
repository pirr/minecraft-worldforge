"""Catalog: mechanics (from pipeline/sheets/sheetgen.py MECH) and tales (pipeline/sheets/tales.txt)."""
from __future__ import annotations

import ast
import os

from ..domain import Mechanic, Tale
from .context import Ctx

# Russian labels for the ids sheetgen knows; unknown ids fall back to the English name
RU = {
    "M1": "замок и ключ", "M2": "два рычага/плиты разом (соло: хватит одного)", "M3": "удержать зону против волн",
    "M4": "волны на арене / босс с фазами", "M5": "узор рычагов, подсказка в другом месте",
    "M6": "загадка (ответ в разговоре, два неверных)", "M7": "три находки в стороне, одна под охраной",
    "M8": "стрельба по мишеням с рубежа 8+ блоков", "M11": "паркур над водой с чекпоинтами", "M13": "донести реликвию",
    "M14": "носитель света в тёмной пещере", "M16": "раздельные пути: A открывает дверь B",
    "M17": "мелодия на нотных блоках", "M18": "выбор с последствием", "M19": "мир меняется", "M21": "плавание на лодке",
    "M27": "путь-переключатель: проводник поднимает камни", "M28": "выстрел переключает стены",
}


class Catalog:
    def __init__(self, ctx: Ctx):
        self.ctx = ctx
        self._mech: tuple[float, list[Mechanic]] | None = None
        self._tales: tuple[float, list[Tale]] | None = None

    def mechanics(self) -> list[Mechanic]:
        f = self.ctx.infra.files
        path = os.path.join(self.ctx.settings.bench, "sheets", "sheetgen.py")
        st = f.stat(path)
        mtime = st.modified if st else 0
        if self._mech and self._mech[0] == mtime:
            return self._mech[1]
        mech = parse_mech(f.read_text(path)) if st else {}
        out = [Mechanic(k, RU.get(k, v[0]), v[0], v[1]) for k, v in mech.items()]
        self._mech = (mtime, out)
        return out

    def mechanic_ids(self) -> set[str]:
        return {m.id for m in self.mechanics()}

    def mechanic_name(self, mid: str) -> str:
        for m in self.mechanics():
            if m.id == mid:
                return m.name
        return RU.get(mid, "")

    def tales(self) -> list[Tale]:
        f = self.ctx.infra.files
        path = os.path.join(self.ctx.settings.bench, "sheets", "tales.txt")
        st = f.stat(path)
        mtime = st.modified if st else 0
        if self._tales and self._tales[0] == mtime:
            return self._tales[1]
        out = parse_tales(f.read_text(path)) if st else []
        self._tales = (mtime, out)
        return out


def parse_mech(src: str) -> dict[str, tuple[str, str]]:
    """The MECH = {...} literal of sheetgen.py, without importing it."""
    for node in ast.parse(src).body:
        if isinstance(node, ast.Assign) and any(isinstance(t, ast.Name) and t.id == "MECH" for t in node.targets):
            return ast.literal_eval(node.value)
    return {}


def parse_tales(text: str) -> list[Tale]:
    """Same filtering as sheetgen.py, so the index is what `--start` expects."""
    lines = [l.split("|") for l in text.splitlines(keepends=True) if l.strip() and not l.startswith("#")]
    return [Tale(i, p[0].strip(), (p[1].strip() if len(p) > 1 else "")) for i, p in enumerate(lines)]
