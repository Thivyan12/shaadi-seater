"""Verification suite for Scenarios B–F via /internal/optimize and solver internals."""

from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def _make_tables_and_seats(
    unit_specs: list[dict],
) -> tuple[list[dict], list[dict]]:
    """Build Express-contract tables and seats from concise unit specs.

    Each unit spec: {
        "unit_id": "1",
        "unit_number": 1,
        "front_rank": 0,
        "seats": [("WARM", True), ("COLD", False), ...]
    }
    """
    tables = []
    seats = []
    sid_counter = 1
    for u in unit_specs:
        uid = str(u["unit_id"])
        unum = int(u["unit_number"])
        frank = int(u.get("front_rank", unum - 1))
        seat_defs = u["seats"]
        tables.append(
            {
                "table_id": uid,
                "unit_id": uid,
                "table_name": f"TABLE {unum}",
                "unit_number": unum,
                "unit_type": u.get("unit_type", "TABLE"),
                "capacity": len(seat_defs),
                "front_rank": frank,
                "row": 0,
                "section_number": 1,
                "position": {"x": unum * 100, "y": 100},
            }
        )
        for idx, (seat_type, is_acc) in enumerate(seat_defs, start=1):
            seats.append(
                {
                    "seat_id": str(sid_counter),
                    "unit_id": uid,
                    "table_id": uid,
                    "unit_number": unum,
                    "seat_number": idx,
                    "seat_type": seat_type,
                    "is_accessible": is_acc,
                    "accessible": is_acc,
                    "front_rank": frank,
                    "cold_zone": seat_type == "COLD",
                    "blocked": False,
                }
            )
            sid_counter += 1
    return tables, seats


def test_B_same_group_cohesion_and_cross_group_separation():
    """Test B: Members of 101 stay together, members of 102 stay together, 101 and 102 never share a unit."""
    tables, seats = _make_tables_and_seats(
        [
            {"unit_id": "10", "unit_number": 1, "front_rank": 0, "seats": [("WARM", False)] * 4},
            {"unit_id": "20", "unit_number": 2, "front_rank": 1, "seats": [("WARM", False)] * 4},
        ]
    )
    guests = [
        {"guest_id": "1", "name": "Arun", "group_id": "101", "family_id": "101", "age": 40, "priority": "MEDIUM", "accessibility_required": False, "warm_seat_requirement": False},
        {"guest_id": "2", "name": "Priya", "group_id": "101", "family_id": "101", "age": 38, "priority": "MEDIUM", "accessibility_required": False, "warm_seat_requirement": False},
        {"guest_id": "3", "name": "Rohan", "group_id": "101", "family_id": "101", "age": 12, "priority": "MEDIUM", "accessibility_required": False, "warm_seat_requirement": False},
        {"guest_id": "4", "name": "Kumar", "group_id": "102", "family_id": "102", "age": 44, "priority": "MEDIUM", "accessibility_required": False, "warm_seat_requirement": False},
        {"guest_id": "5", "name": "Meena", "group_id": "102", "family_id": "102", "age": 41, "priority": "MEDIUM", "accessibility_required": False, "warm_seat_requirement": False},
        {"guest_id": "6", "name": "Diya", "group_id": "102", "family_id": "102", "age": 15, "priority": "MEDIUM", "accessibility_required": False, "warm_seat_requirement": False},
    ]
    res = client.post(
        "/internal/optimize",
        json={
            "arrangement_type": "TABLE",
            "guests": guests,
            "seats": seats,
            "tables": tables,
            "separated_groups": [
                {"rule_id": 1, "g1_id": "101", "g2_id": "102", "separation_scope": "TABLE", "rule_strength": "HARD"}
            ],
            "time_limit": 10,
        },
    ).json()

    assert res["status"] in ("OPTIMAL", "FEASIBLE")
    unit_of = {a["guest_id"]: a["table_id"] for a in res["assignments"]}
    g101_units = {unit_of["1"], unit_of["2"], unit_of["3"]}
    g102_units = {unit_of["4"], unit_of["5"], unit_of["6"]}
    # Same-group cohesion preserved
    assert len(g101_units) == 1
    assert len(g102_units) == 1
    # Cross-group separation enforced
    assert g101_units.isdisjoint(g102_units)


