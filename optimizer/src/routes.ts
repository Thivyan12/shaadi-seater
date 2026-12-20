import { Router, Request } from "express"; import multer from "multer"; import path from "path";
import { prisma } from "./db"; import { HttpError, wrap } from "./errors"; import { cfg } from "./config";
import { storage } from "./storage"; import { notifier } from "./notify"; import { parseWorkbook } from "./workbook";
import { createUnitsAndSeats, sectionOf, defaultAccessible } from "./layout"; import { separationProblem, validateAll, Placement } from "./rules";
import { runOptimizer } from "./optimizerAdapter";

const r = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: cfg.maxUploadMb * 1024 * 1024 } });
const num = (v: any, n: string) => { const x = Number(v); if (!Number.isInteger(x) || x < 1) throw new HttpError(400, `Invalid ${n}`); return x; };
const pid = (q: Request) => num(q.params.plan_id, "plan_id");
const getPlan = async (id: number) => { const p = await prisma.seatingPlan.findUnique({ where: { plan_id: id } }); if (!p) throw new HttpError(404, "Plan not found"); return p; };
const editable = async (id: number) => { const p = await getPlan(id); if (p.status === "APPROVED") throw new HttpError(409, "Plan is APPROVED and read-only"); return p; };
const label = (type: string, u: number, s: number) => `${type === "ROW" ? "Row" : "Table"} ${u} • Seat ${s}`;
const dims = (type: string, b: any) => {
  if (!["ROW", "TABLE"].includes(type)) throw new HttpError(400, "arrangement_type must be ROW or TABLE");
  const unitCount = num(type === "ROW" ? b.row_count : b.table_count, type === "ROW" ? "row_count" : "table_count");
  const perUnit = num(type === "ROW" ? b.seats_per_row : b.seats_per_table, type === "ROW" ? "seats_per_row" : "seats_per_table");
  if (unitCount > 200 || perUnit > 100) throw new HttpError(400, "Dimensions too large");
  return { unitCount, perUnit };
};
const planView = (p: any) => p;

async function enrich(plan_id: number) {
  const rows = await prisma.seatAssignment.findMany({ where: { plan_id }, include: { guest: true, seat: { include: { unit: true } } }, orderBy: { assignment_id: "asc" } });
  return rows.map(a => ({ guest_id: a.guest_id, guest_name: a.guest.name, group_id: a.guest.group_id, age: a.guest.age, priority: a.guest.priority,
    accessibility_required: a.guest.accessibility_required, warm_seat_requirement: a.guest.warm_seat_requirement, seat_id: a.seat_id,
    seat_label: label(a.seat.unit.unit_type, a.seat.unit.unit_number, a.seat.seat_number), unit_number: a.seat.unit.unit_number, seat_number: a.seat.seat_number,
    seat_type: a.seat.seat_type, is_accessible: a.seat.is_accessible, is_locked: a.is_locked, assignment_source: a.assignment_source }));
}
const loadRules = (plan_id: number) => prisma.separatedGroup.findMany({ where: { plan_id } });
const syncGuestCount = async (db: any, plan_id: number, resetDraft = true) => {
  const total_guests = await db.guest.count({ where: { plan_id } });
  await db.seatingPlan.update({ where: { plan_id }, data: { total_guests, ...(resetDraft ? { status: "DRAFT" } : {}) } });
};

// ---------- Plans ----------
r.get("/plans", wrap(async (_q, res) => {
  const plans = await prisma.seatingPlan.findMany({ orderBy: { created_at: "desc" }, select: { plan_id: true, plan_name: true, plan_no: true, total_guests: true, status: true, arrangement_type: true, unit_count: true, seats_per_unit: true, total_capacity: true, section_count: true, created_at: true } });
  res.json({ plans });
}));
r.get("/plans/:plan_id", wrap(async (q, res) => res.json(planView(await getPlan(pid(q))))));

