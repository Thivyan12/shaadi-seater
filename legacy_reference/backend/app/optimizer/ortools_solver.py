"""Optional OR-Tools CP-SAT seating optimizer backend for compatible Linux/AWS environments."""

from __future__ import annotations

from collections import defaultdict
from typing import Any, Optional

from .base import (
    FAMILY_SPLIT,
    KEEP_SEAT,
    OptimizerBackend,
    as_dict,
    compute_adjacent_seats,
    evaluate_solution,
    extract_constraint_pairs,
    feasibility,
)


class OrToolsOptimizer(OptimizerBackend):
    """CP-SAT solver backend (requires native `ortools` package, e.g. on AWS Linux)."""

    name = "ortools"

    @staticmethod
    def is_available() -> bool:
        """Return True if ortools CP-SAT can be imported and loaded in this environment."""
        try:
            from ortools.sat.python import cp_model  # noqa: F401
            return True
        except (ImportError, OSError):
            return False

    def solve(
        self,
        guests: list[dict[str, Any]],
        seats: list[dict[str, Any]],
        constraints: list[Any],
        previous: Optional[dict[str, str]] = None,
        time_limit: int = 20,
        tables: Optional[list[dict[str, Any]]] = None,
    ) -> dict[str, Any]:
        errs, sug = feasibility(guests, seats, constraints)
        if errs:
            return {
                "status": "INFEASIBLE",
                "reasons": errs,
                "suggestions": sug,
                "assignments": [],
            }

        try:
            from ortools.sat.python import cp_model
        except (ImportError, OSError) as exc:
            raise RuntimeError(
                f"OR-Tools backend is unavailable in this environment: {exc}"
            ) from exc

        previous = previous or {}
        usable = [s for s in seats if not s.get("blocked")]
        if not guests:
            return {
                "status": "OPTIMAL",
                "assignments": [],
                "warnings": [],
                "scores": {
                    "families_together": 0,
                    "families_total": 0,
                    "kept_previous": 0,
                    "nearby_table_penalty": 0.0,
                },
                "reasons": [],
                "suggestions": [],
                "solver": self.name,
            }

        m = cp_model.CpModel()
        x: dict[tuple[str, str], Any] = {}
        for g in guests:
            gid = g["guest_id"]
            for s in usable:
                if g.get("elderly") and s.get("cold_zone"):
                    continue
                if g.get("accessibility_requirement") and not s.get("accessible"):
                    continue
                x[gid, s["seat_id"]] = m.NewBoolVar("")

        by_guest: dict[str, list[Any]] = defaultdict(list)
        by_seat: dict[str, list[Any]] = defaultdict(list)
        by_guest_table: dict[tuple[str, str], list[Any]] = defaultdict(list)
        seat_tbl = {s["seat_id"]: s["table_id"] for s in usable}

        for (gid, sid), var in x.items():
            by_guest[gid].append(var)
            by_seat[sid].append(var)
            by_guest_table[gid, seat_tbl[sid]].append(var)

        for g in guests:
            gid = g["guest_id"]
            if not by_guest[gid]:
                return {
                    "status": "INFEASIBLE",
                    "reasons": [f"No eligible seats for guest {gid}"],
                    "suggestions": ["Adjust cold zone or accessibility settings"],
                    "assignments": [],
                }
            m.AddExactlyOne(by_guest[gid])

        for vs in by_seat.values():
            m.AddAtMostOne(vs)

        table_ids = sorted({s["table_id"] for s in usable})
        adj_map = compute_adjacent_seats(seats, usable)
        diff_pairs, not_adj_pairs = extract_constraint_pairs(
            [as_dict(c) for c in constraints]
        )

        for a, b in diff_pairs:
            for t in table_ids:
                va = by_guest_table.get((a, t), [])
                vb = by_guest_table.get((b, t), [])
                if va or vb:
                    m.Add(sum(va) + sum(vb) <= 1)

        for a, b in not_adj_pairs:
            for s1 in usable:
                sid1 = s1["seat_id"]
                if (a, sid1) not in x:
                    continue
                for sid2 in adj_map[sid1]:
                    if (b, sid2) in x:
                        m.Add(x[a, sid1] + x[b, sid2] <= 1)

        fams: dict[str, list[str]] = defaultdict(list)
        for g in guests:
            fams[g["family_id"]].append(g["guest_id"])

        obj: list[Any] = []
        for f, mem in fams.items():
            if len(mem) < 2:
                continue
            for t in table_ids:
                yf = m.NewBoolVar("")
                for gid in mem:
                    for var in by_guest_table.get((gid, t), []):
                        m.AddImplication(var, yf)
                obj.append(FAMILY_SPLIT * yf)

        for gid, sid in previous.items():
            if (gid, sid) in x:
                obj.append(-KEEP_SEAT * x[gid, sid])

        if obj:
            m.Minimize(sum(obj))

        sol = cp_model.CpSolver()
        sol.parameters.max_time_in_seconds = time_limit
        sol.parameters.num_workers = 8
        st = sol.Solve(m)
        if st not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
            return {
                "status": "INFEASIBLE",
                "reasons": [
                    "Hard constraints (separation/accessibility/elderly) cannot all be met"
                ],
                "suggestions": ["Relax a separation rule or add suitable seats"],
                "assignments": [],
            }

        assign = [
            {"guest_id": g, "seat_id": s, "table_id": seat_tbl[s]}
            for (g, s), v in x.items()
            if sol.Value(v)
        ]
        eval_info = evaluate_solution(guests, usable, assign, previous, tables)
        return {
            "status": "OPTIMAL" if st == cp_model.OPTIMAL else "FEASIBLE",
            "assignments": assign,
            "warnings": eval_info["warnings"],
            "scores": eval_info["scores"],
            "reasons": [],
            "suggestions": [],
            "solver": self.name,
        }
