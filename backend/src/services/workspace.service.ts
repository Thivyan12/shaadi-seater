import prisma from "../config/database";
import { parseGuestFile } from "./guest-parser";
import {
  getFileStorageService,
  type SavedFileResult,
} from "./storage.service";

const planId = (value: string) => {
  const id = Number(value);
  if (!Number.isInteger(id) || id < 1) throw new Error("Invalid plan ID.");
  return id;
};

const assertEditable = async (id: number) => {
  const plan = await prisma.seatingPlan.findUnique({ where: { planId: id } });
  if (!plan) throw Object.assign(new Error("Seating plan not found."), { status: 404 });
  if (plan.status === "APPROVED" || plan.status === "ARCHIVED")
    throw Object.assign(new Error("This plan is locked. Reopen it before making changes."), { status: 409 });
  return plan;
};

export async function getWorkspace(rawId: string) {
  const id = planId(rawId);
  const plan = await prisma.seatingPlan.findUnique({
    where: { planId: id },
    include: {
      guests: { orderBy: [{ groupId: "asc" }, { name: "asc" }] },
      venueUnits: { orderBy: { unitNumber: "asc" }, include: {
        seats: { orderBy: { seatNumber: "asc" }, include: { assignments: true } }
      }},
      assignments: true,
      separatedGroups: true,
    },
  });
  if (!plan) throw Object.assign(new Error("Seating plan not found."), { status: 404 });
  return {
    plan: {
      plan_id: plan.planId, plan_name: plan.planName, plan_no: plan.planNo,
      arrangement_type: plan.arrangementType, total_guests: plan.totalGuests,
      unit_count: plan.unitCount, seats_per_unit: plan.seatsPerUnit,
      total_capacity: plan.totalCapacity, section_count: plan.sectionCount,
      status: plan.status, accessibility_config_source: plan.accessibilityConfigSource,
      created_at: plan.createdAt, updated_at: plan.updatedAt,
    },
    guests: plan.guests.map(g => ({
      guest_id: g.guestId, name: g.name, group_id: g.groupId, age: g.age,
      priority: g.priority, rsvp_status: g.rsvpStatus, mobile_number: g.mobileNumber,
      accessibility_required: g.accessibilityRequired,
      warm_seat_requirement: g.warmSeatRequirement,
    })),
    units: plan.venueUnits.map(u => ({
      unit_id: u.unitId, unit_number: u.unitNumber, unit_type: u.unitType,
      section_number: u.sectionNumber, capacity: u.capacity,
      seats: u.seats.map(s => ({
        seat_id: s.seatId, seat_number: s.seatNumber,
        is_accessible: s.isAccessible, seat_type: s.seatType,
        assigned_guest_id: s.assignments[0]?.guestId ?? null,
      })),
    })),
    assignments: plan.assignments.map(a => ({
      assignment_id: a.assignmentId, guest_id: a.guestId, seat_id: a.seatId,
      source: a.assignmentSource, is_locked: a.isLocked,
    })),
    separation_rules: plan.separatedGroups.map(r => ({
      rule_id: r.ruleId,
      g1_id: r.g1Id,
      g2_id: r.g2Id,
      separation_scope: r.separationScope,
      rule_strength: r.ruleStrength,
    })),
  };
}