def test_B_locked_unit_group_separation():
    """Locked guest from group 101 at unit 10 prevents unlocked group 102 from being placed at unit 10."""
    tables, seats = _make_tables_and_seats(
        [
            {"unit_id": "10", "unit_number": 1, "front_rank": 0, "seats": [("WARM", False)] * 3},
            {"unit_id": "20", "unit_number": 2, "front_rank": 1, "seats": [("WARM", False)] * 3},
        ]
    )
    guests = [
        {"guest_id": "4", "name": "Kumar", "group_id": "102", "family_id": "102", "age": 44, "priority": "HIGH", "accessibility_required": False, "warm_seat_requirement": False},
        {"guest_id": "5", "name": "Meena", "group_id": "102", "family_id": "102", "age": 41, "priority": "HIGH", "accessibility_required": False, "warm_seat_requirement": False},
    ]
    res = client.post(
        "/internal/optimize",
        json={
            "arrangement_type": "TABLE",
            "guests": guests,
            "seats": seats,
            "tables": tables,
            "separated_groups": [
                {"rule_id": 1, "g1_id": "101", "g2_id": "102", "separation_scope": "TABLE", "rule_strength": "HARD"}
            ],
            "locked_unit_groups": {"10": ["101"]},
            "time_limit": 10,
        },
    ).json()

    assert res["status"] in ("OPTIMAL", "FEASIBLE")
    assert all(a["table_id"] == "20" for a in res["assignments"])


def test_C_warm_seat_requirement_strict_and_conflict():
    """Test C: warm_seat_requirement=true gets WARM only (never COLD/UNKNOWN); shortage produces conflict."""
    tables, seats = _make_tables_and_seats(
        [
            {"unit_id": "1", "unit_number": 1, "front_rank": 0, "seats": [("WARM", False), ("WARM", False), ("COLD", False), ("UNKNOWN", False)]},
        ]
    )
    guests_ok = [
        {"guest_id": "1", "name": "WarmA", "group_id": "G1", "family_id": "G1", "age": 40, "priority": "MEDIUM", "accessibility_required": False, "warm_seat_requirement": True},
        {"guest_id": "2", "name": "WarmB", "group_id": "G2", "family_id": "G2", "age": 30, "priority": "MEDIUM", "accessibility_required": False, "warm_seat_requirement": True},
        {"guest_id": "3", "name": "FlexNoAge", "group_id": "G3", "family_id": "G3", "age": None, "priority": "MEDIUM", "accessibility_required": False, "warm_seat_requirement": False},
        {"guest_id": "4", "name": "FlexElder", "group_id": "G4", "family_id": "G4", "age": 75, "priority": "MEDIUM", "accessibility_required": False, "warm_seat_requirement": False},
    ]
    res_ok = client.post(
        "/internal/optimize",
        json={"guests": guests_ok, "seats": seats, "tables": tables, "time_limit": 10},
    ).json()
    assert res_ok["status"] in ("OPTIMAL", "FEASIBLE")
    seat_type_by_id = {s["seat_id"]: s["seat_type"] for s in seats}
    assigned = {a["guest_id"]: seat_type_by_id[a["seat_id"]] for a in res_ok["assignments"]}
    assert assigned["1"] == "WARM"
    assert assigned["2"] == "WARM"
    assert assigned["3"] in ("COLD", "UNKNOWN")
    assert assigned["4"] in ("COLD", "UNKNOWN")

    # Insufficient WARM seats (3 require WARM, only 2 WARM + 1 COLD + 1 UNKNOWN) -> MUST be INFEASIBLE
    guests_short = [
        {"guest_id": "1", "name": "Dadi", "group_id": "G1", "family_id": "G1", "age": 78, "priority": "MEDIUM", "accessibility_required": False, "warm_seat_requirement": True},
        {"guest_id": "2", "name": "Uncle", "group_id": "G2", "family_id": "G2", "age": 62, "priority": "MEDIUM", "accessibility_required": False, "warm_seat_requirement": True},
        {"guest_id": "3", "name": "YoungWarm", "group_id": "G3", "family_id": "G3", "age": 25, "priority": "MEDIUM", "accessibility_required": False, "warm_seat_requirement": True},
    ]
    res_bad = client.post(
        "/internal/optimize",
        json={"guests": guests_short, "seats": seats, "tables": tables, "time_limit": 10},
    ).json()
    assert res_bad["status"] == "INFEASIBLE"
    assert any("WARM" in msg for msg in res_bad["reasons"])
    assert any("YoungWarm" in msg for msg in res_bad["reasons"])
    assert res_bad["conflicts"][0]["type"] == "WARM_SEAT_SHORTAGE"


