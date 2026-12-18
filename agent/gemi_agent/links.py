"""Pages of the app a person can be sent to, as links the agent passes on.

A link is a path inside the app (``/process/<workspace>/run/<run>?step=…``).
In the app's agent panel it becomes a link that opens that page; in a
terminal the agent's reply shows it as a full address under the app's URL
(GEMI_APP_URL, default http://localhost:3333: the UI `gemi-hpc app` serves).
With the desktop app, GEMI_APP_URL=gemi:// gives gemi://<page> links instead,
which open the page in the app (its deep-link scheme); every link also
carries that form as ``desktop_url``.
"""
from __future__ import annotations

import os
import re
from typing import Optional
from urllib.parse import quote

APP_URL = os.environ.get("GEMI_APP_URL", "http://localhost:3333").rstrip("/")
DESKTOP = "gemi://"


def url_of(path: str, base: str = APP_URL) -> str:
    """The page's address: under the web UI, or gemi://<page> for the desktop app."""
    if base.startswith("gemi:"):
        return DESKTOP + path.lstrip("/")
    return base + path


def link(path: str, label: str) -> dict:
    """A page to open: its path, a label, and the Markdown to put in a reply."""
    return {"label": label, "path": path, "markdown": f"[{label}]({path})", "url": url_of(path),
            "desktop_url": url_of(path, DESKTOP)}


def run_page(run: dict, label: str, step: Optional[str] = None) -> dict:
    path = f"/process/{run['workspaceId']}/run/{run['id']}" + (f"?step={quote(step)}" if step else "")
    return link(path, label)


def validate_page(label: str = "Training → Validate") -> dict:
    return link("/training?tab=validate", label)


def analyze_page(scope: dict, trait: Optional[str] = None, label: str = "Analyze") -> dict:
    q = [f"{k}={quote(str(scope[k]))}" for k in ("experiment", "site", "population", "date") if scope.get(k)]
    if trait:
        q.append(f"trait={quote(trait)}")
    return link("/analyze" + ("?" + "&".join(q) if q else ""), label)


_MD = re.compile(r"\[([^\]\n]+)\]\((/[^)\s]*)\)")


def for_terminal(text: str) -> str:
    """[label](/path) → 'label (http://…/path)' (or gemi://…): clickable in most terminals."""
    return _MD.sub(lambda m: f"{m.group(1)} ({url_of(m.group(2))})", text)
