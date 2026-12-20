"""Shared types, feasibility checks, geometry, and objective evaluation for seating optimizers."""

from __future__ import annotations

import math
import re
from abc import ABC, abstractmethod
from collections import defaultdict
from typing import Any, Optional

FAMILY_SPLIT = 10
KEEP_SEAT = 6
NEARBY_TABLE = 3.0
KEEP_TABLE = 0.5
ADJACENT_FAMILY = 0.05


def as_dict(obj: Any) -> dict[str, Any]:
    """Normalize dict or Pydantic model to a plain dictionary."""
    if isinstance(obj, dict):
        return obj
    if hasattr(obj, "model_dump"):
        return obj.model_dump()
    if hasattr(obj, "dict"):
        return obj.dict()
    return dict(obj)


def feasibility(
    guests: list[dict[str, Any]],
    seats: list[dict[str, Any]],
    constraints: list[Any],
) -> tuple[list[str], list[str]]:
    """Validate hard feasibility preconditions before running an optimizer."""
    errs: list[str] = []
    sug: list[str] = []
    usable = [s for s in seats if not s.get("blocked")]

    if len(guests) > len(usable):
        errs.append(f"{len(guests)} guests but only {len(usable)} usable seats")
        sug.append("Add tables/seats or reduce attending guests")

    eld = [g for g in guests if g.get("elderly")]
    ok_eld = [s for s in usable if not s.get("cold_zone")]
    if len(eld) > len(ok_eld):
        errs.append(f"{len(eld)} elderly guests but only {len(ok_eld)} non-cold seats")
        sug.append("Unmark some cold zones or add warm seats")

    acc = [g for g in guests if g.get("accessibility_requirement")]
    acc_seats = [s for s in usable if s.get("accessible")]
    if len(acc) > len(acc_seats):
        errs.append(f"{len(acc)} guests need accessible spaces but only {len(acc_seats)} exist")
        sug.append("Mark more accessible seats")

    eld_and_acc = [
        g for g in guests if g.get("elderly") and g.get("accessibility_requirement")
    ]
    ok_eld_and_acc = [
        s for s in usable if not s.get("cold_zone") and s.get("accessible")
    ]
    if len(eld_and_acc) > len(ok_eld_and_acc):
        errs.append(
            f"{len(eld_and_acc)} guests need both non-cold and accessible seats "
            f"but only {len(ok_eld_and_acc)} exist"
        )
        sug.append("Mark accessible seats in non-cold zones or unmark cold zones")

    eld_or_acc = [
        g for g in guests if g.get("elderly") or g.get("accessibility_requirement")
    ]
    ok_eld_or_acc = [
        s for s in usable if not s.get("cold_zone") or s.get("accessible")
    ]
    if len(eld_or_acc) > len(ok_eld_or_acc):
        errs.append(
            f"{len(eld_or_acc)} guests have elderly or accessibility requirements "
            f"but only {len(ok_eld_or_acc)} suitable seats exist"
        )
        sug.append("Unmark cold zones or mark more accessible seats")

    ids = {g["guest_id"] for g in guests}
    for raw_c in constraints:
        c = as_dict(raw_c)
        gids = c.get("guest_ids", [])
        for gid in gids:
            if gid not in ids:
                errs.append(
                    f"Constraint {c.get('constraint_id')} references unknown guest {gid}"
                )
        if c.get("type", "hard") == "hard" and len(gids) >= 2 and len(set(gids)) < len(gids):
            errs.append(
                f"Constraint {c.get('constraint_id')} separates a guest from themselves"
            )
            sug.append("Remove invalid self-separation constraint")

    return errs, sug


