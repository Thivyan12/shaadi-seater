import json, logging, os, tempfile, uuid, io
from datetime import datetime
from typing import Any, Optional
import pandas as pd
from fastapi import FastAPI, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel, Field
from .optimizer.base import as_dict, check_feasibility_detailed, compute_adjacent_seats
from .optimizer.solver import optimize, feasibility

logging.basicConfig(level=logging.INFO)
log = logging.getLogger("shaadi")
app = FastAPI(title="Shaadi Seating Solver", version="0.1")
app.add_middleware(CORSMiddleware, allow_origins=os.getenv("CORS_ORIGINS", "*").split(","), allow_methods=["*"], allow_headers=["*"])

# --- storage layer (JSON file; swap for PostgreSQL later) ---
DB = os.getenv("PLANS_FILE", os.path.join(tempfile.gettempdir(), "plans.json"))
def _load():
    if not os.path.exists(DB):
        return {}
    with open(DB, "r", encoding="utf-8") as f:
        return json.load(f)
def _save(d):
    parent = os.path.dirname(os.path.abspath(DB))
    if parent:
        os.makedirs(parent, exist_ok=True)
    with open(DB, "w", encoding="utf-8") as f:
        json.dump(d, f)
def _get(pid):
    p = _load().get(pid)
    if not p: raise HTTPException(404, "Plan not found")
    return p
def _put(p):
    p["updated_at"] = datetime.utcnow().isoformat(); d = _load(); d[p["plan_id"]] = p; _save(d); return p

class Guest(BaseModel):
    guest_id: str = Field(default_factory=lambda: uuid.uuid4().hex[:8])
    name: str = Field(min_length=1)
    family_id: str = Field(min_length=1)
    age_category: str = "adult"
    elderly: bool = False
    accessibility_requirement: bool = False
    rsvp_status: str = "attending"
    notes: str = ""
class Constraint(BaseModel):
    constraint_id: str = Field(default_factory=lambda: uuid.uuid4().hex[:8])
    type: str = "hard"
    guest_ids: list[str]
    rule: str = "different_table"  # different_table | not_adjacent
    priority: int = 1
class PlanIn(BaseModel):
    wedding_name: str
    venue_name: str = ""
    layout_type: str = "round"
    tables: int = Field(8, ge=1, le=100)
    seats_per_table: int = Field(10, ge=1, le=30)
    cold_tables: list[int] = []
    accessible_seats_per_table: int = 1
class PlanUpdate(BaseModel):
    guests: Optional[list[Guest]] = None
    constraints: Optional[list[Constraint]] = None
    seats: Optional[list[dict]] = None
    tables: Optional[list[dict]] = None
    wedding_name: Optional[str] = None

