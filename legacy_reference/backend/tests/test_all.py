import os
import tempfile
import time

TEST_DB = os.path.join(tempfile.gettempdir(), "shaadi_test_plans.json")
if os.path.exists(TEST_DB):
    os.remove(TEST_DB)
os.environ["PLANS_FILE"] = TEST_DB

from fastapi.testclient import TestClient

from app.main import app
from app.optimizer.solver import (
    OrToolsOptimizer,
    PurePythonOptimizer,
    feasibility,
    get_optimizer,
    optimize,
)

c = TestClient(app)
CSV = open(os.path.join(os.path.dirname(__file__), "../../sample_data/sample_guests.csv"), "rb").read()


def mk(tables=8, seats_per_table=8, cold=[3], acc=1):
    r = c.post(
        "/api/plans",
        json={
            "wedding_name": "T",
            "tables": tables,
            "seats_per_table": seats_per_table,
            "cold_tables": cold,
            "accessible_seats_per_table": acc,
        },
    )
    assert r.status_code == 201
    return r.json()["plan_id"]


def load(pid):
    r = c.post(f"/api/plans/{pid}/guests/import?commit=true", files={"file": ("g.csv", CSV)})
    assert r.json()["committed"]
    return pid


def test_import_duplicates_and_missing():
    pid = mk()
    bad = b"name,family\nA B,X\nA B,X\n,Y\nC,\n"
    r = c.post(f"/api/plans/{pid}/guests/import", files={"file": ("g.csv", bad)}).json()
    assert len(r["valid"]) == 1 and len(r["errors"]) == 3


def test_optimize_valid_no_dupes_and_rules():
    pid = load(mk())
    p = c.get(f"/api/plans/{pid}").json()
    gs = p["guests"]
    a, b = gs[0]["guest_id"], gs[1]["guest_id"]  # same family (Sharma) forced apart
    d, e = gs[7]["guest_id"], gs[8]["guest_id"]  # Iyer members forced not adjacent
    c.put(
        f"/api/plans/{pid}",
        json={
            "constraints": [
                {"guest_ids": [a, b], "rule": "different_table"},
                {"guest_ids": [d, e], "rule": "not_adjacent"},
            ]
        },
    )
    r = c.post(f"/api/plans/{pid}/optimize").json()
    assert r["status"] in ("OPTIMAL", "FEASIBLE")
    assert r["solver"] == "python"
    A = r["assignments"]
    assert len(A) == len(gs) and len({x["seat_id"] for x in A}) == len(A)
    seats = {s["seat_id"]: s for s in p["seats"]}
    gm = {g["guest_id"]: g for g in gs}
    t = {x["guest_id"]: x["table_id"] for x in A}
    s_of = {x["guest_id"]: seats[x["seat_id"]] for x in A}
    assert t[a] != t[b]
    if t[d] == t[e]:
        n = 8
        diff = abs(s_of[d]["seat_number"] - s_of[e]["seat_number"])
        assert diff not in (1, n - 1)
    for x in A:
        if gm[x["guest_id"]]["elderly"]:
            assert not seats[x["seat_id"]]["cold_zone"]
        if gm[x["guest_id"]]["accessibility_requirement"]:
            assert seats[x["seat_id"]]["accessible"]
    assert r["scores"]["families_together"] >= 6


def test_not_adjacent_tight_wraparound():
    # Single 4-seat table where g0 and g1 cannot sit adjacent (must sit opposite: 1&3 or 2&4)
    seats = [
        {"seat_id": f"T1-S{k}", "table_id": "T1", "seat_number": k, "cold_zone": False, "accessible": True}
        for k in range(1, 5)
    ]
    gs = [
        {"guest_id": f"g{i}", "family_id": "F1", "elderly": False, "accessibility_requirement": False}
        for i in range(4)
    ]
    r = optimize(gs, seats, [{"guest_ids": ["g0", "g1"], "rule": "not_adjacent"}], time_limit=5)
    assert r["status"] in ("OPTIMAL", "FEASIBLE")
    smap = {a["guest_id"]: int(a["seat_id"].split("-S")[1]) for a in r["assignments"]}
    diff = abs(smap["g0"] - smap["g1"])
    assert diff == 2


def test_infeasible_capacity():
    pid = load(mk(tables=2))
    r = c.post(f"/api/plans/{pid}/optimize").json()
    assert r["status"] == "INFEASIBLE" and r["reasons"] and r["suggestions"]


def test_infeasible_no_accessible_seats():
    pid = load(mk(acc=0))
    assert c.post(f"/api/plans/{pid}/validate").json()["feasible"] is False


def test_infeasible_combined_elderly_and_accessible():
    seats = [
        {"seat_id": "T1-S1", "table_id": "T1", "seat_number": 1, "cold_zone": True, "accessible": True},
        {"seat_id": "T1-S2", "table_id": "T1", "seat_number": 2, "cold_zone": False, "accessible": False},
    ]
    gs = [
        {"guest_id": "g1", "family_id": "F1", "elderly": True, "accessibility_requirement": True},
    ]
    errs, sug = feasibility(gs, seats, [])
    assert errs and sug