export async function updateGuest(rawId: string, rawGuestId: string, body: any) {
  const id = planId(rawId), guestId = Number(rawGuestId);
  await assertEditable(id);
  const guest = await prisma.guest.findFirst({ where: { guestId, planId: id } });
  if (!guest) throw Object.assign(new Error("Guest not found."), { status: 404 });
  const data: any = {};
  if (body.name !== undefined) data.name = String(body.name).trim();
  if (body.group_id !== undefined) data.groupId = body.group_id ? String(body.group_id).trim() : null;
  if (body.age !== undefined) {
    const age = body.age === null || body.age === "" ? null : Number(body.age);
    if (age !== null && (!Number.isInteger(age) || age < 0 || age > 120)) throw new Error("Age must be between 0 and 120.");
    data.age = age;
  }
  if (body.priority !== undefined) {
    if (!["HIGH", "MEDIUM"].includes(body.priority)) throw new Error("Priority must be HIGH or MEDIUM.");
    data.priority = body.priority;
  }
  if (body.rsvp_status !== undefined) {
    if (!["ACCEPTED", "DECLINED", "PENDING"].includes(body.rsvp_status)) {
      throw new Error("RSVP status must be ACCEPTED, DECLINED, or PENDING.");
    }
    data.rsvpStatus = body.rsvp_status;
  }
  if (body.mobile_number !== undefined) data.mobileNumber = body.mobile_number || null;
  if (body.accessibility_required !== undefined) data.accessibilityRequired = Boolean(body.accessibility_required);
  if (body.warm_seat_requirement !== undefined) data.warmSeatRequirement = Boolean(body.warm_seat_requirement);
  if (!data.name && body.name !== undefined) throw new Error("Guest name is required.");

  const updated = await prisma.$transaction(async (tx) => {
    if (data.rsvpStatus && data.rsvpStatus !== "ACCEPTED") {
      await tx.seatAssignment.deleteMany({ where: { planId: id, guestId } });
    }
    await tx.seatingPlan.update({ where: { planId: id }, data: { status: "DRAFT" } });
    return tx.guest.update({ where: { guestId }, data });
  });
  return {
    guest_id: updated.guestId,
    name: updated.name,
    group_id: updated.groupId,
    rsvp_status: updated.rsvpStatus,
  };
}