def test_D_age_preference_for_preferred_warm_seating():
    """Test D: Older eligible guests receive preferred warm seating before younger guests."""
    # Subtest 1: All guests require WARM seats; front table has preferred WARM seats (front_rank=0) vs back table (front_rank=2)
    tables, seats = _make_tables_and_seats(
        [
            {"unit_id": "1", "unit_number": 1, "front_rank": 0, "seats": [("WARM", False), ("WARM", False)]},
            {"unit_id": "2", "unit_number": 2, "front_rank": 2, "seats": [("WARM", False), ("WARM", False)]},
        ]
    )
    guests = [
        {"guest_id": "1", "name": "Young1", "group_id": "G1", "family_id": "G1", "age": 24, "priority": "MEDIUM", "accessibility_required": False, "warm_seat_requirement": True},
        {"guest_id": "2", "name": "Young2", "group_id": "G2", "family_id": "G2", "age": 31, "priority": "MEDIUM", "accessibility_required": False, "warm_seat_requirement": True},
        {"guest_id": "3", "name": "Elder1", "group_id": "G3", "family_id": "G3", "age": 82, "priority": "MEDIUM", "accessibility_required": False, "warm_seat_requirement": True},
        {"guest_id": "4", "name": "Elder2", "group_id": "G4", "family_id": "G4", "age": 74, "priority": "MEDIUM", "accessibility_required": False, "warm_seat_requirement": True},
    ]
    res = client.post(
        "/internal/optimize",
        json={"guests": guests, "seats": seats, "tables": tables, "time_limit": 10},
    ).json()
    assert res["status"] in ("OPTIMAL", "FEASIBLE")
    unit_of = {a["guest_id"]: a["table_id"] for a in res["assignments"]}
    assert unit_of["3"] == "1"
    assert unit_of["4"] == "1"
    assert unit_of["1"] == "2"
    assert unit_of["2"] == "2"

    # Subtest 2: Flexible guests (warm_seat_requirement=false) competing for limited WARM seats vs COLD seats
    tables2, seats2 = _make_tables_and_seats(
        [
            {"unit_id": "1", "unit_number": 1, "front_rank": 0, "seats": [("WARM", False), ("WARM", False), ("COLD", False), ("COLD", False)]},
        ]
    )
    guests2 = [
        {"guest_id": "1", "name": "YoungA", "group_id": "G1", "family_id": "G1", "age": 22, "priority": "MEDIUM", "accessibility_required": False, "warm_seat_requirement": False},
        {"guest_id": "2", "name": "ElderA", "group_id": "G2", "family_id": "G2", "age": 79, "priority": "MEDIUM", "accessibility_required": False, "warm_seat_requirement": False},
        {"guest_id": "3", "name": "NoAge", "group_id": "G3", "family_id": "G3", "age": None, "priority": "MEDIUM", "accessibility_required": False, "warm_seat_requirement": False},
        {"guest_id": "4", "name": "ElderB", "group_id": "G4", "family_id": "G4", "age": 70, "priority": "MEDIUM", "accessibility_required": False, "warm_seat_requirement": False},
    ]
    res2 = client.post(
        "/internal/optimize",
        json={"guests": guests2, "seats": seats2, "tables": tables2, "time_limit": 10},
    ).json()
    assert res2["status"] in ("OPTIMAL", "FEASIBLE")
    st_by_id = {s["seat_id"]: s["seat_type"] for s in seats2}
    assigned2 = {a["guest_id"]: st_by_id[a["seat_id"]] for a in res2["assignments"]}
    assert assigned2["2"] == "WARM"
    assert assigned2["4"] == "WARM"
    assert assigned2["1"] == "COLD"
    assert assigned2["3"] == "COLD"


