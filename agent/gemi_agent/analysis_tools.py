"""The Analyze tab for an agent: what trait data there is, and the analyses the
app runs on it (summary, correlation, ANOVA, heritability, PCA, GGE, field
pattern), each answered with the few numbers a person would read off the
chart and a sentence that says what they mean.

Everything is named in words: an experiment, a season, a site, a trait
("yield" finds "Yield (kg/ha)"). Nothing here takes an id.
"""
from __future__ import annotations

import json
import statistics
from typing import Any, Optional
from urllib.parse import quote

from .links import link
from .tools import _str, _tool, client

API = "/api/multivariate_analysis"
KINDS = {
    "summary": "mean, spread and number of plots for each trait",
    "correlation": "how traits move together (two or more traits)",
    "anova": "whether genotypes differ in a trait, per environment",
    "heritability": "how much of a trait's variation is genetic, and the best and worst genotypes",
    "pca": "the main directions of variation across several traits (two or more traits)",
    "gge": "which genotypes did best in which environment (one trait, two or more environments)",
    "field": "the pattern of one trait across the field's rows and columns (one trait)",
}
_ALIASES = {"corr": "correlation", "correlations": "correlation", "h2": "heritability", "blup": "heritability",
            "blups": "heritability", "spatial": "field", "map": "field", "heatmap": "field", "biplot": "gge",
            "stats": "summary", "describe": "summary", "distribution": "summary", "variance": "anova"}


def _catalog() -> list[dict]:
    return client().get_json(f"{API}/catalog") or []


def _pick(words: Optional[str], names: list[str], what: str) -> Optional[list[str]]:
    """Names matching what was said ("davis", "2022 and 2023", "all"); None = no filter."""
    if not words or str(words).strip().lower() in ("all", "any", "every", "*"):
        return None
    said = [w.strip().lower() for w in str(words).replace(" and ", ",").replace(";", ",").split(",") if w.strip()]
    out = []
    for s in said:
        hit = [n for n in names if n.lower() == s] or [n for n in names if s in n.lower() or n.lower() in s]
        if not hit:
            raise ValueError(f"no {what} matches {s!r}. There are: {', '.join(sorted(set(names))[:15])}")
        out += hit
    return sorted(set(out))


# Everyday words for a trait, and the fragments column names use for it.
TRAIT_WORDS = {"flowering": ("ft", "flower", "anthesis", "dtf", "heading"), "flower": ("ft", "flower", "anthesis", "dtf"),
               "maturity": ("mat", "dtm", "maturity"), "height": ("height", "ht", "pht"), "yield": ("yield", "yld"),
               "stand": ("stand", "emergence", "count"), "biomass": ("biomass", "dry weight", "dw"),
               "canopy": ("canopy", "cover", "ndvi")}


def match_trait(words: str, available: list[str]) -> list[str]:
    """Trait names that a person's words for a trait could mean."""
    item = str(words).strip()
    low = item.lower().replace("_", " ")

    def norm(t: str) -> str:
        return t.lower().replace("_", " ")

    hit = [t for t in available if t.lower() == item.lower()] or \
          [t for t in available if low in norm(t)] or \
          [t for t in available if all(w in norm(t) for w in low.split())]
    if not hit:
        for word, fragments in TRAIT_WORDS.items():
            if word in low:
                hit = [t for t in available if any(f in norm(t).split() or norm(t).startswith(f + " ") or f in norm(t).replace(" ", "")
                                                   and len(f) > 3 for f in fragments)]
                if hit:
                    break
    return hit


def _traits(said: Any, available: list[str]) -> list[str]:
    if not said or (isinstance(said, str) and said.strip().lower() in ("all", "every", "*")):
        return available
    items = said if isinstance(said, list) else [w for w in str(said).replace(" and ", ",").split(",")]
    out = []
    for item in (str(i).strip() for i in items if str(i).strip()):
        hit = match_trait(item, available)
        if not hit:
            raise ValueError(f"no trait matches {item!r} in this data. Traits: {', '.join(available)}")
        out += hit
    return list(dict.fromkeys(out))


def _scope(args: dict) -> tuple[dict, list[dict]]:
    """The request filters and the catalog rows they select."""
    cat = _catalog()
    if not cat:
        raise ValueError("there is no trait data in the app yet (traits come from trait extraction, vegetation_fraction, "
                         "inference per plot, or an imported table)")
    exps = _pick(args.get("experiment"), [str(c["experiment_name"]) for c in cat], "experiment")
    rows = [c for c in cat if exps is None or c["experiment_name"] in exps]
    seasons = _pick(args.get("season"), [str(c["season_name"]) for c in rows], "season")
    rows = [c for c in rows if seasons is None or str(c["season_name"]) in seasons]
    sites = _pick(args.get("site"), [str(c["site_name"]) for c in rows], "site")
    rows = [c for c in rows if sites is None or str(c["site_name"]) in sites]
    if exps is None and len({c["experiment_name"] for c in rows}) > 1:
        raise ValueError("say which experiment. Experiments with trait data: " +
                         ", ".join(sorted({str(c["experiment_name"]) for c in rows})[:20]))
    body: dict[str, Any] = {}
    if exps:
        body["experiment_names"] = exps
    if seasons:
        body["season_names"] = seasons
    if sites:
        body["site_names"] = sites
    if args.get("population"):
        body["populations"] = [p.strip() for p in str(args["population"]).split(",") if p.strip()]
    return body, rows


