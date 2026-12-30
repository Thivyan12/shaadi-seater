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

# Soft objective weights for priority, age, and seat preferences
PRIORITY_HIGH_FRONT = 4.0
PRIORITY_MEDIUM_FRONT = 0.4
AGE_WARM_PREF = 2.0
AGE_WARM_FRONT_PREF = 1.2
SCARCE_ACCESSIBLE_PENALTY = 0.02


def as_dict(obj: Any) -> dict[str, Any]:
    """Normalize dict or Pydantic model to a plain dictionary."""
    if isinstance(obj, dict):
        return obj
    if hasattr(obj, "model_dump"):
        return obj.model_dump()
    if hasattr(obj, "dict"):
        return obj.dict()
    return dict(obj)


def get_guest_group_id(g: dict[str, Any]) -> Optional[str]:
    """Return the guest's explicit group_id (or None if unassigned to a group)."""
    raw = g.get("group_id")
    if raw is None:
        return None
    text = str(raw).strip()
    return text if text else None


def get_guest_family_id(g: dict[str, Any]) -> str:
    """Return cohesion group key for family clustering."""
    fid = g.get("family_id")
    if fid is not None and str(fid).strip():
        return str(fid).strip()
    gid = get_guest_group_id(g)
    if gid:
        return gid
    return f"guest-{g['guest_id']}"


def get_guest_age(g: dict[str, Any]) -> Optional[int]:
    """Return validated numeric age in [0, 120], or None if missing. Never invents an artificial value."""
    raw = g.get("age")
    if raw is None or raw == "":
        return None
    if isinstance(raw, bool):
        return None
    try:
        val = int(raw)
    except (TypeError, ValueError):
        return None
    return val if 0 <= val <= 120 else None


def get_guest_priority(g: dict[str, Any]) -> str:
    """Return normalized guest priority ('HIGH' or 'MEDIUM')."""
    raw = str(g.get("priority") or "MEDIUM").strip().upper()
    return "HIGH" if raw == "HIGH" else "MEDIUM"


def guest_needs_accessible(g: dict[str, Any]) -> bool:
    """Return True if the guest requires an accessible seat."""
    if "accessibility_required" in g and g["accessibility_required"] is not None:
        return bool(g["accessibility_required"])
    return bool(g.get("accessibility_requirement", False))


def guest_has_explicit_warm_field(g: dict[str, Any]) -> bool:
    """Return True if the payload explicitly specifies warm_seat_requirement."""
    return "warm_seat_requirement" in g and g["warm_seat_requirement"] is not None


def guest_needs_warm_seat(g: dict[str, Any]) -> bool:
    """Return explicit warm_seat_requirement boolean without deriving from age."""
    if guest_has_explicit_warm_field(g):
        return bool(g["warm_seat_requirement"])
    return False


def guest_uses_legacy_elderly(g: dict[str, Any]) -> bool:
    """Legacy fallback for JSON-backed tests that omit warm_seat_requirement."""
    return (not guest_has_explicit_warm_field(g)) and bool(g.get("elderly"))


def get_seat_type(s: dict[str, Any]) -> str:
    """Return actual seat_type ('WARM', 'COLD', or 'UNKNOWN'). Never maps UNKNOWN to WARM or COLD."""
    if "seat_type" in s and s["seat_type"] is not None:
        st = str(s["seat_type"]).strip().upper()
        if st in ("WARM", "COLD", "UNKNOWN"):
            return st
    return "COLD" if s.get("cold_zone") else "WARM"


def is_seat_accessible(s: dict[str, Any]) -> bool:
    """Return True if the seat is marked accessible."""
    if "is_accessible" in s and s["is_accessible"] is not None:
        return bool(s["is_accessible"])
    return bool(s.get("accessible", False))


def get_seat_unit_id(s: dict[str, Any]) -> str:
    """Return unit/table identifier for a seat."""
    return str(s.get("unit_id") if s.get("unit_id") is not None else s["table_id"])


