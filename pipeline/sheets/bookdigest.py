#!/usr/bin/env python3
"""A long story (a short novel, 50-100 book pages = 100-250 thousand characters) -> a story digest for sheetgen --story.
   pipeline/sheets/bookdigest.py book.txt [--title "Название"] [--episode "какую часть взять"] > digest.txt
Map: the text in ~12000-character chunks, each -> notes (heroes, places, objects, events, conflicts, good riddle/puzzle moments).
Reduce: the notes -> one digest (~5000 characters) of what a game level needs; --episode narrows it to one part of the book.
Uses WF_MODEL_WRITER from .env. About 1 minute per chunk on a local model."""
import os, re, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "lib"))
from llm import chat  # noqa: E402
args = sys.argv[1:]; opt = lambda k, v=None: args[args.index(k) + 1] if k in args else v
text = open(args[0]).read(); title = opt("--title") or text.strip().split("\n", 1)[0].strip(" #"); ep = opt("--episode")
def ask(prompt, effort="low", mx=8000):
    return chat([{"role": "user", "content": prompt}], role="writer", effort=effort, max_tokens=mx, timeout=1800)[0].strip()
# chunks on paragraph borders
paras, chunks, cur = re.split(r"\n\s*\n", text), [], ""
for p in paras:
    if len(cur) + len(p) > 12000 and cur: chunks.append(cur); cur = ""
    cur += p + "\n\n"
if cur.strip(): chunks.append(cur)
notes = []
for i, c in enumerate(chunks):
    notes.append(ask(f"""Это часть {i + 1} из {len(chunks)} повести «{title}». Выпиши кратко (по-русски, пунктами, не больше 1500 знаков), что пригодится для детской игры по ней:
герои (кто, какой характер, как говорит), места (как выглядят), важные предметы, события части, препятствия и испытания героев, загадки/хитрости/тайны, враги.
Только то, что есть в тексте.\n\n<<<\n{c}\n>>>"""))
    print(f"chunk {i + 1}/{len(chunks)}", file=sys.stderr)
focus = f"Возьми для уровня только эту часть книги: {ep}." if ep else "Уровень — сжатый пересказ всей книги: от завязки к развязке."
out = ask(f"""Ниже заметки по частям повести «{title}». Составь из них ОПИСАНИЕ ИСТОРИИ для сценариста короткого детского уровня Minecraft (один регион, ~12 минут, 2-3 игрока помогают героям).
{focus}
Формат (не больше 5000 знаков): первая строка — название; затем: Сюжет (5-8 предложений), Герои (имя — характер, манера речи), Места (5-7, как выглядят),
Предметы, Испытания героев в книге (что они делали — из них получатся шаги игры), Поворот (что неожиданно меняется), Развязка. Держись книги.
\nЗАМЕТКИ:\n""" + "\n\n".join(f"── часть {i + 1}\n{n}" for i, n in enumerate(notes)), effort="high", mx=16000)
print(re.sub(r"<think>[\s\S]*?</think>", "", out).strip())
