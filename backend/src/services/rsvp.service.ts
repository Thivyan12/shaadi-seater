import prisma from "../config/database";
import {
  parseGuestFile,
  type GuestRowValidationError,
  type ParsedGuestRow,
  type ParsedSeparationRule,
  type RsvpStatusValue,
} from "./guest-parser";
import {
  getFileStorageService,
  type SavedFileResult,
} from "./storage.service";

export type ExistingGuestRecord = {
  guestId: number;
  name: string;
  groupId: string | null;
  age: number | null;
  priority: "HIGH" | "MEDIUM";
  rsvpStatus: RsvpStatusValue;
  mobileNumber: string | null;
  accessibilityRequired: boolean;
  warmSeatRequirement: boolean;
};

export type ExistingSeparationRuleRecord = {
  g1Id: string;
  g2Id: string;
};

export type RsvpAmbiguity = {
  row: number;
  guest_name: string;
  field: "mobile_number" | "name_group";
  message: string;
  candidate_guest_ids: number[];
};

export type RsvpGuestUpdateItem = {
  guest_id: number;
  matched_by: "mobile_number" | "name_group";
  name: string;
  group_id: string | null;
  age: number | null;
  priority: "HIGH" | "MEDIUM";
  rsvp_status: RsvpStatusValue;
  previous_rsvp_status: RsvpStatusValue;
  mobile_number: string | null;
  accessibility_required: boolean;
  warm_seat_requirement: boolean;
  changes: string[];
};

export type RsvpGuestAddItem = {
  name: string;
  group_id: string | null;
  age: number | null;
  priority: "HIGH" | "MEDIUM";
  rsvp_status: RsvpStatusValue;
  mobile_number: string | null;
  accessibility_required: boolean;
  warm_seat_requirement: boolean;
};

export type RsvpGuestUnchangedItem = {
  guest_id: number;
  name: string;
  group_id: string | null;
  rsvp_status: RsvpStatusValue;
  source: "in_upload" | "retained_absent";
};

export type RsvpReconciliationResult = {
  toUpdate: RsvpGuestUpdateItem[];
  toAdd: RsvpGuestAddItem[];
  unchangedInUpload: RsvpGuestUnchangedItem[];
  retainedAbsent: RsvpGuestUnchangedItem[];
  ambiguities: RsvpAmbiguity[];
  errors: GuestRowValidationError[];
  newSeparationRules: ParsedSeparationRule[];
  totalGuestsAfter: number;
  activeAcceptedGuests: number;
  pendingGuests: number;
  declinedGuests: number;
  availableCapacity: number;
  requiredCapacity: number;
  capacitySufficient: boolean;
  additionalSeatsNeeded: number;
  additionalUnitsNeeded: number;
};

export function normalizeMobile(value: string | null | undefined): string | null {
  const cleaned = String(value ?? "")
    .replace(/[\s()\-]+/g, "")
    .trim();
  return cleaned.length > 0 ? cleaned : null;
}

export function normalizeNameGroupKey(
  name: string,
  groupId: string | null | undefined
): string {
  return `${name.trim().toLowerCase()}::${String(groupId ?? "").trim().toLowerCase()}`;
}

function canonicalPairKey(g1: string, g2: string): string {
  const a = g1.trim().toLowerCase();
  const b = g2.trim().toLowerCase();
  return a <= b ? `${a}::${b}` : `${b}::${a}`;
}