def compute_front_quality(
    usable_seats: list[dict[str, Any]],
    tables: Optional[list[dict[str, Any]]] = None,
) -> dict[str, float]:
    """Compute normalized front preference quality in [0.0, 1.0] (1.0 = frontmost front_rank)."""
    table_ranks: dict[str, float] = {}
    if tables:
        for t in tables:
            tid = str(t.get("unit_id") if t.get("unit_id") is not None else t.get("table_id", ""))
            if tid and t.get("front_rank") is not None:
                try:
                    table_ranks[tid] = float(t["front_rank"])
                except (TypeError, ValueError):
                    pass

    seat_ranks: dict[str, float] = {}
    for s in usable_seats:
        sid = s["seat_id"]
        if s.get("front_rank") is not None:
            try:
                seat_ranks[sid] = float(s["front_rank"])
                continue
            except (TypeError, ValueError):
                pass
        uid = get_seat_unit_id(s)
        seat_ranks[sid] = table_ranks.get(uid, 0.0)

    if not seat_ranks:
        return {}
    min_r = min(seat_ranks.values())
    max_r = max(seat_ranks.values())
    span = max_r - min_r
    if span <= 0.0:
        return {sid: 0.0 for sid in seat_ranks}
    return {sid: (max_r - r) / span for sid, r in seat_ranks.items()}


def compute_forbidden_units_by_guest(
    guests: list[dict[str, Any]],
    separated_groups: Optional[list[Any]] = None,
    locked_unit_groups: Optional[dict[str, list[str]]] = None,
) -> dict[str, set[str]]:
    """Return units forbidden for each unlocked guest due to locked guests from separated groups."""
    if not separated_groups or not locked_unit_groups:
        return {}

    sep_map: dict[str, set[str]] = defaultdict(set)
    for raw_r in separated_groups:
        r = as_dict(raw_r)
        if str(r.get("rule_strength", "HARD")).upper() != "HARD":
            continue
        g1 = str(r.get("g1_id", "")).strip().lower()
        g2 = str(r.get("g2_id", "")).strip().lower()
        if g1 and g2 and g1 != g2:
            sep_map[g1].add(g2)
            sep_map[g2].add(g1)

    forbidden: dict[str, set[str]] = defaultdict(set)
    for g in guests:
        grp = get_guest_group_id(g)
        grp_key = grp.lower() if grp else None
        if not grp_key or grp_key not in sep_map:
            continue
        blocked_groups = sep_map[grp_key]
        gid = g["guest_id"]
        for unit_id, locked_groups in locked_unit_groups.items():
            if any(str(lg).strip().lower() in blocked_groups for lg in locked_groups):
                forbidden[gid].add(str(unit_id))
    return forbidden


def is_seat_eligible_for_guest(
    g: dict[str, Any],
    s: dict[str, Any],
    forbidden_units: Optional[dict[str, set[str]]] = None,
) -> bool:
    """Return True if seat s satisfies all hard per-seat requirements for guest g."""
    if s.get("blocked"):
        return False
    if forbidden_units and get_seat_unit_id(s) in forbidden_units.get(g["guest_id"], ()):
        return False
    if guest_needs_accessible(g) and not is_seat_accessible(s):
        return False
    if guest_has_explicit_warm_field(g):
        if guest_needs_warm_seat(g) and get_seat_type(s) != "WARM":
            return False
    elif guest_uses_legacy_elderly(g):
        if get_seat_type(s) == "COLD":
            return False
    return True


def guest_seat_preference_cost(
    g: dict[str, Any],
    s: dict[str, Any],
    front_quality: dict[str, float],
) -> float:
    """Compute soft preference cost (lower is better) for assigning guest g to seat s."""
    cost = 0.0
    fq = front_quality.get(s["seat_id"], 0.0)
    priority = get_guest_priority(g)
    if priority == "HIGH":
        cost -= PRIORITY_HIGH_FRONT * fq
    else:
        cost -= PRIORITY_MEDIUM_FRONT * fq

    age = get_guest_age(g)
    age_factor = (age / 100.0) if age is not None else 0.0
    if get_seat_type(s) == "WARM" and age_factor > 0.0:
        cost -= AGE_WARM_PREF * age_factor
        cost -= AGE_WARM_FRONT_PREF * age_factor * fq

    if not guest_needs_accessible(g) and is_seat_accessible(s):
        cost += SCARCE_ACCESSIBLE_PENALTY
    return cost


def _guest_label(g: dict[str, Any]) -> str:
    name = str(g.get("name") or g["guest_id"])
    age = get_guest_age(g)
    return f"{name} (age {age})" if age is not None else name