export async function addGuest(rawId: string, body: any) {
  const id = planId(rawId), plan = await assertEditable(id);
  const name = String(body.name ?? "").trim();
  if (!name) throw Object.assign(new Error("Guest name is required."), { status: 400 });
  const rsvpStatus =
    body.rsvp_status && ["ACCEPTED", "DECLINED", "PENDING"].includes(body.rsvp_status)
      ? body.rsvp_status
      : "ACCEPTED";
  if (rsvpStatus === "ACCEPTED") {
    const acceptedCount = await prisma.guest.count({
      where: { planId: id, rsvpStatus: "ACCEPTED" },
    });
    if (acceptedCount >= plan.totalCapacity) {
      throw Object.assign(new Error("Venue capacity is full for accepted guests."), { status: 409 });
    }
  }
  const age = body.age === undefined || body.age === null || body.age === "" ? null : Number(body.age);
  if (age !== null && (!Number.isInteger(age) || age < 0 || age > 120)) {
    throw Object.assign(new Error("Age must be between 0 and 120."), { status: 400 });
  }
  const groupId = body.group_id ? String(body.group_id).trim() : null;
  const duplicate = await prisma.guest.findFirst({
    where: {
      planId: id,
      name: { equals: name, mode: "insensitive" },
      groupId: groupId ?? null,
    },
  });
  if (duplicate) {
    throw Object.assign(
      new Error(`Guest "${name}" already exists${groupId ? ` in group "${groupId}"` : ""}.`),
      { status: 409 }
    );
  }
  const rawSepTargets =
    typeof body.separation_group === "string"
      ? body.separation_group
          .split(/[,;]/)
          .map((s: string) => s.trim())
          .filter(Boolean)
      : [];

  let newSeparationPairs: Array<{ g1Id: string; g2Id: string }> = [];
  if (rawSepTargets.length > 0) {
    if (!groupId) {
      throw Object.assign(
        new Error("Cannot specify separation_group without a group_id."),
        { status: 400 }
      );
    }
    const existingGuests = await prisma.guest.findMany({
      where: { planId: id, groupId: { not: null } },
      select: { groupId: true },
    });
    const canonicalByLower = new Map<string, string>();
    for (const g of existingGuests) {
      if (g.groupId && !canonicalByLower.has(g.groupId.toLowerCase())) {
        canonicalByLower.set(g.groupId.toLowerCase(), g.groupId);
      }
    }
    if (!canonicalByLower.has(groupId.toLowerCase())) {
      canonicalByLower.set(groupId.toLowerCase(), groupId);
    }
    const existingRules = await prisma.separatedGroup.findMany({
      where: { planId: id },
      select: { g1Id: true, g2Id: true },
    });
    const existingPairKeys = new Set(
      existingRules.map((r) => {
        const [a, b] =
          r.g1Id.toLowerCase() <= r.g2Id.toLowerCase()
            ? [r.g1Id.toLowerCase(), r.g2Id.toLowerCase()]
            : [r.g2Id.toLowerCase(), r.g1Id.toLowerCase()];
        return `${a}::${b}`;
      })
    );
    const srcCanonical = canonicalByLower.get(groupId.toLowerCase()) ?? groupId;
    const pendingMap = new Map<string, { g1Id: string; g2Id: string }>();
    for (const target of rawSepTargets) {
      if (target.toLowerCase() === groupId.toLowerCase()) {
        throw Object.assign(
          new Error(`Group "${srcCanonical}" cannot be separated from itself.`),
          { status: 400 }
        );
      }
      const targetCanonical = canonicalByLower.get(target.toLowerCase());
      if (!targetCanonical) {
        throw Object.assign(
          new Error(`Separation target group "${target}" does not exist in this plan.`),
          { status: 400 }
        );
      }
      const [g1Id, g2Id] =
        srcCanonical.toLowerCase() <= targetCanonical.toLowerCase()
          ? [srcCanonical, targetCanonical]
          : [targetCanonical, srcCanonical];
      const key = `${g1Id.toLowerCase()}::${g2Id.toLowerCase()}`;
      if (!existingPairKeys.has(key) && !pendingMap.has(key)) {
        pendingMap.set(key, { g1Id, g2Id });
      }
    }
    newSeparationPairs = Array.from(pendingMap.values());
  }

  const guest = await prisma.$transaction(async tx => {
    const created = await tx.guest.create({
      data: {
        planId: id,
        name,
        groupId,
        age,
        priority: body.priority === "HIGH" ? "HIGH" : "MEDIUM",
        rsvpStatus,
        mobileNumber: body.mobile_number ? String(body.mobile_number).trim() : null,
        accessibilityRequired: Boolean(body.accessibility_required),
        warmSeatRequirement: Boolean(body.warm_seat_requirement),
      },
    });
    if (newSeparationPairs.length > 0) {
      await tx.separatedGroup.createMany({
        data: newSeparationPairs.map((pair) => ({
          planId: id,
          g1Id: pair.g1Id,
          g2Id: pair.g2Id,
          separationScope: plan.arrangementType,
          ruleStrength: "HARD" as const,
        })),
        skipDuplicates: true,
      });
    }
    await tx.seatingPlan.update({
      where: { planId: id },
      data: { totalGuests: { increment: 1 }, status: "DRAFT" },
    });
    return created;
  });
  return { guest_id: guest.guestId, name: guest.name };
}

export async function deleteGuest(rawId: string, rawGuestId: string) {
  const id = planId(rawId), guestId = Number(rawGuestId);
  await assertEditable(id);
  const guest = await prisma.guest.findFirst({ where: { guestId, planId: id } });
  if (!guest) throw Object.assign(new Error("Guest not found."), { status: 404 });
  await prisma.$transaction([
    prisma.seatAssignment.deleteMany({ where: { planId: id, guestId } }),
    prisma.guest.delete({ where: { guestId } }),
    prisma.seatingPlan.update({ where: { planId: id }, data: { totalGuests: { decrement: 1 }, status: "DRAFT" } }),
  ]);
  return { success: true };
}