r.post("/plans", upload.single("guest_file"), wrap(async (q, res) => {
  const b = q.body; const f = q.file;
  const plan_name = String(b.plan_name ?? "").trim(), plan_no = String(b.plan_no ?? "").trim();
  if (!plan_name || !plan_no) throw new HttpError(400, "plan_name and plan_no are required");
  const type = String(b.arrangement_type); const { unitCount, perUnit } = dims(type, b);
  const sections = b.section_count ? num(b.section_count, "section_count") : 1;
  if (sections > unitCount) throw new HttpError(400, "section_count cannot exceed the number of rows/tables");
  if (!f) throw new HttpError(400, "guest_file is required");
  if (![".xlsx", ".xls", ".csv"].includes(path.extname(f.originalname).toLowerCase())) throw new HttpError(400, "Only .xlsx, .xls or .csv files are allowed");
  const parsed = parseWorkbook(f.buffer);
  if (parsed.errors.length) throw new HttpError(400, "Workbook validation failed", { errors: parsed.errors });
  const capacity = unitCount * perUnit;
  if (parsed.guests.length > capacity) throw new HttpError(409, `Capacity ${capacity} is below guest count ${parsed.guests.length}`);
  if (await prisma.seatingPlan.findUnique({ where: { plan_no } })) throw new HttpError(409, `plan_no '${plan_no}' already exists`);
  let savedKey: string | null = null;
  try {
    const plan_id = await prisma.$transaction(async tx => {
      const plan = await tx.seatingPlan.create({ data: { plan_name, plan_no, total_guests: parsed.guests.length, arrangement_type: type as any, unit_count: unitCount, seats_per_unit: perUnit, total_capacity: capacity, section_count: sections } });
      await createUnitsAndSeats(tx, plan.plan_id, type as any, unitCount, perUnit, sections);
      await tx.guest.createMany({ data: parsed.guests.map(g => ({ ...g, plan_id: plan.plan_id })) });
      if (parsed.pairs.length) await tx.separatedGroup.createMany({ data: parsed.pairs.map(([g1_id, g2_id]) => ({ plan_id: plan.plan_id, g1_id, g2_id, separation_scope: type as any })) });
      const saved = await storage.save(plan.plan_id, f.originalname, f.buffer); savedKey = saved.storage_key;
      await tx.uploadedFile.create({ data: { plan_id: plan.plan_id, file_type: "GUEST_WORKBOOK", storage_provider: cfg.storageProvider, storage_key: saved.storage_key, original_filename: f.originalname, upload_status: "COMPLETED", row_count: parsed.guests.length, validation_summary: { guests: parsed.guests.length, groups: new Set(parsed.guests.map(g => g.group_id)).size, separation_rules: parsed.pairs.length } } });
      return plan.plan_id;
    }, { timeout: 60000 });
    res.status(201).json({ success: true, plan_id, message: "Plan created", next_step: "CONFIGURE_WARM_COLD" });
  } catch (e) {
    if (savedKey) await storage.delete(savedKey).catch(err => console.error("Cleanup needed for", savedKey, err));
    throw e;
  }
}));