def test_E_priority_preference_respects_hard_constraints():
    """Test E: HIGH priority guests get front seating without overriding hard accessibility/warm constraints."""
    tables, seats = _make_tables_and_seats(
        [
            {"unit_id": "1", "unit_number": 1, "front_rank": 0, "seats": [("WARM", False), ("WARM", False)]},
            {"unit_id": "2", "unit_number": 2, "front_rank": 1, "seats": [("WARM", False), ("WARM", False)]},
            {"unit_id": "3", "unit_number": 3, "front_rank": 2, "seats": [("WARM", True), ("WARM", False)]},
        ]
    )
    guests = [
        {"guest_id": "1", "name": "Med1", "group_id": "M1", "family_id": "M1", "age": 35, "priority": "MEDIUM", "accessibility_required": False, "warm_seat_requirement": False},
        {"guest_id": "2", "name": "Med2", "group_id": "M1", "family_id": "M1", "age": 36, "priority": "MEDIUM", "accessibility_required": False, "warm_seat_requirement": False},
        {"guest_id": "3", "name": "High1", "group_id": "H1", "family_id": "H1", "age": 35, "priority": "HIGH", "accessibility_required": False, "warm_seat_requirement": False},
        {"guest_id": "4", "name": "High2", "group_id": "H1", "family_id": "H1", "age": 36, "priority": "HIGH", "accessibility_required": False, "warm_seat_requirement": False},
        # HIGH priority guest who requires an accessible seat (only exists at back table unit 3!)
        {"guest_id": "5", "name": "HighAcc", "group_id": "H2", "family_id": "H2", "age": 50, "priority": "HIGH", "accessibility_required": True, "warm_seat_requirement": False},
    ]
    res = client.post(
        "/internal/optimize",
        json={"guests": guests, "seats": seats, "tables": tables, "time_limit": 10},
    ).json()
    assert res["status"] in ("OPTIMAL", "FEASIBLE")
    unit_of = {a["guest_id"]: a["table_id"] for a in res["assignments"]}
    seat_by_id = {s["seat_id"]: s for s in seats}
    seat_of = {a["guest_id"]: seat_by_id[a["seat_id"]] for a in res["assignments"]}

    # HIGH group H1 gets frontmost Table 1 (front_rank=0)
    assert unit_of["3"] == "1"
    assert unit_of["4"] == "1"
    # HIGH accessible guest MUST obey hard accessibility constraint on Table 3
    assert seat_of["5"]["is_accessible"] is True
    assert unit_of["5"] == "3"
    # MEDIUM group M1 takes Table 2
    assert unit_of["1"] == "2"
    assert unit_of["2"] == "2"