def test_nearby_tables_for_split_family():
    # 3 tables in a line: T1 at x=0, T2 at x=100, T3 at x=1000.
    # Family A (5 guests) must split across T1 (cap 4) and another table because of capacity.
    # Family B (4 guests) fits on 1 table. Split family A should use T1 + T2 (not T3!).
    tables = [
        {"table_id": "T1", "position": {"x": 0, "y": 0}},
        {"table_id": "T2", "position": {"x": 100, "y": 0}},
        {"table_id": "T3", "position": {"x": 1000, "y": 0}},
    ]
    seats = [
        {
            "seat_id": f"{t['table_id']}-S{k}",
            "table_id": t["table_id"],
            "seat_number": k,
            "cold_zone": False,
            "accessible": False,
            "position": t["position"],
        }
        for t in tables
        for k in range(1, 5)
    ]
    gs = (
        [{"guest_id": f"a{i}", "family_id": "A", "elderly": False, "accessibility_requirement": False} for i in range(5)]
        + [{"guest_id": f"b{i}", "family_id": "B", "elderly": False, "accessibility_requirement": False} for i in range(4)]
    )
    r = optimize(gs, seats, [], time_limit=5, tables=tables)
    assert r["status"] in ("OPTIMAL", "FEASIBLE")
    a_tables = {a["table_id"] for a in r["assignments"] if a["guest_id"].startswith("a")}
    assert len(a_tables) == 2
    assert a_tables == {"T1", "T2"}


def test_manual_not_adjacent_validation():
    pid = mk(tables=1, seats_per_table=4, cold=[], acc=4)
    p = c.get(f"/api/plans/{pid}").json()
    c.put(
        f"/api/plans/{pid}",
        json={
            "guests": [
                {"guest_id": "g1", "name": "G1", "family_id": "F1"},
                {"guest_id": "g2", "name": "G2", "family_id": "F1"},
            ],
            "constraints": [{"guest_ids": ["g1", "g2"], "rule": "not_adjacent"}],
        },
    )
    assert c.post(f"/api/plans/{pid}/manual-assignment", json={"guest_id": "g1", "seat_id": p["seats"][0]["seat_id"]}).status_code == 200
    # Adjacent seat (S2 and wrap-around S4) should be rejected with 422
    assert c.post(f"/api/plans/{pid}/manual-assignment", json={"guest_id": "g2", "seat_id": p["seats"][1]["seat_id"]}).status_code == 422
    assert c.post(f"/api/plans/{pid}/manual-assignment", json={"guest_id": "g2", "seat_id": p["seats"][3]["seat_id"]}).status_code == 422
    # Opposite seat (S3) should succeed
    assert c.post(f"/api/plans/{pid}/manual-assignment", json={"guest_id": "g2", "seat_id": p["seats"][2]["seat_id"]}).status_code == 200


def test_manual_validation_and_endpoints():
    assert c.get("/api/health").json() == {"status": "ok"}
    pid = load(mk())
    plans = c.get("/api/plans").json()
    assert any(p["plan_id"] == pid for p in plans)

    # Approve before optimize should return 409
    assert c.post(f"/api/plans/{pid}/approve").status_code == 409

    c.post(f"/api/plans/{pid}/optimize")
    p = c.get(f"/api/plans/{pid}").json()
    occ = p["assignments"][0]
    other = p["assignments"][1]["guest_id"]
    assert c.post(f"/api/plans/{pid}/manual-assignment", json={"guest_id": other, "seat_id": occ["seat_id"]}).status_code == 409
    assert c.post(f"/api/plans/{pid}/manual-assignment", json={"guest_id": other}).status_code == 200

    # Approve & export CSV
    assert c.post(f"/api/plans/{pid}/approve").json()["status"] == "approved"
    csv_out = c.get(f"/api/plans/{pid}/export")
    assert csv_out.status_code == 200 and "guest_name,family,table,seat" in csv_out.text

    # Delete plan
    assert c.delete(f"/api/plans/{pid}").status_code == 204
    assert c.get(f"/api/plans/{pid}").status_code == 404


def test_late_rsvp_minimal_changes_and_declined_constraint():
    pid = load(mk())
    p0 = c.get(f"/api/plans/{pid}").json()
    g0, g1 = p0["guests"][0]["guest_id"], p0["guests"][1]["guest_id"]
    c.put(f"/api/plans/{pid}", json={"constraints": [{"guest_ids": [g0, g1], "rule": "different_table"}]})
    c.post(f"/api/plans/{pid}/optimize")
    before = {a["guest_id"]: a["seat_id"] for a in c.get(f"/api/plans/{pid}").json()["assignments"]}

    # Add a late RSVP guest and decline g0 (whose separation constraint should not break validate/optimize)
    c.post(
        f"/api/plans/{pid}/rsvp",
        json={
            "add_guests": [{"name": "New One", "family_id": "Sharma"}],
            "status_changes": {g0: "declined"},
        },
    )
    assert c.post(f"/api/plans/{pid}/validate").json()["feasible"] is True
    r = c.post(f"/api/plans/{pid}/optimize?keep_previous=true").json()
    assert r["status"] in ("OPTIMAL", "FEASIBLE")
    assert all(a["guest_id"] != g0 for a in r["assignments"])
    moved = sum(1 for a in r["assignments"] if a["guest_id"] in before and before[a["guest_id"]] != a["seat_id"])
    assert moved <= 10