def traits_available(args: dict) -> dict:
    """What trait data the app holds: per experiment, season and site."""
    cat = _catalog()
    exps = _pick(args.get("experiment"), [str(c["experiment_name"]) for c in cat], "experiment") if cat else None
    rows = [c for c in cat if exps is None or c["experiment_name"] in exps]
    if exps is None and len(rows) > 12:
        # Many: one line per experiment first.
        by: dict[str, dict] = {}
        for c in rows:
            e = by.setdefault(str(c["experiment_name"]), {"experiment": c["experiment_name"], "environments": 0, "traits": set(),
                                                         "plots": 0})
            e["environments"] += 1
            e["traits"] |= set(c["trait_names"])
            e["plots"] += int(c["plot_count"] or 0)
        out = [{**e, "traits": sorted(e["traits"])[:12]} for e in by.values()]
        return {"result": {"experiments": out, "next": "traits_available with `experiment` for its seasons and sites; "
                                                       "analyze with `experiment` and `kind` for an analysis"}}
    # One row per population and date (the catalog's own grain): without them the
    # rows of one experiment look like copies of each other.
    rows = sorted(rows, key=lambda c: (str(c.get("experiment_name")), str(c.get("population") or ""),
                                       str(c.get("collection_date") or "")))
    return {"result": {"trait_data": [{"experiment": c["experiment_name"], "season": c["season_name"], "site": c["site_name"],
                                       **({"population": c["population"]} if c.get("population") else {}),
                                       **({"date": c["collection_date"]} if c.get("collection_date") else {}),
                                       "traits": c["trait_names"], "plots": c["plot_count"]} for c in rows],
                       "analyses": KINDS,
                       "next": "analyze with `experiment`, `kind`, and `traits` (words are enough: \"yield\")"}}


def _r(x: Any, n: int = 3) -> Any:
    return round(float(x), n) if isinstance(x, (int, float)) else x


