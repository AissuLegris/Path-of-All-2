"""LOCAL PATCH: crafting assistant - steps, odds and cost to get wanted mods on a base.

The mod pool (which prefixes and suffixes a base can roll at its item level) comes from PoB2
(``pob_engine.mod_pool``). PoE 2's real spawn weights are not in the game files: unless
``data/craft_weights.json`` gives community weights, every tier weighs the same, so the odds are an
estimate and are labelled as such. The methods are simulated (Monte Carlo) with the game's rules:
a magic item has at most 1 prefix and 1 suffix, a rare 3 and 3, and two mods of one group never
coexist. The odds are exact over a state model of those rules (``_Model``), not sampled.
"""
from __future__ import annotations

import json
import random
import time
from pathlib import Path
from typing import Any

import httpx

WEIGHTS_FILE = Path(__file__).resolve().parent.parent / "data" / "craft_weights.json"
DEFAULT_WEIGHT = 1000.0
TRIALS = 0  # odds are exact over the state model (see _Model)
CHAOS_CAP = 200
_RATES_TTL_S = 3600.0
_rates_cache: dict[str, Any] = {"at": 0.0, "league": "", "rates": {}}

# Currency names as poe.ninja / the game write them -> the key used here
CURRENCY = {
    "transmute": "Orb of Transmutation",
    "aug": "Orb of Augmentation",
    "regal": "Regal Orb",
    "exalted": "Exalted Orb",
    "alch": "Orb of Alchemy",
    "chaos": "Chaos Orb",
}
CURRENCY_FR = {
    "transmute": "Orbe de transmutation",
    "aug": "Orbe d'augmentation",
    "regal": "Orbe régal",
    "exalted": "Orbe exaltée",
    "alch": "Orbe d'alchimie",
    "chaos": "Orbe du chaos",
}


