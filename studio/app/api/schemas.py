"""Request bodies of the HTTP API (responses are the domain dataclasses as JSON, see README)."""
from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, Field


class SheetSave(BaseModel):
    text: str


class SheetCreateManual(BaseModel):
    name: str
    text: str


class SheetNew(BaseModel):
    name: str
    source: Literal["tale", "story", "book"]
    tale_index: Optional[int] = None
    text: Optional[str] = None
    episode: Optional[str] = None
    mechanics: list[str] = Field(default_factory=list)
    force: bool = False


class BuildStart(BaseModel):
    sheet: str
    world_id: str
    name: str
    prefix: str
    builder: Literal["single", "staged"] = "single"
    play_after: bool = False
    force: bool = False


class PlayStart(BaseModel):
    run: str
    confirm: bool = False
    force: bool = False


class PlayStop(BaseModel):
    confirm: bool = False