def analyze(args: dict) -> dict:
    kind = str(args.get("kind") or "summary").strip().lower()
    kind = _ALIASES.get(kind, kind)
    if kind not in KINDS:
        raise ValueError(f"kind must be one of: {', '.join(KINDS)}")
    body, rows = _scope(args)
    available = sorted({t for c in rows for t in c["trait_names"]})
    traits = _traits(args.get("traits") or args.get("trait"), available)
    envs = sorted({f"{c['season_name']} · {c['site_name']}" for c in rows})
    scope_words = f"{rows[0]['experiment_name']}, " + (envs[0] if len(envs) == 1 else f"{len(envs)} environments")
    c = client()
    if kind in ("gge", "field") and len(traits) != 1:
        if args.get("traits") or args.get("trait"):
            raise ValueError(f"{kind} takes exactly one trait; choose one of: {', '.join(traits)}")
        raise ValueError(f"{kind} takes exactly one trait; say which: {', '.join(available)}")
    if kind in ("correlation", "pca") and len(traits) < 2:
        raise ValueError(f"{kind} needs two or more traits; this data has: {', '.join(available)}")
    body["trait_names"] = traits
    out: dict[str, Any] = {"analysis": kind, "data": scope_words, "traits": traits}

    if kind == "summary":
        res = c.post_json(f"{API}/matrix", body)
        table = []
        for t in traits:
            vals = [float(r["values"][t]) for r in res.get("rows") or [] if isinstance(r["values"].get(t), (int, float))]
            if vals:
                table.append({"trait": t, "plots": len(vals), "mean": _r(statistics.mean(vals)),
                              "sd": _r(statistics.pstdev(vals)), "min": _r(min(vals)), "max": _r(max(vals))})
        out["table"] = table
        out["tell_the_person"] = "; ".join(f"{r['trait']}: mean {r['mean']} (from {r['min']} to {r['max']}, {r['plots']} plots)"
                                           for r in table) or "no values for these traits here"
    elif kind == "correlation":
        res = c.post_json(f"{API}/correlation", body)
        names, m, n = res["pearson"]["trait_names"], res["pearson"]["matrix"], res["pearson"].get("n")
        pairs = sorted(({"traits": [names[i], names[j]], "r": _r(m[i][j]), "plots": (n[i][j] if n else None)}
                        for i in range(len(names)) for j in range(i + 1, len(names)) if m[i][j] is not None),
                       key=lambda p: -abs(p["r"]))
        out["pairs_strongest_first"] = pairs[:15]

        def word(r: float) -> str:
            a = abs(r)
            return ("strong" if a >= 0.6 else "moderate" if a >= 0.3 else "weak") + (" positive" if r > 0 else " negative")

        out["tell_the_person"] = "; ".join(f"{p['traits'][0]} and {p['traits'][1]}: r = {p['r']} ({word(p['r'])})"
                                           for p in pairs[:4]) or "not enough plots with both traits"
        out["how_to_read"] = "r runs from -1 to 1; near 0 means no straight-line relation. Pearson, plot level."
    elif kind == "anova":
        res = c.post_json(f"{API}/anova", body)
        table = []
        for p in res.get("panels") or []:
            g = next((t for t in p.get("terms") or [] if "accession" in str(t.get("term"))), None)
            table.append({"trait": p["trait_name"], "environment": p["env_label"], "genotypes": p.get("n_groups"),
                          "plots": p.get("n_obs"), "F": _r(g.get("F"), 2) if g else None,
                          "p": float(f"{g['p']:.2g}") if g and g.get("p") is not None else None,
                          "share_of_variation_between_genotypes": _r(g.get("eta_sq"), 2) if g else None,
                          "note": p.get("message") or (None if p.get("replication_status") == "replicated"
                                                       else p.get("replication_status"))})
        out["table"] = table[:24]
        sig = [r for r in table if r["p"] is not None and r["p"] < 0.05]
        out["tell_the_person"] = (f"Genotypes differ significantly (p < 0.05) in {len(sig)} of {len(table)} "
                                  "trait-by-environment tests. " + "; ".join(
                                      f"{r['trait']} in {r['environment']}: F = {r['F']}, p = {r['p']}" for r in table[:4]))
    elif kind == "heritability":
        res = c.post_json(f"{API}/heritability", body)
        table = []
        for p in res.get("panels") or []:
            bl = sorted(p.get("blups") or [], key=lambda b: -(b.get("blup") or 0))
            table.append({"trait": p["trait_name"], "environment": p["env_label"], "heritability": _r(p.get("h2"), 2),
                          "genotypes": p.get("n_groups"), "mean_replicates": _r(p.get("mean_reps"), 1),
                          "highest": [(b["accession_name"], _r(b["blup"], 1)) for b in bl[:3]],
                          "lowest": [(b["accession_name"], _r(b["blup"], 1)) for b in bl[-3:]],
                          "note": None if p.get("convergence_status") == "ok" else p.get("convergence_status")})
        out["table"] = table[:24]
        out["tell_the_person"] = "; ".join(f"{r['trait']} in {r['environment']}: heritability {r['heritability']}"
                                           for r in table[:6]) or "heritability could not be estimated here"
        out["how_to_read"] = ("broad-sense heritability on a genotype-mean basis, 0 to 1: the share of the differences "
                              "between genotype means that is genetic. `highest` / `lowest` are genotype values (BLUPs).")
        note = field_check_note(traits)
        if note:
            out["field_check_note"] = note
    elif kind == "pca":
        res = c.post_json(f"{API}/pca", body)
        ev = [_r(v, 2) for v in res.get("explained_variance_ratio") or []]
        out["share_of_variation_per_component"] = ev
        load = res.get("loadings")
        if load:
            out["loadings"] = load if not isinstance(load, list) else load[:12]
        scores = res.get("scores") or []
        ends = sorted(scores, key=lambda s: s["components"][0])
        out["genotypes_at_the_ends_of_component_1"] = {"low": [s.get("label") for s in ends[:3]],
                                                      "high": [s.get("label") for s in ends[-3:]]}
        out["tell_the_person"] = (f"The first two components carry {round(100 * sum(ev[:2]))} % of the variation "
                                  f"({round(100 * ev[0])} % and {round(100 * ev[1])} %) across {len(scores)} entries."
                                  if len(ev) >= 2 else "too few traits or plots for a PCA")
    elif kind == "gge":
        res = c.post_json(f"{API}/gge", body)
        ev = [_r(v, 2) for v in res.get("explained_variance_ratio") or []]
        out.update({"environments": [e["name"] for e in res.get("env_scores") or []], "genotypes": res.get("n_accessions"),
                    "share_of_variation_pc1_pc2": ev[:2],
                    "genotypes_on_the_polygon (the extremes: best or worst somewhere)": res.get("polygon")})
        # "Which did best where" in plain terms, from the plot values themselves.
        m = c.post_json(f"{API}/matrix", body)
        cells: dict[str, dict[str, list[float]]] = {}
        for r in m.get("rows") or []:
            v = r["values"].get(traits[0])
            if r.get("accession_name") and isinstance(v, (int, float)):
                env = f"{r.get('season_name')} · {r.get('site_name')}"
                cells.setdefault(env, {}).setdefault(str(r["accession_name"]), []).append(float(v))
        best_in, overall = {}, {}
        for env, acc in cells.items():
            means = {a: sum(v) / len(v) for a, v in acc.items()}
            top = sorted(means.items(), key=lambda kv: -kv[1])[:3]
            best_in[env] = [(a, _r(v, 1)) for a, v in top]
            for a, v in means.items():
                overall.setdefault(a, []).append(v)
        everywhere = sorted(((a, sum(v) / len(v)) for a, v in overall.items() if len(v) == len(cells)), key=lambda kv: -kv[1])[:5]
        out["highest_in_each_environment"] = best_in
        out["highest_on_average_across_all_environments"] = [(a, _r(v, 1)) for a, v in everywhere]
        out["tell_the_person"] = (res.get("message") or
                                  (f"Highest {traits[0]} on average across all {len(cells)} environments: "
                                   + ", ".join(f"{a} ({_r(v, 1)})" for a, v in everywhere[:3]) + ". "
                                   + "Best in each: " + "; ".join(f"{e}: {t[0][0]}" for e, t in best_in.items()) + ". "
                                   if everywhere else "") +
                                  f"GGE biplot of {traits[0]} over {res.get('n_envs')} environments and {res.get('n_accessions')} "
                                  f"genotypes; the first two axes carry {round(100 * sum(ev[:2]))} % of the variation. "
                                  f"Genotypes at the corners: {', '.join((res.get('polygon') or [])[:6])}.")
    else:                                               # field
        res = c.post_json(f"{API}/spatial", body)
        sites = []
        for s in res.get("sites") or []:
            laid_out = s.get("max_row", 0) > s.get("min_row", 0) or s.get("max_col", 0) > s.get("min_col", 0)
            sites.append({"site": s["site_name"], "plots": s.get("n_cells"), "lowest": _r(s.get("value_min"), 1),
                          "highest": _r(s.get("value_max"), 1),
                          "rows": [s.get("min_row"), s.get("max_row")], "columns": [s.get("min_col"), s.get("max_col")],
                          "note": None if laid_out else "these plots have no row and column numbers, so there is no "
                                                        "field pattern to show (the field design did not give them)"})
        out["sites"] = sites
        out["tell_the_person"] = "; ".join(f"{s['site']}: {traits[0]} from {s['lowest']} to {s['highest']} over {s['plots']} plots"
                                           + (f" ({s['note']})" if s["note"] else "") for s in sites) or "no plots with this trait"
    if res.get("status") not in (None, "ok"):
        out["status"] = res.get("status")
        out["tell_the_person"] = res.get("message") or f"the analysis could not run: {res.get('status')}"
    elif kind in ("correlation", "pca"):
        saved = _save_run(kind, body, out["tell_the_person"])
        if saved:
            out["saved"] = "listed under Recent analyses in Analyze > Multivariate"
    out["see_it_in_the_app"] = "Analyze tab" + (" > Multivariate" if kind not in ("summary", "field") else "")
    return {"result": out}