r.put("/plans/:plan_id", wrap(async (q, res) => {
  const id = pid(q); const plan = await editable(id); const b = q.body;
  const type = String(b.arrangement_type ?? plan.arrangement_type);
  const { unitCount, perUnit } = dims(type, type === plan.arrangement_type ? { row_count: plan.unit_count, seats_per_row: plan.seats_per_unit, table_count: plan.unit_count, seats_per_table: plan.seats_per_unit, ...b } : b);
  const sections = num(b.section_count ?? plan.section_count, "section_count");
  if (sections > unitCount) throw new HttpError(400, "section_count cannot exceed the number of rows/tables");
  const plan_name = String(b.plan_name ?? plan.plan_name).trim(), plan_no = String(b.plan_no ?? plan.plan_no).trim();
  if (plan_no !== plan.plan_no && await prisma.seatingPlan.findUnique({ where: { plan_no } })) throw new HttpError(409, `plan_no '${plan_no}' already exists`);
  const cap = unitCount * perUnit; const gc = await prisma.guest.count({ where: { plan_id: id } });
  if (cap < gc) throw new HttpError(409, `Capacity ${cap} is below guest count ${gc}`);
  const out = await prisma.$transaction(async tx => {
    const units = await tx.venueUnit.findMany({ where: { plan_id: id }, include: { seats: true } });
    let retained = 0, added = 0, removed = 0, reconfig = false; const displaced = new Set<number>();
    if (type !== plan.arrangement_type) {
      reconfig = true; removed = plan.total_capacity; added = cap;
      (await tx.seatAssignment.findMany({ where: { plan_id: id } })).forEach(a => displaced.add(a.guest_id));
      await tx.venueUnit.deleteMany({ where: { plan_id: id } });
      await createUnitsAndSeats(tx, id, type as any, unitCount, perUnit, sections);
      await tx.separatedGroup.updateMany({ where: { plan_id: id }, data: { separation_scope: type as any } });
      await tx.seatingPlan.update({ where: { plan_id: id }, data: { accessibility_config_source: "DEFAULT" } });
    } else {
      const rmSeatIds: number[] = [];
      for (const u of units) {
        if (u.unit_number > unitCount) { removed += u.seats.length; rmSeatIds.push(...u.seats.map(s => s.seat_id)); continue; }
        for (const s of u.seats) { if (s.seat_number > perUnit) { removed++; rmSeatIds.push(s.seat_id); } else retained++; }
      }
      if (rmSeatIds.length) {
        (await tx.seatAssignment.findMany({ where: { seat_id: { in: rmSeatIds } } })).forEach(a => displaced.add(a.guest_id));
        await tx.seat.deleteMany({ where: { seat_id: { in: rmSeatIds } } });
      }
      await tx.venueUnit.deleteMany({ where: { plan_id: id, unit_number: { gt: unitCount } } });
      for (const u of units.filter(u => u.unit_number <= unitCount)) {
        await tx.venueUnit.update({ where: { unit_id: u.unit_id }, data: { capacity: perUnit, front_rank: u.unit_number, section_number: sectionOf(u.unit_number, unitCount, sections) } });
        const have = u.seats.filter(s => s.seat_number <= perUnit).length;
        if (have < perUnit) {
          const data = Array.from({ length: perUnit - have }, (_, i) => ({ unit_id: u.unit_id, seat_number: have + i + 1, ...(type === "ROW" ? { position_x: (have + i) * 30, position_y: (u.unit_number - 1) * 40 } : {}), is_accessible: false, accessibility_source: "DEFAULT" as const, seat_type: "UNKNOWN" as const, zone_source: "NONE" as const }));
          await tx.seat.createMany({ data }); added += data.length;
        }
      }
      if (unitCount > units.length) { await createUnitsAndSeats(tx, id, type as any, unitCount, perUnit, sections, units.length + 1, false); added += (unitCount - units.length) * perUnit; }
    }
    await tx.seatingPlan.update({ where: { plan_id: id }, data: { plan_name, plan_no, arrangement_type: type as any, unit_count: unitCount, seats_per_unit: perUnit, total_capacity: cap, section_count: sections, status: "DRAFT" } });
    return { retained, added, removed, displaced: [...displaced], reconfig };
  }, { timeout: 60000 });
  res.json({ success: true, old_total_capacity: plan.total_capacity, new_total_capacity: cap, retained_seats: out.retained, added_seats: out.added, removed_seats: out.removed, displaced_guest_ids: out.displaced, reconfiguration_required: out.reconfig, next_step: out.reconfig || out.added > 0 ? "WARM_COLD" : "ALLOCATE" });
}));

r.delete("/plans/:plan_id", wrap(async (q, res) => {
  const id = pid(q); await getPlan(id);
  const files = await prisma.uploadedFile.findMany({ where: { plan_id: id } });
  await prisma.seatingPlan.delete({ where: { plan_id: id } });
  let cleanup = "COMPLETE";
  for (const f of files) try { await storage.delete(f.storage_key); } catch (e) { cleanup = "QUEUED"; console.error("File cleanup needed:", f.storage_key, e); }
  res.json({ success: true, message: "Plan deleted.", storage_cleanup: cleanup });
}));