def test_F_combined_constraints_and_infeasible_conflict():
    """Test F: Separation, accessibility, warm-seat, age, and priority optimized together."""
    tables, seats = _make_tables_and_seats(
        [
            {"unit_id": "1", "unit_number": 1, "front_rank": 0, "seats": [("WARM", True), ("WARM", False), ("WARM", False)]},
            {"unit_id": "2", "unit_number": 2, "front_rank": 1, "seats": [("WARM", True), ("WARM", False), ("COLD", False)]},
            {"unit_id": "3", "unit_number": 3, "front_rank": 2, "seats": [("COLD", False), ("COLD", False), ("UNKNOWN", False)]},
        ]
    )
    guests = [
        # Group 101 (HIGH priority, separated from 102): needs accessible + warm
        {"guest_id": "1", "name": "VIP_Elder_101", "group_id": "101", "family_id": "101", "age": 76, "priority": "HIGH", "accessibility_required": True, "warm_seat_requirement": True},
        {"guest_id": "2", "name": "VIP_Adult_101", "group_id": "101", "family_id": "101", "age": 42, "priority": "HIGH", "accessibility_required": False, "warm_seat_requirement": True},
        # Group 102 (MEDIUM priority, separated from 101): 1 accessible + warm, 1 flexible
        {"guest_id": "3", "name": "Acc_Warm_102", "group_id": "102", "family_id": "102", "age": 68, "priority": "MEDIUM", "accessibility_required": True, "warm_seat_requirement": True},
        {"guest_id": "4", "name": "Adult_102", "group_id": "102", "family_id": "102", "age": 35, "priority": "MEDIUM", "accessibility_required": False, "warm_seat_requirement": False},
        # Group 103 (MEDIUM, flexible, one with age=None)
        {"guest_id": "5", "name": "Flex_103A", "group_id": "103", "family_id": "103", "age": 28, "priority": "MEDIUM", "accessibility_required": False, "warm_seat_requirement": False},
        {"guest_id": "6", "name": "Flex_103B", "group_id": "103", "family_id": "103", "age": None, "priority": "MEDIUM", "accessibility_required": False, "warm_seat_requirement": False},
    ]
    res = client.post(
        "/internal/optimize",
        json={
            "arrangement_type": "TABLE",
            "guests": guests,
            "seats": seats,
            "tables": tables,
            "separated_groups": [
                {"rule_id": 1, "g1_id": "101", "g2_id": "102", "separation_scope": "TABLE", "rule_strength": "HARD"}
            ],
            "time_limit": 10,
        },
    ).json()

    assert res["status"] in ("OPTIMAL", "FEASIBLE")
    seat_by_id = {s["seat_id"]: s for s in seats}
    g_by_id = {g["guest_id"]: g for g in guests}
    unit_of = {a["guest_id"]: a["table_id"] for a in res["assignments"]}

    # Verify all hard constraints
    for a in res["assignments"]:
        g = g_by_id[a["guest_id"]]
        s = seat_by_id[a["seat_id"]]
        if g["accessibility_required"]:
            assert s["is_accessible"] is True
        if g["warm_seat_requirement"]:
            assert s["seat_type"] == "WARM"

    # Same-group cohesion & cross-group separation
    assert unit_of["1"] == unit_of["2"]
    assert unit_of["3"] == unit_of["4"]
    assert unit_of["1"] != unit_of["3"]
    # HIGH priority group 101 gets frontmost Table 1
    assert unit_of["1"] == "1"
    assert unit_of["2"] == "1"
    # Group 102 gets Table 2 (has the other WARM + accessible seat)
    assert unit_of["3"] == "2"
    assert unit_of["4"] == "2"
    # Scores reflect warm requirements met & higher front score for HIGH priority
    assert res["scores"]["warm_requirements_met"] == 3
    assert res["scores"]["warm_requirements_total"] == 3
    assert res["scores"]["high_priority_front_score"] > res["scores"]["medium_priority_front_score"]


def test_edge_cases_oversized_split_separation_and_case_insensitive():
    """Oversized family (6) separated from group (4) on 3x4 tables splits cleanly without mixing."""
    tables, seats = _make_tables_and_seats(
        [
            {"unit_id": "1", "unit_number": 1, "front_rank": 0, "seats": [("WARM", False)] * 4},
            {"unit_id": "2", "unit_number": 2, "front_rank": 1, "seats": [("WARM", False)] * 4},
            {"unit_id": "3", "unit_number": 3, "front_rank": 2, "seats": [("WARM", False)] * 4},
        ]
    )
    guests = (
        [{"guest_id": str(i), "name": f"A{i}", "group_id": "sharma", "family_id": "sharma", "age": 30 + i, "priority": "MEDIUM", "accessibility_required": False, "warm_seat_requirement": False} for i in range(1, 7)]
        + [{"guest_id": str(i), "name": f"B{i}", "group_id": "verma", "family_id": "verma", "age": 30 + i, "priority": "MEDIUM", "accessibility_required": False, "warm_seat_requirement": False} for i in range(7, 11)]
        + [{"guest_id": str(i), "name": f"C{i}", "group_id": "103", "family_id": "103", "age": 30, "priority": "MEDIUM", "accessibility_required": False, "warm_seat_requirement": False} for i in range(11, 13)]
    )
    # Deliberately use different casing ("Sharma" vs "sharma") in separated_groups
    res = client.post(
        "/internal/optimize",
        json={
            "arrangement_type": "TABLE",
            "guests": guests,
            "seats": seats,
            "tables": tables,
            "separated_groups": [
                {"rule_id": 1, "g1_id": "Sharma", "g2_id": "Verma", "separation_scope": "TABLE", "rule_strength": "HARD"}
            ],
            "time_limit": 10,
        },
    ).json()
    assert res["status"] in ("OPTIMAL", "FEASIBLE")
    unit_of = {a["guest_id"]: a["table_id"] for a in res["assignments"]}
    u_sharma = {unit_of[str(i)] for i in range(1, 7)}
    u_verma = {unit_of[str(i)] for i in range(7, 11)}
    assert len(u_sharma) == 2
    assert len(u_verma) == 1
    assert u_sharma.isdisjoint(u_verma)


