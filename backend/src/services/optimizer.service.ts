import prisma from "../config/database";

const optimizerUrl = (process.env.OPTIMIZER_URL || "http://127.0.0.1:8000").replace(/\/$/, "");

export type SeatSnapshot = {
  seat_id: number;
  unit_number: number;
  seat_number: number;
  label: string;
};

export type AssignmentComparisonRow = {
  guest_id: number;
  guest_name: string;
  group_id: string | null;
  priority: string;
  previous_seat: SeatSnapshot | null;
  new_seat: SeatSnapshot | null;
  status: "LOCKED" | "UNCHANGED" | "MOVED" | "NEWLY_ASSIGNED";
  reason: string;
};

export function buildAssignmentComparison(
  guests: Array<{ guestId: number; name: string; groupId: string | null; priority: string }>,
  seatLookup: Map<number, SeatSnapshot>,
  previousMap: Map<number, { seatId: number; isLocked: boolean }>,
  newMap: Map<number, { seatId: number; isLocked: boolean }>
): AssignmentComparisonRow[] {
  return guests.map((g) => {
    const prev = previousMap.get(g.guestId);
    const next = newMap.get(g.guestId);
    const prevSeat = prev ? seatLookup.get(prev.seatId) ?? null : null;
    const nextSeat = next ? seatLookup.get(next.seatId) ?? null : null;

    let status: AssignmentComparisonRow["status"] = "UNCHANGED";
    let reason = "Retained previous seat";

    if (next?.isLocked) {
      status = "LOCKED";
      reason = "Locked assignment preserved";
    } else if (!prevSeat && nextSeat) {
      status = "NEWLY_ASSIGNED";
      reason = g.groupId
        ? `Newly seated with group "${g.groupId}"`
        : "Newly assigned by optimizer";
    } else if (prevSeat && nextSeat && prevSeat.seat_id !== nextSeat.seat_id) {
      status = "MOVED";
      reason =
        prevSeat.unit_number !== nextSeat.unit_number
          ? `Rebalanced from ${prevSeat.label} to ${nextSeat.label} for family grouping or constraints`
          : `Adjusted within unit from ${prevSeat.label} to ${nextSeat.label}`;
    }

    return {
      guest_id: g.guestId,
      guest_name: g.name,
      group_id: g.groupId,
      priority: g.priority,
      previous_seat: prevSeat,
      new_seat: nextSeat,
      status,
      reason,
    };
  });
}

export type OptimizerValidationContext = {
  guests: Array<{
    guestId: number;
    name: string;
    groupId: string | null;
    rsvpStatus?: string;
    accessibilityRequired: boolean;
    warmSeatRequirement: boolean;
  }>;
  seats: Array<{
    seatId: number;
    unitId: number;
    seatType: string;
    isAccessible: boolean;
  }>;
  separatedGroups: Array<{
    g1Id: string;
    g2Id: string;
    separationScope: string;
  }>;
};

export function selectEligibleGuestsForOptimizer<
  T extends { rsvpStatus?: string | null }
>(guests: T[]): T[] {
  return guests.filter((g) => (g.rsvpStatus ?? "ACCEPTED") === "ACCEPTED");
}

export function validateAssignmentsAgainstConstraints(
  ctx: OptimizerValidationContext,
  assignments: Array<{ guestId: number; seatId: number }>
): string[] {
  const errors: string[] = [];
  const guestMap = new Map(ctx.guests.map((g) => [g.guestId, g]));
  const seatMap = new Map(ctx.seats.map((s) => [s.seatId, s]));
  const unitGroups = new Map<number, Set<string>>();

  const seenGuests = new Set<number>();
  const seenSeats = new Set<number>();

  for (const a of assignments) {
    if (seenGuests.has(a.guestId)) {
      errors.push(`Duplicate assignment for guest ${a.guestId}.`);
    }
    if (seenSeats.has(a.seatId)) {
      errors.push(`Duplicate assignment for seat ${a.seatId}.`);
    }
    seenGuests.add(a.guestId);
    seenSeats.add(a.seatId);

    const g = guestMap.get(a.guestId);
    const s = seatMap.get(a.seatId);
    if (!g || !s) {
      errors.push(`Invalid guest (${a.guestId}) or seat (${a.seatId}) reference.`);
      continue;
    }
    if (g.rsvpStatus && g.rsvpStatus !== "ACCEPTED") {
      errors.push(
        `Guest "${g.name}" has RSVP status ${g.rsvpStatus} and is not eligible for seat assignment.`
      );
    }
    if (g.accessibilityRequired && !s.isAccessible) {
      errors.push(`Guest "${g.name}" requires an accessible seat, but seat ${s.seatId} is not accessible.`);
    }
    if (g.warmSeatRequirement && s.seatType !== "WARM") {
      errors.push(`Guest "${g.name}" requires a WARM seat, but seat ${s.seatId} is ${s.seatType}.`);
    }
    if (g.groupId) {
      const set = unitGroups.get(s.unitId) ?? new Set<string>();
      set.add(g.groupId.trim().toLowerCase());
      unitGroups.set(s.unitId, set);
    }
  }

  for (const rule of ctx.separatedGroups) {
    const g1Key = rule.g1Id.trim().toLowerCase();
    const g2Key = rule.g2Id.trim().toLowerCase();
    for (const [unitId, groups] of unitGroups.entries()) {
      if (groups.has(g1Key) && groups.has(g2Key)) {
        errors.push(
          `Separation rule violated on unit ${unitId}: groups "${rule.g1Id}" and "${rule.g2Id}" cannot share the same ${rule.separationScope.toLowerCase()}.`
        );
      }
    }
  }

  return errors;
}

