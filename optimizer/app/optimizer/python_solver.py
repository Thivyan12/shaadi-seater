"""Pure-Python seating optimizer (zero native dependencies; Windows Application Control safe)."""

from __future__ import annotations

import math
import random
import time
from collections import defaultdict, deque
from typing import Any, Optional

from .base import (
    FAMILY_SPLIT,
    KEEP_SEAT,
    KEEP_TABLE,
    NEARBY_TABLE,
    OptimizerBackend,
    check_feasibility_detailed,
    compute_adjacent_seats,
    compute_forbidden_units_by_guest,
    compute_front_quality,
    compute_table_distances,
    compute_table_positions,
    evaluate_solution,
    extract_constraint_pairs,
    get_guest_age,
    get_guest_family_id,
    get_guest_priority,
    get_seat_type,
    get_seat_unit_id,
    guest_needs_accessible,
    guest_needs_warm_seat,
    guest_seat_preference_cost,
    guest_uses_legacy_elderly,
    is_seat_accessible,
)

ADJACENT_FAMILY = 0.005


class _Problem:
    """Indexed representation of a seating optimization instance."""

    def __init__(
        self,
        guests: list[dict[str, Any]],
        all_seats: list[dict[str, Any]],
        usable_seats: list[dict[str, Any]],
        constraints: list[Any],
        previous: dict[str, str],
        tables: Optional[list[dict[str, Any]]],
        separated_groups: Optional[list[Any]] = None,
        locked_unit_groups: Optional[dict[str, list[str]]] = None,
    ) -> None:
        self.guests = guests
        self.usable = usable_seats
        self.G = len(guests)
        self.S = len(usable_seats)

        self.guest_ids = [g["guest_id"] for g in guests]
        self.g_idx = {gid: i for i, gid in enumerate(self.guest_ids)}
        self.seat_ids = [s["seat_id"] for s in usable_seats]
        self.s_idx = {sid: i for i, sid in enumerate(self.seat_ids)}

        self.table_ids = sorted({get_seat_unit_id(s) for s in usable_seats})
        self.T = len(self.table_ids)
        self.t_idx = {tid: i for i, tid in enumerate(self.table_ids)}

        self.g_warm = [guest_needs_warm_seat(g) for g in guests]
        self.g_legacy_eld = [guest_uses_legacy_elderly(g) for g in guests]
        self.g_eld = [self.g_warm[i] or self.g_legacy_eld[i] for i in range(self.G)]
        self.g_acc = [guest_needs_accessible(g) for g in guests]
        self.g_high = [get_guest_priority(g) == "HIGH" for g in guests]
        self.g_age = [get_guest_age(g) for g in guests]

        forbidden_units = compute_forbidden_units_by_guest(
            guests, separated_groups, locked_unit_groups
        )
        self.g_forbidden_tables = [
            frozenset(
                self.t_idx[uid]
                for uid in forbidden_units.get(self.guest_ids[i], ())
                if uid in self.t_idx
            )
            for i in range(self.G)
        ]

        fam_names = sorted({get_guest_family_id(g) for g in guests})
        self.fam_names = fam_names
        self.F = len(fam_names)
        self.f_idx = {f: i for i, f in enumerate(fam_names)}
        self.g_fam = [self.f_idx[get_guest_family_id(g)] for g in guests]

        fam_members_tmp: list[list[int]] = [[] for _ in range(self.F)]
        for gi, fi in enumerate(self.g_fam):
            fam_members_tmp[fi].append(gi)
        self.fam_members = [tuple(m) for m in fam_members_tmp]
        self.fam_size = [len(m) for m in self.fam_members]

        self.s_table = [self.t_idx[get_seat_unit_id(s)] for s in usable_seats]
        self.s_type = [get_seat_type(s) for s in usable_seats]
        self.s_is_warm = [st == "WARM" for st in self.s_type]
        self.s_cold = [st == "COLD" for st in self.s_type]
        self.s_acc = [is_seat_accessible(s) for s in usable_seats]

        front_quality = compute_front_quality(usable_seats, tables)
        self.s_front_quality = [front_quality.get(s["seat_id"], 0.0) for s in usable_seats]

        self.pref_cost: list[list[float]] = [
            [
                guest_seat_preference_cost(guests[g], usable_seats[s], front_quality)
                for s in range(self.S)
            ]
            for g in range(self.G)
        ]
        has_front_span = any(fq > 0.0 for fq in self.s_front_quality)
        has_age = any(a is not None and a > 0 for a in self.g_age)
        has_warm_seat = any(self.s_is_warm)
        has_high = any(self.g_high)
        self.has_pref_variation = (has_front_span and (has_high or has_age)) or (has_age and has_warm_seat)

        t_seats_tmp: list[list[int]] = [[] for _ in range(self.T)]
        for si, ti in enumerate(self.s_table):
            t_seats_tmp[ti].append(si)
        self.table_seats = [tuple(ts) for ts in t_seats_tmp]
        self.max_table_cap = max((len(ts) for ts in self.table_seats), default=0)

        adj_map = compute_adjacent_seats(all_seats, usable_seats)
        self.adj_seats = [
            tuple(self.s_idx[sid] for sid in adj_map[self.seat_ids[si]])
            for si in range(self.S)
        ]

        diff_pairs, not_adj_pairs = extract_constraint_pairs(
            constraints, guests=guests, separated_groups=separated_groups
        )
        diff_sets: list[set[int]] = [set() for _ in range(self.G)]
        for a, b in diff_pairs:
            ia, ib = self.g_idx[a], self.g_idx[b]
            diff_sets[ia].add(ib)
            diff_sets[ib].add(ia)
        self.diff_peers = [frozenset(s) for s in diff_sets]

        not_adj_sets: list[set[int]] = [set() for _ in range(self.G)]
        for a, b in not_adj_pairs:
            ia, ib = self.g_idx[a], self.g_idx[b]
            not_adj_sets[ia].add(ib)
            not_adj_sets[ib].add(ia)
        self.not_adj_peers = [frozenset(s) for s in not_adj_sets]

        positions = compute_table_positions(usable_seats, tables)
        self.table_dist = compute_table_distances(self.table_ids, positions)

        self.prev_seat = [-1] * self.G
        self.prev_table = [-1] * self.G
        for gid, sid in previous.items():
            if gid in self.g_idx and sid in self.s_idx:
                gi = self.g_idx[gid]
                si = self.s_idx[sid]
                self.prev_seat[gi] = si
                self.prev_table[gi] = self.s_table[si]
        self.has_previous = any(ps != -1 for ps in self.prev_seat)

        # Theoretical lower bound on minimum number of tables per family
        self.min_fam_tables = [0] * self.F
        for fi, members in enumerate(self.fam_members):
            if not members:
                continue
            cap_lb = math.ceil(len(members) / max(1, self.max_table_cap))
            # Check if any intra-family different_table rule forces >= 2 tables
            has_intra_diff = any(
                m2 in self.diff_peers[m1]
                for i, m1 in enumerate(members)
                for m2 in members[i + 1 :]
            )
            self.min_fam_tables[fi] = max(cap_lb, 2 if has_intra_diff else 1)