// ---------- Layout / zones / accessibility ----------
const unitsOf = (plan_id: number) => prisma.venueUnit.findMany({ where: { plan_id }, orderBy: { unit_number: "asc" }, include: { seats: { orderBy: { seat_number: "asc" } } } });
r.get("/plans/:plan_id/layout", wrap(async (q, res) => {
  const id = pid(q); const plan = await getPlan(id); const units = await unitsOf(id);
  res.json({ plan_id: id, arrangement_type: plan.arrangement_type, units: units.map(u => ({ unit_id: u.unit_id, unit_number: u.unit_number, unit_type: u.unit_type, capacity: u.capacity, front_rank: u.front_rank, section_number: u.section_number, seats: u.seats.map(s => ({ seat_id: s.seat_id, seat_number: s.seat_number, position_x: s.position_x, position_y: s.position_y, seat_type: s.seat_type, zone_source: s.zone_source, is_accessible: s.is_accessible, accessibility_source: s.accessibility_source })) })) });
}));
const planSeatIds = async (plan_id: number) => new Set((await prisma.seat.findMany({ where: { unit: { plan_id } }, select: { seat_id: true } })).map(s => s.seat_id));
const idList = (v: any, n: string) => { if (!Array.isArray(v) || v.some(x => !Number.isInteger(x))) throw new HttpError(400, `${n} must be an array of integers`); if (new Set(v).size !== v.length) throw new HttpError(400, `${n} contains duplicates`); return v as number[]; };

r.put("/plans/:plan_id/seat-zones", wrap(async (q, res) => {
  const id = pid(q); await editable(id);
  const warm = idList(q.body.warm_seat_ids ?? [], "warm_seat_ids"), cold = idList(q.body.cold_seat_ids ?? [], "cold_seat_ids");
  if (warm.some(x => cold.includes(x))) throw new HttpError(400, "A seat cannot be both warm and cold");
  const valid = await planSeatIds(id); if ([...warm, ...cold].some(x => !valid.has(x))) throw new HttpError(400, "Seat IDs must belong to this plan");
  await prisma.$transaction([
    prisma.seat.updateMany({ where: { unit: { plan_id: id } }, data: { seat_type: "UNKNOWN", zone_source: "NONE" } }),
    prisma.seat.updateMany({ where: { seat_id: { in: warm } }, data: { seat_type: "WARM", zone_source: "ORGANISER_SELECTED" } }),
    prisma.seat.updateMany({ where: { seat_id: { in: cold } }, data: { seat_type: "COLD", zone_source: "ORGANISER_SELECTED" } }),
    prisma.seatingPlan.update({ where: { plan_id: id }, data: { status: "DRAFT" } }),
  ]);
  res.json({ success: true, warm_seats: warm.length, cold_seats: cold.length, unknown_seats: valid.size - warm.length - cold.length });
}));
r.get("/plans/:plan_id/seat-accessibility", wrap(async (q, res) => {
  const id = pid(q); const plan = await getPlan(id); const units = await unitsOf(id);
  res.json({ plan_id: id, accessibility_config_source: plan.accessibility_config_source, units: units.map(u => ({ unit_id: u.unit_id, unit_number: u.unit_number, seats: u.seats.map(s => ({ seat_id: s.seat_id, seat_number: s.seat_number, is_accessible: s.is_accessible, accessibility_source: s.accessibility_source })) })) });
}));
r.put("/plans/:plan_id/seat-accessibility", wrap(async (q, res) => {
  const id = pid(q); const plan = await editable(id); const src = q.body.accessibility_config_source;
  if (!["DEFAULT", "ORGANISER"].includes(src)) throw new HttpError(400, "accessibility_config_source must be DEFAULT or ORGANISER");
  const ids = idList(q.body.accessible_seat_ids ?? [], "accessible_seat_ids"); const valid = await planSeatIds(id);
  if (ids.some(x => !valid.has(x))) throw new HttpError(400, "Seat IDs must belong to this plan");
  const units = await unitsOf(id);
  await prisma.$transaction(async tx => {
    if (src === "DEFAULT") for (const u of units) {
      await tx.seat.updateMany({ where: { unit_id: u.unit_id }, data: { is_accessible: false, accessibility_source: "DEFAULT" } });
      const accIds = u.seats.filter(s => defaultAccessible(plan.arrangement_type, u.unit_number, s.seat_number, u.capacity)).map(s => s.seat_id);
      await tx.seat.updateMany({ where: { seat_id: { in: accIds } }, data: { is_accessible: true } });
    } else {
      await tx.seat.updateMany({ where: { unit: { plan_id: id } }, data: { is_accessible: false, accessibility_source: "ORGANISER" } });
      await tx.seat.updateMany({ where: { seat_id: { in: ids } }, data: { is_accessible: true } });
    }
    await tx.seatingPlan.update({ where: { plan_id: id }, data: { accessibility_config_source: src, status: "DRAFT" } });
  });
  const n = await prisma.seat.count({ where: { unit: { plan_id: id }, is_accessible: true } });
  res.json({ success: true, accessible_seats: n, unavailable_seats: valid.size - n, accessibility_config_source: src });
}));

