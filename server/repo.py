"""フォルダ 1 つ分のコードを、モデルが自分で調べるための道具（読み取り専用）。

会話には「どのファイルの何行目か」だけを残し、送るたびにここで本文を作り直す。
同じ引数からは必ず同じ文字列を作るので、ファイルが変わらないかぎり KV キャッシュが効く。
"""
from __future__ import annotations

import os
import re

MAP_CHARS = 13_000        # 先頭に固定する地図の上限（約 4K トークン）
READ_CHARS = 18_000       # 1 回の読み込みの上限
SEARCH_CHARS = 6_000
MIN_CHARS = 1_500
MAX_LINE = 400

SYSTEM_PROMPT = """You are a code-reading partner for one repository on the user's machine. You can only read it.

How to work:
- Before answering, read the code the question depends on with the tools. The repository map lists names only; never write, quote or describe code you have not read in this conversation. If something is not in the repository, say so.
- Code already read in this conversation stays available. Do not read the same lines again.
- Request several files in one step when you already know you need them. Prefer line ranges for long files. Stop reading as soon as you can answer.
- Reading is slow on this machine. For overviews, rely on the map, the README and the entry points, and read at most two or three files in short ranges; go deeper only when asked.
- Greetings and questions unrelated to the repository need no tools.

How to answer:
- Start with the answer. No preamble, no description of your process.
- Cite locations as `path/to/file.py:12-20`, with paths relative to the repository root and the line numbers shown by read_file.
- When the question involves mathematics, derive it from what this code actually computes: tie each symbol to its variable and line, keep the implementation's own details (batch averaging, clipping, axis and shape conventions, sign, approximations), show the steps without skipping, and point out where the code differs from the textbook form.
- Write formulas in LaTeX: $...$ inline and $$...$$ for display. Use backticks for identifiers.
- Match the length to the question. Answer in the language given by the [Lang] tag, without mentioning the tag."""

_PATH = {"type": "string", "description": "Path relative to the repository root"}
TOOLS = [
    {"type": "function", "function": {
        "name": "read_file",
        "description": "Read a file with line numbers. Give start and end to read only that range.",
        "parameters": {"type": "object", "required": ["path"], "properties": {
            "path": _PATH, "start": {"type": "integer"}, "end": {"type": "integer"}}}}},
    {"type": "function", "function": {
        "name": "search",
        "description": "Search all source files with a regular expression. Returns path:line: text.",
        "parameters": {"type": "object", "required": ["pattern"], "properties": {
            "pattern": {"type": "string"}, "path": {"type": "string", "description": "Limit to this file or directory"}}}}},
    {"type": "function", "function": {
        "name": "list_files",
        "description": "List the source files under a directory, with their functions and classes.",
        "parameters": {"type": "object", "required": ["path"], "properties": {"path": _PATH}}}},
]


class ToolError(Exception):
    pass