def build_layout(p: PlanIn):
    import math
    tables, seats = [], []
    cols = math.ceil(math.sqrt(p.tables))
    for i in range(p.tables):
        tid = f"T{i+1}"; cx, cy = 150 + (i % cols) * 220, 200 + (i // cols) * 220
        tables.append({"table_id": tid, "table_name": f"Table {i+1}", "capacity": p.seats_per_table, "position": {"x": cx, "y": cy}, "row": i // cols, "zone": "cold" if (i+1) in p.cold_tables else "warm"})
        for k in range(p.seats_per_table):
            a = 2 * math.pi * k / p.seats_per_table
            seats.append({"seat_id": f"{tid}-S{k+1}", "table_id": tid, "seat_number": k + 1,
                          "position": {"x": cx + 55 * math.cos(a), "y": cy + 55 * math.sin(a)},
                          "cold_zone": (i+1) in p.cold_tables, "accessible": k < p.accessible_seats_per_table, "blocked": False})
    return tables, seats

@app.get("/api/health")
def health(): return {"status": "ok"}
@app.get("/api/plans")
def list_plans(): return list(_load().values())
@app.post("/api/plans", status_code=201)
def create_plan(p: PlanIn):
    tables, seats = build_layout(p)
    plan = {"plan_id": uuid.uuid4().hex[:10], "wedding_name": p.wedding_name, "venue_name": p.venue_name, "capacity": len(seats),
            "layout_type": p.layout_type, "status": "draft", "created_at": datetime.utcnow().isoformat(), "tables": tables, "seats": seats,
            "guests": [], "constraints": [], "assignments": [], "previous_assignments": [], "plan_version": 0}
    return _put(plan)
@app.get("/api/plans/{pid}")
def get_plan(pid: str): return _get(pid)
@app.put("/api/plans/{pid}")
def update_plan(pid: str, u: PlanUpdate):
    p = _get(pid)
    for k, v in u.model_dump(exclude_none=True).items(): p[k] = v
    p["capacity"] = len([s for s in p["seats"] if not s.get("blocked")])
    return _put(p)
@app.delete("/api/plans/{pid}", status_code=204)
def delete_plan(pid: str):
    _get(pid); d = _load(); d.pop(pid); _save(d)

@app.post("/api/plans/{pid}/guests/import")
async def import_guests(pid: str, file: UploadFile, commit: bool = False):
    p = _get(pid)
    df = pd.read_csv(io.BytesIO(await file.read())).fillna("")
    ok, errors, seen = [], [], {g["name"].lower() + g["family_id"].lower() for g in p["guests"]}
    for i, r in df.iterrows():
        name, fam = str(r.get("name", "")).strip(), str(r.get("family", r.get("family_id", ""))).strip()
        if not name: errors.append({"row": i + 2, "error": "Missing name"}); continue
        if not fam: errors.append({"row": i + 2, "error": "Missing family"}); continue
        if name.lower() + fam.lower() in seen: errors.append({"row": i + 2, "error": f"Duplicate guest {name}"}); continue
        seen.add(name.lower() + fam.lower())
        ok.append(Guest(name=name, family_id=fam, elderly=str(r.get("elderly", "")).lower() in ("1", "true", "yes"),
                        accessibility_requirement=str(r.get("accessibility", "")).lower() in ("1", "true", "yes"),
                        age_category=str(r.get("age_category", "adult")) or "adult").model_dump())
    if commit and not errors: p["guests"] += ok; _put(p)
    return {"valid": ok, "errors": errors, "committed": commit and not errors}

def _active(p): return [g for g in p["guests"] if g["rsvp_status"] == "attending"]
def _active_constraints(p):
    non_attending = {g["guest_id"] for g in p["guests"] if g["rsvp_status"] != "attending"}
    out = []
    for raw_c in p["constraints"]:
        c = as_dict(raw_c)
        if any(gid in non_attending for gid in c.get("guest_ids", [])):
            continue
        out.append(c)
    return out
@app.post("/api/plans/{pid}/validate")
def validate(pid: str):
    p = _get(pid); e, s = feasibility(_active(p), p["seats"], _active_constraints(p))
    return {"feasible": not e, "errors": e, "suggestions": s}
@app.post("/api/plans/{pid}/optimize")
def run(pid: str, keep_previous: bool = False, time_limit: int = 20):
    p = _get(pid)
    prev = {a["guest_id"]: a["seat_id"] for a in (p["assignments"] if keep_previous else [])}
    r = optimize(_active(p), p["seats"], _active_constraints(p), prev, time_limit, tables=p.get("tables"))
    if r["status"] in ("OPTIMAL", "FEASIBLE"):
        r["changes"] = [a for a in r["assignments"] if prev and prev.get(a["guest_id"]) != a["seat_id"]]
        p["previous_assignments"] = p["assignments"]; p["assignments"] = r["assignments"]; p["status"] = "optimized"; p["plan_version"] += 1; _put(p)
    return r
@app.post("/api/plans/{pid}/approve")
def approve(pid: str):
    p = _get(pid)
    if not p["assignments"]: raise HTTPException(409, "Nothing to approve")
    p["status"] = "approved"; return _put(p)
class Manual(BaseModel):
    guest_id: str
    seat_id: Optional[str] = None  # None => unassign
@app.post("/api/plans/{pid}/manual-assignment")
def manual(pid: str, m: Manual):
    p = _get(pid); g = next((g for g in p["guests"] if g["guest_id"] == m.guest_id), None)
    if not g: raise HTTPException(404, "Guest not found")
    p["assignments"] = [a for a in p["assignments"] if a["guest_id"] != m.guest_id]
    if m.seat_id:
        s = next((s for s in p["seats"] if s["seat_id"] == m.seat_id), None)
        if not s or s.get("blocked"): raise HTTPException(422, "Invalid seat")
        if any(a["seat_id"] == m.seat_id for a in p["assignments"]): raise HTTPException(409, "Seat already occupied")
        if g["elderly"] and s["cold_zone"]: raise HTTPException(422, "Elderly guest cannot sit in a cold zone")
        if g["accessibility_requirement"] and not s["accessible"]: raise HTTPException(422, "Guest needs an accessible seat")
        tid = s["table_id"]
        usable = [seat for seat in p["seats"] if not seat.get("blocked")]
        adj_map = compute_adjacent_seats(p["seats"], usable)
        adj_sids = adj_map.get(m.seat_id, set())
        for raw_c in p["constraints"]:
            c = as_dict(raw_c)
            if c.get("type", "hard") != "hard" or m.guest_id not in c.get("guest_ids", []):
                continue
            others = {i for i in c["guest_ids"] if i != m.guest_id}
            if c["rule"] == "different_table":
                if any(a["guest_id"] in others and a["table_id"] == tid for a in p["assignments"]):
                    raise HTTPException(422, "Separation rule violated")
            elif c["rule"] == "not_adjacent":
                if any(a["guest_id"] in others and a["seat_id"] in adj_sids for a in p["assignments"]):
                    raise HTTPException(422, "Adjacency separation rule violated")
        p["assignments"].append({"guest_id": m.guest_id, "seat_id": m.seat_id, "table_id": tid})
    return _put(p)
class RSVP(BaseModel):
    add_guests: list[Guest] = []
    status_changes: dict[str, str] = {}
@app.post("/api/plans/{pid}/rsvp")
def rsvp(pid: str, r: RSVP):
    p = _get(pid); p["guests"] += [g.model_dump() for g in r.add_guests]
    for g in p["guests"]:
        if g["guest_id"] in r.status_changes: g["rsvp_status"] = r.status_changes[g["guest_id"]]
    gone = {g["guest_id"] for g in p["guests"] if g["rsvp_status"] != "attending"}
    p["assignments"] = [a for a in p["assignments"] if a["guest_id"] not in gone]
    return _put(p)
@app.get("/api/plans/{pid}/export", response_class=PlainTextResponse)
def export(pid: str):
    p = _get(pid); gm = {g["guest_id"]: g for g in p["guests"]}
    rows = ["guest_name,family,table,seat"] + [
        f'"{gm[a["guest_id"]]["name"]}","{gm[a["guest_id"]]["family_id"]}",{a["table_id"]},{a["seat_id"]}'
        for a in sorted(p["assignments"], key=lambda a: a["seat_id"])
        if a["guest_id"] in gm
    ]
    return "\n".join(rows)


# Stateless optimizer endpoint for the Express/PostgreSQL application.
# The existing JSON-file endpoints remain available for backward compatibility.
from pydantic import BaseModel as _BaseModel


class SeparatedGroupRule(_BaseModel):
    rule_id: Optional[int] = None
    g1_id: str
    g2_id: str
    separation_scope: str = "TABLE"
    rule_strength: str = "HARD"


class OptimizerRequest(_BaseModel):
    arrangement_type: str = "TABLE"
    guests: list[dict[str, Any]]
    seats: list[dict[str, Any]]
    constraints: list[dict[str, Any]] = []
    separated_groups: list[SeparatedGroupRule] = []
    locked_unit_groups: dict[str, list[str]] = {}
    previous: dict[str, str] = {}
    time_limit: int = Field(default=20, ge=1, le=120)
    tables: list[dict[str, Any]] = []


@app.post("/internal/optimize")
def internal_optimize(payload: OptimizerRequest):
    sep_dicts = [r.model_dump() for r in payload.separated_groups]
    errors, suggestions, conflicts = check_feasibility_detailed(
        payload.guests,
        payload.seats,
        payload.constraints,
        separated_groups=sep_dicts,
        locked_unit_groups=payload.locked_unit_groups,
    )
    if errors:
        return {
            "status": "INFEASIBLE",
            "errors": errors,
            "reasons": errors,
            "suggestions": suggestions,
            "conflicts": conflicts,
            "assignments": [],
        }
    result = optimize(
        payload.guests,
        payload.seats,
        payload.constraints,
        payload.previous,
        payload.time_limit,
        tables=payload.tables or None,
        separated_groups=sep_dicts,
        locked_unit_groups=payload.locked_unit_groups,
    )
    return result


if __name__ == "__main__":
    import uvicorn

    host = os.getenv("HOST", "127.0.0.1")
    port = int(os.getenv("PORT", "8000"))
    uvicorn.run("app.main:app", host=host, port=port, reload=True)