def test_edge_case_hidden_separation_plus_warm_infeasibility():
    """2 separated warm-requiring guests with 2 WARM seats only on Table 1 (Table 2 all COLD) -> INFEASIBLE."""
    tables, seats = _make_tables_and_seats(
        [
            {"unit_id": "1", "unit_number": 1, "front_rank": 0, "seats": [("WARM", False), ("WARM", False)]},
            {"unit_id": "2", "unit_number": 2, "front_rank": 1, "seats": [("COLD", False), ("COLD", False)]},
        ]
    )
    guests = [
        {"guest_id": "1", "name": "A", "group_id": "101", "family_id": "101", "age": 70, "priority": "HIGH", "accessibility_required": False, "warm_seat_requirement": True},
        {"guest_id": "2", "name": "B", "group_id": "102", "family_id": "102", "age": 68, "priority": "HIGH", "accessibility_required": False, "warm_seat_requirement": True},
    ]
    res = client.post(
        "/internal/optimize",
        json={
            "arrangement_type": "TABLE",
            "guests": guests,
            "seats": seats,
            "tables": tables,
            "separated_groups": [
                {"rule_id": 1, "g1_id": "101", "g2_id": "102", "separation_scope": "TABLE", "rule_strength": "HARD"}
            ],
            "time_limit": 10,
        },
    ).json()
    assert res["status"] == "INFEASIBLE"
    assert res["reasons"]


def test_edge_case_same_family_older_guests_take_warm_seats():
    """Within a single family on a mixed table (2 WARM + 2 COLD), older members receive the WARM seats."""
    tables, seats = _make_tables_and_seats(
        [
            {"unit_id": "1", "unit_number": 1, "front_rank": 0, "seats": [("COLD", False), ("COLD", False), ("WARM", False), ("WARM", False)]},
        ]
    )
    guests = [
        {"guest_id": "1", "name": "Young1", "group_id": "F1", "family_id": "F1", "age": 22, "priority": "MEDIUM", "accessibility_required": False, "warm_seat_requirement": False},
        {"guest_id": "2", "name": "Young2", "group_id": "F1", "family_id": "F1", "age": 28, "priority": "MEDIUM", "accessibility_required": False, "warm_seat_requirement": False},
        {"guest_id": "3", "name": "Old1", "group_id": "F1", "family_id": "F1", "age": 80, "priority": "MEDIUM", "accessibility_required": False, "warm_seat_requirement": False},
        {"guest_id": "4", "name": "Old2", "group_id": "F1", "family_id": "F1", "age": 72, "priority": "MEDIUM", "accessibility_required": False, "warm_seat_requirement": False},
    ]
    res = client.post(
        "/internal/optimize",
        json={"guests": guests, "seats": seats, "tables": tables, "time_limit": 10},
    ).json()
    assert res["status"] in ("OPTIMAL", "FEASIBLE")
    st_by_id = {s["seat_id"]: s["seat_type"] for s in seats}
    assigned = {a["guest_id"]: st_by_id[a["seat_id"]] for a in res["assignments"]}
    assert assigned["3"] == "WARM"
    assert assigned["4"] == "WARM"
    assert assigned["1"] == "COLD"
    assert assigned["2"] == "COLD"