ANALYSES_DIR = "Analyses/multivariate"


def _save_run(kind: str, body: dict, summary: str) -> bool:
    """Keep the run for the Multivariate tab's Recent analyses list (its
    settings and one-line result; the app runs it again when opened)."""
    import datetime

    at = datetime.datetime.now(datetime.timezone.utc)
    stamp = at.strftime("%Y-%m-%dT%H-%M-%S-") + f"{at.microsecond // 1000:03d}Z"
    run = {"id": f"{stamp}-{kind}", "kind": kind, "at": at.isoformat(), "by": "agent",
           "request": {"aggregation": "mean", "collapse_replicates": kind != "manova", **body},
           "summary": summary}
    data = json.dumps(run).encode()
    name = f"{ANALYSES_DIR}/{run['id']}.json"
    try:
        client().upload_chunk(data, 0, 1, f"agent:{name}:{len(data)}", name)
        return True
    except Exception:
        return False


def _reference_columns(experiment_rows: list[dict]) -> list[dict]:
    """Columns of the reference datasets for the experiments and sites in scope."""
    exps = {str(c["experiment_name"]).lower() for c in experiment_rows}
    sites = {str(c["site_name"]).lower() for c in experiment_rows}
    out = []
    for d in client().get_json("/api/reference_data/") or []:
        if d.get("experiment") and str(d["experiment"]).lower() not in exps:
            continue
        if d.get("location") and str(d["location"]).lower() not in sites:
            continue
        for col in d.get("trait_columns") or []:
            out.append({"dataset_id": str(d.get("id")), "dataset": d.get("name"), "column": col,
                        "date": d.get("dataset_date")})
    return out


def _field_check_page(args: dict, trait: str) -> dict:
    """The Analyze page opened on this trait's field check."""
    q = [("area", "quality"), ("trait", trait), ("step", "check")]
    q += [(k, args[k]) for k in ("experiment", "season", "site", "population") if args.get(k)]
    return link("/analyze?" + "&".join(f"{k}={quote(str(v))}" for k, v in q), "Check against field data")


def unchecked_image_traits(names: list[str]) -> list[str]:
    """Of these traits, the ones measured from images and never compared with
    field data (no saved field check): their values are on the images' scale."""
    try:
        status = client().get_json(f"{API}/trait_status") or []
    except Exception:
        return []  # An older stack without the endpoint: say nothing.
    by = {s.get("trait_name"): s for s in status}
    return [n for n in names if (by.get(n) or {}).get("origin") == "images"
            and not ((by.get(n) or {}).get("field_check") or {}).get("status")]


def field_check_note(names: list[str]) -> Optional[str]:
    """A sentence for the person when some traits are unchecked image traits."""
    un = unchecked_image_traits(names)
    if not un:
        return None
    return (f"{', '.join(un)} {'is' if len(un) == 1 else 'are'} measured from images and not yet checked against "
            "field data: the result describes what the images show, on their scale. Compare with field measurements "
            "with trait_check (and save a calibrated copy with mode same) before reading the values as field values.")