def _load_weights() -> dict[str, dict[str, float]]:
    try:
        data = json.loads(WEIGHTS_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {"mods": {}, "groups": {}}
    return {
        "mods": {str(k): float(v) for k, v in (data.get("mods") or {}).items()},
        "groups": {str(k): float(v) for k, v in (data.get("groups") or {}).items()},
    }


def families(mods: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Mods grouped by (type, group), best tier first, as the player picks them."""
    weights = _load_weights()
    by_key: dict[tuple[str, str], list[dict[str, Any]]] = {}
    for mod in mods:
        key = (str(mod.get("type")), str(mod.get("group") or mod.get("id")))
        by_key.setdefault(key, []).append(mod)
    out = []
    for (mod_type, group), tiers in by_key.items():
        tiers.sort(key=lambda m: int(m.get("level") or 0), reverse=True)
        out.append({
            "key": f"{mod_type}:{group}",
            "type": mod_type,
            "group": group,
            "text": (tiers[0].get("lines") or [group])[0],
            "tiers": [
                {
                    "id": m["id"],
                    "tier": i + 1,
                    "level": int(m.get("level") or 0),
                    "lines": m.get("lines") or [],
                    "affix": m.get("affix") or "",
                    "weight": weights["mods"].get(m["id"], weights["groups"].get(group, DEFAULT_WEIGHT)),
                }
                for i, m in enumerate(tiers)
            ],
        })
    out.sort(key=lambda f: (f["type"], f["text"]))
    return out


class _Pool:
    """Group-then-tier weighted picks: fast enough for thousands of simulated crafts."""

    def __init__(self, fams: list[dict[str, Any]]):
        self.groups = []  # (type, group, total_weight, tier_ids, tier_weights)
        for f in fams:
            ids = [t["id"] for t in f["tiers"]]
            ws = [max(0.0, float(t["weight"])) for t in f["tiers"]]
            if sum(ws) > 0:
                self.groups.append((f["type"], f["group"], sum(ws), ids, ws))

    def pick(self, rng: random.Random, open_types: set[str], present: set[str]) -> tuple[str, str, str] | None:
        cands = [g for g in self.groups if g[0] in open_types and g[1] not in present]
        total = sum(g[2] for g in cands)
        if total <= 0:
            return None
        r = rng.random() * total
        for g in cands:
            r -= g[2]
            if r <= 0:
                break
        tier = rng.choices(g[3], weights=g[4])[0]
        return g[0], g[1], tier


def _open(mods: list[tuple[str, str, str]], limit: int) -> set[str]:
    counts = {"Prefix": 0, "Suffix": 0}
    for m in mods:
        counts[m[0]] += 1
    return {t for t, c in counts.items() if c < limit}


def _add(rng, pool: _Pool, mods: list, limit: int) -> None:
    got = pool.pick(rng, _open(mods, limit), {m[1] for m in mods})
    if got:
        mods.append(got)


def _ok(mods: list[tuple[str, str, str]], targets: list[set[str]]) -> bool:
    have = {m[2] for m in mods}
    return all(have & t for t in targets)


class _Model:
    """Exact odds over crafting states (Markov chain), instead of sampling.

    A state is each wanted family's status (0 absent, 1 present at a wanted tier, 2 present at
    another tier) plus how many other prefixes and suffixes the item has. Other families are
    weighed by their average (exact when they weigh the same, as with the default weights).
    """

    def __init__(self, fams: list[dict[str, Any]], targets: list[set[str]]):
        self.targets = []  # (type, group weight, wanted-tier weight)
        target_groups = set()
        for wanted in targets:
            fam = next(f for f in fams if any(t["id"] in wanted for t in f["tiers"]))
            target_groups.add(fam["key"])
            total = sum(float(t["weight"]) for t in fam["tiers"])
            good = sum(float(t["weight"]) for t in fam["tiers"] if t["id"] in wanted)
            self.targets.append((fam["type"], total, good))
        self.others = {}
        for typ in ("Prefix", "Suffix"):
            rest = [sum(float(t["weight"]) for t in f["tiers"]) for f in fams if f["type"] == typ and f["key"] not in target_groups]
            self.others[typ] = (len(rest), sum(rest))

    def start(self) -> tuple:
        return (tuple(0 for _ in self.targets), 0, 0)

    def counts(self, state) -> dict[str, int]:
        status, op, os_ = state
        c = {"Prefix": op, "Suffix": os_}
        for (typ, _, _), s in zip(self.targets, status):
            if s:
                c[typ] += 1
        return c

    def add(self, dist: dict, limit: int) -> dict:
        out: dict = {}
        for state, p in dist.items():
            status, op, os_ = state
            c = self.counts(state)
            moves = []
            for typ in ("Prefix", "Suffix"):
                if c[typ] >= limit:
                    continue
                for i, (ttyp, total, good) in enumerate(self.targets):
                    if ttyp == typ and status[i] == 0:
                        if good > 0:
                            moves.append((good, (status[:i] + (1,) + status[i + 1:], op, os_)))
                        if total - good > 0:
                            moves.append((total - good, (status[:i] + (2,) + status[i + 1:], op, os_)))
                n, w = self.others[typ]
                used = op if typ == "Prefix" else os_
                if n > used:
                    left = w * (n - used) / n
                    nxt = (status, op + 1, os_) if typ == "Prefix" else (status, op, os_ + 1)
                    moves.append((left, nxt))
            total_w = sum(m[0] for m in moves)
            if total_w <= 0:
                out[state] = out.get(state, 0) + p
                continue
            for w, nxt in moves:
                out[nxt] = out.get(nxt, 0) + p * w / total_w
        return out

    def remove_random(self, dist: dict) -> dict:
        out: dict = {}
        for state, p in dist.items():
            status, op, os_ = state
            present = [i for i, s in enumerate(status) if s]
            n = len(present) + op + os_
            if n == 0:
                out[state] = out.get(state, 0) + p
                continue
            for i in present:
                nxt = (status[:i] + (0,) + status[i + 1:], op, os_)
                out[nxt] = out.get(nxt, 0) + p / n
            if op:
                nxt = (status, op - 1, os_)
                out[nxt] = out.get(nxt, 0) + p * op / n
            if os_:
                nxt = (status, op, os_ - 1)
                out[nxt] = out.get(nxt, 0) + p * os_ / n
        return out

    def success(self, dist: dict) -> float:
        return sum(p for (status, _, _), p in dist.items() if all(s == 1 for s in status))


def simulate(fams: list[dict[str, Any]], targets: list[set[str]], trials: int = TRIALS, seed: int = 7) -> dict[str, Any]:
    """Odds of each method (exact over the state model; ``trials``/``seed`` kept for compatibility)."""
    model = _Model(fams, targets)
    # Transmutation and Augmentation (magic: 1 prefix, 1 suffix), Regal, then 3 Exalted Orbs
    dist = {model.start(): 1.0}
    for limit in (1, 1, 3, 3, 3, 3):
        dist = model.add(dist, limit)
    p_essentials = model.success(dist)
    # Alchemy (4 mods), then 2 Exalted Orbs
    dist = {model.start(): 1.0}
    for _ in range(6):
        dist = model.add(dist, 3)
    p_alchemy = model.success(dist)
    # Alchemy, then Chaos Orbs (one random mod replaced) until every wanted mod is there
    dist = {model.start(): 1.0}
    for _ in range(4):
        dist = model.add(dist, 3)
    done = model.success(dist)
    expected = 0.0
    alive = {s: p for s, p in dist.items() if not all(x == 1 for x in s[0])}
    for _ in range(CHAOS_CAP):
        if sum(alive.values()) < 1e-9:
            break
        expected += sum(alive.values())
        alive = model.add(model.remove_random(alive), 3)
        hit = model.success(alive)
        done += hit
        alive = {s: p for s, p in alive.items() if not all(x == 1 for x in s[0])}
    chaos_p = min(1.0, done)
    return {
        "p_essentials": p_essentials,
        "p_alchemy": p_alchemy,
        "chaos_p_success": chaos_p,
        # Mean Chaos Orbs used, over the crafts that succeed within the cap
        "chaos_mean": (expected / chaos_p) if chaos_p > 1e-9 else None,
        "trials": 0,
    }


def fetch_rates(league: str) -> dict[str, float]:
    """Value of each crafting currency in Exalted Orbs, from poe.ninja (cached 1 h); {} when offline."""
    now = time.time()
    if _rates_cache["league"] == league and now - _rates_cache["at"] < _RATES_TTL_S:
        return _rates_cache["rates"]
    rates: dict[str, float] = {}
    try:
        res = httpx.get(
            "https://poe.ninja/poe2/api/economy/exchange/current/overview",
            params={"league": league, "type": "Currency"},
            headers={"User-Agent": "Path-of-All-2 (crafting costs; github.com/AissuLegris/Path-of-All-2)"},
            timeout=10.0,
        )
        res.raise_for_status()
        data = res.json()
        items = (data.get("core") or {}).get("items") or []
        if isinstance(items, dict):
            items = [{"id": k, **(v if isinstance(v, dict) else {"name": v})} for k, v in items.items()]
        name_of = {str(i.get("id")): str(i.get("name") or "") for i in items if isinstance(i, dict)}
        value = {}
        for line in data.get("lines") or []:
            name = name_of.get(str(line.get("id")), "")
            if name and isinstance(line.get("primaryValue"), (int, float)):
                value[name] = float(line["primaryValue"])
        ex = value.get(CURRENCY["exalted"])
        if ex:
            for key, name in CURRENCY.items():
                if name in value:
                    rates[key] = value[name] / ex
    except (httpx.HTTPError, ValueError, TypeError, AttributeError):
        rates = {}
    _rates_cache.update(at=now, league=league, rates=rates)
    return rates


def _pct_text(p: float) -> str:
    pct = p * 100
    if pct >= 10:
        return f"{pct:.0f} %"
    if pct >= 0.1:
        return f"{pct:.1f} %"
    return f"{pct:.3f} %"


def plan(pool_result: dict[str, Any], wanted: list[dict[str, Any]], rates: dict[str, float]) -> dict[str, Any]:
    """Odds and expected cost of each method for ``wanted`` = [{"key": family key, "min_tier": n}]."""
    fams = families(pool_result.get("mods") or [])
    by_key = {f["key"]: f for f in fams}
    targets, labels = [], []
    for w in wanted:
        fam = by_key.get(str(w.get("key")))
        if not fam:
            continue
        min_tier = max(1, int(w.get("min_tier") or len(fam["tiers"])))
        targets.append({t["id"] for t in fam["tiers"] if t["tier"] <= min_tier})
        labels.append({"key": fam["key"], "text": fam["text"], "type": fam["type"], "min_tier": min_tier})
    prefixes = sum(1 for x in labels if x["type"] == "Prefix")
    suffixes = len(labels) - prefixes
    if not targets:
        return {"error": "Choisis au moins un modificateur."}
    if prefixes > 3 or suffixes > 3:
        return {"error": "Un objet rare a au plus 3 préfixes et 3 suffixes."}
    sim = simulate(fams, targets)

    def cost(counts: dict[str, float]) -> float | None:
        if not rates or any(k not in rates for k in counts):
            return None
        return round(sum(rates[k] * n for k, n in counts.items()), 1)

    def method(key: str, name: str, steps: list[str], per_try: dict[str, float], p: float) -> dict[str, Any]:
        expected = {k: round(n / p, 1) for k, n in per_try.items()} if p > 0 else None
        return {
            "key": key, "name": name, "steps": steps, "p_success": round(p, 5),
            "tries": round(1 / p, 1) if p > 0 else None,
            "currency_per_try": {CURRENCY_FR[k]: n for k, n in per_try.items()},
            "expected_currency": {CURRENCY_FR[k]: n for k, n in (expected or {}).items()} or None,
            "expected_cost_exalted": cost(expected) if expected else None,
        }

    methods = [
        method("essentials", "Transmutation, Augmentation, Régal puis Exalts",
               ["Orbe de transmutation sur une base normale", "Orbe d'augmentation", "Orbe régal",
                "3 Orbes exaltées pour remplir les 6 affixes"],
               {"transmute": 1, "aug": 1, "regal": 1, "exalted": 3}, sim["p_essentials"]),
        method("alchemy", "Alchimie puis Exalts",
               ["Orbe d'alchimie sur une base normale (4 affixes)", "2 Orbes exaltées pour remplir les 6 affixes"],
               {"alch": 1, "exalted": 2}, sim["p_alchemy"]),
    ]
    if len(targets) <= 4 and sim["chaos_mean"] is not None:
        chaos = {"alch": 1, "chaos": round(sim["chaos_mean"], 1)}
        methods.append({
            "key": "chaos", "name": "Alchimie puis Chaos en boucle",
            "steps": ["Orbe d'alchimie sur une base normale", "Orbe du chaos jusqu'à obtenir les modificateurs voulus"],
            "p_success": round(sim["chaos_p_success"], 4),
            "tries": None,
            "currency_per_try": None,
            "expected_currency": {CURRENCY_FR[k]: n for k, n in chaos.items()},
            "expected_cost_exalted": cost(chaos),
            "note": f"Chance de réussir en {CHAOS_CAP} Chaos ou moins : {_pct_text(sim['chaos_p_success'])}.",
        })
    best = min(
        (m for m in methods if m["expected_cost_exalted"] is not None),
        key=lambda m: m["expected_cost_exalted"], default=None,
    )
    return {
        "base": pool_result.get("base"),
        "item_level": pool_result.get("item_level"),
        "wanted": labels,
        "methods": methods,
        "cheapest": best["key"] if best else None,
        "rates": {CURRENCY_FR[k]: round(v, 3) for k, v in rates.items()},
        "weights_estimated": not WEIGHTS_FILE.exists(),
        "trials": sim["trials"],
    }