// ---------- Allocation / assignments ----------
r.post("/plans/:plan_id/allocate", wrap(async (q, res) => {
  const id = pid(q); const plan = await editable(id);
  const guests = await prisma.guest.findMany({ where: { plan_id: id } });
  const seats = await prisma.seat.findMany({ where: { unit: { plan_id: id } }, include: { unit: true } });
  if (!guests.length) throw new HttpError(409, "Plan has no guests");
  if (guests.length > seats.length) throw new HttpError(409, `Capacity ${seats.length} is below guest count ${guests.length}`, { status: "INFEASIBLE" });
  const rules = await loadRules(id);
  const out = await runOptimizer(plan, guests, seats, rules);
  if (!["OPTIMAL", "FEASIBLE"].includes(out.status)) throw new HttpError(out.status === "INFEASIBLE" ? 422 : 502, `Allocation failed: ${out.status}`, { status: out.status, reason: out.reason ?? null });
  const used = Number(out.separation_distance_used ?? out.requested_separation_distance ?? 5);
  const assigns: { guest_id: number; seat_id: number }[] = out.assignments ?? [];
  const problems = validateAll(guests, seats, assigns, rules.filter(x => guests.some(g => g.group_id === x.g1_id) && guests.some(g => g.group_id === x.g2_id)), used);
  if (problems.length) throw new HttpError(502, "Optimizer output failed validation; previous assignments kept", { status: "VALIDATION_FAILED", reason: problems.join("; ") });
  await prisma.$transaction([
    prisma.seatAssignment.deleteMany({ where: { plan_id: id } }),
    prisma.seatAssignment.createMany({ data: assigns.map(a => ({ plan_id: id, guest_id: a.guest_id, seat_id: a.seat_id, assignment_source: "AUTO" as const })) }),
    prisma.seatingPlan.update({ where: { plan_id: id }, data: { status: "GENERATED", separation_distance_used: used } }),
  ]);
  res.json({ status: out.status, assigned_count: assigns.length, unassigned_count: guests.length - assigns.length, requested_separation_distance: out.requested_separation_distance ?? 5, separation_distance_used: used,
    warm_seat_required: out.warm_seat_required ?? 0, warm_seat_assigned: out.warm_seat_assigned ?? 0, warm_seat_shortfall: out.warm_seat_shortfall ?? 0, completed_objectives: out.completed_objectives, unfinished_objective: out.unfinished_objective ?? null, assignments: await enrich(id) });
}));
r.get("/plans/:plan_id/assignments", wrap(async (q, res) => {
  const id = pid(q); await getPlan(id);
  const assignments = await enrich(id); const done = new Set(assignments.map(a => a.guest_id));
  const guests = await prisma.guest.findMany({ where: { plan_id: id }, orderBy: { guest_id: "asc" } });
  res.json({ assignments, unassigned_guests: guests.filter(g => !done.has(g.guest_id)), summary: { total_guests: guests.length, assigned_count: assignments.length, unassigned_count: guests.length - assignments.length, locked_count: assignments.filter(a => a.is_locked).length } });
}));

async function placementsFor(plan_id: number): Promise<Placement[]> {
  const rows = await prisma.seatAssignment.findMany({ where: { plan_id }, include: { guest: true, seat: { include: { unit: true } } } });
  return rows.map(a => ({ guest_id: a.guest_id, group_id: a.guest.group_id, unit_number: a.seat.unit.unit_number }));
}
function checkPlacement(plan: any, guest: any, seat: any, placements: Placement[], rules: any[], ignore: number[]) {
  if (guest.accessibility_required && !seat.is_accessible) throw new HttpError(422, `${guest.name} requires an accessible seat`);
  const p = separationProblem(guest.group_id, seat.unit.unit_number, guest.guest_id, placements, rules, plan.separation_distance_used, ignore);
  if (p) throw new HttpError(422, p);
}
const getSeat = async (plan_id: number, seat_id: number) => { const s = await prisma.seat.findFirst({ where: { seat_id, unit: { plan_id } }, include: { unit: true } }); if (!s) throw new HttpError(404, "Seat not found in this plan"); return s; };
const getGuest = async (plan_id: number, guest_id: number) => { const g = await prisma.guest.findFirst({ where: { guest_id, plan_id } }); if (!g) throw new HttpError(404, "Guest not found in this plan"); return g; };