def test_modular_backend_selection():
    assert isinstance(get_optimizer("python"), PurePythonOptimizer)
    assert isinstance(get_optimizer("auto"), PurePythonOptimizer)
    assert OrToolsOptimizer.is_available() is False
    try:
        get_optimizer("invalid-backend")
        assert False, "Expected ValueError"
    except ValueError:
        pass


def test_perf_400():
    seats = [
        {"seat_id": f"T{t}-S{k}", "table_id": f"T{t}", "seat_number": k, "cold_zone": t % 5 == 0, "accessible": k == 1}
        for t in range(1, 43)
        for k in range(1, 11)
    ]
    gs = [
        {"guest_id": f"g{i}", "family_id": f"F{i // 5}", "elderly": i % 20 == 0, "accessibility_requirement": i % 100 == 0}
        for i in range(400)
    ]
    constraints = [
        {"guest_ids": ["g0", "g1"], "rule": "different_table"},
        {"guest_ids": ["g5", "g6"], "rule": "not_adjacent"},
    ]
    t0 = time.time()
    r = optimize(gs, seats, constraints, time_limit=30)
    dt = round(time.time() - t0, 2)
    print("400 guests:", dt, "s", r["status"], r["scores"])
    assert r["status"] in ("OPTIMAL", "FEASIBLE")
    assert dt < 15.0
    A = r["assignments"]
    assert len(A) == 400
    assert len({a["seat_id"] for a in A}) == 400
    smap = {s["seat_id"]: s for s in seats}
    gmap = {g["guest_id"]: g for g in gs}
    tmap = {a["guest_id"]: a["table_id"] for a in A}
    assert tmap["g0"] != tmap["g1"]
    for a in A:
        if gmap[a["guest_id"]]["elderly"]:
            assert not smap[a["seat_id"]]["cold_zone"]
        if gmap[a["guest_id"]]["accessibility_requirement"]:
            assert smap[a["seat_id"]]["accessible"]
    assert r["scores"]["families_together"] >= 75


def test_realistic_400_mixed_and_late_rsvp():
    # Mixed family sizes (2..12), 400 guests across 42x10 tables, then late RSVP +keep_previous
    seats = [
        {"seat_id": f"T{t}-S{k}", "table_id": f"T{t}", "seat_number": k, "cold_zone": t in (5, 10, 15, 20, 25, 30), "accessible": k <= 2}
        for t in range(1, 43)
        for k in range(1, 11)
    ]
    sizes = [12, 11, 10, 9, 8, 8, 7, 7, 6, 6, 6, 5, 5, 5, 5, 4, 4, 4, 4, 4, 3, 3, 3, 3, 2, 2]
    # Build 400 guests cycling realistic sizes until 400
    gs = []
    fam_i = 0
    while len(gs) < 400:
        sz = min(sizes[fam_i % len(sizes)], 400 - len(gs))
        fid = f"Fam{fam_i}"
        for m in range(sz):
            idx = len(gs)
            gs.append({
                "guest_id": f"rg{idx}",
                "family_id": fid,
                "elderly": (idx % 18 == 0),
                "accessibility_requirement": (idx % 45 == 0),
            })
        fam_i += 1

    constraints = [
        {"guest_ids": ["rg0", "rg1"], "rule": "different_table"},
        {"guest_ids": ["rg15", "rg16"], "rule": "not_adjacent"},
    ]
    r1 = optimize(gs, seats, constraints, time_limit=15)
    assert r1["status"] in ("OPTIMAL", "FEASIBLE")
    assert len(r1["assignments"]) == 400
    prev = {a["guest_id"]: a["seat_id"] for a in r1["assignments"]}

    # Late RSVP: add 3 guests and check minimal movement
    gs2 = gs + [
        {"guest_id": "late1", "family_id": "Fam2", "elderly": False, "accessibility_requirement": False},
        {"guest_id": "late2", "family_id": "Fam5", "elderly": True, "accessibility_requirement": False},
        {"guest_id": "late3", "family_id": "Fam10", "elderly": False, "accessibility_requirement": True},
    ]
    r2 = optimize(gs2, seats, constraints, previous=prev, time_limit=15)
    assert r2["status"] in ("OPTIMAL", "FEASIBLE")
    assert len(r2["assignments"]) == 403
    moved = sum(1 for a in r2["assignments"] if a["guest_id"] in prev and prev[a["guest_id"]] != a["seat_id"])
    assert moved <= 15