def compute_table_positions(
    usable_seats: list[dict[str, Any]],
    tables: Optional[list[dict[str, Any]]] = None,
) -> dict[str, tuple[float, float]]:
    """Return 2D coordinates for each table_id using table metadata, seat positions, or grid fallback."""
    positions: dict[str, tuple[float, float]] = {}

    if tables:
        for t in tables:
            tid = t.get("table_id")
            pos = t.get("position")
            if tid and isinstance(pos, dict) and "x" in pos and "y" in pos:
                positions[tid] = (float(pos["x"]), float(pos["y"]))

    seats_by_table: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for s in usable_seats:
        seats_by_table[s["table_id"]].append(s)

    missing_tables: list[str] = []
    for tid, t_seats in seats_by_table.items():
        if tid in positions:
            continue
        coords = [
            (float(s["position"]["x"]), float(s["position"]["y"]))
            for s in t_seats
            if isinstance(s.get("position"), dict)
            and "x" in s["position"]
            and "y" in s["position"]
        ]
        if coords:
            positions[tid] = (
                sum(c[0] for c in coords) / len(coords),
                sum(c[1] for c in coords) / len(coords),
            )
        else:
            missing_tables.append(tid)

    if missing_tables:
        def _table_sort_key(tid: str) -> tuple[int, str]:
            m = re.search(r"(\d+)$", tid)
            return (int(m.group(1)), tid) if m else (10**9, tid)

        ordered = sorted(seats_by_table.keys(), key=_table_sort_key)
        cols = max(1, math.ceil(math.sqrt(len(ordered))))
        for idx, tid in enumerate(ordered):
            if tid not in positions:
                positions[tid] = (float(idx % cols), float(idx // cols))

    return positions


def compute_table_distances(
    table_ids: list[str],
    positions: dict[str, tuple[float, float]],
) -> list[list[float]]:
    """Compute symmetric normalized distance matrix in [0.0, 1.0] across table indices."""
    n = len(table_ids)
    dist = [[0.0] * n for _ in range(n)]
    max_d = 0.0
    for i in range(n):
        x1, y1 = positions[table_ids[i]]
        for j in range(i + 1, n):
            x2, y2 = positions[table_ids[j]]
            d = math.hypot(x1 - x2, y1 - y2)
            dist[i][j] = d
            dist[j][i] = d
            if d > max_d:
                max_d = d
    if max_d > 0.0:
        inv = 1.0 / max_d
        for i in range(n):
            for j in range(i + 1, n):
                v = dist[i][j] * inv
                dist[i][j] = v
                dist[j][i] = v
    return dist


def compute_adjacent_seats(
    all_seats: list[dict[str, Any]],
    usable_seats: list[dict[str, Any]],
) -> dict[str, set[str]]:
    """Map each usable seat_id to adjacent usable seat_ids around the same table."""
    usable_ids = {s["seat_id"] for s in usable_seats}
    by_table_all: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for s in all_seats:
        by_table_all[s["table_id"]].append(s)

    adj: dict[str, set[str]] = {s["seat_id"]: set() for s in usable_seats}
    for t_seats in by_table_all.values():
        n = len(t_seats)
        if n <= 1:
            continue
        usable_t = [s for s in t_seats if s["seat_id"] in usable_ids]
        for i, s1 in enumerate(usable_t):
            sn1 = s1["seat_number"]
            sid1 = s1["seat_id"]
            for j in range(i + 1, len(usable_t)):
                s2 = usable_t[j]
                d = abs(sn1 - s2["seat_number"])
                if d == 1 or d == n - 1:
                    sid2 = s2["seat_id"]
                    adj[sid1].add(sid2)
                    adj[sid2].add(sid1)
    return adj


def extract_constraint_pairs(
    constraints: list[Any],
) -> tuple[list[tuple[str, str]], list[tuple[str, str]]]:
    """Return (different_table_pairs, not_adjacent_pairs) from hard constraints."""
    diff_table: list[tuple[str, str]] = []
    not_adj: list[tuple[str, str]] = []
    for raw_c in constraints:
        c = as_dict(raw_c)
        if c.get("type", "hard") != "hard":
            continue
        gids = c.get("guest_ids", [])
        rule = c.get("rule", "different_table")
        for i in range(len(gids)):
            for j in range(i + 1, len(gids)):
                pair = (gids[i], gids[j])
                if rule == "different_table":
                    diff_table.append(pair)
                elif rule == "not_adjacent":
                    not_adj.append(pair)
    return diff_table, not_adj


def evaluate_solution(
    guests: list[dict[str, Any]],
    usable_seats: list[dict[str, Any]],
    assignments: list[dict[str, str]],
    previous: Optional[dict[str, str]] = None,
    tables: Optional[list[dict[str, Any]]] = None,
) -> dict[str, Any]:
    """Compute warnings and summary scores for a completed assignment list."""
    previous = previous or {}
    guest_fam = {g["guest_id"]: g["family_id"] for g in guests}
    fams: dict[str, list[str]] = defaultdict(list)
    for g in guests:
        fams[g["family_id"]].append(g["guest_id"])

    fam_tables: dict[str, set[str]] = defaultdict(set)
    kept_previous = 0
    for a in assignments:
        gid = a["guest_id"]
        fam_tables[guest_fam[gid]].add(a["table_id"])
        if previous.get(gid) == a["seat_id"]:
            kept_previous += 1

    together = sum(1 for f in fams if len(fam_tables[f]) == 1)
    warnings = [
        f"Family {f} split across {len(ts)} tables"
        for f, ts in fam_tables.items()
        if len(ts) > 1
    ]

    table_ids = sorted({s["table_id"] for s in usable_seats})
    t_idx = {tid: idx for idx, tid in enumerate(table_ids)}
    positions = compute_table_positions(usable_seats, tables)
    dist = compute_table_distances(table_ids, positions)

    nearby_penalty = 0.0
    for f, ts in fam_tables.items():
        if len(ts) >= 2:
            t_list = [t_idx[t] for t in ts]
            pair_dists = [
                dist[t_list[i]][t_list[j]]
                for i in range(len(t_list))
                for j in range(i + 1, len(t_list))
            ]
            nearby_penalty += sum(pair_dists) / len(pair_dists)

    return {
        "warnings": warnings,
        "scores": {
            "families_together": together,
            "families_total": len(fams),
            "kept_previous": kept_previous,
            "nearby_table_penalty": round(nearby_penalty, 4),
        },
    }


class OptimizerBackend(ABC):
    """Abstract base class for seating optimizer backends."""

    name: str = "base"

    @abstractmethod
    def solve(
        self,
        guests: list[dict[str, Any]],
        seats: list[dict[str, Any]],
        constraints: list[Any],
        previous: Optional[dict[str, str]] = None,
        time_limit: int = 20,
        tables: Optional[list[dict[str, Any]]] = None,
    ) -> dict[str, Any]:
        """Solve the seating assignment problem and return status, assignments, and scores."""
