"""Which stage guide (skill) a request belongs to, decided before the model's first step.

Small models lose many tasks at the first decision: they ask the person for an experiment or a path
instead of reading the stage's steps and calling its tool. When one skill clearly matches the
person's words, the runner (harness "guided") hands its steps to the model up front, so the model
starts from "here is what to do" rather than from a list of 30 tools. When nothing clearly wins,
nothing is routed and the model chooses as before.
"""
from __future__ import annotations

import re
from typing import Optional

# (pattern, weight) per skill. 2 = names the stage on its own; 1 = a hint that needs company.
_RULES: dict[str, list[tuple[str, int]]] = {
    "inference": [(r"\bhugging ?face\b", 2), (r"\broboflow\b", 2), (r"\bdetect(or|ion|s)?\b", 2),
                  (r"\bpredictions?\b", 2), (r"\bclassif(y|ier)\b", 1), (r"\bcount(s|ing)?\b", 1),
                  (r"\b(the|a|our|pod|flower|panicle|plant) model\b", 1), (r"\brun (the|a) model\b", 2),
                  (r"\b(reliable|trust)\b", 1), (r"\b(pods?|panicles?|plants?)\b", 1)],
    "analyze-traits": [(r"\bheritab", 3), (r"\bcorrelat", 2), (r"\banova\b", 2), (r"\bpca\b", 2), (r"\bgge\b", 2),
                       (r"\bbest (genotypes?|lines?)\b", 2), (r"\bcurve\b", 2), (r"\bsmooth", 2), (r"\bonset\b", 2),
                       (r"\bseason\b", 1), (r"\bgenetic\b", 1), (r"\btraits?\b", 1), (r"\bhand[- ]?count", 2),
                       (r"\bby hand\b", 2), (r"\breal (flowers?|numbers?)\b", 2), (r"\byield\b", 1)],
    "genotyping": [(r"\bgwas\b", 3), (r"\bmarkers?\b", 2), (r"\bsnps?\b", 2), (r"\bqtl\b", 2), (r"\bhapmap\b", 2),
                   (r"\bvcf\b", 2), (r"\bgenome[- ]wide\b", 2)],
    "upload-data": [(r"\bupload", 3), (r"\bingest", 2), (r"\bbring .* in\b", 1)],
    "aerial-pipeline": [(r"\borthomosaic|\bortho\b", 2), (r"\bplot images?\b", 1), (r"\bextract traits?\b", 2),
                        (r"\bdrone\b", 1)],
    "ground-plot-marking": [(r"\bmark (the )?(rover )?plots?\b", 3), (r"\bplots? (need|needs) marking\b", 3),
                            (r"\bplot marking\b", 3)],
    "ground-stitching": [(r"\bre-?stitch", 2), (r"\bstitch(ing)? failed\b", 2)],
    "monitor-jobs": [(r"\bwhat('?s| is) running\b", 3), (r"\bstatus\b", 1), (r"\bfail(ed|ure)?\b", 2),
                     (r"\bwhy did\b", 1), (r"\bstuck\b", 2), (r"\bis it done\b", 2), (r"\bwent wrong\b", 2)],
    "hpc-session": [(r"\bworkers?\b", 2), (r"\bcluster session\b", 3), (r"\bshut (it |everything |the whole .*)?down\b", 2),
                    (r"\bend the (cluster )?session\b", 3), (r"\b(ml|odm|geo|stitch|amiga|llm) worker\b", 2)],
    "reference-data": [(r"\bfield design\b.*\b(load|upload|matched|check)\b", 2), (r"\bground truth\b", 2)],
}
# Requests that name one tool outright: (pattern, tool, the skill that holds it). Checked first; the hand-over
# then says which tool to start with, so the model does not walk the skill's general steps.
_TOOL_RULES: list[tuple[str, str, str]] = [
    (r"\bhand[- ]?count|\bby hand\b|\bfield counts?\b|\bground truth\b|\breal (flowers?|numbers?|counts?)\b",
     "trait_check", "analyze-traits"),
    (r"\b(fit|season) (a )?curves?\b|\bcurve\b.*\bseason\b|\bsingle[- ]peak\b|\b(flowers?|peaks?) first\b",
     "season_curve", "analyze-traits"),
    (r"\bgwas\b|\bgenome[- ]wide\b", "gwas", "genotyping"),
    (r"\brun across dates\b|\bthe batch\b", "continue_runs", "aerial-pipeline"),
]
# Words that make a request something no guide covers (deleting): the model decides.
_NO_ROUTE = re.compile(r"\b(delete|remove|erase)\b", re.I)


def scores(text: str) -> dict[str, int]:
    t = text.lower()
    out = {}
    for skill, rules in _RULES.items():
        s = sum(w for pat, w in rules if re.search(pat, t))
        if s:
            out[skill] = s
    return out


def route_skill(text: str, known: Optional[set[str]] = None) -> Optional[str]:
    """The one skill that clearly fits `text` (score at least 2 and at least twice the runner-up),
    else None."""
    if _NO_ROUTE.search(text):
        return None
    hit = first_tool(text, known)
    if hit:
        return hit[1]
    sc = {k: v for k, v in scores(text).items() if known is None or k in known}
    if not sc:
        return None
    ranked = sorted(sc.items(), key=lambda kv: -kv[1])
    best, top = ranked[0]
    second = ranked[1][1] if len(ranked) > 1 else 0
    return best if top >= 2 and top >= 2 * second else None


def first_tool(text: str, known: Optional[set[str]] = None) -> Optional[tuple[str, str]]:
    """(tool, skill) when the request names one tool outright, else None."""
    if _NO_ROUTE.search(text):
        return None
    t = text.lower()
    for pat, tool, skill in _TOOL_RULES:
        if re.search(pat, t) and (known is None or skill in known):
            return tool, skill
    return None