class _State:
    """Mutable seating state with O(1) incremental table/family tracking."""

    def __init__(self, prob: _Problem) -> None:
        self.prob = prob
        self.seat_of = [-1] * prob.G
        self.guest_at = [-1] * prob.S
        self.table_guests: list[set[int]] = [set() for _ in range(prob.T)]
        self.table_free: list[set[int]] = [set(ts) for ts in prob.table_seats]
        self.fam_tables: list[dict[int, int]] = [{} for _ in range(prob.F)]

    def clone(self) -> _State:
        st = _State(self.prob)
        st.seat_of = self.seat_of[:]
        st.guest_at = self.guest_at[:]
        st.table_guests = [s.copy() for s in self.table_guests]
        st.table_free = [s.copy() for s in self.table_free]
        st.fam_tables = [d.copy() for d in self.fam_tables]
        return st

    def is_eligible(self, g: int, s: int) -> bool:
        p = self.prob
        if p.g_forbidden_tables[g] and p.s_table[s] in p.g_forbidden_tables[g]:
            return False
        if p.g_acc[g] and not p.s_acc[s]:
            return False
        if p.g_warm[g] and not p.s_is_warm[s]:
            return False
        if p.g_legacy_eld[g] and p.s_cold[s]:
            return False
        return True

    def can_place(self, g: int, s: int) -> bool:
        if self.guest_at[s] != -1 or not self.is_eligible(g, s):
            return False
        p = self.prob
        t = p.s_table[s]
        tg = self.table_guests[t]
        for peer in p.diff_peers[g]:
            if peer in tg:
                return False
        not_adj = p.not_adj_peers[g]
        if not_adj:
            ga = self.guest_at
            for adj_s in p.adj_seats[s]:
                occ = ga[adj_s]
                if occ != -1 and occ in not_adj:
                    return False
        return True

    def assign(self, g: int, s: int) -> None:
        p = self.prob
        t = p.s_table[s]
        f = p.g_fam[g]
        self.seat_of[g] = s
        self.guest_at[s] = g
        self.table_guests[t].add(g)
        self.table_free[t].remove(s)
        ft = self.fam_tables[f]
        ft[t] = ft.get(t, 0) + 1

    def unassign(self, g: int) -> int:
        s = self.seat_of[g]
        if s == -1:
            return -1
        p = self.prob
        t = p.s_table[s]
        f = p.g_fam[g]
        self.seat_of[g] = -1
        self.guest_at[s] = -1
        self.table_guests[t].remove(g)
        self.table_free[t].add(s)
        ft = self.fam_tables[f]
        cnt = ft[t] - 1
        if cnt <= 0:
            del ft[t]
        else:
            ft[t] = cnt
        return s

    def can_swap(self, g1: int, g2: int) -> bool:
        s1 = self.seat_of[g1]
        s2 = self.seat_of[g2]
        if s1 == s2:
            return False
        if not (self.is_eligible(g1, s2) and self.is_eligible(g2, s1)):
            return False
        p = self.prob
        t1 = p.s_table[s1]
        t2 = p.s_table[s2]
        if t1 != t2:
            tg2 = self.table_guests[t2]
            for peer in p.diff_peers[g1]:
                if peer != g2 and peer in tg2:
                    return False
            tg1 = self.table_guests[t1]
            for peer in p.diff_peers[g2]:
                if peer != g1 and peer in tg1:
                    return False
        ga = self.guest_at
        na1 = p.not_adj_peers[g1]
        if na1:
            for adj_s in p.adj_seats[s2]:
                occ = g2 if adj_s == s1 else ga[adj_s]
                if occ != -1 and occ in na1:
                    return False
        na2 = p.not_adj_peers[g2]
        if na2:
            for adj_s in p.adj_seats[s1]:
                occ = g1 if adj_s == s2 else ga[adj_s]
                if occ != -1 and occ in na2:
                    return False
        return True

    def swap(self, g1: int, g2: int) -> None:
        s1 = self.unassign(g1)
        s2 = self.unassign(g2)
        self.assign(g1, s2)
        self.assign(g2, s1)

    def family_cost(self, f: int) -> float:
        ft = self.fam_tables[f]
        k = len(ft)
        if k <= 1:
            return 0.0
        cost = float(FAMILY_SPLIT * (k - 1))
        ts = list(ft.keys())
        td = self.prob.table_dist
        dist_sum = 0.0
        for i in range(k):
            ti = ts[i]
            row = td[ti]
            for j in range(i + 1, k):
                dist_sum += row[ts[j]]
        cost += NEARBY_TABLE * (dist_sum / (k * (k - 1) / 2))
        return cost

    def guest_keep_cost(self, g: int) -> float:
        p = self.prob
        ps = p.prev_seat[g]
        if ps == -1:
            return 0.0
        s = self.seat_of[g]
        if s == ps:
            return -float(KEEP_SEAT)
        if s != -1 and p.s_table[s] == p.prev_table[g]:
            return -KEEP_TABLE
        return 0.0

    def guest_adj_bonus(self, g: int) -> float:
        s = self.seat_of[g]
        if s == -1:
            return 0.0
        p = self.prob
        f = p.g_fam[g]
        gf = p.g_fam
        ga = self.guest_at
        cnt = 0
        for adj_s in p.adj_seats[s]:
            occ = ga[adj_s]
            if occ != -1 and gf[occ] == f:
                cnt += 1
        return -ADJACENT_FAMILY * cnt

    def guest_pref_cost(self, g: int) -> float:
        s = self.seat_of[g]
        return 0.0 if s == -1 else self.prob.pref_cost[g][s]

    def total_cost(self) -> float:
        p = self.prob
        cost = 0.0
        for f in range(p.F):
            cost += self.family_cost(f)
        for g in range(p.G):
            cost += self.guest_keep_cost(g)
            cost += self.guest_pref_cost(g)
        gf = p.g_fam
        ga = self.guest_at
        adj_pairs = 0
        for s1 in range(p.S):
            g1 = ga[s1]
            if g1 == -1:
                continue
            f1 = gf[g1]
            for s2 in p.adj_seats[s1]:
                if s2 > s1:
                    g2 = ga[s2]
                    if g2 != -1 and gf[g2] == f1:
                        adj_pairs += 1
        cost -= ADJACENT_FAMILY * adj_pairs
        return cost

    def is_lower_bound_optimal(self) -> bool:
        p = self.prob
        if p.has_pref_variation:
            return False
        for f in range(p.F):
            if len(self.fam_tables[f]) > p.min_fam_tables[f]:
                return False
        for g in range(p.G):
            if p.prev_seat[g] != -1 and self.seat_of[g] != p.prev_seat[g]:
                return False
        for f in range(p.F):
            if len(self.fam_tables[f]) >= 2:
                return False
        return True

    def delta_move(self, g: int, s_new: int) -> float:
        p = self.prob
        s_old = self.seat_of[g]
        t_old = p.s_table[s_old]
        t_new = p.s_table[s_new]
        f = p.g_fam[g]

        old_keep = self.guest_keep_cost(g)
        old_pref = p.pref_cost[g][s_old]
        new_pref = p.pref_cost[g][s_new]
        old_adj = self.guest_adj_bonus(g)

        if t_old == t_new:
            self.unassign(g)
            self.assign(g, s_new)
            new_keep = self.guest_keep_cost(g)
            new_adj = self.guest_adj_bonus(g)
            self.unassign(g)
            self.assign(g, s_old)
            return (new_keep - old_keep) + (new_pref - old_pref) + (new_adj - old_adj)

        old_fc = self.family_cost(f)
        self.unassign(g)
        self.assign(g, s_new)
        new_fc = self.family_cost(f)
        new_keep = self.guest_keep_cost(g)
        new_adj = self.guest_adj_bonus(g)
        self.unassign(g)
        self.assign(g, s_old)
        return (new_fc - old_fc) + (new_keep - old_keep) + (new_pref - old_pref) + (new_adj - old_adj)

    def delta_swap(self, g1: int, g2: int) -> float:
        p = self.prob
        f1, f2 = p.g_fam[g1], p.g_fam[g2]
        old_fc = self.family_cost(f1) + (0.0 if f1 == f2 else self.family_cost(f2))
        old_keep = self.guest_keep_cost(g1) + self.guest_keep_cost(g2)

        # Compute adjacent family pairs touched by s1 and s2 before swap
        s1, s2 = self.seat_of[g1], self.seat_of[g2]
        old_pref = p.pref_cost[g1][s1] + p.pref_cost[g2][s2]
        new_pref = p.pref_cost[g1][s2] + p.pref_cost[g2][s1]
        old_adj = self._pair_adj_cost(s1, s2)

        self.swap(g1, g2)
        new_fc = self.family_cost(f1) + (0.0 if f1 == f2 else self.family_cost(f2))
        new_keep = self.guest_keep_cost(g1) + self.guest_keep_cost(g2)
        new_adj = self._pair_adj_cost(s1, s2)
        self.swap(g1, g2)

        return (new_fc - old_fc) + (new_keep - old_keep) + (new_pref - old_pref) + (new_adj - old_adj)

    def _pair_adj_cost(self, s1: int, s2: int) -> float:
        p = self.prob
        ga = self.guest_at
        gf = p.g_fam
        cnt = 0
        g1 = ga[s1]
        if g1 != -1:
            f1 = gf[g1]
            for adj_s in p.adj_seats[s1]:
                occ = ga[adj_s]
                if occ != -1 and gf[occ] == f1:
                    cnt += 1
        g2 = ga[s2]
        if g2 != -1:
            f2 = gf[g2]
            for adj_s in p.adj_seats[s2]:
                if adj_s == s1:
                    continue
                occ = ga[adj_s]
                if occ != -1 and gf[occ] == f2:
                    cnt += 1
        return -ADJACENT_FAMILY * cnt


