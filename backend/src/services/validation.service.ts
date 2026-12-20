import { getWorkspace } from "./workspace.service";

type WorkspacePayload = Awaited<ReturnType<typeof getWorkspace>>;

export interface DiagnosticCheck {
  code: string;
  title: string;
  status: "PASS" | "WARN" | "FAIL";
  detail: string;
}

export interface ValidationReport {
  pre_optimize_ready: boolean;
  approval_ready: boolean;
  optimizer_reachable: boolean;
  checks: DiagnosticCheck[];
  summary: {
    total_guests: number;
    accepted_guests: number;
    pending_guests: number;
    declined_guests: number;
    total_capacity: number;
    assigned_guests: number;
    unassigned_guests: number;
    accessible_guests: number;
    accessible_seats: number;
    separation_rules: number;
  };
}

export function evaluatePlanDiagnostics(
  data: WorkspacePayload,
  optimizerReachable: boolean
): ValidationReport {
  const checks: DiagnosticCheck[] = [];
  const allSeats = data.units.flatMap((u) =>
    u.seats.map((s) => ({ ...s, unit_id: u.unit_id, unit_number: u.unit_number }))
  );
  const seatById = new Map(allSeats.map((s) => [s.seat_id, s]));
  const guestById = new Map(data.guests.map((g) => [g.guest_id, g]));

  const totalGuests = data.guests.length;
  const eligibleGuests = data.guests.filter(
    (g) => (g.rsvp_status ?? "ACCEPTED") === "ACCEPTED"
  );
  const pendingGuestsCount = data.guests.filter(
    (g) => g.rsvp_status === "PENDING"
  ).length;
  const declinedGuestsCount = data.guests.filter(
    (g) => g.rsvp_status === "DECLINED"
  ).length;
  const eligibleCount = eligibleGuests.length;
  const totalCapacity = data.plan.total_capacity;
  const assignedCount = data.assignments.length;

  // 1. Capacity check (against ACCEPTED guests eligible for seating)
  if (eligibleCount === 0) {
    checks.push({
      code: "GUEST_COUNT",
      title: "Eligible guest list populated",
      status: "FAIL",
      detail:
        totalGuests === 0
          ? "No guests have been added or imported yet."
          : `None of the ${totalGuests} guest(s) have ACCEPTED RSVP status.`,
    });
  } else if (eligibleCount > totalCapacity) {
    checks.push({
      code: "CAPACITY",
      title: "Venue capacity sufficient",
      status: "FAIL",
      detail: `${eligibleCount} accepted guest(s) exceed total venue capacity (${totalCapacity}). Increase units or seats per unit.`,
    });
  } else {
    checks.push({
      code: "CAPACITY",
      title: "Venue capacity sufficient",
      status: "PASS",
      detail: `${eligibleCount} accepted guest(s) fit within ${totalCapacity} seats (${totalCapacity - eligibleCount} spare).`,
    });
  }

  // 2. Accessibility check
  const accessibleGuests = eligibleGuests.filter((g) => g.accessibility_required);
  const accessibleSeats = allSeats.filter((s) => s.is_accessible);
  if (accessibleGuests.length > accessibleSeats.length) {
    checks.push({
      code: "ACCESSIBILITY",
      title: "Accessible seat capacity",
      status: "FAIL",
      detail: `${accessibleGuests.length} accepted guest(s) require accessible seats, but only ${accessibleSeats.length} seat(s) are marked accessible.`,
    });
  } else {
    checks.push({
      code: "ACCESSIBILITY",
      title: "Accessible seat capacity",
      status: "PASS",
      detail: `${accessibleGuests.length} accepted guest(s) require accessible seats; ${accessibleSeats.length} accessible seat(s) available.`,
    });
  }

  // 3. Explicit warm-seat requirement check (UNKNOWN seats are never treated as WARM)
  const warmGuests = eligibleGuests.filter((g) => g.warm_seat_requirement);
  const warmSeats = allSeats.filter((s) => s.seat_type === "WARM");
  const warmAndAcc = warmGuests.filter((g) => g.accessibility_required);
  const warmAccSeats = warmSeats.filter((s) => s.is_accessible);

  if (warmGuests.length > warmSeats.length) {
    const affected = warmGuests.slice(0, 5).map((g) => g.name).join(", ");
    checks.push({
      code: "WARM_SEAT",
      title: "Warm-seat capacity",
      status: "FAIL",
      detail: `${warmGuests.length} accepted guest(s) require WARM seats, but only ${warmSeats.length} seat(s) are marked WARM (affected: ${affected}${warmGuests.length > 5 ? ", ..." : ""}).`,
    });
  } else if (warmAndAcc.length > warmAccSeats.length) {
    const affected = warmAndAcc.slice(0, 5).map((g) => g.name).join(", ");
    checks.push({
      code: "WARM_SEAT_ACCESSIBLE",
      title: "Warm + accessible seat overlap",
      status: "FAIL",
      detail: `${warmAndAcc.length} accepted guest(s) require both WARM and accessible seats, but only ${warmAccSeats.length} exist (affected: ${affected}${warmAndAcc.length > 5 ? ", ..." : ""}).`,
    });
  } else {
    checks.push({
      code: "WARM_SEAT",
      title: "Warm-seat capacity",
      status: "PASS",
      detail: `${warmGuests.length} accepted guest(s) require WARM seats; ${warmSeats.length} WARM seat(s) available.`,
    });
  }

  // 4. Family group size warning
  const groupCounts = new Map<string, number>();
  for (const g of eligibleGuests) {
    if (g.group_id) {
      groupCounts.set(g.group_id, (groupCounts.get(g.group_id) ?? 0) + 1);
    }
  }
  const oversizedGroups = Array.from(groupCounts.entries()).filter(
    ([, count]) => count > data.plan.seats_per_unit
  );
  if (oversizedGroups.length > 0) {
    checks.push({
      code: "OVERSIZED_GROUP",
      title: "Family group unit fit",
      status: "WARN",
      detail: `Group(s) ${oversizedGroups.map(([id, c]) => `${id} (${c})`).join(", ")} exceed ${data.plan.seats_per_unit} seats/unit and will span multiple units.`,
    });
  } else {
    checks.push({
      code: "OVERSIZED_GROUP",
      title: "Family group unit fit",
      status: "PASS",
      detail: "All family groups fit within a single unit.",
    });
  }

  // 5. Separation rules & current assignment integrity
  let sepConflictDetail = "";
  const unitGuests = new Map<number, string[]>();
  for (const a of data.assignments) {
    const s = seatById.get(a.seat_id);
    const g = guestById.get(a.guest_id);
    if (s && g?.group_id) {
      const list = unitGuests.get(s.unit_id) ?? [];
      list.push(g.group_id.trim().toLowerCase());
      unitGuests.set(s.unit_id, list);
    }
  }
  for (const rule of data.separation_rules) {
    const g1Key = rule.g1_id.trim().toLowerCase();
    const g2Key = rule.g2_id.trim().toLowerCase();
    for (const [unitId, groupsInUnit] of unitGuests.entries()) {
      if (groupsInUnit.includes(g1Key) && groupsInUnit.includes(g2Key)) {
        sepConflictDetail = `Unit #${unitId} currently contains both "${rule.g1_id}" and "${rule.g2_id}".`;
        break;
      }
    }
    if (sepConflictDetail) break;
  }

  checks.push({
    code: "SEPARATION_RULES",
    title: "Separation rules check",
    status: sepConflictDetail ? "FAIL" : "PASS",
    detail:
      sepConflictDetail ||
      `${data.separation_rules.length} separation rule(s) verified with no conflicts.`,
  });

  // 5b. Verify current assignments satisfy RSVP eligibility, accessibility & explicit warm-seat requirements
  let assignmentConstraintViolation = "";
  for (const a of data.assignments) {
    const s = seatById.get(a.seat_id);
    const g = guestById.get(a.guest_id);
    if (!s || !g) continue;
    if ((g.rsvp_status ?? "ACCEPTED") !== "ACCEPTED") {
      assignmentConstraintViolation = `${g.name} has RSVP status ${g.rsvp_status} and should not occupy a seat.`;
      break;
    }
    if (g.accessibility_required && !s.is_accessible) {
      assignmentConstraintViolation = `${g.name} requires an accessible seat, but Seat #${s.seat_number} (Unit #${s.unit_number}) is not accessible.`;
      break;
    }
    if (g.warm_seat_requirement && s.seat_type !== "WARM") {
      assignmentConstraintViolation = `${g.name} requires a WARM seat, but Seat #${s.seat_number} (Unit #${s.unit_number}) is ${s.seat_type}.`;
      break;
    }
  }
  if (assignmentConstraintViolation) {
    checks.push({
      code: "ASSIGNMENT_CONSTRAINTS",
      title: "Assigned seat constraint compliance",
      status: "FAIL",
      detail: assignmentConstraintViolation,
    });
  }

  // 6. Assignment completeness (required for final approval — all ACCEPTED guests must be assigned)
  const uniqueGuests = new Set(data.assignments.map((a) => a.guest_id)).size;
  const uniqueSeats = new Set(data.assignments.map((a) => a.seat_id)).size;
  const hasDuplicates =
    uniqueGuests !== assignedCount || uniqueSeats !== assignedCount;
  const eligibleAssignedCount = data.assignments.filter((a) => {
    const g = guestById.get(a.guest_id);
    return g && (g.rsvp_status ?? "ACCEPTED") === "ACCEPTED";
  }).length;

  if (hasDuplicates) {
    checks.push({
      code: "ASSIGNMENT_INTEGRITY",
      title: "Assignment uniqueness",
      status: "FAIL",
      detail: "Duplicate guest or seat assignment detected.",
    });
  } else if (eligibleCount === 0 || eligibleAssignedCount < eligibleCount) {
    checks.push({
      code: "ASSIGNMENT_COMPLETENESS",
      title: "All accepted guests assigned",
      status: "WARN",
      detail: `${eligibleAssignedCount} of ${eligibleCount} accepted guest(s) are currently assigned. Generate or assign remaining guests before final approval.`,
    });
  } else {
    checks.push({
      code: "ASSIGNMENT_COMPLETENESS",
      title: "All accepted guests assigned",
      status: "PASS",
      detail: `All ${eligibleCount} accepted guest(s) have unique seat assignments.`,
    });
  }

  // 7. Optimizer availability
  checks.push({
    code: "OPTIMIZER_SERVICE",
    title: "Python OR-Tools optimizer",
    status: optimizerReachable ? "PASS" : "WARN",
    detail: optimizerReachable
      ? "Stateless OR-Tools optimizer service is healthy and reachable."
      : "Python optimizer service is unreachable right now (required to run auto-generation).",
  });

  const preOptimizeBlockers = checks.filter(
    (c) =>
      c.status === "FAIL" &&
      ["GUEST_COUNT", "CAPACITY", "ACCESSIBILITY", "WARM_SEAT", "WARM_SEAT_ACCESSIBLE"].includes(c.code)
  );
  const approvalBlockers = checks.filter(
    (c) =>
      c.status === "FAIL" ||
      (c.code === "ASSIGNMENT_COMPLETENESS" && c.status !== "PASS")
  );

  return {
    pre_optimize_ready: preOptimizeBlockers.length === 0,
    approval_ready: approvalBlockers.length === 0 && eligibleCount > 0,
    optimizer_reachable: optimizerReachable,
    checks,
    summary: {
      total_guests: totalGuests,
      accepted_guests: eligibleCount,
      pending_guests: pendingGuestsCount,
      declined_guests: declinedGuestsCount,
      total_capacity: totalCapacity,
      assigned_guests: eligibleAssignedCount,
      unassigned_guests: Math.max(0, eligibleCount - eligibleAssignedCount),
      accessible_guests: accessibleGuests.length,
      accessible_seats: accessibleSeats.length,
      separation_rules: data.separation_rules.length,
    },
  };
}

export async function validateWorkspace(rawId: string): Promise<ValidationReport> {
  const data = await getWorkspace(rawId);
  const optimizerUrl = (process.env.OPTIMIZER_URL || "http://127.0.0.1:8000").replace(
    /\/$/,
    ""
  );
  let optimizerReachable = false;
  try {
    const res = await fetch(`${optimizerUrl}/api/health`, {
      signal: AbortSignal.timeout(2500),
    });
    optimizerReachable = res.ok;
  } catch {
    optimizerReachable = false;
  }
  return evaluatePlanDiagnostics(data, optimizerReachable);
}
