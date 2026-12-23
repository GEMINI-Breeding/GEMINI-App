"""Labels the person gave, recognised in their words: experiment, site and population names the app
already knows, and dates however they were written.

Small models often fail to carry "the Sorghum trial at Davis, flown on 28 August 2026" into a call's
`population`, `site` and `date`, and ask the person again. The runner (harness "guided") states what
it recognised next to the message, in the app's own spelling. Only exact names of things the app
holds and unambiguous dates are recognised, so nothing is added that the person did not say.
"""
from __future__ import annotations

import re
from typing import Any, Optional

_MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october",
           "november", "december"]
_MON = r"(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)"


def _month(word: str) -> int:
    w = word.lower()[:3]
    return next(i + 1 for i, m in enumerate(_MONTHS) if m.startswith(w))


def dates_in(text: str) -> list[str]:
    """ISO dates written in `text` as 2026-08-28, 28 August 2026, August 28(th), 2026, Aug 28 2026 or 8/28/2026."""
    out: list[str] = []
    t = text.lower()
    for y, m, d in re.findall(r"\b(20\d\d)-(\d{1,2})-(\d{1,2})\b", t):
        out.append(f"{y}-{int(m):02d}-{int(d):02d}")
    for d, mon, y in re.findall(rf"\b(\d{{1,2}})(?:st|nd|rd|th)?\s+(?:of\s+)?{_MON}\.?,?\s+(20\d\d)\b", t):
        out.append(f"{y}-{_month(mon):02d}-{int(d):02d}")
    for mon, d, y in re.findall(rf"\b{_MON}\.?\s+(\d{{1,2}})(?:st|nd|rd|th)?,?\s+(20\d\d)\b", t):
        out.append(f"{y}-{_month(mon):02d}-{int(d):02d}")
    for m, d, y in re.findall(r"\b(\d{1,2})/(\d{1,2})/(20\d\d)\b", t):
        if int(m) <= 12:
            out.append(f"{y}-{int(m):02d}-{int(d):02d}")
    seen: list[str] = []
    for x in out:
        if x not in seen and 1 <= int(x[5:7]) <= 12 and 1 <= int(x[8:10]) <= 31:
            seen.append(x)
    return seen


def _names(client: Any, kind: str, field: str) -> list[str]:
    try:
        rows = client.entities(kind)
    except Exception:
        return []
    return [str(r.get(field)) for r in rows if isinstance(r, dict) and r.get(field)]


def known_names(client: Any) -> dict[str, list[str]]:
    return {"experiment": _names(client, "experiments", "experiment_name"),
            "site": _names(client, "sites", "site_name"),
            "population": _names(client, "populations", "population_name")}


def recognise(text: str, names: dict[str, list[str]]) -> dict[str, Any]:
    """{label: value} for each label named exactly once in `text` (a list when several are named)."""
    found: dict[str, Any] = {}
    for label, values in names.items():
        hits = [v for v in values if len(v) >= 2 and re.search(rf"(?<![\w-]){re.escape(v)}(?![\w-])", text, re.I)]
        if len(hits) == 1:
            found[label] = hits[0]
        elif hits:
            found[label] = hits
    d = dates_in(text)
    if len(d) == 1:
        found["date"] = d[0]
    elif d:
        found["date"] = d
    return found


def hint(text: str, names: dict[str, list[str]]) -> Optional[str]:
    got = recognise(text, names)
    if not got:
        return None
    parts = [f"{k} {', '.join(v) if isinstance(v, list) else v}" for k, v in got.items()]
    return ("[The app recognised in this message, in its own spelling: " + "; ".join(parts) +
            ". Use these values for those arguments.]")