def _pick_best_seat_at_table(state: _State, g: int, t: int) -> Optional[int]:
    """Choose the best valid free seat at table t for guest g, respecting preferences and scarce seats."""
    p = state.prob
    g_warm = p.g_warm[g]
    g_eld = p.g_legacy_eld[g]
    g_acc = p.g_acc[g]
    f = p.g_fam[g]
    gf = p.g_fam
    ga = state.guest_at
    ps = p.prev_seat[g]

    best_s = None
    best_score = -1e18
    for s in state.table_free[t]:
        if not state.can_place(g, s):
            continue
        score = -p.pref_cost[g][s]
        if s == ps:
            score += 100.0
        # Preserve accessible seats for guests who need them
        if not g_acc and p.s_acc[s]:
            score -= 5.0
        # Preserve strict WARM seats when explicit warm guests exist and this guest doesn't need warm
        if not g_warm and not g_eld and p.s_is_warm[s] and (p.g_age[g] is None or p.g_age[g] == 0):
            score -= 0.5
        # Preserve non-cold seats for legacy elderly guests
        if not g_eld and not g_warm and not p.s_cold[s] and not p.has_pref_variation:
            score -= 1.0
        # Prefer sitting next to family members
        for adj_s in p.adj_seats[s]:
            occ = ga[adj_s]
            if occ != -1 and gf[occ] == f:
                score += 0.5
        if score > best_score or (score == best_score and (best_s is None or s < best_s)):
            best_score = score
            best_s = s
    return best_s