r.put("/plans/:plan_id/assignments/:guest_id", wrap(async (q, res) => {
  const id = pid(q); const plan = await editable(id); const gid = num(q.params.guest_id, "guest_id"); const sid = num(q.body.seat_id, "seat_id");
  const guest = await getGuest(id, gid), seat = await getSeat(id, sid);
  const occ = await prisma.seatAssignment.findUnique({ where: { seat_id: sid } });
  if (occ && occ.guest_id !== gid) throw new HttpError(409, "Seat is already occupied");
  checkPlacement(plan, guest, seat, await placementsFor(id), await loadRules(id), [gid]);
  const old = await prisma.seatAssignment.findUnique({ where: { guest_id: gid } });
  await prisma.seatAssignment.upsert({ where: { guest_id: gid }, create: { plan_id: id, guest_id: gid, seat_id: sid, assignment_source: "MANUAL" }, update: { seat_id: sid, assignment_source: "MANUAL" } });
  res.json({ success: true, guest_id: gid, old_seat_id: old?.seat_id ?? null, seat_id: sid, assignment_source: "MANUAL" });
}));
r.post("/plans/:plan_id/assignments/swap", wrap(async (q, res) => {
  const id = pid(q); const plan = await editable(id); const g1 = num(q.body.guest_id_1, "guest_id_1"), g2 = num(q.body.guest_id_2, "guest_id_2");
  if (g1 === g2) throw new HttpError(400, "Choose two different guests");
  const [a1, a2] = await Promise.all([prisma.seatAssignment.findUnique({ where: { guest_id: g1 } }), prisma.seatAssignment.findUnique({ where: { guest_id: g2 } })]);
  if (!a1 || !a2 || a1.plan_id !== id || a2.plan_id !== id) throw new HttpError(404, "Both guests must be assigned in this plan");
  const [guest1, guest2, s1, s2] = await Promise.all([getGuest(id, g1), getGuest(id, g2), getSeat(id, a1.seat_id), getSeat(id, a2.seat_id)]);
  const pl = await placementsFor(id), rules = await loadRules(id);
  const ex1: Placement = { guest_id: g1, group_id: guest1.group_id, unit_number: s2.unit.unit_number }, ex2: Placement = { guest_id: g2, group_id: guest2.group_id, unit_number: s1.unit.unit_number };
  checkPlacement(plan, guest1, s2, [...pl.filter(p => p.guest_id !== g1 && p.guest_id !== g2), ex2], rules, []);
  checkPlacement(plan, guest2, s1, [...pl.filter(p => p.guest_id !== g1 && p.guest_id !== g2), ex1], rules, []);
  await prisma.$transaction([
    prisma.seatAssignment.deleteMany({ where: { guest_id: { in: [g1, g2] } } }),
    prisma.seatAssignment.create({ data: { plan_id: id, guest_id: g1, seat_id: s2.seat_id, assignment_source: "MANUAL", is_locked: a1.is_locked } }),
    prisma.seatAssignment.create({ data: { plan_id: id, guest_id: g2, seat_id: s1.seat_id, assignment_source: "MANUAL", is_locked: a2.is_locked } }),
  ]);
  res.json({ success: true, assignments: await enrich(id) });
}));
r.delete("/plans/:plan_id/assignments/:guest_id", wrap(async (q, res) => {
  const id = pid(q); await editable(id); const gid = num(q.params.guest_id, "guest_id");
  const del = await prisma.seatAssignment.deleteMany({ where: { plan_id: id, guest_id: gid } });
  if (!del.count) throw new HttpError(404, "Guest has no assignment");
  res.json({ success: true, guest_id: gid, unassigned: true });
}));
r.patch("/plans/:plan_id/assignments/:guest_id/lock", wrap(async (q, res) => {
  const id = pid(q); await editable(id); const gid = num(q.params.guest_id, "guest_id");
  if (typeof q.body.is_locked !== "boolean") throw new HttpError(400, "is_locked must be true or false");
  const u = await prisma.seatAssignment.updateMany({ where: { plan_id: id, guest_id: gid }, data: { is_locked: q.body.is_locked } });
  if (!u.count) throw new HttpError(404, "Guest has no assignment");
  res.json({ success: true, guest_id: gid, is_locked: q.body.is_locked });
}));