def trait_check(args: dict) -> dict:
    """An image trait against a field measurement on the same plots."""
    body, rows = _scope(args)
    available = sorted({t for c in rows for t in c["trait_names"]})
    said = args.get("trait") or ""
    hits = match_trait(said, available) if said else []
    if len(hits) != 1:
        raise ValueError(f"say which trait to check ({'several match: ' + ', '.join(hits[:8]) if hits else 'traits here: ' + ', '.join(available[:20])})")
    trait = hits[0]
    cols = _reference_columns(rows)
    # Field data uploaded as trait records (yield, days to flowering) is a reference too;
    # recorded on one day only, it is a season measurement.
    days: dict[str, set] = {}
    for c in rows:
        for t in c["trait_names"]:
            if t != trait and not t.startswith(f"{trait} · calibrated to "):
                days.setdefault(t, set()).add(str(c.get("collection_date"))[:10])
    cols += [{"column": t, "dataset": "trait in the app", "dataset_id": None, "trait": t,
              "date": None if len(d) == 1 else f"{len(d)} dates"} for t, d in sorted(days.items())]
    if not cols:
        return {"result": {"trait": trait, "status": "no_field_data",
                           "tell_the_person": (f"No field measurements are loaded for this experiment, so {trait} can't be "
                                               "checked: its values are what the images give, on the images' scale. To check "
                                               "it, upload a table of measurements taken on the same plots (skill "
                                               "reference-data): with a date for a measurement taken on one day, without one "
                                               "for a season measurement such as yield or days to flowering."),
                           "see_it_in_the_app": _field_check_page(args, trait)}}
    ref_words = str(args.get("reference") or "").strip()
    names = [c["column"] for c in cols]
    picked = match_trait(ref_words, names) if ref_words else []
    choices = [c for c in cols if c["column"] in picked]
    if len(choices) > 1:
        # The same column in several sheets (hand counts on different days): the sheet's
        # name or date in `reference` picks one.
        low = ref_words.lower()
        named = [c for c in choices if (c["dataset"] or "").lower() in low or (c["date"] or "")[:10] in low and c["date"]]
        choices = named or choices
    if len(choices) != 1:
        listing = "; ".join(f"{c['column']} ({c['dataset']}, {c['date'] or 'season'})" for c in (choices or cols)[:15])
        raise ValueError(f"say which field measurement to compare with (`reference`). {'Several match' if choices else 'Loaded'}: {listing}")
    ref = choices[0]
    mode = "same" if str(args.get("mode") or "").lower().startswith("same") else "related"
    req = {**body, "trait_name": trait, "mode": mode,
           **({"reference_trait": ref["trait"]} if ref.get("trait") else
              {"reference_dataset_id": ref["dataset_id"], "reference_column": ref["column"]})}
    res = client().post_json(f"{API}/trait_check", req)
    if res.get("status") != "ok":
        return {"result": {"trait": trait, "reference": ref["column"], "status": "no_pairs",
                           "tell_the_person": ("No plot matched in both: the reference may number plots differently, or "
                                               "(for a dated table) no flight is within 3 days of its date.")}}
    o = res["overall"]
    table = [{"date": d["date"], "plots": d["n_plots"], "rho_plots": _r(d.get("spearman"), 2),
              "rho_genotype_means": _r(d.get("genotype_spearman"), 2),
              **({"mean_image": _r(d.get("mean_image")), "mean_field": _r(d.get("mean_reference")),
                  "bias": _r(d.get("bias")), "rmse": _r(d.get("rmse")), "slope": _r(d.get("slope"))} if mode == "same" else {})}
             for d in res.get("dates") or []]
    rho = o.get("spearman")
    words = "well" if rho is not None and abs(rho) >= 0.7 else "moderately" if rho is not None and abs(rho) >= 0.4 else "poorly"
    tell = (f"{trait} against {ref['column']} ({ref['dataset']}): ranks plots {words} (Spearman {_r(rho, 2)} over "
            f"{o['n_plots']} plot-dates; {_r(o.get('genotype_spearman'), 2)} on {o['n_genotypes']} genotype means).")
    best = res.get("best_date") if not (res.get("reference") or {}).get("date") else None
    if best and best.get("spearman") is not None:
        # Measured once (flowering time, yield): every flight pairs with it, and pooled
        # dates blur, so lead with the flight that ranks plots most like it.
        b = best["spearman"]
        bw = "well" if abs(b) >= 0.7 else "moderately" if abs(b) >= 0.4 else "poorly"
        tell = (f"{trait} against {ref['column']} ({ref['dataset']}), measured once: the {best['date']} flight ranks "
                f"plots {bw} (Spearman {_r(b, 2)} over {best['n_plots']} plots; {_r(best.get('genotype_spearman'), 2)} "
                f"on {best.get('n_genotypes')} genotype means). Pooled over all {len(res.get('dates') or [])} dates "
                f"it is {_r(rho, 2)}, since early and late flights relate to it differently; see by_date.")
        out_best = {"date": best["date"], "rho_plots": _r(b, 2), "rho_genotype_means": _r(best.get("genotype_spearman"), 2)}
    else:
        out_best = None
    cal = res.get("calibration")
    if mode == "same" and rho is not None and rho < 0:
        tell += " For the same quantity the order is reversed: plots with more in the field have less in the images, so check the model and the plot matching before using it."
    if mode == "same":
        tell += (f" Mean on the images {_r(o.get('mean_image'))}, in the field {_r(o.get('mean_reference'))}; "
                 f"error (RMSE) {_r(o.get('rmse'))}.")
        if cal and cal.get("held_out"):
            h = cal["held_out"]
            tell += (f" A calibration (field = {_r(cal['intercept'])} + {_r(cal['slope'])} x image) is off by "
                     f"{_r(h['mae'])} on average on {'dates' if h['held_out_by'] == 'date' else 'plots'} it was not fitted on.")
    else:
        tell += " This is a related measurement: it shows whether the trait follows the field, not whether its values are on the field's scale."
    plots = (out_best and best["n_plots"]) or o["n_plots"]
    if plots < 20:
        tell += f" Only {plots} plots: these numbers are rough, and more measured plots would firm them up."
    out = {"trait": trait, "reference": ref, "mode": mode, "overall": {k: _r(v, 3) for k, v in o.items()},
           "by_date": table, "tell_the_person": tell,
           "see_it_in_the_app": _field_check_page(args, trait)}
    if out_best:
        out["best_date"] = out_best
    if cal:
        out["calibration"] = cal
    if args.get("save_calibrated_copy"):
        if mode != "same":
            out["calibrated_copy"] = ("not saved: a calibrated copy needs mode same (the reference measures the same "
                                      "quantity in the same units)")
        else:
            try:
                saved = client().post_json(f"{API}/trait_check/calibrated_copy",
                                           {"check": req, **({"name": args["name"]} if args.get("name") else {})})
                out["calibrated_copy"] = (f"saved as the trait {saved['trait_name']!r} ({saved['records']} records), "
                                          f"field = {_r(cal['intercept'])} + {_r(cal['slope'])} x image; the original "
                                          "trait is unchanged")
                out["tell_the_person"] = tell + f" Saved a calibrated copy: {saved['trait_name']}."
            except Exception as e:
                out["calibrated_copy"] = f"not saved: {e}"
    if args.get("save"):
        client().post_json(f"{API}/trait_check/status", {"trait_name": trait, "status": "checked",
                                                        "summary": {"reference": res.get("reference"), "mode": mode,
                                                                    "overall": o, "calibration": cal}})
        out["saved"] = "the trait is marked as checked against field data"
    return {"result": out}