def check_feasibility_detailed(
    guests: list[dict[str, Any]],
    seats: list[dict[str, Any]],
    constraints: list[Any],
    separated_groups: Optional[list[Any]] = None,
    locked_unit_groups: Optional[dict[str, list[str]]] = None,
) -> tuple[list[str], list[str], list[dict[str, Any]]]:
    """Validate hard feasibility preconditions and return (errors, suggestions, structured_conflicts)."""
    errs: list[str] = []
    sug: list[str] = []
    conflicts: list[dict[str, Any]] = []
    usable = [s for s in seats if not s.get("blocked")]

    if len(guests) > len(usable):
        errs.append(f"{len(guests)} guests but only {len(usable)} usable seats")
        sug.append("Add tables/seats or reduce attending guests")
        conflicts.append({
            "type": "CAPACITY",
            "message": f"{len(guests)} guests exceed {len(usable)} usable seats.",
            "affected_guests": [g["guest_id"] for g in guests],
        })

    # Explicit warm-seat requirement checks (UNKNOWN seats are never treated as WARM)
    warm_guests = [g for g in guests if guest_needs_warm_seat(g)]
    warm_seats = [s for s in usable if get_seat_type(s) == "WARM"]
    if len(warm_guests) > len(warm_seats):
        ranked_warm = sorted(
            warm_guests,
            key=lambda g: (
                0 if get_guest_priority(g) == "HIGH" else 1,
                -(get_guest_age(g) if get_guest_age(g) is not None else -1),
                str(g.get("name") or g["guest_id"]),
            ),
        )
        shortage = len(warm_guests) - len(warm_seats)
        unaccommodated = ranked_warm[len(warm_seats):]
        affected_labels = ", ".join(_guest_label(g) for g in unaccommodated[:5])
        suffix = ", ..." if len(unaccommodated) > 5 else ""
        msg = (
            f"{len(warm_guests)} guest(s) require WARM seats, but only {len(warm_seats)} WARM seat(s) are available "
            f"(short by {shortage}; affected: {affected_labels}{suffix})."
        )
        errs.append(msg)
        sug.append("Mark additional seats as WARM (UNKNOWN and COLD seats cannot satisfy warm-seat requirements).")
        conflicts.append({
            "type": "WARM_SEAT_SHORTAGE",
            "message": msg,
            "required": len(warm_guests),
            "available": len(warm_seats),
            "affected_guests": [
                {
                    "guest_id": g["guest_id"],
                    "name": g.get("name", g["guest_id"]),
                    "age": get_guest_age(g),
                    "priority": get_guest_priority(g),
                }
                for g in unaccommodated
            ],
        })

    # Accessibility checks
    acc_guests = [g for g in guests if guest_needs_accessible(g)]
    acc_seats = [s for s in usable if is_seat_accessible(s)]
    if len(acc_guests) > len(acc_seats):
        msg = f"{len(acc_guests)} guests need accessible seats but only {len(acc_seats)} exist"
        errs.append(msg)
        sug.append("Mark more accessible seats")
        conflicts.append({
            "type": "ACCESSIBILITY_SHORTAGE",
            "message": msg,
            "affected_guests": [
                {"guest_id": g["guest_id"], "name": g.get("name", g["guest_id"])}
                for g in acc_guests
            ],
        })

    # Combined warm + accessible checks
    warm_and_acc = [g for g in guests if guest_needs_warm_seat(g) and guest_needs_accessible(g)]
    warm_acc_seats = [s for s in usable if get_seat_type(s) == "WARM" and is_seat_accessible(s)]
    if len(warm_and_acc) > len(warm_acc_seats):
        affected_labels = ", ".join(_guest_label(g) for g in warm_and_acc[:5])
        msg = (
            f"{len(warm_and_acc)} guest(s) require both WARM and accessible seats, "
            f"but only {len(warm_acc_seats)} exist (affected: {affected_labels})."
        )
        errs.append(msg)
        sug.append("Mark seats that are both WARM and accessible.")
        conflicts.append({
            "type": "WARM_ACCESSIBLE_SHORTAGE",
            "message": msg,
            "affected_guests": [
                {"guest_id": g["guest_id"], "name": g.get("name", g["guest_id"])}
                for g in warm_and_acc
            ],
        })

    # Combined warm OR accessible Hall-condition check (only when both requirements exist and aren't already short individually)
    if warm_guests and acc_guests and len(warm_guests) <= len(warm_seats) and len(acc_guests) <= len(acc_seats):
        warm_or_acc = [g for g in guests if guest_needs_warm_seat(g) or guest_needs_accessible(g)]
        ok_warm_or_acc = [s for s in usable if get_seat_type(s) == "WARM" or is_seat_accessible(s)]
        if len(warm_or_acc) > len(ok_warm_or_acc):
            msg = (
                f"{len(warm_or_acc)} guest(s) require WARM or accessible seats, "
                f"but only {len(ok_warm_or_acc)} suitable seats exist."
            )
            errs.append(msg)
            sug.append("Mark more WARM or accessible seats.")

    # Legacy elderly checks (only for callers that do not pass explicit warm_seat_requirement)
    legacy_eld = [g for g in guests if guest_uses_legacy_elderly(g)]
    if legacy_eld:
        ok_eld = [s for s in usable if get_seat_type(s) != "COLD"]
        if len(legacy_eld) > len(ok_eld):
            errs.append(f"{len(legacy_eld)} elderly guests but only {len(ok_eld)} non-cold seats")
            sug.append("Unmark some cold zones or add warm seats")

        eld_and_acc = [g for g in legacy_eld if guest_needs_accessible(g)]
        ok_eld_and_acc = [s for s in usable if get_seat_type(s) != "COLD" and is_seat_accessible(s)]
        if len(eld_and_acc) > len(ok_eld_and_acc):
            errs.append(
                f"{len(eld_and_acc)} guests need both non-cold and accessible seats "
                f"but only {len(ok_eld_and_acc)} exist"
            )
            sug.append("Mark accessible seats in non-cold zones or unmark cold zones")

        eld_or_acc = [g for g in guests if guest_uses_legacy_elderly(g) or guest_needs_accessible(g)]
        ok_eld_or_acc = [s for s in usable if get_seat_type(s) != "COLD" or is_seat_accessible(s)]
        if len(eld_or_acc) > len(ok_eld_or_acc):
            errs.append(
                f"{len(eld_or_acc)} guests have elderly or accessibility requirements "
                f"but only {len(ok_eld_or_acc)} suitable seats exist"
            )
            sug.append("Unmark cold zones or mark more accessible seats")

    # Validate explicit guest-level constraints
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

    # Validate group-level separated_groups rules
    unit_ids = {get_seat_unit_id(s) for s in usable}
    groups_present = {grp.lower() for g in guests if (grp := get_guest_group_id(g))}
    for raw_r in separated_groups or []:
        r = as_dict(raw_r)
        g1 = str(r.get("g1_id", "")).strip()
        g2 = str(r.get("g2_id", "")).strip()
        scope = str(r.get("separation_scope", "TABLE")).lower()
        if not g1 or not g2:
            continue
        if g1.lower() == g2.lower():
            msg = f"Invalid separation rule: group '{g1}' cannot be separated from itself."
            errs.append(msg)
            sug.append("Remove the self-separation reference from the Excel file.")
            conflicts.append({"type": "SEPARATION_SELF", "message": msg, "groups": [g1]})
        elif g1.lower() in groups_present and g2.lower() in groups_present and len(unit_ids) < 2:
            msg = f"Groups '{g1}' and '{g2}' must be in separate {scope}s, but fewer than 2 {scope}s have available seats."
            errs.append(msg)
            sug.append(f"Add at least 2 {scope}s to separate groups '{g1}' and '{g2}'.")
            conflicts.append({"type": "SEPARATION_UNITS", "message": msg, "groups": [g1, g2]})

    # Per-guest eligibility check (captures locked-unit separation conflicts or tight seat combinations)
    forbidden_units = compute_forbidden_units_by_guest(guests, separated_groups, locked_unit_groups)
    eligible_units_by_guest: dict[str, set[str]] = {}
    unit_label_by_id: dict[str, str] = {}
    for s in usable:
        uid = get_seat_unit_id(s)
        if uid not in unit_label_by_id:
            unum = s.get("unit_number")
            unit_label_by_id[uid] = f"Unit #{unum}" if unum is not None else f"Unit {uid}"

    for g in guests:
        e_units = {
            get_seat_unit_id(s)
            for s in usable
            if is_seat_eligible_for_guest(g, s, forbidden_units)
        }
        eligible_units_by_guest[g["guest_id"]] = e_units
        if not e_units:
            label = _guest_label(g)
            msg = f"No eligible seat is available for guest {label} given accessibility, warm-seat, and separation rules."
            errs.append(msg)
            sug.append("Verify WARM seats, accessible seats, and locked separation rules.")
            conflicts.append({
                "type": "NO_ELIGIBLE_SEAT",
                "message": msg,
                "affected_guests": [{"guest_id": g["guest_id"], "name": g.get("name", g["guest_id"])}],
            })

    # Detect separated groups whose constrained guests are forced onto the exact same single unit
    if separated_groups and not errs:
        guests_by_group_lower: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for g in guests:
            grp = get_guest_group_id(g)
            if grp:
                guests_by_group_lower[grp.lower()].append(g)

        for raw_r in separated_groups:
            r = as_dict(raw_r)
            if str(r.get("rule_strength", "HARD")).upper() != "HARD":
                continue
            g1 = str(r.get("g1_id", "")).strip()
            g2 = str(r.get("g2_id", "")).strip()
            scope = str(r.get("separation_scope", "TABLE")).lower()
            if not g1 or not g2 or g1.lower() == g2.lower():
                continue
            m1 = guests_by_group_lower.get(g1.lower(), [])
            m2 = guests_by_group_lower.get(g2.lower(), [])
            found_pair = False
            for a in m1:
                ua = eligible_units_by_guest.get(a["guest_id"], set())
                if len(ua) != 1:
                    continue
                for b in m2:
                    ub = eligible_units_by_guest.get(b["guest_id"], set())
                    if ub == ua:
                        sole_uid = next(iter(ua))
                        sole_label = unit_label_by_id.get(sole_uid, sole_uid)
                        msg = (
                            f"Separation conflict between groups '{g1}' and '{g2}': both "
                            f"{_guest_label(a)} (group {g1}) and {_guest_label(b)} (group {g2}) "
                            f"only have eligible seats on {sole_label}."
                        )
                        errs.append(msg)
                        sug.append(
                            f"Place eligible WARM/accessible seats on at least 2 different {scope}s so separated groups '{g1}' and '{g2}' do not have to share {sole_label}."
                        )
                        conflicts.append({
                            "type": "SEPARATION_UNIT_CONCENTRATION",
                            "message": msg,
                            "groups": [g1, g2],
                            "unit_id": sole_uid,
                            "affected_guests": [
                                {"guest_id": a["guest_id"], "name": a.get("name", a["guest_id"]), "group_id": g1},
                                {"guest_id": b["guest_id"], "name": b.get("name", b["guest_id"]), "group_id": g2},
                            ],
                        })
                        found_pair = True
                        break
                if found_pair:
                    break

    return errs, sug, conflicts