r.post("/plans/:plan_id/approve", wrap(async (q, res) => {
  const id = pid(q); const plan = await editable(id);
  if (plan.status !== "GENERATED") throw new HttpError(409, "Only a GENERATED plan can be approved");
  const guests = await prisma.guest.findMany({ where: { plan_id: id } });
  const seats = await prisma.seat.findMany({ where: { unit: { plan_id: id } }, include: { unit: true } });
  const assigns = await prisma.seatAssignment.findMany({ where: { plan_id: id } });
  const problems = validateAll(guests, seats, assigns, await loadRules(id), plan.separation_distance_used);
  if (problems.length) throw new HttpError(409, "Plan cannot be approved", { reasons: problems });
  const p = await prisma.seatingPlan.update({ where: { plan_id: id }, data: { status: "APPROVED", approved_at: new Date() } });
  res.json({ success: true, status: "APPROVED", approved_at: p.approved_at });
}));

const sent = new Set<string>(); // idempotency per plan+guest+channel+approval version (in-memory; add a notification_deliveries table to persist)
r.post("/plans/:plan_id/notifications", wrap(async (q, res) => {
  const id = pid(q); const plan = await getPlan(id);
  if (plan.status !== "APPROVED") throw new HttpError(409, "Notifications can only be sent for an APPROVED plan");
  if ((q.body.channel ?? "SMS") !== "SMS") throw new HttpError(400, "Only the SMS channel exists");
  const rows = await enrich(id); const guests = await prisma.guest.findMany({ where: { plan_id: id } });
  const details: any[] = []; let ok = 0, failed = 0;
  for (const g of guests) {
    const a = rows.find(x => x.guest_id === g.guest_id); const key = `${id}:${g.guest_id}:SMS:${plan.approved_at?.toISOString()}`;
    if (!a) { details.push({ guest_id: g.guest_id, status: "NO_SEAT" }); failed++; continue; }
    if (!g.mobile_number) { details.push({ guest_id: g.guest_id, status: "NO_NUMBER" }); failed++; continue; }
    if (!/^\+?\d{10,15}$/.test(g.mobile_number.replace(/[\s-]/g, ""))) { details.push({ guest_id: g.guest_id, status: "INVALID_NUMBER" }); failed++; continue; }
    if (sent.has(key)) { details.push({ guest_id: g.guest_id, status: "ALREADY_SENT" }); continue; }
    const m = await notifier.send(g.mobile_number, `${plan.plan_name}: ${g.name}, your seat is ${a.seat_label}.`); sent.add(key);
    details.push({ guest_id: g.guest_id, status: m.status, provider_message_id: m.provider_message_id }); m.status === "SENT" ? ok++ : failed++;
  }
  res.json({ sent: ok, failed, simulated: cfg.notificationProvider === "MOCK", details });
}));