_tool(traits_available, "What trait data the app holds (the Analyze tab's contents): per experiment, season and site, "
      "which traits and how many plots. Start here for any question about measured traits.",
      {"experiment": {**_str, "description": "words naming one experiment; omit to list them all"}}, [],
      track=False, group="analysis")
_tool(analyze, "Run one of the Analyze tab's analyses on trait data and get the numbers and a sentence that says what "
      "they mean. kind: " + "; ".join(f"{k} = {v}" for k, v in KINDS.items()) + ".",
      {"kind": {**_str, "description": "summary | correlation | anova | heritability | pca | gge | field"},
       "experiment": {**_str, "description": "words naming the experiment"},
       "traits": {**_str, "description": "trait names or words for them, comma separated (\"yield, height\"); omit for all"},
       "season": {**_str, "description": "a season if only one is wanted (default: all)"},
       "site": {**_str, "description": "a site if only one is wanted (default: all)"},
       "population": {**_str, "description": "the population (crop) when the field has more than one, e.g. "
                      "\"Cowpea\" in a field that also has sorghum plots"}},
      ["kind", "experiment"], track=False, group="analysis")
_tool(trait_check, "Check a trait measured from images (a model's count, canopy cover, height) against a field "
      "measurement of the same plots from the reference data: how well it ranks plots and genotypes per date, and with "
      "mode same (same quantity, same units) the bias, error, scale and a calibration scored on data it was not fitted "
      "on. Use before reading a model's counts as field values.",
      {"experiment": {**_str, "description": "words naming the experiment"},
       "trait": {**_str, "description": "the image trait, in words (\"flower count\")"},
       "reference": {**_str, "description": "the field measurement, in words (\"hand flower count\", \"days to flowering\")"},
       "mode": {**_str, "description": "same (same quantity and units) | related (a different quantity; correlation only). Default related"},
       "season": {**_str, "description": "a season if only one is wanted"},
       "site": {**_str, "description": "a site if only one is wanted"},
       "population": {**_str, "description": "the population (crop) when the field has more than one"},
       "save": {"type": "boolean", "description": "true to mark the trait as checked (only when the person asks)"},
       "save_calibrated_copy": {"type": "boolean", "description": "true (with mode same, only when the person asks) to "
                                "save the trait put on the field's scale by the calibration as a new trait; refused when "
                                "the calibration predicts poorly on data it was not fitted on"},
       "name": {**_str, "description": "the calibrated copy's name (default \"<trait> · calibrated to <reference>\")"}},
      ["experiment", "trait"], track=False, group="analysis")


# ── season curves: a trait through the season, as a few numbers per plot ─────

_CURVE_WORDS = [
    ("double_logistic", ("double logistic", "rise and fall", "green-up", "senescence")),
    ("weibull_pulse", ("single peak", "weibull peak", "peak weibull", "flowering", "pulse")),
    ("gaussian_peak", ("gaussian peak", "normal peak", "bell")),
    ("lognormal_peak", ("log-normal", "lognormal")),
    ("beta", ("beta",)),
    ("linear_plateau", ("plateau", "linear")),
    ("richards", ("richards",)),
    ("gompertz", ("gompertz",)),
    ("weibull", ("weibull",)),
    ("logistic", ("logistic", "s-curve", "s curve", "growth curve", "sigmoid")),
]


def _curve_key(words: Optional[str]) -> Optional[str]:
    w = str(words or "").strip().lower()
    if not w or w in ("none", "no curve", "no", "readouts"):
        return None
    for key, said in _CURVE_WORDS:
        if w == key or any(s in w for s in said):
            return key
    raise ValueError(f"no curve called {words!r}: logistic, gompertz, weibull, richards, linear plateau, "
                     "single peak (weibull), gaussian peak, log-normal peak, beta, double logistic, or none")


def _smoother(words: Optional[str]) -> tuple[str, Optional[float], float]:
    """(method, width in days, LOESS span) from words like "gaussian 7 days", "loess 0.5".
    No width said: None, which the app reads as half the usual gap between flights."""
    import re as _re
    w = str(words or "none").lower()
    num = _re.search(r"(\d+(?:\.\d+)?)", w)
    n = float(num.group(1)) if num else None
    if "gauss" in w or "kernel" in w or "week" in w or "day" in w:
        days = (n * 7 if n else 7.0) if "week" in w else n
        return "gaussian", days, 0.5
    if "loess" in w or "lowess" in w:
        return "loess", None, n if n and n < 1 else 0.5
    if "moving" in w or "average" in w:
        return "moving", None, 0.5
    if "increas" in w or "isotonic" in w or "monoton" in w:
        return "increasing", None, 0.5
    return "none", None, 0.5