def feasibility(
    guests: list[dict[str, Any]],
    seats: list[dict[str, Any]],
    constraints: list[Any],
    separated_groups: Optional[list[Any]] = None,
    locked_unit_groups: Optional[dict[str, list[str]]] = None,
) -> tuple[list[str], list[str]]:
    """Validate hard feasibility preconditions before running an optimizer."""
    errs, sug, _ = check_feasibility_detailed(
        guests, seats, constraints, separated_groups, locked_unit_groups
    )
    return errs, sug


def compute_table_positions(
    usable_seats: list[dict[str, Any]],
    tables: Optional[list[dict[str, Any]]] = None,
) -> dict[str, tuple[float, float]]:
    """Return 2D coordinates for each table_id using table metadata, seat positions, or grid fallback."""
    positions: dict[str, tuple[float, float]] = {}

    if tables:
        for t in tables:
            tid = t.get("table_id") or t.get("unit_id")
            pos = t.get("position")
            if tid and isinstance(pos, dict) and "x" in pos and "y" in pos:
                positions[str(tid)] = (float(pos["x"]), float(pos["y"]))

    seats_by_table: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for s in usable_seats:
        seats_by_table[get_seat_unit_id(s)].append(s)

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
        by_table_all[get_seat_unit_id(s)].append(s)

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
    guests: Optional[list[dict[str, Any]]] = None,
    separated_groups: Optional[list[Any]] = None,
) -> tuple[list[tuple[str, str]], list[tuple[str, str]]]:
    """Return (different_table_pairs, not_adjacent_pairs) from guest constraints and cross-group separated_groups."""
    diff_table_set: set[tuple[str, str]] = set()
    not_adj_set: set[tuple[str, str]] = set()

    for raw_c in constraints:
        c = as_dict(raw_c)
        if c.get("type", "hard") != "hard":
            continue
        gids = c.get("guest_ids", [])
        rule = c.get("rule", "different_table")
        for i in range(len(gids)):
            for j in range(i + 1, len(gids)):
                a, b = gids[i], gids[j]
                if a == b:
                    continue
                pair = (a, b) if a < b else (b, a)
                if rule == "different_table":
                    diff_table_set.add(pair)
                elif rule == "not_adjacent":
                    not_adj_set.add(pair)

    # Cross-group pairwise separation ONLY (case-insensitive group_id match; never separates same-group members)
    if guests and separated_groups:
        guests_by_group: dict[str, list[str]] = defaultdict(list)
        for g in guests:
            grp = get_guest_group_id(g)
            if grp:
                guests_by_group[grp.lower()].append(g["guest_id"])

        for raw_r in separated_groups:
            r = as_dict(raw_r)
            if str(r.get("rule_strength", "HARD")).upper() != "HARD":
                continue
            g1 = str(r.get("g1_id", "")).strip().lower()
            g2 = str(r.get("g2_id", "")).strip().lower()
            if not g1 or not g2 or g1 == g2:
                continue
            m1 = guests_by_group.get(g1, [])
            m2 = guests_by_group.get(g2, [])
            for a in m1:
                for b in m2:
                    if a != b:
                        pair = (a, b) if a < b else (b, a)
                        diff_table_set.add(pair)

    return sorted(diff_table_set), sorted(not_adj_set)