// ---------- Guests / RSVP ----------
const guestOut = (g: any) => ({ guest_id: g.guest_id, name: g.name, group_id: g.group_id, age: g.age, priority: g.priority, accessibility_required: g.accessibility_required, warm_seat_requirement: g.warm_seat_requirement, mobile_number: g.mobile_number });
function parseGuest(b: any, partial: boolean) {
  const d: any = {}; const has = (k: string) => b[k] !== undefined;
  if (!partial || has("name")) { d.name = String(b.name ?? "").trim(); if (!d.name) throw new HttpError(400, "name is required"); }
  if (!partial || has("group_id")) { d.group_id = String(b.group_id ?? "").trim(); if (!d.group_id) throw new HttpError(400, "group_id is required"); }
  if (!partial || has("age")) { const a = Number(b.age); if (b.age === "" || b.age == null || !Number.isInteger(a) || a < 0 || a > 120) throw new HttpError(400, "age must be an integer from 0 to 120"); d.age = a; }
  if (has("priority") || !partial) { const p = String(b.priority ?? "MEDIUM").toUpperCase(); if (!["HIGH", "MEDIUM"].includes(p)) throw new HttpError(400, "priority must be HIGH or MEDIUM"); d.priority = p; }
  if (has("accessibility_required")) d.accessibility_required = !!b.accessibility_required;
  if (has("warm_seat_requirement")) d.warm_seat_requirement = !!b.warm_seat_requirement; else if (!partial) d.warm_seat_requirement = d.age >= 57;
  if (has("mobile_number")) d.mobile_number = b.mobile_number ? String(b.mobile_number).trim() : null;
  return d;
}
const sepList = (v: any): string[] | undefined => v === undefined ? undefined : (Array.isArray(v) ? v : String(v ?? "").split(/[,;]/)).map((s: any) => String(s).trim()).filter(Boolean);
async function applySeparation(tx: any, plan: any, group: string, targets: string[], replace: boolean) {
  const groups = new Set((await tx.guest.findMany({ where: { plan_id: plan.plan_id }, select: { group_id: true } })).map((g: any) => g.group_id));
  for (const t of targets) { if (t === group) throw new HttpError(400, `Group ${t} cannot be separated from itself`); if (!groups.has(t)) throw new HttpError(400, `Unknown group_id '${t}'`); }
  if (replace) await tx.separatedGroup.deleteMany({ where: { plan_id: plan.plan_id, OR: [{ g1_id: group }, { g2_id: group }] } });
  const pairs = new Map<string, [string, string]>(); targets.forEach(t => { const p = [group, t].sort() as [string, string]; pairs.set(p.join("|"), p); });
  for (const [g1_id, g2_id] of pairs.values()) await tx.separatedGroup.upsert({ where: { plan_id_g1_id_g2_id: { plan_id: plan.plan_id, g1_id, g2_id } }, create: { plan_id: plan.plan_id, g1_id, g2_id, separation_scope: plan.arrangement_type }, update: {} });
}
r.get("/plans/:plan_id/guests", wrap(async (q, res) => {
  const id = pid(q); await getPlan(id);
  const guests = await prisma.guest.findMany({ where: { plan_id: id }, orderBy: { guest_id: "asc" } }); const rules = await loadRules(id);
  res.json({ guests: guests.map(g => ({ ...guestOut(g), separation: rules.filter(x => x.g1_id === g.group_id || x.g2_id === g.group_id).map(x => x.g1_id === g.group_id ? x.g2_id : x.g1_id).join(",") })) });
}));
r.post("/plans/:plan_id/guests", wrap(async (q, res) => {
  const id = pid(q); const plan = await editable(id); const data = parseGuest(q.body, false); const seps = sepList(q.body.separation);
  const count = await prisma.guest.count({ where: { plan_id: id } });
  if (count + 1 > plan.total_capacity) throw new HttpError(409, `Capacity ${plan.total_capacity} reached. Use Modify Venue to add seats.`);
  const g = await prisma.$transaction(async tx => {
    const created = await tx.guest.create({ data: { ...data, plan_id: id } });
    if (seps?.length) await applySeparation(tx, plan, created.group_id, seps, false);
    await syncGuestCount(tx, id); return created;
  });
  res.status(201).json({ guest_id: g.guest_id, message: "Guest added" });
}));
r.patch("/plans/:plan_id/guests/:guest_id", wrap(async (q, res) => {
  const id = pid(q); const plan = await editable(id); const gid = num(q.params.guest_id, "guest_id"); await getGuest(id, gid);
  const data = parseGuest(q.body, true); const seps = sepList(q.body.separation);
  const g = await prisma.$transaction(async tx => {
    const updated = await tx.guest.update({ where: { guest_id: gid }, data });
    if (seps !== undefined) await applySeparation(tx, plan, updated.group_id, seps, true);
    await syncGuestCount(tx, id); return updated;
  });
  res.json(guestOut(g));
}));
r.delete("/plans/:plan_id/guests/:guest_id", wrap(async (q, res) => {
  const id = pid(q); await editable(id); const gid = num(q.params.guest_id, "guest_id"); await getGuest(id, gid);
  await prisma.$transaction(async tx => { await tx.guest.delete({ where: { guest_id: gid } }); await syncGuestCount(tx, id); }); // assignment cascades
  res.json({ success: true, message: "Guest removed." });
}));
export default r;