def _place_with_repair(state: _State, g: int, max_depth: int = 3) -> bool:
    """Place an unseated guest g using direct placement or short displacement chains."""
    p = state.prob
    # Direct placement first
    for s in range(p.S):
        if state.can_place(g, s):
            state.assign(g, s)
            return True

    # Depth 1 & 2 displacement search via BFS over seat chains
    # State in queue: (guest_to_place, chain_of_(guest, target_seat), forbidden_guests)
    queue: deque[tuple[int, list[tuple[int, int]], frozenset[int]]] = deque()
    for s in range(p.S):
        occ = state.guest_at[s]
        if occ == -1 or not state.is_eligible(g, s):
            continue
        # Temporarily unassign occ to verify table/adjacency constraints accurately
        state.unassign(occ)
        ok = state.can_place(g, s)
        state.assign(occ, s)
        if ok:
            queue.append((occ, [(g, s)], frozenset({g, occ})))

    visited_displaced: set[int] = set()
    while queue:
        cur_g, chain, seen = queue.popleft()
        # Try placing cur_g in a free seat
        for s_free in range(p.S):
            if state.guest_at[s_free] != -1 or not state.is_eligible(cur_g, s_free):
                continue
            # Simulate the chain to verify all hard constraints
            if _try_apply_chain(state, chain + [(cur_g, s_free)]):
                return True

        if len(chain) >= max_depth:
            continue
        if cur_g in visited_displaced:
            continue
        visited_displaced.add(cur_g)

        for s_next in range(p.S):
            occ = state.guest_at[s_next]
            if occ == -1 or occ in seen or not state.is_eligible(cur_g, s_next):
                continue
            queue.append((occ, chain + [(cur_g, s_next)], seen | {occ}))

    return False


def _try_apply_chain(state: _State, chain: list[tuple[int, int]]) -> bool:
    """Atomically test and apply a displacement chain [(guest_0, s_0), ..., (guest_k, free_s)]."""
    # Unassign all displaced guests (all except chain[0][0], which is currently unseated)
    old_seats: list[tuple[int, int]] = []
    for g_i, _ in chain[1:]:
        old_s = state.unassign(g_i)
        old_seats.append((g_i, old_s))

    placed: list[int] = []
    for g_i, target_s in chain:
        if state.can_place(g_i, target_s):
            state.assign(g_i, target_s)
            placed.append(g_i)
        else:
            for pg in reversed(placed):
                state.unassign(pg)
            for og, os in old_seats:
                state.assign(og, os)
            return False
    return True


def _backtracking_fill(
    prob: _Problem,
    unseated_guests: list[int],
    state: _State,
    deadline: float,
) -> Optional[_State]:
    """Bounded MRV backtracking fallback for very tight separation/attribute graphs."""
    # Order by most constrained
    remaining = sorted(
        unseated_guests,
        key=lambda g: (
            -(int(prob.g_eld[g]) * 2 + int(prob.g_acc[g]) * 3),
            -(len(prob.diff_peers[g]) + len(prob.not_adj_peers[g])),
            g,
        ),
    )
    steps = [0]
    max_steps = 40000

    def dfs(idx: int) -> bool:
        if idx == len(remaining):
            return True
        steps[0] += 1
        if steps[0] > max_steps or time.monotonic() > deadline:
            return False

        g = remaining[idx]
        f = prob.g_fam[g]
        ft = state.fam_tables[f]
        # Candidate seats: prefer family tables first, preserve acc/warm seats
        cands: list[tuple[float, int]] = []
        for t in range(prob.T):
            if not state.table_free[t]:
                continue
            fam_bonus = 100.0 if t in ft else 0.0
            for s in state.table_free[t]:
                if state.can_place(g, s):
                    sc = fam_bonus
                    if not prob.g_acc[g] and prob.s_acc[s]:
                        sc -= 2.0
                    if not prob.g_eld[g] and not prob.s_cold[s]:
                        sc -= 0.5
                    cands.append((-sc, s))
        cands.sort()
        for _, s in cands:
            state.assign(g, s)
            if dfs(idx + 1):
                return True
            state.unassign(g)
        return False

    work = state.clone()
    if dfs(0):
        return work
    return None