export function reconcileRsvpGuests(params: {
  existingGuests: ExistingGuestRecord[];
  uploadedRows: ParsedGuestRow[];
  uploadedSeparationRules: ParsedSeparationRule[];
  existingSeparationRules: ExistingSeparationRuleRecord[];
  availableCapacity: number;
  seatsPerUnit: number;
  parserErrors?: GuestRowValidationError[];
}): RsvpReconciliationResult {
  const {
    existingGuests,
    uploadedRows,
    uploadedSeparationRules,
    existingSeparationRules,
    availableCapacity,
    seatsPerUnit,
  } = params;

  const errors: GuestRowValidationError[] = [...(params.parserErrors ?? [])];
  const ambiguities: RsvpAmbiguity[] = [];
  const toUpdate: RsvpGuestUpdateItem[] = [];
  const toAdd: RsvpGuestAddItem[] = [];
  const unchangedInUpload: RsvpGuestUnchangedItem[] = [];

  const byMobile = new Map<string, ExistingGuestRecord[]>();
  const byNameGroup = new Map<string, ExistingGuestRecord[]>();

  for (const g of existingGuests) {
    const mob = normalizeMobile(g.mobileNumber);
    if (mob) {
      const list = byMobile.get(mob) ?? [];
      list.push(g);
      byMobile.set(mob, list);
    }
    const nk = normalizeNameGroupKey(g.name, g.groupId);
    const nlist = byNameGroup.get(nk) ?? [];
    nlist.push(g);
    byNameGroup.set(nk, nlist);
  }

  const seenUploadMobiles = new Set<string>();
  const matchedExistingIds = new Set<number>();

  // Track projected state of every existing guest for accurate post-commit counts
  const projectedByExistingId = new Map<number, ExistingGuestRecord>(
    existingGuests.map((g) => [g.guestId, { ...g }])
  );

  uploadedRows.forEach((row, index) => {
    const rowNumber = index + 2;
    const normMob = normalizeMobile(row.mobileNumber);

    if (normMob) {
      if (seenUploadMobiles.has(normMob)) {
        errors.push({
          row: rowNumber,
          field: "mobile_number",
          message: `Duplicate mobile number "${row.mobileNumber}" found in uploaded file for "${row.name}".`,
        });
        return;
      }
      seenUploadMobiles.add(normMob);
    }

    let matched: ExistingGuestRecord | null = null;
    let matchedBy: "mobile_number" | "name_group" = "name_group";

    if (normMob) {
      const mobileMatches = byMobile.get(normMob) ?? [];
      if (mobileMatches.length > 1) {
        ambiguities.push({
          row: rowNumber,
          guest_name: row.name,
          field: "mobile_number",
          message: `Multiple existing guests (${mobileMatches.map((m) => m.name).join(", ")}) share mobile number "${row.mobileNumber}".`,
          candidate_guest_ids: mobileMatches.map((m) => m.guestId),
        });
        return;
      }
      if (mobileMatches.length === 1) {
        matched = mobileMatches[0];
        matchedBy = "mobile_number";
      } else {
        // Fallback to normalized (name, group_id) so adding a mobile number to an existing guest updates instead of duplicating
        const nk = normalizeNameGroupKey(row.name, row.groupId);
        const nameMatches = byNameGroup.get(nk) ?? [];
        if (nameMatches.length > 1) {
          ambiguities.push({
            row: rowNumber,
            guest_name: row.name,
            field: "name_group",
            message: `Multiple existing guests match "${row.name}"${row.groupId ? ` in group "${row.groupId}"` : ""}.`,
            candidate_guest_ids: nameMatches.map((m) => m.guestId),
          });
          return;
        }
        if (nameMatches.length === 1) {
          matched = nameMatches[0];
          matchedBy = "name_group";
        }
      }
    } else {
      const nk = normalizeNameGroupKey(row.name, row.groupId);
      const nameMatches = byNameGroup.get(nk) ?? [];
      if (nameMatches.length > 1) {
        ambiguities.push({
          row: rowNumber,
          guest_name: row.name,
          field: "name_group",
          message: `Multiple existing guests match "${row.name}"${row.groupId ? ` in group "${row.groupId}"` : ""}. Provide unique mobile numbers to disambiguate.`,
          candidate_guest_ids: nameMatches.map((m) => m.guestId),
        });
        return;
      }
      if (nameMatches.length === 1) {
        matched = nameMatches[0];
        matchedBy = "name_group";
      }
    }

    if (matched) {
      if (matchedExistingIds.has(matched.guestId)) {
        ambiguities.push({
          row: rowNumber,
          guest_name: row.name,
          field: matchedBy,
          message: `Multiple rows in the uploaded file match existing guest "${matched.name}" (ID ${matched.guestId}).`,
          candidate_guest_ids: [matched.guestId],
        });
        return;
      }
      matchedExistingIds.add(matched.guestId);

      // Preserve existing mobile if the uploaded row left mobile blank and matched via name+group
      const nextMobile = row.mobileNumber ?? matched.mobileNumber;
      const changes: string[] = [];

      if (matched.name !== row.name) changes.push("name");
      if ((matched.groupId ?? null) !== (row.groupId ?? null)) changes.push("group_id");
      if ((matched.age ?? null) !== (row.age ?? null)) changes.push("age");
      if (matched.priority !== row.priority) changes.push("priority");
      if (matched.rsvpStatus !== row.rsvpStatus) changes.push("rsvp_status");
      if ((normalizeMobile(matched.mobileNumber) ?? null) !== (normalizeMobile(nextMobile) ?? null)) {
        changes.push("mobile_number");
      }
      if (matched.accessibilityRequired !== row.accessibilityRequired) {
        changes.push("accessibility_required");
      }
      if (matched.warmSeatRequirement !== row.warmSeatRequirement) {
        changes.push("warm_seat_requirement");
      }

      projectedByExistingId.set(matched.guestId, {
        ...matched,
        name: row.name,
        groupId: row.groupId,
        age: row.age,
        priority: row.priority,
        rsvpStatus: row.rsvpStatus,
        mobileNumber: nextMobile,
        accessibilityRequired: row.accessibilityRequired,
        warmSeatRequirement: row.warmSeatRequirement,
      });

      if (changes.length > 0) {
        toUpdate.push({
          guest_id: matched.guestId,
          matched_by: matchedBy,
          name: row.name,
          group_id: row.groupId,
          age: row.age,
          priority: row.priority,
          rsvp_status: row.rsvpStatus,
          previous_rsvp_status: matched.rsvpStatus,
          mobile_number: nextMobile,
          accessibility_required: row.accessibilityRequired,
          warm_seat_requirement: row.warmSeatRequirement,
          changes,
        });
      } else {
        unchangedInUpload.push({
          guest_id: matched.guestId,
          name: matched.name,
          group_id: matched.groupId,
          rsvp_status: matched.rsvpStatus,
          source: "in_upload",
        });
      }
    } else {
      toAdd.push({
        name: row.name,
        group_id: row.groupId,
        age: row.age,
        priority: row.priority,
        rsvp_status: row.rsvpStatus,
        mobile_number: row.mobileNumber,
        accessibility_required: row.accessibilityRequired,
        warm_seat_requirement: row.warmSeatRequirement,
      });
    }
  });

  const retainedAbsent: RsvpGuestUnchangedItem[] = existingGuests
    .filter((g) => !matchedExistingIds.has(g.guestId))
    .map((g) => ({
      guest_id: g.guestId,
      name: g.name,
      group_id: g.groupId,
      rsvp_status: g.rsvpStatus,
      source: "retained_absent" as const,
    }));

  const existingRuleKeys = new Set(
    existingSeparationRules.map((r) => canonicalPairKey(r.g1Id, r.g2Id))
  );
  const newSeparationRules = uploadedSeparationRules.filter(
    (r) => !existingRuleKeys.has(canonicalPairKey(r.g1Id, r.g2Id))
  );

  let activeAcceptedGuests = 0;
  let pendingGuests = 0;
  let declinedGuests = 0;

  for (const g of projectedByExistingId.values()) {
    if (g.rsvpStatus === "ACCEPTED") activeAcceptedGuests += 1;
    else if (g.rsvpStatus === "PENDING") pendingGuests += 1;
    else declinedGuests += 1;
  }
  for (const g of toAdd) {
    if (g.rsvp_status === "ACCEPTED") activeAcceptedGuests += 1;
    else if (g.rsvp_status === "PENDING") pendingGuests += 1;
    else declinedGuests += 1;
  }

  const totalGuestsAfter = existingGuests.length + toAdd.length;
  const requiredCapacity = activeAcceptedGuests;
  const additionalSeatsNeeded = Math.max(0, requiredCapacity - availableCapacity);
  const effectiveSeatsPerUnit = Math.max(1, seatsPerUnit);
  const additionalUnitsNeeded =
    additionalSeatsNeeded > 0
      ? Math.ceil(additionalSeatsNeeded / effectiveSeatsPerUnit)
      : 0;

  return {
    toUpdate,
    toAdd,
    unchangedInUpload,
    retainedAbsent,
    ambiguities,
    errors,
    newSeparationRules,
    totalGuestsAfter,
    activeAcceptedGuests,
    pendingGuests,
    declinedGuests,
    availableCapacity,
    requiredCapacity,
    capacitySufficient: additionalSeatsNeeded === 0,
    additionalSeatsNeeded,
    additionalUnitsNeeded,
  };
}