export async function setZones(rawId: string, body: any) {
  const id = planId(rawId); await assertEditable(id);
  const warm = Array.isArray(body.warm_seat_ids) ? body.warm_seat_ids.map(Number) : [];
  const cold = Array.isArray(body.cold_seat_ids) ? body.cold_seat_ids.map(Number) : [];
  if (new Set([...warm, ...cold]).size !== warm.length + cold.length) throw new Error("A seat cannot be both warm and cold.");
  const ids = [...warm, ...cold];
  const seats = await prisma.seat.findMany({ where: { seatId: { in: ids }, unit: { planId: id } }, select: { seatId: true } });
  if (seats.length !== ids.length) throw new Error("One or more seats do not belong to this plan.");
  await prisma.$transaction([
    prisma.seat.updateMany({ where: { seatId: { in: warm } }, data: { seatType: "WARM", zoneSource: "ORGANISER_SELECTED" } }),
    prisma.seat.updateMany({ where: { seatId: { in: cold } }, data: { seatType: "COLD", zoneSource: "ORGANISER_SELECTED" } }),
    prisma.seat.updateMany({ where: { unit: { planId: id }, seatId: { notIn: ids } }, data: { seatType: "UNKNOWN", zoneSource: "NONE" } }),
    prisma.seatingPlan.update({ where: { planId: id }, data: { status: "DRAFT" } }),
  ]);
  return { success: true, warm_count: warm.length, cold_count: cold.length };
}

async function assertSeatCompatibleForGuest(
  id: number,
  guest: { guestId: number; name: string; groupId: string | null; accessibilityRequired: boolean; warmSeatRequirement: boolean },
  seat: { seatId: number; unitId: number; isAccessible: boolean; seatType: string },
  excludeGuestIds: number[] = []
) {
  if (guest.accessibilityRequired && !seat.isAccessible) {
    throw Object.assign(new Error(`${guest.name} requires an accessible seat.`), { status: 422 });
  }
  if (guest.warmSeatRequirement && seat.seatType !== "WARM") {
    throw Object.assign(new Error(`${guest.name} requires a warm-zone seat.`), { status: 422 });
  }
  if (guest.groupId) {
    const guestGroupLower = guest.groupId.trim().toLowerCase();
    const rules = await prisma.separatedGroup.findMany({
      where: {
        planId: id,
        OR: [
          { g1Id: { equals: guest.groupId, mode: "insensitive" } },
          { g2Id: { equals: guest.groupId, mode: "insensitive" } },
        ],
      },
    });
    if (rules.length > 0) {
      const forbiddenGroups = new Set(
        rules.map((r) =>
          r.g1Id.trim().toLowerCase() === guestGroupLower
            ? r.g2Id.trim().toLowerCase()
            : r.g1Id.trim().toLowerCase()
        )
      );
      const unitOccupants = await prisma.seatAssignment.findMany({
        where: {
          planId: id,
          seat: { unitId: seat.unitId },
          guestId: { notIn: [guest.guestId, ...excludeGuestIds] },
        },
        include: { guest: { select: { name: true, groupId: true } } },
      });
      const conflict = unitOccupants.find(
        (occ) =>
          occ.guest.groupId &&
          forbiddenGroups.has(occ.guest.groupId.trim().toLowerCase())
      );
      if (conflict) {
        throw Object.assign(
          new Error(
            `Separation rule violated: group "${guest.groupId}" cannot share a unit with group "${conflict.guest.groupId}" (${conflict.guest.name}).`
          ),
          { status: 422 }
        );
      }
    }
  }
}