def _construct_from_previous(prob: _Problem, deadline: float) -> Optional[_State]:
    """Build initial feasible state preserving valid previous seat assignments."""
    state = _State(prob)
    prev_guests = [g for g in range(prob.G) if prob.prev_seat[g] != -1]
    prev_guests.sort(
        key=lambda g: (
            -(int(prob.g_eld[g]) + int(prob.g_acc[g])),
            -(len(prob.diff_peers[g]) + len(prob.not_adj_peers[g])),
            -prob.fam_size[prob.g_fam[g]],
            g,
        )
    )
    unseated: list[int] = []
    for g in prev_guests:
        ps = prob.prev_seat[g]
        if state.can_place(g, ps):
            state.assign(g, ps)
        else:
            unseated.append(g)

    new_guests = [g for g in range(prob.G) if prob.prev_seat[g] == -1]
    # Place remaining restricted guests and family members thoughtfully
    rest = unseated + new_guests
    rest.sort(
        key=lambda g: (
            -(int(prob.g_eld[g]) * 2 + int(prob.g_acc[g]) * 3),
            -(len(prob.diff_peers[g]) + len(prob.not_adj_peers[g])),
            -prob.fam_size[prob.g_fam[g]],
            g,
        )
    )

    still_unseated: list[int] = []
    for g in rest:
        f = prob.g_fam[g]
        ft = state.fam_tables[f]
        best_s = None
        best_score = -1e18
        for t in range(prob.T):
            s = _pick_best_seat_at_table(state, g, t)
            if s is None:
                continue
            sc = 0.0
            if t in ft:
                sc += FAMILY_SPLIT * 2.0
            elif ft:
                avg_d = sum(prob.table_dist[t][ot] for ot in ft) / len(ft)
                sc -= NEARBY_TABLE * avg_d
            if not prob.g_acc[g] and prob.s_acc[s]:
                sc -= 1.0
            if not prob.g_eld[g] and not prob.s_cold[s]:
                sc -= 0.2
            if sc > best_score:
                best_score = sc
                best_s = s
        if best_s is not None:
            state.assign(g, best_s)
        else:
            still_unseated.append(g)

    failed: list[int] = []
    for g in still_unseated:
        if not _place_with_repair(state, g):
            failed.append(g)

    if failed:
        # Try backtracking on just the failed guests first, then full problem if needed
        fixed = _backtracking_fill(prob, failed, state, deadline)
        if fixed is not None:
            return fixed
        return _backtracking_fill(prob, list(range(prob.G)), _State(prob), deadline)
    return state


def _construct_fresh(prob: _Problem, mode: str, deadline: float) -> Optional[_State]:
    """Build an initial feasible state using deterministic family-aware bin packing."""
    state = _State(prob)

    # Compute remaining attribute counts per family for lookahead
    fam_order = list(range(prob.F))
    if mode == "family_lookahead":
        fam_order.sort(
            key=lambda f: (
                -sum(1 for g in prob.fam_members[f] if prob.g_eld[g] or prob.g_acc[g] or prob.diff_peers[g]),
                -prob.fam_size[f],
                f,
            )
        )
        ordered_guests: list[int] = []
        for f in fam_order:
            mems = sorted(
                prob.fam_members[f],
                key=lambda g: (
                    -(int(prob.g_eld[g]) * 4 + int(prob.g_acc[g]) * 5),
                    -(len(prob.diff_peers[g]) + len(prob.not_adj_peers[g])),
                    g,
                ),
            )
            ordered_guests.extend(mems)
    elif mode == "size_first":
        fam_order.sort(key=lambda f: (-prob.fam_size[f], f))
        ordered_guests = []
        for f in fam_order:
            mems = sorted(
                prob.fam_members[f],
                key=lambda g: (
                    -(int(prob.g_eld[g]) * 4 + int(prob.g_acc[g]) * 5),
                    -(len(prob.diff_peers[g]) + len(prob.not_adj_peers[g])),
                    g,
                ),
            )
            ordered_guests.extend(mems)
    else:  # constrained_first
        ordered_guests = sorted(
            range(prob.G),
            key=lambda g: (
                -(int(prob.g_eld[g]) * 4 + int(prob.g_acc[g]) * 5),
                -(len(prob.diff_peers[g]) + len(prob.not_adj_peers[g])),
                -prob.fam_size[prob.g_fam[g]],
                prob.g_fam[g],
                g,
            ),
        )

    # Track unplaced members per family for capacity/attribute lookahead
    fam_rem_total = [prob.fam_size[f] for f in range(prob.F)]
    fam_rem_warm = [sum(1 for g in prob.fam_members[f] if prob.g_warm[g]) for f in range(prob.F)]
    fam_rem_eld = [sum(1 for g in prob.fam_members[f] if prob.g_legacy_eld[g]) for f in range(prob.F)]
    fam_rem_acc = [sum(1 for g in prob.fam_members[f] if prob.g_acc[g]) for f in range(prob.F)]
    fam_rem_warm_acc = [
        sum(1 for g in prob.fam_members[f] if prob.g_warm[g] and prob.g_acc[g])
        for f in range(prob.F)
    ]
    fam_rem_eld_acc = [
        sum(1 for g in prob.fam_members[f] if prob.g_legacy_eld[g] and prob.g_acc[g])
        for f in range(prob.F)
    ]

    # Precompute global remaining needs to avoid wasting scarce warm/acc seats early
    rem_acc_total = sum(1 for g in range(prob.G) if prob.g_acc[g])
    rem_warm_total = sum(1 for g in range(prob.G) if prob.g_warm[g])
    rem_eld_total = sum(1 for g in range(prob.G) if prob.g_legacy_eld[g])

    unplaced: list[int] = []
    for g in ordered_guests:
        f = prob.g_fam[g]
        ft = state.fam_tables[f]
        rem_n = fam_rem_total[f]
        rem_w = fam_rem_warm[f]
        rem_e = fam_rem_eld[f]
        rem_a = fam_rem_acc[f]
        rem_wa = fam_rem_warm_acc[f]
        rem_ea = fam_rem_eld_acc[f]

        best_s = None
        best_score = -1e18

        for t in range(prob.T):
            s = _pick_best_seat_at_table(state, g, t)
            if s is None:
                continue

            free_list = state.table_free[t]
            free_n = len(free_list)
            free_warm_strict = sum(1 for fs in free_list if prob.s_is_warm[fs])
            free_non_cold = sum(1 for fs in free_list if not prob.s_cold[fs])
            free_acc = sum(1 for fs in free_list if prob.s_acc[fs])
            free_warm_acc = sum(1 for fs in free_list if prob.s_is_warm[fs] and prob.s_acc[fs])
            free_non_cold_acc = sum(1 for fs in free_list if not prob.s_cold[fs] and prob.s_acc[fs])

            sc = -prob.pref_cost[g][s]
            fits_all = (
                free_n >= rem_n
                and free_warm_strict >= rem_w
                and free_non_cold >= rem_e
                and free_acc >= rem_a
                and free_warm_acc >= rem_wa
                and free_non_cold_acc >= rem_ea
            )
            if t in ft:
                # Strongly keep family on existing table
                sc += 50.0
                if fits_all:
                    sc += 5.0
            else:
                if ft:
                    # Penalize splitting; prefer nearby table
                    avg_d = sum(prob.table_dist[t][ot] for ot in ft) / len(ft)
                    sc -= 20.0 + NEARBY_TABLE * avg_d

                if fits_all:
                    sc += 25.0
                    # Tight bin-packing bonus: prefer partially filled tables that fit exact/tight
                    waste = free_n - rem_n
                    if len(state.table_guests[t]) > 0:
                        sc += 4.0 - 0.25 * waste
                    else:
                        sc -= 0.1 * waste
                    # Save warm/accessible tables if this family has no warm/elderly/acc needs
                    if rem_w == 0 and rem_e == 0 and rem_a == 0 and (rem_acc_total > 0 or rem_warm_total > 0 or rem_eld_total > 0):
                        if free_warm_strict == 0 and free_non_cold == 0:
                            sc += 3.0
                        elif free_warm_strict == 0 and rem_warm_total > 0:
                            sc += 2.0
                        elif free_acc == 0:
                            sc += 1.5
                else:
                    # Prefer tables with maximum free space if family won't fit whole
                    sc += 0.5 * free_n

            if not prob.g_acc[g] and prob.s_acc[s]:
                sc -= 2.0
            if not prob.g_warm[g] and not prob.g_legacy_eld[g] and prob.s_is_warm[s] and rem_warm_total > 0:
                sc -= 0.8

            if sc > best_score:
                best_score = sc
                best_s = s

        if best_s is not None:
            state.assign(g, best_s)
        else:
            unplaced.append(g)

        fam_rem_total[f] -= 1
        if prob.g_warm[g]:
            fam_rem_warm[f] -= 1
            rem_warm_total -= 1
        if prob.g_legacy_eld[g]:
            fam_rem_eld[f] -= 1
            rem_eld_total -= 1
        if prob.g_acc[g]:
            fam_rem_acc[f] -= 1
            rem_acc_total -= 1
        if prob.g_warm[g] and prob.g_acc[g]:
            fam_rem_warm_acc[f] -= 1
        if prob.g_legacy_eld[g] and prob.g_acc[g]:
            fam_rem_eld_acc[f] -= 1

    failed: list[int] = []
    for g in unplaced:
        if not _place_with_repair(state, g):
            failed.append(g)

    if failed:
        fixed = _backtracking_fill(prob, failed, state, deadline)
        if fixed is not None:
            return fixed
        return None
    return state