def _season_curve_page(args: dict, trait: str) -> dict:
    q = [("area", "quality"), ("trait", trait), ("step", "curve")]
    q += [(k, args[k]) for k in ("experiment", "season", "site", "population") if args.get(k)]
    return link("/analyze?" + "&".join(f"{k}={quote(str(v))}" for k, v in q), "Season curve")


def season_curve(args: dict) -> dict:
    """Fit each plot's season with a curve; read peak, onset, fastest rise; optionally save and compare H²."""
    body, rows = _scope(args)
    available = sorted({t for c in rows for t in c["trait_names"]})
    said = args.get("trait") or ""
    hits = match_trait(said, available) if said else []
    # A trait made from another (its saved curve traits, a calibrated copy) is named
    # "<source> · …": when the source matches too, the person means the source.
    hits = [h for h in hits if not any(h.startswith(o + " · ") for o in hits if o != h)] or hits
    if len(hits) != 1:
        raise ValueError(f"say which trait ({'several match: ' + ', '.join(hits[:8]) if hits else 'traits here: ' + ', '.join(available[:20])})")
    trait = hits[0]
    curve = _curve_key(args.get("curve"))
    method, width, span = _smoother(args.get("smooth"))
    if args.get("planting_date") and args.get("keep_planting_date"):
        exps, seasons = body.get("experiment_names") or [], body.get("season_names") or []
        if len(exps) != 1 or len(seasons) != 1:
            raise ValueError("to keep a planting date, name one experiment and one season")
        client().post_json("/api/season_curves/planting_date", {"experiment_name": exps[0], "season_name": seasons[0],
                                                                "planting_date": str(args["planting_date"])[:10]})
    req = {**body, "trait_name": trait, "smoother": method, "width": width, "span": span, "curve": curve,
           "onset_share": float(args.get("onset_percent") or 50) / 100,
           "save": bool(args.get("save")), "replace": bool(args.get("save"))}
    if args.get("planting_date"):
        req["planting_date"] = str(args["planting_date"])[:10]
    if args.get("reference") and not args.get("save"):
        # Dated sheets of the column the person named, one per date (copies add nothing).
        dated = [c for c in _reference_columns(rows) if c.get("date")]
        cols = sorted({c["column"] for c in dated})
        hit = match_trait(str(args["reference"]), cols)
        if len(hit) != 1:
            raise ValueError(f"say which field measurement to lay over the curves; dated ones here: {', '.join(cols) or 'none'}")
        seen: dict[str, str] = {}
        for c in dated:
            if c["column"] == hit[0]:
                seen.setdefault(str(c["date"])[:10], c["dataset_id"])
        req["reference_dataset_ids"], req["reference_column"] = list(seen.values()), hit[0]
    res = client().post_json("/api/season_curves/fit", req)
    s = res["summary"]
    env = (res.get("environments") or [{}])[0]
    axis = "days after planting" if env.get("x_axis") == "dap" else "days after the first flight (no planting date kept)"
    flagged = [p for p in res["plots"] if not p["ok"] or p.get("message")]
    notes: dict[str, int] = {}
    for p in flagged:
        notes[p.get("message") or "not fitted"] = notes.get(p.get("message") or "not fitted", 0) + 1
    gens = sorted((g for g in res["genotypes"] if g["ok"]), key=lambda g: g["readouts"].get("onset") or 1e9)
    out: dict[str, Any] = {
        "trait": trait, "curve": (res.get("curve") or {}).get("label") or "none (read the points)",
        "smoothing": method if method == "none" else f"{method}" + (f" {width:g} days" if method == "gaussian" else ""),
        "time": axis, "plots_fitted": f"{s['fitted']} of {s['plots']}", "median_r2": _r(s.get("median_r2"), 2),
        "flagged": notes,
        "earliest_onset": [{"genotype": g["accession"], "onset_day": _r(g["readouts"].get("onset"), 1)} for g in gens[:5]],
        "see_it_in_the_app": _season_curve_page(args, trait),
    }
    sentence = (f"{trait}: a {out['curve']} curve fitted to {s['fitted']} of {s['plots']} plots (median R² "
                f"{_r(s.get('median_r2'), 2)}), time in {axis}.")
    if flagged:
        sentence += f" {len(flagged)} plots flagged: " + "; ".join(f"{n}× {m}" for m, n in notes.items()) + "."
    ref = res.get("reference")
    if ref:
        out["field_vs_curve"] = [{"date": d["date"], "plots": d["plots"], "field_mean": _r(d["field_mean"]),
                                  "curve_mean": _r(d["curve_mean"]), "r": _r(d.get("r"), 2)} for d in ref["dates"]]
        if ref.get("notes"):
            out["field_notes"] = ref["notes"]
        worst = max(ref["dates"], key=lambda d: abs(d["field_minus_curve"] or 0), default=None)
        if worst:
            sentence += (f" Against {ref.get('column')}: the biggest gap is on {worst['date']} (field "
                         f"{_r(worst['field_mean'])}, curve {_r(worst['curve_mean'])}, {worst['plots']} plots).")
    if res.get("saved"):
        out["saved_traits"] = res["saved"]["traits"]
        sentence += f" Saved {len(res['saved']['traits'])} curve traits (one value per plot)."
    if args.get("compare_heritability"):
        h = client().post_json("/api/season_curves/heritability", {**body, "trait_name": trait})
        fs = h["flights_summary"]
        params = sorted((p for p in h["parameters"] if p.get("h2") is not None), key=lambda p: -p["h2"])
        out["heritability"] = {"per_flight": {k: _r(v, 2) for k, v in fs.items()},
                               "curve_traits": [{"trait": p["trait_name"].split(" · ", 1)[-1], "h2": _r(p["h2"], 2)}
                                                for p in params]}
        if fs.get("n"):
            sentence += (f" Heritability on single flights ranges {_r(fs['min'], 2)}–{_r(fs['max'], 2)} (median "
                         f"{_r(fs['median'], 2)})")
            sentence += (f"; the most heritable saved curve trait is {params[0]['trait_name'].split(' · ', 1)[-1]} "
                         f"({_r(params[0]['h2'], 2)})." if params else "; no curve traits are saved yet (save first).")
    note = field_check_note([trait])
    if note:
        out["field_check_note"] = note
    out["tell_the_person"] = sentence
    return {"result": out}