def evaluate_solution(
    guests: list[dict[str, Any]],
    usable_seats: list[dict[str, Any]],
    assignments: list[dict[str, str]],
    previous: Optional[dict[str, str]] = None,
    tables: Optional[list[dict[str, Any]]] = None,
) -> dict[str, Any]:
    """Compute warnings and summary scores for a completed assignment list."""
    previous = previous or {}
    guest_by_id = {g["guest_id"]: g for g in guests}
    seat_by_id = {s["seat_id"]: s for s in usable_seats}
    front_quality = compute_front_quality(usable_seats, tables)

    guest_fam = {g["guest_id"]: get_guest_family_id(g) for g in guests}
    fams: dict[str, list[str]] = defaultdict(list)
    for g in guests:
        fams[guest_fam[g["guest_id"]]].append(g["guest_id"])

    fam_tables: dict[str, set[str]] = defaultdict(set)
    kept_previous = 0
    warm_req_total = 0
    warm_req_met = 0
    high_fq: list[float] = []
    med_fq: list[float] = []

    for a in assignments:
        gid = a["guest_id"]
        sid = a["seat_id"]
        fam_tables[guest_fam[gid]].add(a["table_id"])
        if previous.get(gid) == sid:
            kept_previous += 1
        g = guest_by_id.get(gid)
        s = seat_by_id.get(sid)
        if g and s:
            if guest_needs_warm_seat(g):
                warm_req_total += 1
                if get_seat_type(s) == "WARM":
                    warm_req_met += 1
            fq = front_quality.get(sid, 0.0)
            if get_guest_priority(g) == "HIGH":
                high_fq.append(fq)
            else:
                med_fq.append(fq)

    together = sum(1 for f in fams if len(fam_tables[f]) == 1)
    warnings = [
        f"Family {f} split across {len(ts)} tables"
        for f, ts in fam_tables.items()
        if len(ts) > 1
    ]

    table_ids = sorted({get_seat_unit_id(s) for s in usable_seats})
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
            "warm_requirements_met": warm_req_met,
            "warm_requirements_total": warm_req_total,
            "high_priority_front_score": round(sum(high_fq) / len(high_fq), 4) if high_fq else 0.0,
            "medium_priority_front_score": round(sum(med_fq) / len(med_fq), 4) if med_fq else 0.0,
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
        separated_groups: Optional[list[Any]] = None,
        locked_unit_groups: Optional[dict[str, list[str]]] = None,
    ) -> dict[str, Any]:
        """Solve the seating assignment problem and return status, assignments, and scores."""
