"""In-memory log ring buffer + a tiny dev log viewer.

Uvicorn and the app log to stderr, which is fine in a terminal but invisible
when the backend runs as a background service or in another pane. This module
keeps the most recent records in memory and exposes them at ``/logs`` (HTML)
and ``/api/logs`` (JSON), gated by ``PH_LOG_VIEWER`` and loopback-only access.

Secrets are masked before storage so the viewer can never show a Supabase key,
a Google client secret, or a JWT.
"""

from __future__ import annotations

import logging
import re
import threading
from collections import deque
from itertools import count
from typing import Deque

CAPACITY = 1000

_SECRET_PATTERNS = [
    re.compile(r"sb_secret_[A-Za-z0-9_-]+"),
    re.compile(r"GOCSPX-[A-Za-z0-9_-]+"),
    re.compile(r"eyJ[A-Za-z0-9._-]{20,}"),
]


def mask_secrets(text: str) -> str:
    for pattern in _SECRET_PATTERNS:
        text = pattern.sub("***", text)
    return text


class LogBuffer:
    """Thread-safe append-only buffer of recent formatted log lines."""

    def __init__(self, capacity: int = CAPACITY) -> None:
        self._lines: Deque[dict] = deque(maxlen=capacity)
        self._lock = threading.Lock()
        self._seq = count(1)

    def add(self, level: str, name: str, message: str) -> None:
        record = {
            "seq": next(self._seq),
            "level": level,
            "logger": name,
            "message": mask_secrets(message),
        }
        with self._lock:
            self._lines.append(record)

    def since(self, after: int = 0) -> tuple[list[dict], int]:
        with self._lock:
            rows = [row for row in self._lines if row["seq"] > after]
            last = self._lines[-1]["seq"] if self._lines else after
        return rows, last

    def clear(self) -> None:
        with self._lock:
            self._lines.clear()


class _BufferHandler(logging.Handler):
    def __init__(self, buffer: LogBuffer) -> None:
        super().__init__()
        self.buffer = buffer

    def emit(self, record: logging.LogRecord) -> None:
        try:
            self.buffer.add(record.levelname, record.name, self.format(record))
        except Exception:  # pragma: no cover — logging must never raise
            self.handleError(record)


LOG_BUFFER = LogBuffer()
_installed = False
_install_lock = threading.Lock()


def install() -> None:
    """Attach one buffering handler to the app + uvicorn loggers (idempotent)."""
    global _installed
    with _install_lock:
        if _installed:
            return
        formatter = logging.Formatter("%(asctime)s %(levelname)s %(name)s: %(message)s")
        handler = _BufferHandler(LOG_BUFFER)
        handler.setFormatter(formatter)
        for name in ("projecthandoff", "uvicorn", "uvicorn.error", "uvicorn.access"):
            logger = logging.getLogger(name)
            logger.addHandler(handler)
            if logger.level == logging.NOTSET or logger.level > logging.INFO:
                logger.setLevel(logging.INFO)
        _installed = True


LOG_VIEWER_HTML = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ProjectHandoff — backend logs</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #0f1115; color: #d7dce2; font: 13px/1.55 ui-monospace, SFMono-Regular, Menlo, monospace; }
  header { position: sticky; top: 0; display: flex; flex-wrap: wrap; gap: 10px; align-items: center;
           padding: 10px 14px; background: #171a21; border-bottom: 1px solid #262b36; z-index: 2; }
  h1 { font-size: 13px; margin: 0 8px 0 0; font-weight: 600; letter-spacing: .02em; }
  input { flex: 1 1 220px; min-height: 32px; background: #0f1115; color: inherit; border: 1px solid #2c3240;
          border-radius: 6px; padding: 4px 10px; font: inherit; }
  button { min-height: 32px; background: #222836; color: #d7dce2; border: 1px solid #333b4d;
           border-radius: 6px; padding: 4px 12px; font: inherit; cursor: pointer; }
  button[aria-pressed="true"] { background: #3b2a1c; border-color: #7a4b22; color: #ffd8ad; }
  #status { opacity: .6; }
  #log { padding: 12px 14px 40px; white-space: pre-wrap; word-break: break-word; }
  .row { display: flex; gap: 10px; padding: 1px 0; }
  .seq { color: #5d6675; min-width: 56px; text-align: right; user-select: none; }
  .msg { flex: 1; min-width: 0; }
  .INFO { color: #c7d4e2; }
  .WARNING { color: #ffcf70; }
  .ERROR, .CRITICAL { color: #ff8f8f; }
  .DEBUG { color: #7f8a99; }
  #empty { padding: 24px 16px; opacity: .55; }
</style>
</head>
<body>
<header>
  <h1>backend logs</h1>
  <input id="filter" placeholder="filter (case-insensitive)…" aria-label="Filter log lines">
  <button id="pause" aria-pressed="false">Pause</button>
  <button id="clear">Clear view</button>
  <span id="status" aria-live="polite">connecting…</span>
</header>
<main id="log"><div id="empty">Waiting for log lines…</div></main>
<script>
  let after = 0, paused = false, lines = [], timer = null;
  const log = document.getElementById('log');
  const status = document.getElementById('status');
  const filter = document.getElementById('filter');
  const pause = document.getElementById('pause');

  function render() {
    const needle = filter.value.trim().toLowerCase();
    const visible = needle ? lines.filter(l => l.message.toLowerCase().includes(needle)) : lines;
    log.textContent = '';
    if (!visible.length) {
      const empty = document.createElement('div');
      empty.id = 'empty';
      empty.textContent = lines.length ? 'No lines match this filter.' : 'Waiting for log lines…';
      log.appendChild(empty);
      return;
    }
    const nearBottom = window.innerHeight + window.scrollY >= document.body.scrollHeight - 120;
    const frag = document.createDocumentFragment();
    for (const line of visible) {
      const row = document.createElement('div');
      row.className = 'row';
      const seq = document.createElement('span');
      seq.className = 'seq'; seq.textContent = line.seq;
      const msg = document.createElement('span');
      msg.className = 'msg ' + line.level; msg.textContent = line.message;
      row.append(seq, msg); frag.appendChild(row);
    }
    log.appendChild(frag);
    if (nearBottom) window.scrollTo(0, document.body.scrollHeight);
  }

  async function poll() {
    if (paused) return;
    try {
      const res = await fetch('/api/logs?after=' + after, { cache: 'no-store' });
      if (!res.ok) throw new Error(res.status);
      const data = await res.json();
      if (data.lines.length) {
        lines = lines.concat(data.lines).slice(-2000);
        after = data.next;
        render();
      }
      status.textContent = new Date().toLocaleTimeString() + ' · live';
    } catch (err) {
      status.textContent = 'disconnected — retrying';
    }
  }

  filter.addEventListener('input', render);
  pause.addEventListener('click', () => {
    paused = !paused;
    pause.setAttribute('aria-pressed', String(paused));
    pause.textContent = paused ? 'Resume' : 'Pause';
    status.textContent = paused ? 'paused' : 'live';
  });
  document.getElementById('clear').addEventListener('click', () => { lines = []; render(); });

  poll();
  timer = setInterval(poll, 1500);
  window.addEventListener('beforeunload', () => clearInterval(timer));
</script>
</body>
</html>
"""


__all__ = ["LOG_BUFFER", "LOG_VIEWER_HTML", "install", "mask_secrets"]