def _can_pack_group_at_table(
    state: _State,
    group: list[int],
    t_dst: int,
) -> Optional[list[tuple[int, int]]]:
    """Try assigning a whole group of guests (currently unassigned or at another table) to t_dst."""
    p = state.prob
    # Check different_table constraints against existing occupants of t_dst and within group
    tg = state.table_guests[t_dst]
    group_set = set(group)
    for g in group:
        for peer in p.diff_peers[g]:
            if peer in group_set or peer in tg:
                return None

    free = sorted(state.table_free[t_dst])
    if len(free) < len(group):
        return None

    # Order group most restricted first for greedy matching into free seats
    ordered = sorted(
        group,
        key=lambda g: (
            -(int(p.g_eld[g]) * 2 + int(p.g_acc[g]) * 3),
            -len(p.not_adj_peers[g]),
            g,
        ),
    )
    used: set[int] = set()
    mapping: list[tuple[int, int]] = []
    ga = state.guest_at
    group_seat_of: dict[int, int] = {}

    for g in ordered:
        chosen = None
        for s in free:
            if s in used or not state.is_eligible(g, s):
                continue
            # Check not_adjacent against current t_dst occupants and already-placed group members
            ok = True
            na = p.not_adj_peers[g]
            if na:
                for adj_s in p.adj_seats[s]:
                    occ = ga[adj_s]
                    if occ != -1 and occ not in group_set and occ in na:
                        ok = False
                        break
                    for pg, ps in mapping:
                        if ps == adj_s and pg in na:
                            ok = False
                            break
                    if not ok:
                        break
            if ok:
                chosen = s
                # Prefer not wasting accessible/warm seats if not needed
                if (p.g_acc[g] or not p.s_acc[s]) and (p.g_eld[g] or p.s_cold[s]):
                    break
        if chosen is None:
            return None
        used.add(chosen)
        mapping.append((g, chosen))
        group_seat_of[g] = chosen

    return mapping