export async function manualAssign(rawId: string, body: any) {
  const id = planId(rawId);
  await assertEditable(id);
  const guestId = Number(body.guest_id);
  const seatId = body.seat_id === null || body.seat_id === undefined ? null : Number(body.seat_id);
  const guest = await prisma.guest.findFirst({ where: { guestId, planId: id } });
  if (!guest) throw Object.assign(new Error("Guest not found."), { status: 404 });

  const existingAssignment = await prisma.seatAssignment.findFirst({
    where: { planId: id, guestId },
  });
  if (existingAssignment?.isLocked) {
    throw Object.assign(
      new Error(`Assignment for "${guest.name}" is locked. Unlock it before moving or removing.`),
      { status: 409 }
    );
  }

  if (seatId === null) {
    await prisma.$transaction([
      prisma.seatAssignment.deleteMany({ where: { planId: id, guestId } }),
      prisma.seatingPlan.update({ where: { planId: id }, data: { status: "DRAFT" } }),
    ]);
    return { success: true };
  }

  if (guest.rsvpStatus !== "ACCEPTED") {
    throw Object.assign(
      new Error(`${guest.name} has RSVP status ${guest.rsvpStatus} and cannot be assigned a seat.`),
      { status: 422 }
    );
  }

  const seat = await prisma.seat.findFirst({
    where: { seatId, unit: { planId: id } },
    include: { unit: true },
  });
  if (!seat) throw Object.assign(new Error("Seat does not belong to this plan."), { status: 404 });

  const seatOccupant = await prisma.seatAssignment.findFirst({
    where: { planId: id, seatId },
    include: { guest: { select: { name: true } } },
  });
  if (seatOccupant && seatOccupant.guestId !== guestId) {
    throw Object.assign(
      new Error(`Seat ${seat.seatNumber} is already occupied by ${seatOccupant.guest.name}. Drop directly onto a guest to swap, or unassign them first.`),
      { status: 409 }
    );
  }

  await assertSeatCompatibleForGuest(id, guest, seat);

  await prisma.$transaction(async tx => {
    await tx.seatAssignment.deleteMany({ where: { planId: id, guestId } });
    await tx.seatAssignment.create({
      data: { planId: id, guestId, seatId, assignmentSource: "MANUAL", isLocked: false },
    });
    await tx.seatingPlan.update({ where: { planId: id }, data: { status: "DRAFT" } });
  });
  return { success: true };
}

export async function swapAssignments(rawId: string, body: any) {
  const id = planId(rawId);
  await assertEditable(id);
  const guestIdA = Number(body.guest_id_a);
  const guestIdB = Number(body.guest_id_b);
  if (!Number.isInteger(guestIdA) || !Number.isInteger(guestIdB) || guestIdA === guestIdB) {
    throw Object.assign(new Error("Two distinct guest IDs are required to swap."), { status: 400 });
  }

  const [assignA, assignB] = await Promise.all([
    prisma.seatAssignment.findFirst({
      where: { planId: id, guestId: guestIdA },
      include: { guest: true, seat: true },
    }),
    prisma.seatAssignment.findFirst({
      where: { planId: id, guestId: guestIdB },
      include: { guest: true, seat: true },
    }),
  ]);

  if (!assignA || !assignB) {
    throw Object.assign(new Error("Both guests must have active seat assignments to swap."), { status: 404 });
  }
  if (assignA.isLocked || assignB.isLocked) {
    throw Object.assign(new Error("Cannot swap locked assignments. Unlock both guests first."), { status: 409 });
  }

  await assertSeatCompatibleForGuest(id, assignA.guest, assignB.seat, [guestIdB]);
  await assertSeatCompatibleForGuest(id, assignB.guest, assignA.seat, [guestIdA]);

  await prisma.$transaction(async tx => {
    await tx.seatAssignment.deleteMany({
      where: { planId: id, guestId: { in: [guestIdA, guestIdB] } },
    });
    await tx.seatAssignment.createMany({
      data: [
        { planId: id, guestId: guestIdA, seatId: assignB.seatId, assignmentSource: "MANUAL", isLocked: false },
        { planId: id, guestId: guestIdB, seatId: assignA.seatId, assignmentSource: "MANUAL", isLocked: false },
      ],
    });
    await tx.seatingPlan.update({ where: { planId: id }, data: { status: "DRAFT" } });
  });

  return { success: true };
}

export async function toggleAssignmentLock(rawId: string, rawGuestId: string, body: any) {
  const id = planId(rawId);
  const guestId = Number(rawGuestId);
  await assertEditable(id);
  const existing = await prisma.seatAssignment.findFirst({ where: { planId: id, guestId } });
  if (!existing) {
    throw Object.assign(new Error("Guest does not have an active seat assignment to lock."), { status: 404 });
  }
  const isLocked = Boolean(body?.is_locked);
  await prisma.seatAssignment.update({
    where: { assignmentId: existing.assignmentId },
    data: { isLocked },
  });
  return { success: true, guest_id: guestId, is_locked: isLocked };
}