_tool(season_curve, "Turn a trait measured on many flights (flower count, pod count, canopy cover, height) into a few "
      "numbers per plot for the season: optionally smooth each plot's points, fit a curve (logistic, Gompertz, Weibull, "
      "single peak, beta, double logistic…), and read peak, onset, fastest rise and area from it. With save, the "
      "parameters and readouts become curve traits (one value per plot) for heritability, correlation and GWAS. With "
      "compare_heritability, H² on each flight is set beside H² of the saved curve traits.",
      {"experiment": {**_str, "description": "words naming the experiment"},
       "trait": {**_str, "description": "the trait, in words (\"pod count\")"},
       "curve": {**_str, "description": "logistic | gompertz | weibull | richards | linear plateau | single peak | "
                 "gaussian peak | log-normal peak | beta | double logistic | none. Accumulating traits (pods, height): "
                 "logistic; flowering: single peak"},
       "smooth": {**_str, "description": "none (default) | gaussian <days> (\"one week gaussian\") | loess | moving average | increasing"},
       "planting_date": {**_str, "description": "YYYY-MM-DD, only when the person gave it; time is then days after planting"},
       "keep_planting_date": {"type": "boolean", "description": "true to keep the planting date with the season (only when the person asks)"},
       "onset_percent": {"type": "number", "description": "onset = first day at this % of the peak (default 50)"},
       "save": {"type": "boolean", "description": "true to save the parameters as traits (only when the person asks)"},
       "compare_heritability": {"type": "boolean", "description": "true to compare H² per flight with the saved curve traits"},
       "reference": {**_str, "description": "a dated field measurement to set against the curves (\"hand flower count\")"},
       "season": {**_str, "description": "a season if only one is wanted"},
       "site": {**_str, "description": "a site if only one is wanted"},
       "population": {**_str, "description": "the population (crop) when the field has more than one"}},
      ["experiment", "trait"], track=False, group="analysis")


def changed_plots(args: dict) -> dict:
    """Plots whose value changed far more than the rest since the date before, and a block check of placement."""
    body, rows = _scope(args)
    exps, seasons = body.get("experiment_names") or [], body.get("season_names") or []
    if len(exps) != 1 or len(seasons) != 1:
        raise ValueError("name one experiment and one season")
    sites = body.get("site_names") or []
    pops = body.get("populations") or []
    trait = args.get("trait") or "Vegetation_Fraction"
    dates = sorted({str(c["collection_date"])[:10] for c in rows if trait in c["trait_names"]})
    day = str(args.get("date") or (dates[-1] if dates else ""))[:10]
    if not day:
        raise ValueError(f"no dates with {trait} in this scope")
    req = {"experiment_name": exps[0], "season_name": seasons[0], "date": day, "trait_name": trait,
           "site_name": sites[0] if len(sites) == 1 else None, "population": pops[0] if len(pops) == 1 else None}
    res = client().post_json("/api/season_curves/changed_plots", req)
    out = {"date": day, "previous_date": res.get("previous_date"), "compared": res.get("n_compared"),
           "flagged": [{k: p.get(k) for k in ("plot", "accession", "before", "after", "change", "decision", "reason")}
                       for p in res.get("plots") or []], "notes": res.get("notes")}
    if args.get("block_check"):
        b = client().post_json("/api/season_curves/block_check", req)
        out["blocks"] = [{k: x.get(k) for k in ("block", "compared", "neighbor_better", "warn")} for x in b.get("blocks") or []]
    q = [("area", "quality"), ("trait", trait), ("step", "check")]
    q += [(k, args[k]) for k in ("experiment", "season", "site", "population") if args.get(k)]
    out["open_in_app"] = link("/analyze?" + "&".join(f"{k}={quote(str(v))}" for k, v in q), "Check plots")
    out["tell_the_person"] = (f"{len(out['flagged'])} plots changed much more than the rest between "
                              f"{out['previous_date']} and {day}; they can mark each expected or leave it out in the app.")
    return {"result": out}


_tool(changed_plots, "Plots whose value (vegetation fraction by default) changed far more than the field's usual change "
      "since the date before: cut, harvested or lodged plots, or boxes on the wrong spot. With block_check, also says "
      "whether most plots of a block look more like their neighbor than themselves (boxes possibly one bed off). "
      "Reads only; the person marks plots expected or left out in the app.",
      {"experiment": {**_str, "description": "words naming the experiment"},
       "season": {**_str, "description": "the season"},
       "site": {**_str, "description": "the site"},
       "population": {**_str, "description": "the population (crop)"},
       "date": {**_str, "description": "YYYY-MM-DD; default the latest date"},
       "trait": {**_str, "description": "exact trait name; default Vegetation_Fraction"},
       "block_check": {"type": "boolean", "description": "true to also check each block's placement (slower)"}},
      ["experiment"], track=False, group="analysis")