def _greedy_polish(state: _State, deadline: float) -> bool:
    """Run fast deterministic local search passes; return True if any improvement was made."""
    p = state.prob
    improved_any = False

    for _ in range(12):
        if time.monotonic() > deadline:
            break
        improved = False

        # Pass 1: Relocate guests from split families, unkept seats, or for preference improvement
        for g in range(p.G):
            f = p.g_fam[g]
            ft = state.fam_tables[f]
            is_split = len(ft) >= 2
            not_kept = p.prev_seat[g] != -1 and state.seat_of[g] != p.prev_seat[g]
            if not is_split and not not_kept and not p.has_pref_variation:
                continue

            cur_s = state.seat_of[g]
            best_s = -1
            best_delta = -1e-6

            # Candidate tables: own family tables + prev_table + tables with free seats
            cand_tables = set(ft.keys())
            if p.prev_table[g] != -1:
                cand_tables.add(p.prev_table[g])
            if is_split or p.has_pref_variation:
                for t in range(p.T):
                    if state.table_free[t]:
                        cand_tables.add(t)

            for t in cand_tables:
                if not state.table_free[t]:
                    continue
                for s_new in state.table_free[t]:
                    if s_new == cur_s or not state.can_place(g, s_new):
                        continue
                    d = state.delta_move(g, s_new)
                    if d < best_delta:
                        best_delta = d
                        best_s = s_new

            if best_s != -1:
                state.unassign(g)
                state.assign(g, best_s)
                improved = True

        # Pass 2: Family-chunk consolidation & relocation (move all members of family f at t_src to t_dst)
        for f in range(p.F):
            ft = state.fam_tables[f]
            if not ft:
                continue
            src_tables = list(ft.keys())
            for t_src in src_tables:
                group = [g for g in state.table_guests[t_src] if p.g_fam[g] == f]
                if not group:
                    continue
                if not p.has_pref_variation and len(ft) == 1 and len(state.table_guests[t_src]) == len(group):
                    continue
                for t_dst in range(p.T):
                    if t_dst == t_src or len(state.table_free[t_dst]) < len(group):
                        continue
                    if not p.has_pref_variation and t_dst not in ft and not state.table_guests[t_dst]:
                        continue
                    mapping = _can_pack_group_at_table(state, group, t_dst)
                    if mapping is None:
                        continue
                    old_cost = (
                        state.family_cost(f)
                        + sum(state.guest_keep_cost(g) + state.guest_pref_cost(g) for g in group)
                    )
                    old_pos = [(g, state.unassign(g)) for g in group]
                    for g, s_new in mapping:
                        state.assign(g, s_new)
                    new_cost = (
                        state.family_cost(f)
                        + sum(state.guest_keep_cost(g) + state.guest_pref_cost(g) for g in group)
                    )
                    if new_cost < old_cost - 1e-6:
                        improved = True
                        break
                    # Revert
                    for g in group:
                        state.unassign(g)
                    for g, s_old in old_pos:
                        state.assign(g, s_old)

        # Pass 3: Targeted cross-table swaps for split families, unkept seats, or preference gains
        for g1 in range(p.G):
            if time.monotonic() > deadline:
                break
            f1 = p.g_fam[g1]
            ft1 = state.fam_tables[f1]
            is_split_or_unkept = len(ft1) >= 2 or (
                p.prev_seat[g1] != -1 and state.seat_of[g1] != p.prev_seat[g1]
            )
            if not is_split_or_unkept and not (p.has_pref_variation and p.G <= 150):
                continue
            t1 = p.s_table[state.seat_of[g1]]

            if p.has_pref_variation and p.G <= 150:
                target_tables = list(range(p.T))
            else:
                target_tables = [t for t in ft1 if t != t1]
                if p.prev_table[g1] != -1 and p.prev_table[g1] not in target_tables:
                    target_tables.append(p.prev_table[g1])

            best_g2 = -1
            best_delta = -1e-6
            for t2 in target_tables:
                for g2 in state.table_guests[t2]:
                    if g1 == g2:
                        continue
                    if (
                        not p.has_pref_variation
                        and p.g_fam[g2] == f1
                        and p.prev_seat[g2] != state.seat_of[g1]
                    ):
                        continue
                    if not state.can_swap(g1, g2):
                        continue
                    d = state.delta_swap(g1, g2)
                    if d < best_delta:
                        best_delta = d
                        best_g2 = g2

            if best_g2 != -1:
                state.swap(g1, best_g2)
                improved = True

        # Pass 4: Whole-table swaps to minimize nearby_table distance and optimize priority/age placement
        split_tables = {
            t for f in range(p.F) if len(state.fam_tables[f]) >= 2 for t in state.fam_tables[f]
        }
        cand_swap_tables = (
            list(range(p.T))
            if (p.has_pref_variation and p.T <= 60)
            else sorted(split_tables)
        )
        if cand_swap_tables and not p.has_previous:
            for t1 in cand_swap_tables:
                if time.monotonic() > deadline:
                    break
                g_t1 = list(state.table_guests[t1])
                for t2 in range(p.T):
                    if t2 <= t1 and p.has_pref_variation:
                        continue
                    if t2 == t1:
                        continue
                    g_t2 = list(state.table_guests[t2])
                    if not g_t1 and not g_t2:
                        continue
                    if len(g_t1) > len(p.table_seats[t2]) or len(g_t2) > len(p.table_seats[t1]):
                        continue
                    affected_fams = {p.g_fam[g] for g in g_t1} | {p.g_fam[g] for g in g_t2}
                    old_obj = sum(state.family_cost(f) for f in affected_fams) + sum(
                        state.guest_pref_cost(g) for g in g_t1
                    ) + sum(state.guest_pref_cost(g) for g in g_t2)

                    old_1 = [(g, state.unassign(g)) for g in g_t1]
                    old_2 = [(g, state.unassign(g)) for g in g_t2]
                    m1 = _can_pack_group_at_table(state, g_t1, t2) if g_t1 else []
                    m2 = _can_pack_group_at_table(state, g_t2, t1) if (m1 is not None and g_t2) else ([] if not g_t2 else None)
                    if m1 is not None and m2 is not None:
                        for g, s in m1:
                            state.assign(g, s)
                        for g, s in m2:
                            state.assign(g, s)
                        new_obj = sum(state.family_cost(f) for f in affected_fams) + sum(
                            state.guest_pref_cost(g) for g in g_t1
                        ) + sum(state.guest_pref_cost(g) for g in g_t2)
                        if new_obj < old_obj - 1e-4:
                            improved = True
                            break
                        for g, _ in m1:
                            state.unassign(g)
                        for g, _ in m2:
                            state.unassign(g)
                    for g, s in old_1:
                        state.assign(g, s)
                    for g, s in old_2:
                        state.assign(g, s)

        if improved:
            improved_any = True
        else:
            break

    return improved_any


def _intra_table_polish(state: _State) -> None:
    """Polish intra-table seating to optimize family adjacency and guest seat preferences."""
    p = state.prob
    for t in range(p.T):
        guests_t = list(state.table_guests[t])
        if len(guests_t) <= 1:
            continue
        for i in range(len(guests_t)):
            g1 = guests_t[i]
            for j in range(i + 1, len(guests_t)):
                g2 = guests_t[j]
                if (
                    not p.has_pref_variation
                    and p.g_fam[g1] == p.g_fam[g2]
                    and p.prev_seat[g1] == -1
                    and p.prev_seat[g2] == -1
                ):
                    continue
                if state.can_swap(g1, g2):
                    if state.delta_swap(g1, g2) < -1e-6:
                        state.swap(g1, g2)