async function loadPlanForRsvp(rawId: string) {
  const id = Number(rawId);
  if (!Number.isInteger(id) || id < 1) {
    throw Object.assign(new Error("Invalid plan ID."), { status: 400 });
  }
  const plan = await prisma.seatingPlan.findUnique({
    where: { planId: id },
    include: {
      guests: true,
      venueUnits: {
        orderBy: { unitNumber: "asc" },
        include: { seats: true },
      },
      separatedGroups: true,
    },
  });
  if (!plan) {
    throw Object.assign(new Error("Seating plan not found."), { status: 404 });
  }
  if (plan.status === "ARCHIVED") {
    throw Object.assign(new Error("Archived plans cannot be updated."), {
      status: 409,
    });
  }
  return plan;
}

export async function previewRsvpUpdate(
  rawId: string,
  file: Express.Multer.File
) {
  if (!file || !file.buffer || file.buffer.length === 0) {
    throw Object.assign(new Error("The uploaded guest file is empty."), {
      status: 400,
    });
  }

  const plan = await loadPlanForRsvp(rawId);
  const existingGroupIds = plan.guests
    .map((g) => g.groupId)
    .filter((gid): gid is string => Boolean(gid));

  const parsed = await parseGuestFile(file, { existingGroupIds });
  const availableCapacity = plan.venueUnits.reduce(
    (sum, u) => sum + u.seats.length,
    0
  );

  const reconciled = reconcileRsvpGuests({
    existingGuests: plan.guests.map((g) => ({
      guestId: g.guestId,
      name: g.name,
      groupId: g.groupId,
      age: g.age,
      priority: g.priority,
      rsvpStatus: g.rsvpStatus,
      mobileNumber: g.mobileNumber,
      accessibilityRequired: g.accessibilityRequired,
      warmSeatRequirement: g.warmSeatRequirement,
    })),
    uploadedRows: parsed.rows,
    uploadedSeparationRules: parsed.separationRules,
    existingSeparationRules: plan.separatedGroups,
    availableCapacity,
    seatsPerUnit: plan.seatsPerUnit,
    parserErrors: parsed.errors,
  });

  const canCommit =
    reconciled.errors.length === 0 && reconciled.ambiguities.length === 0;

  return {
    success: canCommit,
    can_commit: canCommit,
    plan_id: plan.planId,
    plan_name: plan.planName,
    arrangement_type: plan.arrangementType,
    seats_per_unit: plan.seatsPerUnit,
    detected_columns: parsed.detectedColumns,
    total_rows_in_file: parsed.totalRows,
    summary: {
      to_update_count: reconciled.toUpdate.length,
      to_add_count: reconciled.toAdd.length,
      unchanged_in_upload_count: reconciled.unchangedInUpload.length,
      retained_absent_count: reconciled.retainedAbsent.length,
      total_unchanged_count:
        reconciled.unchangedInUpload.length + reconciled.retainedAbsent.length,
      error_count: reconciled.errors.length,
      ambiguity_count: reconciled.ambiguities.length,
      total_guests_after: reconciled.totalGuestsAfter,
      active_accepted_guests: reconciled.activeAcceptedGuests,
      pending_guests: reconciled.pendingGuests,
      declined_guests: reconciled.declinedGuests,
      available_capacity: reconciled.availableCapacity,
      required_capacity: reconciled.requiredCapacity,
      capacity_sufficient: reconciled.capacitySufficient,
      additional_seats_needed: reconciled.additionalSeatsNeeded,
      additional_units_needed: reconciled.additionalUnitsNeeded,
      new_separation_rules_count: reconciled.newSeparationRules.length,
    },
    to_update: reconciled.toUpdate,
    to_add: reconciled.toAdd,
    unchanged: [
      ...reconciled.unchangedInUpload,
      ...reconciled.retainedAbsent,
    ],
    ambiguities: reconciled.ambiguities,
    errors: reconciled.errors,
    new_separation_rules: reconciled.newSeparationRules.map((r) => ({
      g1_id: r.g1Id,
      g2_id: r.g2Id,
    })),
  };
}