class Repo:
    def __init__(self, glimmer, root: str) -> None:
        self.g = glimmer
        self.root = os.path.realpath(os.path.expanduser(root))
        if not os.path.isdir(self.root):
            raise ValueError(f"Folder not found: {root}")
        self._files: list[str] | None = None
        self._listing: str | None = None

    @property
    def files(self) -> list[str]:
        if self._files is None:
            found = (os.path.relpath(f, self.root) for f in self.g._collect_dir_files(self.root))
            self._files = [f for f in found if self._inside(os.path.join(self.root, f))]
        return self._files

    # ---- パス -----------------------------------------------------------
    def _inside(self, full: str) -> bool:
        real = os.path.realpath(full)
        return real == self.root or real.startswith(self.root.rstrip(os.sep) + os.sep)

    def rel(self, path: str) -> str:
        """モデルや画面から来たパスを、フォルダ内の相対パスに直す。外と隠しファイルは断る。"""
        path = str(path or "").strip().strip("`")
        full = os.path.normpath(os.path.join(self.root, os.path.expanduser(path)))
        rel = os.path.relpath(full, self.root)
        if rel.startswith("..") or not self._inside(full):
            raise ToolError("path is outside the repository")
        if rel != "." and any(part.startswith(".") for part in rel.split(os.sep)):
            raise ToolError("hidden files are not available")
        return rel

    def lines(self, rel: str) -> list[str]:
        full = os.path.join(self.root, rel)
        if os.path.isdir(full):
            raise ToolError("this is a directory; use list_files")
        if not os.path.isfile(full):
            name = os.path.basename(rel)
            near = [f for f in self.files if os.path.basename(f) == name][:5]
            raise ToolError("file not found" + (f"; did you mean {', '.join(near)}?" if near else ""))
        if os.path.getsize(full) > 1_500_000 or self.g._is_binary_file(full):
            raise ToolError("not a readable text file")
        with open(full, encoding="utf-8", errors="replace") as f:
            return f.read().splitlines()

    # ---- 地図 -----------------------------------------------------------
    def _symbols(self, rel: str, limit: int) -> str:
        """行番号は入れない。少し編集しただけで先頭のキャッシュが無効になるのを避けるため。"""
        if rel.endswith((".md", ".json", ".toml", ".yaml", ".yml")):
            return ""
        try:
            names = [s.qualname for s in self.g.extract_symbols(rel, self.lines(rel))]
        except (ToolError, OSError):
            return ""
        names = list(dict.fromkeys(n for n in names if not n.split(".")[-1].startswith("__")))
        more = f", +{len(names) - limit}" if len(names) > limit else ""
        return ", ".join(names[:limit]) + more

    def map(self, budget: int = MAP_CHARS, under: str = ".") -> str:
        """入りきる範囲で、いちばん詳しい一覧を返す。"""
        prefix = "" if under == "." else under.rstrip("/") + "/"
        files = [f for f in self.files if f.startswith(prefix) or f == under]
        if not files:
            raise ToolError("no source files here")
        plain = "\n".join(files)
        if len(plain) <= budget:
            if len(files) <= 600:
                for limit in (24, 10, 5):
                    out, size = [], 0
                    for f in files:
                        names = self._symbols(f, limit)
                        out.append(f"{f}: {names}" if names else f)
                        size += len(out[-1]) + 1
                        if size > budget:
                            break
                    else:
                        return "\n".join(out)
            return plain
        # 多すぎるときはフォルダごとの件数に畳む
        for depth in (4, 3, 2, 1):
            counts: dict[str, int] = {}
            base = prefix.count("/")
            for f in files:
                parts = f.split("/")
                key = "/".join(parts[:base + depth]) + ("/" if len(parts) > base + depth else "")
                counts[key] = counts.get(key, 0) + 1
            text = "\n".join(f"{k} ({n} files)" if k.endswith("/") else k for k, n in counts.items())
            if len(text) <= budget or depth == 1:
                return text[:budget] + "\n(use list_files on a directory to see inside)"
        return ""

    def listing(self) -> str:
        if self._listing is None:
            try:
                self._listing = self.map()
            except ToolError:
                self._listing = "(no source files)"
        return self._listing

    def system(self) -> str:
        name = os.path.basename(self.root) or self.root
        return f"{SYSTEM_PROMPT}\n\n<repository name=\"{name}\">\n{self.listing()}\n</repository>"

    # ---- 道具 -----------------------------------------------------------
    def plan(self, name: str, args: dict, budget: int) -> dict:
        """実行する内容を確定する。返した辞書だけで、あとから同じ結果を作り直せる。"""
        budget = max(MIN_CHARS, budget)
        try:
            if name == "read_file":
                rel = self.rel(args.get("path", ""))
                lines = self.lines(rel)
                total = len(lines)
                start = max(1, int(args.get("start") or 1))
                want = min(total, int(args.get("end") or total))
                if total and (start > total or want < start):
                    raise ToolError(f"line range is outside the file ({total} lines)")
                size, end = 0, start - 1
                for i in range(start, want + 1):
                    size += min(len(lines[i - 1]), MAX_LINE) + 7
                    if size > min(READ_CHARS, budget) and end >= start:
                        break
                    end = i
                return {"kind": "read", "path": rel, "start": start, "end": end, "total": total, "cut": end < want}
            if name == "search":
                pattern = str(args.get("pattern") or "")
                if not pattern:
                    raise ToolError("pattern is empty")
                return {"kind": "search", "pattern": pattern, "path": self.rel(args.get("path") or "."),
                        "max": min(SEARCH_CHARS, budget)}
            if name == "list_files":
                return {"kind": "list", "path": self.rel(args.get("path") or "."), "max": min(SEARCH_CHARS, budget)}
            raise ToolError(f"unknown tool: {name}")
        except (ToolError, ValueError, TypeError) as exc:
            return {"kind": "error", "path": str(args.get("path") or args.get("pattern") or name), "error": str(exc)}

    def run(self, step: dict) -> str:
        try:
            if step["kind"] == "error":
                return f"Error: {step['error']}"
            if step["kind"] == "read":
                return self._read(step)
            if step["kind"] == "search":
                return self._search(step)[0]
            return self.map(step["max"], self.rel(step["path"]))
        except (ToolError, OSError) as exc:
            return f"Error: {exc}"

    def _read(self, step: dict) -> str:
        rel = self.rel(step["path"])
        lines = self.lines(rel)
        start, end = step["start"], min(step["end"], len(lines))
        body = "\n".join(f"{i}| {lines[i - 1][:MAX_LINE]}" for i in range(start, end + 1))
        more = f"\n(truncated; continue with start={end + 1})" if step.get("cut") else ""
        return f"{rel}:{start}-{end} of {len(lines)} lines\n{body}{more}"

    def _search(self, step: dict) -> tuple[str, int]:
        try:
            rx = re.compile(step["pattern"], re.IGNORECASE)
        except re.error:
            rx = re.compile(re.escape(step["pattern"]), re.IGNORECASE)
        under = self.rel(step["path"])
        out, size, hits = [], 0, 0
        for f in self.files:
            if under != "." and f != under and not f.startswith(under + "/"):
                continue
            try:
                lines = self.lines(f)
            except (ToolError, OSError):
                continue
            for i, line in enumerate(lines, 1):
                if not rx.search(line[:2000]):
                    continue
                hits += 1
                row = f"{f}:{i}: {line.strip()[:160]}"
                if size + len(row) <= step["max"]:
                    out.append(row)
                    size += len(row) + 1
        if not hits:
            return "No matches", 0
        more = f"\n(showing {len(out)} of {hits} matches; narrow the pattern)" if hits > len(out) else ""
        return "\n".join(out) + more, hits

    def hits(self, step: dict) -> int:
        try:
            return self._search(step)[1]
        except (ToolError, OSError):
            return 0