export async function importGuestsToPlan(rawId: string, file: Express.Multer.File) {
  const id = planId(rawId);
  const plan = await assertEditable(id);

  const [existing, existingRules] = await Promise.all([
    prisma.guest.findMany({
      where: { planId: id },
      select: { name: true, groupId: true },
    }),
    prisma.separatedGroup.findMany({
      where: { planId: id },
      select: { g1Id: true, g2Id: true },
    }),
  ]);

  const existingGroupIds = existing
    .map((g) => g.groupId)
    .filter((gid): gid is string => Boolean(gid));

  const parsed = await parseGuestFile(file, { existingGroupIds });
  if (parsed.errors.length > 0) {
    const first = parsed.errors[0];
    throw Object.assign(
      new Error(`Guest file validation failed on row ${first.row}: ${first.message}`),
      { status: 400 }
    );
  }

  const existingKeys = new Set(
    existing.map(g => `${g.name.toLowerCase()}::${(g.groupId ?? "").toLowerCase()}`)
  );

  const duplicates = parsed.rows.filter(r =>
    existingKeys.has(`${r.name.toLowerCase()}::${(r.groupId ?? "").toLowerCase()}`)
  );
  if (duplicates.length > 0) {
    throw Object.assign(
      new Error(`Duplicate guest "${duplicates[0].name}" already exists in this plan.`),
      { status: 409 }
    );
  }

  const existingAcceptedCount = await prisma.guest.count({
    where: { planId: id, rsvpStatus: "ACCEPTED" },
  });
  const importedAcceptedCount = parsed.rows.filter(
    (r) => r.rsvpStatus === "ACCEPTED"
  ).length;
  if (existingAcceptedCount + importedAcceptedCount > plan.totalCapacity) {
    throw Object.assign(
      new Error(
        `Importing ${importedAcceptedCount} accepted guest(s) would exceed venue capacity (${plan.totalCapacity}). Current accepted guests: ${existingAcceptedCount}.`
      ),
      { status: 409 }
    );
  }

  const existingPairKeys = new Set(
    existingRules.map((r) => {
      const [a, b] =
        r.g1Id.toLowerCase() <= r.g2Id.toLowerCase()
          ? [r.g1Id.toLowerCase(), r.g2Id.toLowerCase()]
          : [r.g2Id.toLowerCase(), r.g1Id.toLowerCase()];
      return `${a}::${b}`;
    })
  );

  const newSeparationRules = parsed.separationRules.filter((r) => {
    const key = `${r.g1Id.toLowerCase()}::${r.g2Id.toLowerCase()}`;
    return !existingPairKeys.has(key);
  });

  const storage = getFileStorageService();
  let uploadedFile: SavedFileResult | null = null;

  try {
    uploadedFile = await storage.save({
      buffer: Buffer.from(file.buffer),
      originalFilename: file.originalname,
      contentType: file.mimetype,
      planId: id,
      folder: "guest-data",
    });

    const saved = uploadedFile;

    await prisma.$transaction(async (tx) => {
      await tx.guest.createMany({
        data: parsed.rows.map((g) => ({
          planId: id,
          name: g.name,
          groupId: g.groupId,
          age: g.age,
          priority: g.priority,
          rsvpStatus: g.rsvpStatus,
          mobileNumber: g.mobileNumber,
          accessibilityRequired: g.accessibilityRequired,
          warmSeatRequirement: g.warmSeatRequirement,
        })),
      });
      if (newSeparationRules.length > 0) {
        await tx.separatedGroup.createMany({
          data: newSeparationRules.map((rule) => ({
            planId: id,
            g1Id: rule.g1Id,
            g2Id: rule.g2Id,
            separationScope: plan.arrangementType,
            ruleStrength: "HARD" as const,
          })),
          skipDuplicates: true,
        });
      }
      await tx.seatingPlan.update({
        where: { planId: id },
        data: { totalGuests: { increment: parsed.rows.length }, status: "DRAFT" },
      });
      await tx.uploadedFile.create({
        data: {
          planId: id,
          fileType: "GUEST_DATA",
          storageProvider: saved.storageProvider,
          storageKey: saved.storageKey,
          originalFilename: file.originalname,
          uploadStatus: "COMPLETED",
          rowCount: parsed.rows.length,
          validationSummary: {
            total_rows: parsed.totalRows,
            valid_count: parsed.rows.length,
            error_count: 0,
            separation_rule_count: newSeparationRules.length,
            detected_columns: parsed.detectedColumns,
          },
        },
      });
    });
  } catch (error) {
    if (uploadedFile) {
      const toDelete: SavedFileResult = uploadedFile;
      await getFileStorageService(toDelete.storageProvider)
        .delete(toDelete.storageKey)
        .catch((cleanupErr) => {
          console.error(
            `Failed to clean up ${toDelete.storageProvider} object "${toDelete.storageKey}" after guest import error:`,
            cleanupErr
          );
        });
    }
    throw error;
  }

  return {
    success: true,
    imported_count: parsed.rows.length,
    imported_separation_rules: newSeparationRules.length,
  };
}

