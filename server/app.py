#!/usr/bin/env python3
"""glimmer-chat のローカルバックエンド（標準ライブラリのみ）。

- 画面（dist/）の配信と、ファイル閲覧・チャット用の小さな API を 127.0.0.1 だけで提供する。
- フォルダを選んだ会話では、モデルが自分でコードを読んで答える（道具は repo.py、くり返しは api_chat）。
- 接続先やシンボル抽出は ~/.local/bin/glimmer をその場で import して使う（コピーしない）。
- glimmer サーバーを勝手に起動・停止しない。起動は画面のボタンを押したときだけ。
"""
from __future__ import annotations

import errno
import http.client
import importlib.machinery
import importlib.util
import json
import mimetypes
import os
import queue
import re
import shutil
import socket
import subprocess
import sys
import threading
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

from repo import TOOLS, Repo, ToolError

APP_HOST = "127.0.0.1"
APP_PORT = int(os.environ.get("GLIMMER_CHAT_PORT", "5178"))
DIST = os.path.realpath(os.path.join(os.path.dirname(__file__), "..", "dist"))
GLIMMER_BIN = os.environ.get("GLIMMER_BIN") or shutil.which("glimmer") or os.path.expanduser("~/.local/bin/glimmer")
MAX_FILE_BYTES = 1_500_000
MAX_TREE_FILES = 4000
# 回答に外部の画像などが混ざっても通信しない。読んだコードを URL に載せて送り出す手口を防ぐ
CSP = ("default-src 'self'; img-src 'self' data: blob:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; "
       "object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
ALLOWED_HOSTS = {f"{h}:{p}" for h in ("127.0.0.1", "localhost") for p in (APP_PORT, 5179)}


def _load_glimmer():
    sys.dont_write_bytecode = True  # ~/.local/bin に __pycache__ を作らない
    loader = importlib.machinery.SourceFileLoader("glimmer_cli", GLIMMER_BIN)
    spec = importlib.util.spec_from_loader("glimmer_cli", loader)
    module = importlib.util.module_from_spec(spec)
    sys.modules["glimmer_cli"] = module
    loader.exec_module(module)
    return module


g = _load_glimmer()

# --------------------------------------------------------------------------
# glimmer サーバー（concurrency = 1）への順番待ち
# --------------------------------------------------------------------------
class Turnstile:
    """先着順で 1 件ずつ通す。待ち順を画面に出すため Lock ではなく自前で持つ。"""

    def __init__(self) -> None:
        self._cond = threading.Condition()
        self._line: list[object] = []

    def enter(self, ticket: object) -> None:
        with self._cond:
            self._line.append(ticket)

    def wait(self, ticket: object, timeout: float) -> int:
        """自分の前にいる件数を返す。0 なら自分の番。"""
        with self._cond:
            if self._line.index(ticket) > 0:
                self._cond.wait(timeout)
            return self._line.index(ticket)

    def leave(self, ticket: object) -> None:
        with self._cond:
            if ticket in self._line:
                self._line.remove(ticket)
            self._cond.notify_all()

    def size(self) -> int:
        with self._cond:
            return len(self._line)


turnstile = Turnstile()


class UpstreamError(Exception):
    pass


class ContextFull(UpstreamError):
    pass


class Upstream:
    """1 リクエスト分の接続。別スレッドから close() で中断できる。"""

    def __init__(self, payload: dict) -> None:
        self._body = json.dumps(payload, ensure_ascii=False).encode()
        self._conn = http.client.HTTPConnection(g.HOST, g.PORT, timeout=600)
        self.events: queue.Queue = queue.Queue()
        self._closed = False
        threading.Thread(target=self._run, daemon=True).start()

    def _run(self) -> None:
        try:
            self._conn.connect()
            self._conn.request("POST", "/v1/chat/completions", self._body, {"Content-Type": "application/json"})
            resp = self._conn.getresponse()
            if resp.status != 200:
                raw = resp.read().decode("utf-8", "replace")
                if "context_length_exceeded" in raw:
                    raise ContextFull("context_length_exceeded. Use /compact or start a new chat.")
                raise UpstreamError(f"glimmer returned HTTP {resp.status}: {raw[:600]}")
            for raw_line in resp:
                line = raw_line.decode("utf-8", "ignore").strip()
                if not line.startswith("data: "):
                    continue
                if line == "data: [DONE]":
                    break
                self.events.put(("data", json.loads(line[6:])))
            self.events.put(("end", None))
        except Exception as exc:  # noqa: BLE001 - 画面に理由を出す
            if not self._closed:
                self.events.put(("error", exc))
        finally:
            self._conn.close()

    def close(self) -> None:
        self._closed = True
        sock = self._conn.sock
        if sock is not None:
            try:
                sock.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass


def base_payload(messages: list[dict], effort: str, max_tokens: int, tools: list | None = None) -> dict:
    payload = {
        "model": g.get_model_id(),
        "messages": messages,
        "temperature": g.DEFAULT_TEMP,
        "max_tokens": max_tokens,
        "reasoning_effort": "low" if effort == "none" else effort,
        "stream": True,
        "stream_options": {"include_usage": True},
    }
    if tools:
        payload["tools"] = tools
        payload["parallel_tool_calls"] = True
    elif effort == "none":  # 道具があるときに推論を省くと、読まずに架空のコードを書くことがあった
        payload["chat_template_kwargs"] = {"skip_reasoning": True}
    return payload


# --------------------------------------------------------------------------
# 会話の組み立て
# --------------------------------------------------------------------------
MAX_ROUNDS = 8
ANSWER_TOKENS = 4096
TOOL_TOKENS = 700  # 道具の定義の見積もり
_ratio = 1.0  # 実測 / 見積もり


def model_info() -> tuple[str | None, int]:
    """モデル名と、文脈の長さ。 glimmer の設定で変わるので毎回たずねる。"""
    try:
        conn = http.client.HTTPConnection(g.HOST, g.PORT, timeout=3)
        conn.request("GET", "/v1/models")
        model = json.loads(conn.getresponse().read())["data"][0]
        conn.close()
        return model["id"], int(model.get("context_length") or 32768)
    except Exception:  # noqa: BLE001
        return None, 32768


GENERAL_PROMPT = """You are a helpful assistant in a local chat app. You have no tools, no internet access and no access to the user's files; if a question needs them, say so instead of guessing.

Start with the answer and match the length to the question. Use Markdown, put code in fenced blocks, and write formulas in LaTeX: $...$ inline and $$...$$ for display. Answer in the language given by the [Lang] tag, without mentioning the tag."""

COMPACT_PROMPT = """Stop here and write a handover summary of this conversation. It will replace everything above in your context, so whatever you leave out is lost to you. Do not call any tools; reply with the summary only.

Use these headings, and skip a heading that has nothing to say:
## Goal
What the user is trying to understand or do, in their terms, including preferences and corrections they stated.
## Findings
What was established, with the names and values that matter (for code: shapes, axes, defaults, constants). Give every fact about a file its `path/to/file.py:12-20` location.
## Math
Symbols with what each one stands for (the variable, for code), and the final form of each derived result in LaTeX, with its assumptions. Skip intermediate steps.
## Open
Unanswered questions and what to look at next.

Rules: only state what appears above; never guess. The list of files read is attached automatically, so do not list files just because they were read. Mark anything uncertain as uncertain. Do not paste code blocks longer than three lines. Be dense: at most about 600 words. Write in {lang}, keeping the headings above as they are. {kept}{focus}"""

REREAD = " The code read back then is no longer visible to you: read a location again before quoting it or relying on details that are not below."
SUMMARY_NOTE = """(Earlier conversation, compacted to save context.{reread})

{summary}{files}

(End of the compacted part. The conversation continues below.)"""

DROPPED = "(removed from context to save space; call the tool again if you need it)"


def symbol_dict(sym) -> dict:
    return {"kind": sym.kind, "name": sym.qualname, "start": sym.start_line, "end": sym.end_line, "signature": sym.signature}


def estimate(text: str) -> int:
    """トークン数の見積もり。多めに出るようにしてある。"""
    wide = sum(1 for c in text if ord(c) > 0x2E80)
    return int((len(text) - wide) / 2.9 + wide * 0.9) + 8


class Conversation:
    """保存された発言から、毎回同じ messages を作る。

    読み込んだコードは id つきの「部品」として扱い、上限が近いときは古い順に外す。
    外した id は画面側が覚えておき、次からも外したままにする（KV キャッシュを壊し続けないため）。
    """

    def __init__(self, repo: Repo | None, history: list[dict], message: dict | None, dropped: list[str]) -> None:
        self.repo = repo
        self.context = model_info()[1]
        self.limit = self.context - ANSWER_TOKENS - 800
        self.keep = self.limit // 2  # 先頭が変わると読み直しになるので、外すときはまとめて外す
        self.dropped = set(dropped)
        self.newly_dropped: list[str] = []
        self.sizes: list[tuple[str, int]] = []
        self.messages: list[dict] = []
        self.source = [*history, *([message] if message else [])]
        self.rounds: list[dict] = []
        self.build()

    def _part(self, part_id: str, text: str) -> str:
        if part_id in self.dropped:
            return DROPPED
        self.sizes.append((part_id, estimate(text)))
        return text

    def _user(self, msg: dict) -> str:
        opts = msg.get("opts") or {}
        parts = []
        for ref in msg.get("refs") or []:
            if ref.get("file") and self.repo:
                parts.append("Attached file:\n" + self._part(ref["id"], self.repo.run({"kind": "read", **ref["file"]})))
            elif ref.get("text"):
                parts.append(f"Quote ({ref['label']}):\n```\n{ref['text']}\n```")
        if msg.get("viewing") and self.repo:
            parts.append(f"(File open on the user's screen: {msg['viewing']})")
        lang = "EN" if opts.get("lang") == "en" else "JA"
        parts.append(f"[Lang: {lang}]\n{msg['content']}")
        return "\n\n".join(parts)

    def _round(self, rnd: dict) -> None:
        self.messages.append({
            "role": "assistant", "content": rnd.get("text") or "", "reasoning_content": rnd.get("reasoning") or "",
            "tool_calls": [{"id": s["id"], "type": "function", "function": {"name": s["name"], "arguments": s["args"]}} for s in rnd["steps"]],
        })
        for s in rnd["steps"]:
            self.messages.append({"role": "tool", "tool_call_id": s["id"], "content": self._part(s["id"], self.repo.run(s))})

    def build(self) -> None:
        self.messages, self.sizes = [], []
        summary = ""  # 圧縮した会話の要約。続く質問の頭に付け、user が 2 つ並ばないようにする
        self.messages.append({"role": "system", "content": self.repo.system() if self.repo else GENERAL_PROMPT})
        for msg in self.source:
            if msg["role"] == "summary":
                files = msg.get("files") or []
                summary = SUMMARY_NOTE.format(summary=msg["content"], reread=REREAD if self.repo else "", files="\n\nFiles read so far: " + ", ".join(files) if files else "")
                continue
            if msg["role"] == "user":
                self.messages.append({"role": "user", "content": f"{summary}\n\n{self._user(msg)}" if summary else self._user(msg)})
                summary = ""
                continue
            if self.repo:
                for rnd in msg.get("rounds") or []:
                    self._round(rnd)
            self.messages.append({"role": "assistant", "content": msg["content"], "reasoning_content": msg.get("reasoning") or ""})
        for rnd in self.rounds:
            self._round(rnd)

    def tokens(self) -> int:
        tools = TOOL_TOKENS if self.repo else 0
        return tools + sum(estimate(m["content"] + m.get("reasoning_content", "")) for m in self.messages)

    def usage(self) -> dict:
        """文脈の内訳。見積もりを、直近の実測との比で補正する。"""
        fix = lambda n: round(n * _ratio)  # noqa: E731
        listing = estimate(self.repo.listing()) if self.repo else 0
        system = estimate(self.messages[0]["content"]) - listing
        code = sum(size for _, size in self.sizes)
        total = self.tokens()
        tools = TOOL_TOKENS if self.repo else 0
        return {
            "system": fix(system), "tools": fix(tools), "map": fix(listing), "code": fix(code),
            "messages": fix(total - system - tools - listing - code), "total": fix(total),
            "limit": self.context, "evictAt": fix(self.limit), "maxTokens": ANSWER_TOKENS,
            "parts": {part_id: fix(size) for part_id, size in self.sizes},
        }

    def trim(self, force: bool = False) -> bool:
        """上限が近ければ古い部品から外す。いま読んだばかりの往復は残す。"""
        total = self.tokens()
        if total <= self.limit and not force:
            return False
        fresh = {s["id"] for s in self.rounds[-1]["steps"]} if self.rounds else set()
        changed = False
        for part_id, size in list(self.sizes):
            if total <= self.keep:
                break
            if part_id in fresh:
                continue
            self.dropped.add(part_id)
            self.newly_dropped.append(part_id)
            total -= size
            changed = True
        if changed:
            self.build()
        return changed


def wired_gib() -> float | None:
    try:
        text = subprocess.run(["vm_stat"], capture_output=True, text=True, timeout=3).stdout
        page = int(re.search(r"page size of (\d+)", text).group(1))
        return round(int(re.search(r"Pages wired down:\s+(\d+)", text).group(1)) * page / 2**30, 1)
    except Exception:  # noqa: BLE001
        return None


_start_lock = threading.Lock()


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):  # noqa: A003
        if "/api/status" not in self.path:
            sys.stderr.write("%s %s\n" % (time.strftime("%H:%M:%S"), fmt % args))

    # ---- 共通 -----------------------------------------------------------
    def _allowed(self) -> bool:
        """他サイトのページや DNS リバインディングからローカルファイルを読ませない。"""
        if self.headers.get("Host") not in ALLOWED_HOSTS:
            return False
        origin = self.headers.get("Origin")
        return origin is None or urlparse(origin).netloc in ALLOWED_HOSTS

    def _json(self, data, status: int = 200) -> None:
        body = json.dumps(data, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _dispatch(self, routes: dict) -> None:
        if not self._allowed():
            return self._json({"error": "Origin not allowed"}, 403)
        url = urlparse(self.path)
        handler = routes.get(url.path)
        try:
            if handler:
                return handler(url)
            if self.command == "GET" and not url.path.startswith("/api/"):
                return self._static(url.path)
            self._json({"error": "not found"}, 404)
        except (BrokenPipeError, ConnectionResetError):
            self.close_connection = True
        except (OSError, ValueError, KeyError) as exc:
            self._json({"error": str(exc)}, 400)

    def do_GET(self) -> None:  # noqa: N802
        self._dispatch({
            "/api/status": self.api_status,
            "/api/browse": self.api_browse,
            "/api/tree": self.api_tree,
            "/api/file": self.api_file,
        })

    def do_POST(self) -> None:  # noqa: N802
        if "application/json" not in (self.headers.get("Content-Type") or ""):
            self.close_connection = True
            return self._json({"error": "JSON only"}, 415)
        self.payload = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
        self._dispatch({
            "/api/attach": self.api_attach,
            "/api/context": self.api_context,
            "/api/map": self.api_map,
            "/api/warm": self.api_warm,
            "/api/chat": self.api_chat,
            "/api/compact": self.api_compact,
            "/api/start": self.api_start,
        })

    def _static(self, path: str) -> None:
        full = os.path.realpath(os.path.join(DIST, path.lstrip("/") or "index.html"))
        if not full.startswith(DIST + os.sep) or not os.path.isfile(full):
            full = os.path.join(DIST, "index.html")
        if not os.path.isfile(full):
            return self._json({"error": "dist/ is missing. Run pnpm build first"}, 404)
        with open(full, "rb") as f:
            body = f.read()
        self.send_response(200)
        self.send_header("Content-Type", mimetypes.guess_type(full)[0] or "application/octet-stream")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Content-Security-Policy", CSP)
        self.end_headers()
        self.wfile.write(body)

    # ---- API ------------------------------------------------------------
    def api_status(self, _url) -> None:
        info = {"healthy": g.is_healthy(), "model": None, "context": 32768, "queue": turnstile.size(), "wiredGiB": wired_gib()}
        if info["healthy"]:
            info["model"], info["context"] = model_info()
        self._json(info)

    def api_start(self, _url) -> None:
        if not _start_lock.acquire(blocking=False):
            return self._json({"error": "Already starting"}, 409)
        try:
            res = subprocess.run([GLIMMER_BIN, "start"], capture_output=True, text=True, timeout=180, stdin=subprocess.DEVNULL)
            ok = res.returncode == 0 and g.is_healthy()
            self._json({"ok": ok, "error": None if ok else (res.stderr or res.stdout)[-600:]}, 200 if ok else 500)
        except subprocess.TimeoutExpired:
            self._json({"error": "Start timed out after 3 minutes"}, 500)
        finally:
            _start_lock.release()

    def api_browse(self, url) -> None:
        path = os.path.realpath(os.path.expanduser(parse_qs(url.query).get("path", ["~"])[0]))
        if not os.path.isdir(path):
            raise ValueError(f"Folder not found: {path}")
        with os.scandir(path) as it:
            dirs = sorted((e.name for e in it if e.is_dir() and not e.name.startswith(".")), key=str.lower)
        self._json({"path": path, "parent": os.path.dirname(path), "dirs": dirs})

    def api_tree(self, url) -> None:
        root = os.path.realpath(os.path.expanduser(parse_qs(url.query)["root"][0]))
        if not os.path.isdir(root):
            raise ValueError(f"Folder not found: {root}")
        files = [os.path.relpath(f, root) for f in g._collect_dir_files(root)]
        self._json({"root": root, "files": files[:MAX_TREE_FILES], "truncated": len(files) > MAX_TREE_FILES})

    def api_file(self, url) -> None:
        """画面で開くファイル。モデルの道具と同じ規則で、選んだフォルダの外と隠しファイルは断る。"""
        query = parse_qs(url.query)
        repo = Repo(g, query["root"][0])
        try:
            path = os.path.realpath(os.path.join(repo.root, repo.rel(query["path"][0])))
        except ToolError as exc:
            raise ValueError(f"Cannot open: {exc}") from exc
        if not os.path.isfile(path):
            raise ValueError(f"File not found: {path}")
        if os.path.getsize(path) > MAX_FILE_BYTES or g._is_binary_file(path):
            raise ValueError("Too large or not a text file")
        with open(path, encoding="utf-8", errors="replace") as f:
            lines = f.read().splitlines()
        self._json({"path": path, "text": "\n".join(lines), "lines": len(lines),
                    "symbols": [symbol_dict(s) for s in g.extract_symbols(path, lines)]})

    def api_attach(self, _url) -> None:
        """`path`、`path:10-20`、関数・クラス名を、質問に添えるファイル範囲に直す。"""
        repo, spec = Repo(g, self.payload["root"]), str(self.payload["spec"]).strip().strip("`")
        match = re.match(r"^(.+?):(\d+)(?:-(\d+))?$", spec)
        args = {"path": match[1], "start": int(match[2]), "end": int(match[3] or match[2])} if match else {"path": spec}
        step = repo.plan("read_file", args, 10**9)
        if step["kind"] == "error" and not match:
            for f in repo.files:
                try:
                    sym = next((s for s in g.extract_symbols(f, repo.lines(f)) if spec in (s.qualname, s.qualname.split(".")[-1])), None)
                except (ToolError, OSError):
                    continue
                if sym:
                    step = repo.plan("read_file", {"path": f, "start": sym.start_line, "end": sym.end_line}, 10**9)
                    break
        if step["kind"] == "error":
            raise ValueError(f"Not found: {spec}")
        self._json(step)

    def api_context(self, _url) -> None:
        p = self.payload
        repo = Repo(g, p["root"]) if p.get("root") else None
        self._json(Conversation(repo, list(p.get("history") or []), None, list(p.get("dropped") or [])).usage())

    def api_map(self, _url) -> None:
        try:
            self._json({"map": Repo(g, self.payload["root"]).map()})
        except ToolError:
            self._json({"map": "(no source files)"})

    def api_warm(self, _url) -> None:
        """次の質問で待たないよう、先頭だけ先に読ませておく。フォルダを選んだ直後（指示と地図）と、圧縮の直後（要約まで）に呼ばれる。"""
        p = self.payload
        repo = Repo(g, p["root"]) if p.get("root") else None
        messages = Conversation(repo, list(p.get("history") or []), {"role": "user", "content": "hi"}, []).messages
        if turnstile.size() or not g.is_healthy():
            return self._json({"ok": False})
        ticket = object()
        turnstile.enter(ticket)
        up = None
        try:
            while turnstile.wait(ticket, 0.5) > 0:
                pass
            up = Upstream(base_payload(messages, "low" if repo else "none", 1, TOOLS if repo else None))
            while up.events.get()[0] == "data":
                pass
            self._json({"ok": True})
        finally:
            if up:
                up.close()
            turnstile.leave(ticket)

    # ---- チャット（SSE） --------------------------------------------------
    def _event(self, name: str, data: dict) -> None:
        self.wfile.write(f"event: {name}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n".encode())
        self.wfile.flush()

    def _consume(self, payload: dict, on_data) -> None:
        """上流を読みつつ 0.5 秒ごとに ping する。画面側が切れたら上流も閉じて枠を空ける。"""
        up = Upstream(payload)
        try:
            while True:
                try:
                    kind, data = up.events.get(timeout=0.5)
                except queue.Empty:
                    self.wfile.write(b": ping\n\n")
                    self.wfile.flush()
                    continue
                if kind == "end":
                    return
                if kind == "error":
                    raise data if isinstance(data, UpstreamError) else UpstreamError(str(data))
                on_data(data)
        finally:
            up.close()

    def api_chat(self, _url) -> None:
        p = self.payload
        message, history = p["message"], list(p.get("history") or [])
        effort = (message.get("opts") or {}).get("effort", "none")
        if effort not in ("none", "low", "medium", "high", "xhigh"):
            raise ValueError("Invalid effort")
        self._in_turn(lambda repo: self._explore(Conversation(repo, history, message, list(p.get("dropped") or [])), effort))

    def api_compact(self, _url) -> None:
        """いまの会話の続きとして要約を書かせる。先頭が変わらないので KV キャッシュがそのまま効く。"""
        p = self.payload
        history = list(p.get("history") or [])
        if not history:
            raise ValueError("Nothing to compact yet")
        keep, focus = int(p.get("keep") or 0), str(p.get("focus") or "").strip()
        prompt = COMPACT_PROMPT.format(
            kept=f"The last {keep} question(s) and answer(s) stay in context word for word, so do not repeat them." if keep else "",
            focus=f"\nThe user asked you to focus on: {focus}" if focus else "",
            lang="English" if p.get("lang") == "en" else "Japanese")
        self._in_turn(lambda repo: self._compact(Conversation(repo, history, None, list(p.get("dropped") or [])), prompt))

    def _compact(self, talk: Conversation, prompt: str) -> None:
        t0 = time.perf_counter()
        talk.trim()
        talk.messages.append({"role": "user", "content": prompt})
        effort = "low" if talk.repo else "none"
        first: dict = {}
        for _ in range(2):
            res = self._generate(talk, effort)
            first = first or res["usage"]
            if not res["calls"]:
                break
            # 禁じても道具を呼ぶことがある。断って、もう一度だけ書かせる
            self._event("reset", {})
            talk.messages.append({
                "role": "assistant", "content": res["text"], "reasoning_content": res["reasoning"],
                "tool_calls": [{"id": c["id"], "type": "function", "function": {"name": c["name"], "arguments": c["args"] or "{}"}} for c in res["calls"]]})
            talk.messages += [{"role": "tool", "tool_call_id": c["id"], "content": "Tools are disabled. Write the summary now."} for c in res["calls"]]
        if res["calls"] or not res["text"].strip():
            raise UpstreamError("The model did not write a summary. Nothing was changed; try /compact again.")
        if res["finish"] == "length":
            raise UpstreamError(f"The summary did not fit in {ANSWER_TOKENS} tokens. Nothing was changed; try /compact with a narrower focus.")
        self._event("done", {
            "promptTokens": int(first.get("prompt_tokens", 0)),
            "cachedTokens": int((first.get("prompt_tokens_details") or {}).get("cached_tokens", 0)),
            "completionTokens": int(res["usage"].get("completion_tokens", 0)),
            "seconds": round(time.perf_counter() - t0, 1),
        })

    def _in_turn(self, work) -> None:
        """SSE を開き、順番が来たら work(repo) を実行する。"""
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        self.end_headers()
        self.close_connection = True

        ticket = object()
        turnstile.enter(ticket)
        try:
            shown = -1
            while (ahead := turnstile.wait(ticket, 0.5)) > 0:
                if ahead != shown:
                    self._event("queued", {"ahead": ahead})
                    shown = ahead
                else:
                    self.wfile.write(b": ping\n\n")
                    self.wfile.flush()
            if not g.is_healthy():
                raise UpstreamError("glimmer server is not running")

            work(Repo(g, self.payload["root"]) if self.payload.get("root") else None)
        except (UpstreamError, ValueError) as exc:
            self._event("error", {"message": str(exc)})
        finally:
            turnstile.leave(ticket)

    def _explore(self, talk: Conversation, effort: str) -> None:
        """答えが出るまで「読む → 考える」をくり返す。"""
        t0 = time.perf_counter()
        first: dict = {}
        written = 0
        seen_calls: set[str] = set()
        while True:
            if talk.trim():
                seen_calls.clear()  # 外したものは、もう一度読んでよい
                self._event("dropped", {"ids": talk.newly_dropped})
            self._event("context", talk.usage())
            try:
                res = self._generate(talk, effort)
            except ContextFull:
                if not talk.trim(force=True):
                    raise
                self._event("dropped", {"ids": talk.newly_dropped})
                res = self._generate(talk, effort)
            usage = res["usage"]
            if usage.get("prompt_tokens"):
                global _ratio
                _ratio = min(1.5, max(0.4, usage["prompt_tokens"] / talk.tokens()))
            first = first or usage
            written += int(usage.get("completion_tokens", 0))
            if not res["calls"]:
                break
            if len(talk.rounds) >= MAX_ROUNDS:
                raise UpstreamError(f"No answer after {MAX_ROUNDS} tool rounds. Attach the file or symbol you mean and ask again.")
            rnd = {"text": res["text"], "reasoning": res["reasoning"], "steps": []}
            room = talk.limit - talk.tokens() if talk.tokens() < talk.limit * 0.8 else talk.limit - talk.keep
            chars = int(room * 2.4)
            for i, call in enumerate(res["calls"]):
                try:
                    args = json.loads(call["args"] or "{}")
                    assert isinstance(args, dict)
                except (ValueError, AssertionError):
                    args, call["args"] = {}, "{}"
                step = talk.repo.plan(call["name"], args, chars // (len(res["calls"]) - i))
                key = json.dumps([call["name"], args], sort_keys=True)
                if key in seen_calls:
                    step = {"kind": "error", "path": step.get("path", ""), "error": "already done above in this turn; use that result"}
                elif len(talk.rounds) == MAX_ROUNDS - 1:
                    step = {"kind": "error", "path": step.get("path", ""), "error": "reading limit reached; answer now with what you have"}
                seen_calls.add(key)
                if step["kind"] == "search":
                    step["hits"] = talk.repo.hits(step)
                step.update(id=call["id"], name=call["name"], args=call["args"])
                chars = max(0, chars - len(talk.repo.run(step)))
                rnd["steps"].append(step)
            talk.rounds.append(rnd)
            talk._round(rnd)
            self._event("round", rnd)
        # glimmer はバッククォートを含む行を行末までまとめて送るため、最初の表示時刻ではなく全体の時間で割る
        seconds = time.perf_counter() - t0
        self._event("done", {
            "promptTokens": int(usage.get("prompt_tokens", 0)),
            "cachedTokens": int((first.get("prompt_tokens_details") or {}).get("cached_tokens", 0)),
            "firstPromptTokens": int(first.get("prompt_tokens", 0)),
            "answerTokens": int(usage.get("completion_tokens", 0)),
            "completionTokens": written,
            "seconds": round(seconds, 1),
            "tps": round(written / max(seconds, 0.05), 1),
            "finish": res["finish"],
        })

    def _generate(self, talk: Conversation, effort: str) -> dict:
        res: dict = {"usage": {}, "text": "", "reasoning": "", "calls": [], "finish": None}
        calls: dict[int, dict] = {}
        self._event("start", {"round": len(talk.rounds)})

        def on_data(obj: dict) -> None:
            res["usage"].update(obj.get("usage") or {})
            for choice in obj.get("choices") or []:
                delta = choice.get("delta") or {}
                res["finish"] = choice.get("finish_reason") or res["finish"]
                for part in delta.get("tool_calls") or []:
                    call = calls.setdefault(part.get("index", 0), {"id": "", "name": "", "args": ""})
                    fn = part.get("function") or {}
                    call["id"] = part.get("id") or call["id"]
                    call["name"] = fn.get("name") or call["name"]
                    call["args"] += fn.get("arguments") or ""
                for field, name, key in (("reasoning_content", "reasoning", "reasoning"), ("content", "delta", "text")):
                    if delta.get(field):
                        res[key] += delta[field]
                        self._event(name, {"text": delta[field]})

        self._consume(base_payload(talk.messages, effort, ANSWER_TOKENS, TOOLS if talk.repo else None), on_data)
        if not res["finish"]:
            raise UpstreamError("Stream ended without finish_reason. The glimmer server may have restarted; send it again.")
        res["calls"] = [calls[i] for i in sorted(calls)]
        return res


def main() -> None:
    url = f"http://{APP_HOST}:{APP_PORT}"
    try:
        server = ThreadingHTTPServer((APP_HOST, APP_PORT), Handler)
    except OSError as exc:
        if exc.errno != errno.EADDRINUSE:
            raise
        sys.exit(f"Port {APP_PORT} is in use. If it is already running, open {url}")
    server.daemon_threads = True
    print(f"glimmer-chat: {url}  (Ctrl+C to quit)")
    if "--with-parent" in sys.argv:  # デスクトップアプリが終わったら（異常終了でも）一緒に終わる
        threading.Thread(target=lambda: (sys.stdin.buffer.read(), os._exit(0)), daemon=True).start()
    if "--open" in sys.argv:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