export async function commitRsvpUpdate(
  rawId: string,
  file: Express.Multer.File
) {
  if (!file || !file.buffer || file.buffer.length === 0) {
    throw Object.assign(new Error("The uploaded guest file is empty."), {
      status: 400,
    });
  }

  const plan = await loadPlanForRsvp(rawId);
  const existingGroupIds = plan.guests
    .map((g) => g.groupId)
    .filter((gid): gid is string => Boolean(gid));

  const parsed = await parseGuestFile(file, { existingGroupIds });
  const availableCapacity = plan.venueUnits.reduce(
    (sum, u) => sum + u.seats.length,
    0
  );

  const reconciled = reconcileRsvpGuests({
    existingGuests: plan.guests.map((g) => ({
      guestId: g.guestId,
      name: g.name,
      groupId: g.groupId,
      age: g.age,
      priority: g.priority,
      rsvpStatus: g.rsvpStatus,
      mobileNumber: g.mobileNumber,
      accessibilityRequired: g.accessibilityRequired,
      warmSeatRequirement: g.warmSeatRequirement,
    })),
    uploadedRows: parsed.rows,
    uploadedSeparationRules: parsed.separationRules,
    existingSeparationRules: plan.separatedGroups,
    availableCapacity,
    seatsPerUnit: plan.seatsPerUnit,
    parserErrors: parsed.errors,
  });

  if (reconciled.errors.length > 0) {
    const first = reconciled.errors[0];
    throw Object.assign(
      new Error(
        `Guest file validation failed on row ${first.row}: ${first.message}`
      ),
      { status: 400 }
    );
  }

  if (reconciled.ambiguities.length > 0) {
    const first = reconciled.ambiguities[0];
    throw Object.assign(
      new Error(`Guest matching ambiguity on row ${first.row}: ${first.message}`),
      { status: 409 }
    );
  }

  const storage = getFileStorageService();
  let uploadedFile: SavedFileResult | null = null;

  try {
    uploadedFile = await storage.save({
      buffer: Buffer.from(file.buffer),
      originalFilename: file.originalname,
      contentType: file.mimetype,
      planId: plan.planId,
      folder: "guest-data",
    });

    const saved = uploadedFile;

    const txResult = await prisma.$transaction(
      async (tx) => {
        // 1. Update matching existing guests
        for (const item of reconciled.toUpdate) {
          await tx.guest.update({
            where: { guestId: item.guest_id },
            data: {
              name: item.name,
              groupId: item.group_id,
              age: item.age,
              priority: item.priority,
              rsvpStatus: item.rsvp_status,
              mobileNumber: item.mobile_number,
              accessibilityRequired: item.accessibility_required,
              warmSeatRequirement: item.warm_seat_requirement,
            },
          });
        }

        // 2. Insert new guests (existing absent guests are preserved untouched)
        if (reconciled.toAdd.length > 0) {
          await tx.guest.createMany({
            data: reconciled.toAdd.map((g) => ({
              planId: plan.planId,
              name: g.name,
              groupId: g.group_id,
              age: g.age,
              priority: g.priority,
              rsvpStatus: g.rsvp_status,
              mobileNumber: g.mobile_number,
              accessibilityRequired: g.accessibility_required,
              warmSeatRequirement: g.warm_seat_requirement,
            })),
          });
        }

        // 3. Insert any new deduplicated separation rules (preserving existing rules)
        if (reconciled.newSeparationRules.length > 0) {
          await tx.separatedGroup.createMany({
            data: reconciled.newSeparationRules.map((rule) => ({
              planId: plan.planId,
              g1Id: rule.g1Id,
              g2Id: rule.g2Id,
              separationScope: plan.arrangementType,
              ruleStrength: "HARD" as const,
            })),
            skipDuplicates: true,
          });
        }

        // 4. Clear stale seat assignments so fresh optimization runs on updated eligible guests
        await tx.seatAssignment.deleteMany({
          where: { planId: plan.planId },
        });

        // 5. Preserve all existing VenueUnits and Seats; expand ONLY if capacity is insufficient
        const addedUnitIds: number[] = [];
        const addedUnitNumbers: number[] = [];
        const maxUnitNumber = plan.venueUnits.reduce(
          (max, u) => Math.max(max, u.unitNumber),
          0
        );
        const maxFrontRank = plan.venueUnits.reduce(
          (max, u) => Math.max(max, u.frontRank),
          -1
        );

        for (let i = 1; i <= reconciled.additionalUnitsNeeded; i++) {
          const unitNumber = maxUnitNumber + i;
          const frontRank = maxFrontRank + i;
          const sectionNumber =
            ((unitNumber - 1) % Math.max(1, plan.sectionCount)) + 1;

          const createdUnit = await tx.venueUnit.create({
            data: {
              planId: plan.planId,
              unitType: plan.arrangementType,
              unitNumber,
              capacity: plan.seatsPerUnit,
              frontRank,
              sectionNumber,
            },
            select: { unitId: true, unitNumber: true },
          });

          addedUnitIds.push(createdUnit.unitId);
          addedUnitNumbers.push(createdUnit.unitNumber);

          await tx.seat.createMany({
            data: Array.from({ length: plan.seatsPerUnit }, (_, idx) => ({
              unitId: createdUnit.unitId,
              seatNumber: idx + 1,
              isAccessible: false,
              accessibilitySource: "DEFAULT" as const,
              seatType: "UNKNOWN" as const,
              zoneSource: "NONE" as const,
            })),
          });
        }

        const finalUnitCount =
          plan.venueUnits.length + reconciled.additionalUnitsNeeded;
        const finalCapacity =
          availableCapacity +
          reconciled.additionalUnitsNeeded * plan.seatsPerUnit;

        // 6. Return plan to DRAFT and update counts/capacity (without altering existing units/seats)
        await tx.seatingPlan.update({
          where: { planId: plan.planId },
          data: {
            status: "DRAFT",
            totalGuests: reconciled.totalGuestsAfter,
            unitCount: finalUnitCount,
            totalCapacity: finalCapacity,
          },
        });

        // 7. Record the newly uploaded workbook while keeping previous UploadedFile history
        const uploadedRecord = await tx.uploadedFile.create({
          data: {
            planId: plan.planId,
            fileType: "GUEST_DATA",
            storageProvider: saved.storageProvider,
            storageKey: saved.storageKey,
            originalFilename: file.originalname,
            uploadStatus: "COMPLETED",
            rowCount: parsed.rows.length,
            validationSummary: {
              kind: "RSVP_UPDATE",
              total_rows: parsed.totalRows,
              updated_count: reconciled.toUpdate.length,
              added_count: reconciled.toAdd.length,
              unchanged_count:
                reconciled.unchangedInUpload.length +
                reconciled.retainedAbsent.length,
              active_accepted_guests: reconciled.activeAcceptedGuests,
              pending_guests: reconciled.pendingGuests,
              declined_guests: reconciled.declinedGuests,
              new_separation_rules_count: reconciled.newSeparationRules.length,
              added_units_count: reconciled.additionalUnitsNeeded,
            },
          },
        });

        return {
          addedUnitIds,
          addedUnitNumbers,
          finalCapacity,
          finalUnitCount,
          uploadedRecord,
        };
      },
      { timeout: 30000 }
    );

    return {
      success: true,
      plan_id: plan.planId,
      plan_name: plan.planName,
      status: "DRAFT" as const,
      arrangement_type: plan.arrangementType,
      updated_count: reconciled.toUpdate.length,
      added_count: reconciled.toAdd.length,
      unchanged_count:
        reconciled.unchangedInUpload.length + reconciled.retainedAbsent.length,
      new_separation_rules_count: reconciled.newSeparationRules.length,
      total_guests: reconciled.totalGuestsAfter,
      active_accepted_guests: reconciled.activeAcceptedGuests,
      pending_guests: reconciled.pendingGuests,
      declined_guests: reconciled.declinedGuests,
      capacity_expanded: reconciled.additionalUnitsNeeded > 0,
      previous_capacity: availableCapacity,
      new_capacity: txResult.finalCapacity,
      added_units_count: reconciled.additionalUnitsNeeded,
      added_unit_ids: txResult.addedUnitIds,
      added_unit_numbers: txResult.addedUnitNumbers,
      uploaded_file_id: txResult.uploadedRecord.fileId,
      storage_provider: saved.storageProvider,
      storage_key: saved.storageKey,
    };
  } catch (error) {
    if (uploadedFile) {
      const toDelete: SavedFileResult = uploadedFile;
      await getFileStorageService(toDelete.storageProvider)
        .delete(toDelete.storageKey)
        .catch((cleanupErr) => {
          console.error(
            `Failed to clean up ${toDelete.storageProvider} object "${toDelete.storageKey}" after RSVP commit error:`,
            cleanupErr
          );
        });
    }
    throw error;
  }
}