export async function setAccessibility(rawId: string, body: any) {
  const id = planId(rawId);
  await assertEditable(id);
  const accessibleIds = Array.isArray(body.accessible_seat_ids)
    ? body.accessible_seat_ids.map(Number)
    : [];
  const uniqueIds = Array.from(new Set<number>(accessibleIds));
  if (uniqueIds.some(sid => !Number.isInteger(sid) || sid < 1)) {
    throw Object.assign(new Error("Invalid seat ID in accessible_seat_ids."), { status: 400 });
  }
  const seats = await prisma.seat.findMany({
    where: { seatId: { in: uniqueIds }, unit: { planId: id } },
    select: { seatId: true },
  });
  if (seats.length !== uniqueIds.length) {
    throw Object.assign(new Error("One or more seats do not belong to this plan."), { status: 400 });
  }
  await prisma.$transaction([
    prisma.seat.updateMany({
      where: { seatId: { in: uniqueIds } },
      data: { isAccessible: true, accessibilitySource: "ORGANISER" },
    }),
    prisma.seat.updateMany({
      where: { unit: { planId: id }, seatId: { notIn: uniqueIds } },
      data: { isAccessible: false, accessibilitySource: "DEFAULT" },
    }),
    prisma.seatingPlan.update({
      where: { planId: id },
      data: { accessibilityConfigSource: "ORGANISER", status: "DRAFT" },
    }),
  ]);
  return { success: true, accessible_count: uniqueIds.length };
}