export async function generateAssignments(rawId: string, timeLimit = 30) {
  const id = Number(rawId);
  if (!Number.isInteger(id) || id < 1) throw new Error("Invalid plan ID.");

  const plan = await prisma.seatingPlan.findUnique({
    where: { planId: id },
    include: {
      guests: true,
      venueUnits: { include: { seats: true } },
      assignments: true,
      separatedGroups: true,
    },
  });
  if (!plan) throw Object.assign(new Error("Seating plan not found."), { status: 404 });
  if (plan.status === "APPROVED" || plan.status === "ARCHIVED") {
    throw Object.assign(new Error("This plan is locked."), { status: 409 });
  }

  const unitLabelPrefix = plan.arrangementType === "ROW" ? "Row" : "Table";
  const seatLookup = new Map<number, SeatSnapshot>();
  const seatUnitMap = new Map<number, number>();
  for (const u of plan.venueUnits) {
    for (const s of u.seats) {
      seatUnitMap.set(s.seatId, u.unitId);
      seatLookup.set(s.seatId, {
        seat_id: s.seatId,
        unit_number: u.unitNumber,
        seat_number: s.seatNumber,
        label: `${unitLabelPrefix} ${u.unitNumber} · Seat ${s.seatNumber}`,
      });
    }
  }

  const previousMap = new Map<number, { seatId: number; isLocked: boolean }>();
  for (const a of plan.assignments) {
    previousMap.set(a.guestId, { seatId: a.seatId, isLocked: a.isLocked });
  }

  const eligibleGuests = selectEligibleGuestsForOptimizer(plan.guests);
  const eligibleGuestIds = new Set(eligibleGuests.map((g) => g.guestId));

  // Preserve only valid locked assignments for ACCEPTED guests
  const lockedAssignments = plan.assignments.filter(
    (a) => a.isLocked && eligibleGuestIds.has(a.guestId)
  );
  const lockedGuestIds = new Set(lockedAssignments.map((a) => a.guestId));
  const lockedSeatIds = new Set(lockedAssignments.map((a) => a.seatId));

  const guestById = new Map(plan.guests.map((g) => [g.guestId, g]));
  const lockedUnitGroups: Record<string, string[]> = {};
  for (const a of lockedAssignments) {
    const g = guestById.get(a.guestId);
    const uId = seatUnitMap.get(a.seatId);
    if (g?.groupId && uId !== undefined) {
      const key = String(uId);
      lockedUnitGroups[key] = lockedUnitGroups[key] ?? [];
      if (!lockedUnitGroups[key].includes(g.groupId)) {
        lockedUnitGroups[key].push(g.groupId);
      }
    }
  }

  const unlockedGuests = eligibleGuests.filter((g) => !lockedGuestIds.has(g.guestId));
  const guests = unlockedGuests.map((g) => ({
    guest_id: String(g.guestId),
    name: g.name,
    group_id: g.groupId,
    family_id: g.groupId || `guest-${g.guestId}`,
    age: g.age,
    priority: g.priority,
    accessibility_required: g.accessibilityRequired,
    accessibility_requirement: g.accessibilityRequired,
    warm_seat_requirement: g.warmSeatRequirement,
    rsvp_status: "attending",
  }));

  const seats = plan.venueUnits.flatMap((u) =>
    u.seats
      .filter((s) => !lockedSeatIds.has(s.seatId))
      .map((s) => ({
        seat_id: String(s.seatId),
        unit_id: String(u.unitId),
        table_id: String(u.unitId),
        unit_number: u.unitNumber,
        seat_number: s.seatNumber,
        seat_type: s.seatType,
        is_accessible: s.isAccessible,
        accessible: s.isAccessible,
        front_rank: u.frontRank,
        cold_zone: s.seatType === "COLD",
        blocked: false,
      }))
  );

  const tables = plan.venueUnits.map((u) => ({
    table_id: String(u.unitId),
    unit_id: String(u.unitId),
    table_name: `${plan.arrangementType} ${u.unitNumber}`,
    unit_number: u.unitNumber,
    unit_type: u.unitType,
    capacity: u.capacity,
    front_rank: u.frontRank,
    row: u.sectionNumber - 1,
    section_number: u.sectionNumber,
    zone: "mixed",
    position: { x: u.unitNumber * 100, y: u.sectionNumber * 100 },
  }));

  const separated_groups = plan.separatedGroups.map((r) => ({
    rule_id: r.ruleId,
    g1_id: r.g1Id,
    g2_id: r.g2Id,
    separation_scope: r.separationScope,
    rule_strength: r.ruleStrength,
  }));

  const previous = Object.fromEntries(
    plan.assignments
      .filter((a) => !a.isLocked)
      .map((a) => [String(a.guestId), String(a.seatId)])
  );

  let optimizerResult: any = { status: "OPTIMAL", assignments: [], warnings: [], scores: {} };
  if (guests.length > 0) {
    let response: Response;
    try {
      response = await fetch(`${optimizerUrl}/internal/optimize`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          arrangement_type: plan.arrangementType,
          guests,
          seats,
          constraints: [],
          separated_groups,
          locked_unit_groups: lockedUnitGroups,
          previous,
          time_limit: timeLimit,
          tables,
        }),
        signal: AbortSignal.timeout((timeLimit + 10) * 1000),
      });
    } catch {
      throw Object.assign(
        new Error("Optimizer service is unavailable. Start the Python optimizer on port 8000."),
        { status: 502 }
      );
    }
    if (!response.ok) {
      throw Object.assign(new Error(`Optimizer returned HTTP ${response.status}.`), {
        status: 502,
      });
    }
    optimizerResult = await response.json();
    if (!["OPTIMAL", "FEASIBLE"].includes(optimizerResult.status)) {
      return optimizerResult;
    }
  }

  const solvedAssignments = Array.isArray(optimizerResult.assignments)
    ? optimizerResult.assignments
    : [];
  const validGuestIds = new Set(unlockedGuests.map((g) => String(g.guestId)));
  const validSeatIds = new Set(seats.map((s) => s.seat_id));

  if (
    solvedAssignments.length !== unlockedGuests.length ||
    solvedAssignments.some(
      (a: any) =>
        !validGuestIds.has(String(a.guest_id)) ||
        !validSeatIds.has(String(a.seat_id))
    )
  ) {
    throw Object.assign(
      new Error(
        "Optimizer returned an incomplete or invalid guest/seat reference; previous assignments were preserved."
      ),
      { status: 502 }
    );
  }

  if (
    new Set(solvedAssignments.map((a: any) => String(a.guest_id))).size !==
      solvedAssignments.length ||
    new Set(solvedAssignments.map((a: any) => String(a.seat_id))).size !==
      solvedAssignments.length
  ) {
    throw Object.assign(
      new Error(
        "Optimizer returned duplicate assignments; previous assignments were preserved."
      ),
      { status: 502 }
    );
  }

  const combinedData = [
    ...lockedAssignments.map((a) => ({
      planId: id,
      guestId: a.guestId,
      seatId: a.seatId,
      assignmentSource: a.assignmentSource,
      isLocked: true,
    })),
    ...solvedAssignments.map((a: any) => ({
      planId: id,
      guestId: Number(a.guest_id),
      seatId: Number(a.seat_id),
      assignmentSource: "AUTO" as const,
      isLocked: false,
    })),
  ];

  // Validate combined assignments against original PostgreSQL constraints before persisting
  const constraintViolations = validateAssignmentsAgainstConstraints(
    {
      guests: plan.guests,
      seats: plan.venueUnits.flatMap((u) =>
        u.seats.map((s) => ({
          seatId: s.seatId,
          unitId: u.unitId,
          seatType: s.seatType,
          isAccessible: s.isAccessible,
        }))
      ),
      separatedGroups: plan.separatedGroups,
    },
    combinedData.map((a) => ({ guestId: a.guestId, seatId: a.seatId }))
  );

  if (constraintViolations.length > 0) {
    throw Object.assign(
      new Error(
        `Optimizer returned assignments violating constraints (${constraintViolations[0]}); previous assignments were preserved.`
      ),
      { status: 502 }
    );
  }

  await prisma.$transaction(async (tx) => {
    await tx.seatAssignment.deleteMany({ where: { planId: id } });
    if (combinedData.length > 0) {
      await tx.seatAssignment.createMany({ data: combinedData });
    }
    await tx.seatingPlan.update({
      where: { planId: id },
      data: { status: "GENERATED" },
    });
  });

  const newMap = new Map<number, { seatId: number; isLocked: boolean }>();
  for (const row of combinedData) {
    newMap.set(row.guestId, { seatId: row.seatId, isLocked: row.isLocked });
  }

  const comparison = buildAssignmentComparison(
    eligibleGuests,
    seatLookup,
    previousMap,
    newMap
  );

  return {
    ...optimizerResult,
    assignments: combinedData.map((a) => ({
      guest_id: a.guestId,
      seat_id: a.seatId,
      is_locked: a.isLocked,
    })),
    comparison,
  };
}