def _simulated_annealing(
    init_state: _State,
    deadline: float,
    seed: int = 42,
) -> _State:
    """Refine a feasible state with targeted + randomized moves under a time budget."""
    state = init_state.clone()
    _greedy_polish(state, deadline)
    best_state = state.clone()
    best_cost = state.total_cost()
    if state.is_lower_bound_optimal() or time.monotonic() >= deadline:
        _intra_table_polish(best_state)
        return best_state

    p = state.prob
    rng = random.Random(seed)
    cur_cost = best_cost
    temp = 4.0
    cooling = 0.9992
    min_temp = 0.05

    all_free = [s for s in range(p.S) if state.guest_at[s] == -1]
    iters = 0
    max_iters = 15000 if p.G >= 150 else 8000

    while iters < max_iters and time.monotonic() < deadline:
        iters += 1
        # Bias toward split-family guests when available
        split_guests = [
            g for g in range(p.G) if len(state.fam_tables[p.g_fam[g]]) >= 2
        ]
        if split_guests and rng.random() < 0.75:
            g1 = rng.choice(split_guests)
        else:
            g1 = rng.randrange(p.G)

        if all_free and rng.random() < 0.35:
            # Relocate move to a random free seat (preferring family or nearby table)
            f1 = p.g_fam[g1]
            ft1 = list(state.fam_tables[f1].keys())
            s_new = -1
            if ft1 and rng.random() < 0.6:
                t_pick = rng.choice(ft1)
                if state.table_free[t_pick]:
                    s_new = rng.choice(tuple(state.table_free[t_pick]))
            if s_new == -1:
                s_new = rng.choice(all_free)
            if state.can_place(g1, s_new):
                delta = state.delta_move(g1, s_new)
                if delta <= 0.0 or (temp > min_temp and rng.random() < math.exp(-delta / temp)):
                    s_old = state.unassign(g1)
                    state.assign(g1, s_new)
                    all_free.remove(s_new)
                    all_free.append(s_old)
                    cur_cost += delta
                    if cur_cost < best_cost - 1e-6:
                        best_cost = cur_cost
                        best_state = state.clone()
                        if best_state.is_lower_bound_optimal():
                            break
        else:
            # Swap move (preferring swaps with another family table)
            f1 = p.g_fam[g1]
            ft1 = state.fam_tables[f1]
            g2 = -1
            if len(ft1) >= 2 and rng.random() < 0.65:
                t1 = p.s_table[state.seat_of[g1]]
                other_ts = [t for t in ft1 if t != t1]
                t2 = rng.choice(other_ts)
                if state.table_guests[t2]:
                    g2 = rng.choice(tuple(state.table_guests[t2]))
            if g2 == -1:
                g2 = rng.randrange(p.G)
            if g1 != g2 and state.can_swap(g1, g2):
                delta = state.delta_swap(g1, g2)
                if delta <= 0.0 or (temp > min_temp and rng.random() < math.exp(-delta / temp)):
                    state.swap(g1, g2)
                    cur_cost += delta
                    if cur_cost < best_cost - 1e-6:
                        best_cost = cur_cost
                        best_state = state.clone()
                        if best_state.is_lower_bound_optimal():
                            break

        temp = max(min_temp, temp * cooling)

    _greedy_polish(best_state, deadline)
    _intra_table_polish(best_state)
    return best_state


class PurePythonOptimizer(OptimizerBackend):
    """Pure-Python constraint-aware constructive + local-search seating optimizer."""

    name = "python"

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

        prob = _Problem(
            guests, seats, usable, constraints, previous, tables, separated_groups, locked_unit_groups
        )
        start = time.monotonic()
        budget = max(0.5, float(time_limit))
        # Cap local search budget for fast responsiveness while honoring time_limit
        search_deadline = start + min(budget * 0.85, 4.0 if prob.G <= 100 else min(budget * 0.85, 8.0))
        hard_deadline = start + budget

        candidates: list[_State] = []
        if prob.has_previous:
            st = _construct_from_previous(prob, hard_deadline)
            if st is not None:
                candidates.append(st)
        else:
            for mode in ("family_lookahead", "size_first", "constrained_first"):
                if time.monotonic() > hard_deadline:
                    break
                st = _construct_fresh(prob, mode, hard_deadline)
                if st is not None:
                    candidates.append(st)
                    # If already optimal, skip remaining constructors
                    _greedy_polish(st, search_deadline)
                    if st.is_lower_bound_optimal():
                        break
            if not candidates and time.monotonic() < hard_deadline:
                st = _backtracking_fill(prob, list(range(prob.G)), _State(prob), hard_deadline)
                if st is not None:
                    candidates.append(st)

        if not candidates:
            msg = "Hard constraints (separation, accessibility, and warm-seat requirements) cannot all be satisfied simultaneously."
            return {
                "status": "INFEASIBLE",
                "errors": [msg],
                "reasons": [msg],
                "suggestions": ["Add more WARM or accessible seats, increase tables/rows, or review separation rules."],
                "conflicts": [{"type": "SOLVER_INFEASIBLE", "message": msg}],
                "assignments": [],
            }

        best_init = min(candidates, key=lambda c: c.total_cost())
        final_state = _simulated_annealing(best_init, search_deadline)

        assignments = [
            {
                "guest_id": prob.guest_ids[g],
                "seat_id": prob.seat_ids[final_state.seat_of[g]],
                "table_id": prob.table_ids[prob.s_table[final_state.seat_of[g]]],
            }
            for g in range(prob.G)
        ]

        eval_info = evaluate_solution(guests, usable, assignments, previous, tables)
        status = "OPTIMAL" if final_state.is_lower_bound_optimal() else "FEASIBLE"
        return {
            "status": status,
            "assignments": assignments,
            "warnings": eval_info["warnings"],
            "scores": eval_info["scores"],
            "reasons": [],
            "suggestions": [],
            "conflicts": [],
            "solver": self.name,
        }