export async function updateVenueLayout(rawId: string, body: any) {
  const id = planId(rawId);
  const plan = await assertEditable(id);
  const arrangement = body.arrangement_type as "ROW" | "TABLE";
  if (!["ROW", "TABLE"].includes(arrangement)) {
    throw Object.assign(new Error("Arrangement type must be ROW or TABLE."), { status: 400 });
  }
  const unitCount = Number(body.unit_count);
  const seatsPerUnit = Number(body.seats_per_unit);
  const sectionCount = Number(body.section_count ?? 1);

  if (!Number.isInteger(unitCount) || unitCount < 1 || unitCount > 500) {
    throw Object.assign(new Error("Unit count must be an integer between 1 and 500."), { status: 400 });
  }
  if (!Number.isInteger(seatsPerUnit) || seatsPerUnit < 1 || seatsPerUnit > 100) {
    throw Object.assign(new Error("Seats per unit must be an integer between 1 and 100."), { status: 400 });
  }
  if (!Number.isInteger(sectionCount) || sectionCount < 1 || sectionCount > unitCount) {
    throw Object.assign(new Error("Section count must be between 1 and the unit count."), { status: 400 });
  }

  const newCapacity = unitCount * seatsPerUnit;
  const acceptedGuestsCount = await prisma.guest.count({
    where: { planId: id, rsvpStatus: "ACCEPTED" },
  });
  if (newCapacity < acceptedGuestsCount) {
    throw Object.assign(
      new Error(`New capacity (${newCapacity}) cannot be less than accepted guest count (${acceptedGuestsCount}).`),
      { status: 409 }
    );
  }

  await prisma.$transaction(async tx => {
    await tx.seatAssignment.deleteMany({ where: { planId: id } });
    await tx.venueUnit.deleteMany({ where: { planId: id } });

    const units = await Promise.all(
      Array.from({ length: unitCount }, (_, i) =>
        tx.venueUnit.create({
          data: {
            planId: id,
            unitType: arrangement,
            unitNumber: i + 1,
            capacity: seatsPerUnit,
            frontRank: i,
            sectionNumber: Math.min(
              sectionCount,
              Math.floor((i * sectionCount) / unitCount) + 1
            ),
          },
          select: { unitId: true },
        })
      )
    );

    await tx.seat.createMany({
      data: units.flatMap(unit =>
        Array.from({ length: seatsPerUnit }, (_, i) => ({
          unitId: unit.unitId,
          seatNumber: i + 1,
          isAccessible: false,
          accessibilitySource: "DEFAULT" as const,
          seatType: "UNKNOWN" as const,
          zoneSource: "NONE" as const,
        }))
      ),
    });

    await tx.separatedGroup.updateMany({
      where: { planId: id },
      data: { separationScope: arrangement },
    });

    await tx.seatingPlan.update({
      where: { planId: id },
      data: {
        arrangementType: arrangement,
        unitCount,
        seatsPerUnit,
        totalCapacity: newCapacity,
        sectionCount,
        status: "DRAFT",
      },
    });
  });

  return {
    success: true,
    arrangement_type: arrangement,
    unit_count: unitCount,
    seats_per_unit: seatsPerUnit,
    total_capacity: newCapacity,
    section_count: sectionCount,
  };
}

export async function addSeparationRule(rawId: string, body: any) {
  const id = planId(rawId);
  await assertEditable(id);
  const g1 = String(body.g1_id ?? "").trim();
  const g2 = String(body.g2_id ?? "").trim();
  const scope = body.separation_scope === "ROW" ? "ROW" : "TABLE";

  if (!g1 || !g2) {
    throw Object.assign(new Error("Both group IDs are required."), { status: 400 });
  }
  if (g1.toLowerCase() === g2.toLowerCase()) {
    throw Object.assign(new Error("A group cannot be separated from itself."), { status: 400 });
  }

  const existing = await prisma.separatedGroup.findFirst({
    where: {
      planId: id,
      OR: [
        { g1Id: g1, g2Id: g2 },
        { g1Id: g2, g2Id: g1 },
      ],
    },
  });
  if (existing) {
    throw Object.assign(new Error("A separation rule between these two groups already exists."), { status: 409 });
  }

  const [created] = await prisma.$transaction([
    prisma.separatedGroup.create({
      data: {
        planId: id,
        g1Id: g1,
        g2Id: g2,
        separationScope: scope,
        ruleStrength: "HARD",
      },
    }),
    prisma.seatingPlan.update({
      where: { planId: id },
      data: { status: "DRAFT" },
    }),
  ]);

  return {
    rule_id: created.ruleId,
    g1_id: created.g1Id,
    g2_id: created.g2Id,
    separation_scope: created.separationScope,
    rule_strength: created.ruleStrength,
  };
}

export async function deleteSeparationRule(rawId: string, rawRuleId: string) {
  const id = planId(rawId);
  const ruleId = Number(rawRuleId);
  await assertEditable(id);
  const rule = await prisma.separatedGroup.findFirst({ where: { ruleId, planId: id } });
  if (!rule) {
    throw Object.assign(new Error("Separation rule not found."), { status: 404 });
  }
  await prisma.$transaction([
    prisma.separatedGroup.delete({ where: { ruleId } }),
    prisma.seatingPlan.update({ where: { planId: id }, data: { status: "DRAFT" } }),
  ]);
  return { success: true };
}
