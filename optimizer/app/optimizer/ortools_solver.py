"""OR-Tools CP-SAT seating optimizer backend for compatible Linux/AWS environments."""

from __future__ import annotations

from collections import defaultdict
from typing import Any, Optional

from .base import (
    FAMILY_SPLIT,
    KEEP_SEAT,
    OptimizerBackend,
    as_dict,
    check_feasibility_detailed,
    compute_adjacent_seats,
    compute_forbidden_units_by_guest,
    compute_front_quality,
    evaluate_solution,
    extract_constraint_pairs,
    get_guest_family_id,
    get_guest_group_id,
    get_seat_unit_id,
    guest_seat_preference_cost,
    is_seat_eligible_for_guest,
)

OBJ_SCALE = 100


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
        separated_groups: Optional[list[Any]] = None,
        locked_unit_groups: Optional[dict[str, list[str]]] = None,
    ) -> dict[str, Any]:
        errs, sug, conflicts = check_feasibility_detailed(
            guests, seats, constraints, separated_groups, locked_unit_groups
        )
        if errs:
            return {
                "status": "INFEASIBLE",
                "errors": errs,
                "reasons": errs,
                "suggestions": sug,
                "conflicts": conflicts,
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
                "conflicts": [],
                "solver": self.name,
            }

        forbidden_units = compute_forbidden_units_by_guest(
            guests, separated_groups, locked_unit_groups
        )
        front_quality = compute_front_quality(usable, tables)

        m = cp_model.CpModel()
        x: dict[tuple[str, str], Any] = {}
        guest_by_id = {g["guest_id"]: g for g in guests}
        seat_by_id = {s["seat_id"]: s for s in usable}

        for g in guests:
            gid = g["guest_id"]
            for s in usable:
                if not is_seat_eligible_for_guest(g, s, forbidden_units):
                    continue
                x[gid, s["seat_id"]] = m.NewBoolVar(f"x_{gid}_{s['seat_id']}")

        by_guest: dict[str, list[Any]] = defaultdict(list)
        by_seat: dict[str, list[Any]] = defaultdict(list)
        by_guest_table: dict[tuple[str, str], list[Any]] = defaultdict(list)
        seat_tbl = {s["seat_id"]: get_seat_unit_id(s) for s in usable}

        for (gid, sid), var in x.items():
            by_guest[gid].append(var)
            by_seat[sid].append(var)
            by_guest_table[gid, seat_tbl[sid]].append(var)

        for g in guests:
            gid = g["guest_id"]
            if not by_guest[gid]:
                msg = f"No eligible seats for guest {g.get('name', gid)}"
                return {
                    "status": "INFEASIBLE",
                    "errors": [msg],
                    "reasons": [msg],
                    "suggestions": ["Adjust WARM seat zones, accessible seats, or separation rules"],
                    "conflicts": [{"type": "NO_ELIGIBLE_SEAT", "message": msg, "affected_guests": [gid]}],
                    "assignments": [],
                }
            m.AddExactlyOne(by_guest[gid])

        for vs in by_seat.values():
            m.AddAtMostOne(vs)

        table_ids = sorted({get_seat_unit_id(s) for s in usable})
        adj_map = compute_adjacent_seats(seats, usable)

        # 1. Explicit guest-level constraints (legacy / fine-grained)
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

        # 2. Cross-group separation constraints from separated_groups (case-insensitive; never separates same-group members)
        if separated_groups:
            guests_by_group: dict[str, list[str]] = defaultdict(list)
            for g in guests:
                grp = get_guest_group_id(g)
                if grp:
                    guests_by_group[grp.lower()].append(g["guest_id"])

            group_unit_used: dict[tuple[str, str], Any] = {}

            def get_group_unit_var(grp_id: str, tid: str) -> Optional[Any]:
                key = (grp_id, tid)
                if key in group_unit_used:
                    return group_unit_used[key]
                mems = guests_by_group.get(grp_id, [])
                vars_in_unit = [
                    var
                    for gid in mems
                    for var in by_guest_table.get((gid, tid), [])
                ]
                if not vars_in_unit:
                    group_unit_used[key] = None
                    return None
                u_var = m.NewBoolVar(f"grp_{grp_id}_unit_{tid}")
                for var in vars_in_unit:
                    m.AddImplication(var, u_var)
                group_unit_used[key] = u_var
                return u_var

            for raw_r in separated_groups:
                r = as_dict(raw_r)
                if str(r.get("rule_strength", "HARD")).upper() != "HARD":
                    continue
                g1 = str(r.get("g1_id", "")).strip().lower()
                g2 = str(r.get("g2_id", "")).strip().lower()
                if not g1 or not g2 or g1 == g2:
                    continue
                for tid in table_ids:
                    u1 = get_group_unit_var(g1, tid)
                    u2 = get_group_unit_var(g2, tid)
                    if u1 is not None and u2 is not None:
                        m.Add(u1 + u2 <= 1)

        # 3. Objective function: family cohesion + keep previous + priority front + age warm preference
        fams: dict[str, list[str]] = defaultdict(list)
        for g in guests:
            fams[get_guest_family_id(g)].append(g["guest_id"])

        obj: list[Any] = []
        for f, mem in fams.items():
            if len(mem) < 2:
                continue
            for t in table_ids:
                yf = m.NewBoolVar(f"fam_{f}_unit_{t}")
                for gid in mem:
                    for var in by_guest_table.get((gid, t), []):
                        m.AddImplication(var, yf)
                obj.append(int(FAMILY_SPLIT * OBJ_SCALE) * yf)

        for gid, sid in previous.items():
            if (gid, sid) in x:
                obj.append(-int(KEEP_SEAT * OBJ_SCALE) * x[gid, sid])

        for (gid, sid), var in x.items():
            pref_c = guest_seat_preference_cost(
                guest_by_id[gid], seat_by_id[sid], front_quality
            )
            scaled = int(round(pref_c * OBJ_SCALE))
            if scaled != 0:
                obj.append(scaled * var)

        if obj:
            m.Minimize(sum(obj))

        sol = cp_model.CpSolver()
        sol.parameters.max_time_in_seconds = time_limit
        sol.parameters.num_workers = 8
        st = sol.Solve(m)
        if st not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
            msg = "Hard constraints (separation, accessibility, and warm-seat requirements) cannot all be satisfied simultaneously."
            return {
                "status": "INFEASIBLE",
                "errors": [msg],
                "reasons": [msg],
                "suggestions": [
                    "Add more WARM or accessible seats, increase tables/rows, or review separation rules."
                ],
                "conflicts": [{"type": "SOLVER_INFEASIBLE", "message": msg}],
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
            "conflicts": [],
            "solver": self.name,
        }
