
import prisma from "../config/database";
import {
  parseGuestFile,
  type ParsedGuestRow,
  type ParsedSeparationRule,
} from "./guest-parser";
import {
  getFileStorageService,
  inferContentType,
  type SavedFileResult,
} from "./storage.service";

export async function previewGuests(file: Express.Multer.File) {
  const result = await parseGuestFile(file);
  return {
    success: result.errors.length === 0,
    total_rows: result.totalRows,
    valid_count: result.rows.length,
    error_count: result.errors.length,
    detected_columns: result.detectedColumns,
    errors: result.errors,
    separation_rules: result.separationRules.map((r) => ({
      g1_id: r.g1Id,
      g2_id: r.g2Id,
    })),
    guests: result.rows.map((g, index) => ({
      row_number: index + 2,
      name: g.name,
      age: g.age,
      priority: g.priority,
      rsvp_status: g.rsvpStatus,
      group_id: g.groupId,
      mobile_number: g.mobileNumber,
      accessibility_required: g.accessibilityRequired,
      warm_seat_requirement: g.warmSeatRequirement,
    })),
  };
}

export async function listPlans() {
  const plans = await prisma.seatingPlan.findMany({
    orderBy: { createdAt: "desc" },
    include: {
      guests: {
        select: { rsvpStatus: true },
      },
      _count: {
        select: {
          guests: true,
          assignments: true,
          venueUnits: true,
        },
      },
    },
  });

  return {
    plans: plans.map((plan) => {
      const acceptedCount = plan.guests.filter(
        (g) => g.rsvpStatus === "ACCEPTED"
      ).length;
      const pendingCount = plan.guests.filter(
        (g) => g.rsvpStatus === "PENDING"
      ).length;
      const declinedCount = plan.guests.filter(
        (g) => g.rsvpStatus === "DECLINED"
      ).length;

      return {
        plan_id: plan.planId,
        plan_name: plan.planName,
        plan_no: plan.planNo,
        arrangement_type: plan.arrangementType,
        total_guests: plan.totalGuests,
        total_capacity: plan.totalCapacity,
        section_count: plan.sectionCount,
        status: plan.status,
        guest_count: plan._count.guests,
        accepted_guest_count: acceptedCount,
        pending_guest_count: pendingCount,
        declined_guest_count: declinedCount,
        assigned_count: plan._count.assignments,
        unit_count: plan._count.venueUnits,
        created_at: plan.createdAt,
        updated_at: plan.updatedAt,
      };
    }),
  };
}

type CreatePlanInput = {
  plan_name: string;
  plan_no?: string;
  arrangement_type: "ROW" | "TABLE";
  section_count?: number;
  row_count?: number;
  seats_per_row?: number;
  table_count?: number;
  seats_per_table?: number;
};

export async function createPlan(
  input: CreatePlanInput,
  file?: Express.Multer.File
) {
  const planName = input.plan_name?.trim();

  if (!planName) {
    throw new Error("Plan name is required.");
  }

  const arrangement = input.arrangement_type;

  if (!["ROW", "TABLE"].includes(arrangement)) {
    throw new Error("Arrangement type must be ROW or TABLE.");
  }

  const unitCount =
    arrangement === "ROW"
      ? Number(input.row_count)
      : Number(input.table_count);

  const seatsPerUnit =
    arrangement === "ROW"
      ? Number(input.seats_per_row)
      : Number(input.seats_per_table);

  const sectionCount = Number(input.section_count ?? 1);

  if (!Number.isInteger(unitCount) || unitCount < 1 || unitCount > 500) {
    throw new Error("Unit count must be an integer between 1 and 500.");
  }

  if (
    !Number.isInteger(seatsPerUnit) ||
    seatsPerUnit < 1 ||
    seatsPerUnit > 100
  ) {
    throw new Error("Seats per unit must be an integer between 1 and 100.");
  }

  if (
    !Number.isInteger(sectionCount) ||
    sectionCount < 1 ||
    sectionCount > unitCount
  ) {
    throw new Error("Section count must be between 1 and the unit count.");
  }

  let guests: ParsedGuestRow[] = [];
  let separationRules: ParsedSeparationRule[] = [];
  let parsedTotalRows = 0;
  let parsedDetectedColumns: string[] = [];
  if (file) {
    if (!file.buffer || file.buffer.length === 0) {
      throw new Error("The uploaded guest file is empty.");
    }
    const parsed = await parseGuestFile(file);
    if (parsed.errors.length > 0) {
      const first = parsed.errors[0];
      throw new Error(
        `Guest file validation failed on row ${first.row}: ${first.message}`
      );
    }
    guests = parsed.rows;
    separationRules = parsed.separationRules;
    parsedTotalRows = parsed.totalRows;
    parsedDetectedColumns = parsed.detectedColumns;
  }

  const capacity = unitCount * seatsPerUnit;
  const acceptedGuestCount = guests.filter(
    (g) => g.rsvpStatus === "ACCEPTED"
  ).length;

  if (capacity < acceptedGuestCount) {
    throw new Error(
      `Venue capacity (${capacity}) is less than the active accepted guest count (${acceptedGuestCount}).`
    );
  }

  const planNo =
    input.plan_no?.trim() || `SSS-${Date.now().toString()}`;

  let uploadedFile: SavedFileResult | null = null;

  try {
    const created = await prisma.$transaction(
      async (tx) => {
        const plan = await tx.seatingPlan.create({
          data: {
            planName,
            planNo,
            totalGuests: guests.length,
            arrangementType: arrangement,
            unitCount,
            seatsPerUnit,
            totalCapacity: capacity,
            sectionCount,
            ...(guests.length > 0
              ? {
                  guests: {
                    create: guests,
                  },
                }
              : {}),
            ...(separationRules.length > 0
              ? {
                  separatedGroups: {
                    create: separationRules.map((rule) => ({
                      g1Id: rule.g1Id,
                      g2Id: rule.g2Id,
                      separationScope: arrangement,
                      ruleStrength: "HARD" as const,
                    })),
                  },
                }
              : {}),
          },
        });

        const units = await Promise.all(
          Array.from({ length: unitCount }, (_, i) =>
            tx.venueUnit.create({
              data: {
                planId: plan.planId,
                unitType: arrangement,
                unitNumber: i + 1,
                capacity: seatsPerUnit,
                frontRank: i,
                sectionNumber: Math.min(
                  sectionCount,
                  Math.floor((i * sectionCount) / unitCount) + 1
                ),
              },
              select: {
                unitId: true,
              },
            })
          )
        );

        await tx.seat.createMany({
          data: units.flatMap((unit) =>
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

        if (file) {
          const storage = getFileStorageService();
          uploadedFile = await storage.save({
            buffer: Buffer.from(file.buffer),
            originalFilename: file.originalname,
            contentType: file.mimetype,
            planId: plan.planId,
            folder: "guest-data",
          });

          await tx.uploadedFile.create({
            data: {
              planId: plan.planId,
              fileType: "GUEST_DATA",
              storageProvider: uploadedFile.storageProvider,
              storageKey: uploadedFile.storageKey,
              originalFilename: file.originalname,
              uploadStatus: "COMPLETED",
              rowCount: guests.length,
              validationSummary: {
                total_rows: parsedTotalRows,
                valid_count: guests.length,
                error_count: 0,
                separation_rule_count: separationRules.length,
                detected_columns: parsedDetectedColumns,
              },
            },
          });
        }

        return plan;
      },
      { timeout: 30000 }
    );

    return {
      success: true,
      message: "Seating plan created successfully.",
      plan_id: created.planId,
      plan_no: created.planNo,
      total_guests: guests.length,
      total_capacity: capacity,
      unit_count: unitCount,
      separation_rule_count: separationRules.length,
    };
  } catch (error) {
    if (uploadedFile) {
      const toDelete: SavedFileResult = uploadedFile;
      await getFileStorageService(toDelete.storageProvider)
        .delete(toDelete.storageKey)
        .catch((cleanupErr) => {
          console.error(
            `Failed to clean up ${toDelete.storageProvider} object "${toDelete.storageKey}" after plan creation error:`,
            cleanupErr
          );
        });
    }
    throw error;
  }
}

export async function readPlanGuestFile(rawPlanId: string, rawFileId?: string) {
  const planId = Number(rawPlanId);
  if (!Number.isInteger(planId) || planId < 1) {
    throw Object.assign(new Error("Invalid plan ID."), { status: 400 });
  }

  let fileId: number | undefined;
  if (rawFileId !== undefined) {
    fileId = Number(rawFileId);
    if (!Number.isInteger(fileId) || fileId < 1) {
      throw Object.assign(new Error("Invalid file ID."), { status: 400 });
    }
  }

  const record = fileId
    ? await prisma.uploadedFile.findFirst({
        where: { planId, fileId },
      })
    : await prisma.uploadedFile.findFirst({
        where: { planId },
        orderBy: { uploadedAt: "desc" },
      });

  if (!record) {
    throw Object.assign(new Error("Uploaded guest file not found."), {
      status: 404,
    });
  }

  const storage = getFileStorageService(record.storageProvider);
  const buffer = await storage.read(record.storageKey);

  return {
    buffer,
    originalFilename: record.originalFilename,
    contentType: inferContentType(record.originalFilename),
    file: record,
  };
}

export async function deletePlan(rawId: string) {
  const id = Number(rawId);
  if (!Number.isInteger(id) || id < 1) {
    throw Object.assign(new Error("Invalid plan ID."), { status: 400 });
  }

  const plan = await prisma.seatingPlan.findUnique({
    where: { planId: id },
    include: {
      uploadedFiles: {
        where: { planId: id },
        select: {
          fileId: true,
          storageKey: true,
          storageProvider: true,
        },
      },
    },
  });

  if (!plan) {
    throw Object.assign(new Error("Seating plan not found."), { status: 404 });
  }

  // Transactionally delete all related records strictly scoped to this planId
  await prisma.$transaction(async (tx) => {
    await tx.seatAssignment.deleteMany({ where: { planId: id } });
    await tx.uploadedFile.deleteMany({ where: { planId: id } });
    await tx.separatedGroup.deleteMany({ where: { planId: id } });
    await tx.guest.deleteMany({ where: { planId: id } });
    await tx.venueUnit.deleteMany({ where: { planId: id } });
    await tx.seatingPlan.delete({ where: { planId: id } });
  });

  // Clean up associated files in S3 / LOCAL storage and report any failures honestly
  const deletedFiles: string[] = [];
  const failedFiles: Array<{
    storage_key: string;
    storage_provider: string;
    error: string;
  }> = [];

  for (const file of plan.uploadedFiles) {
    try {
      await getFileStorageService(file.storageProvider).delete(file.storageKey);
      deletedFiles.push(file.storageKey);
    } catch (err) {
      const reason =
        err instanceof Error ? err.message : "Unknown storage deletion error";
      console.error(
        `Failed to delete ${file.storageProvider} object "${file.storageKey}" for deleted plan ${id}:`,
        reason
      );
      failedFiles.push({
        storage_key: file.storageKey,
        storage_provider: file.storageProvider,
        error: reason,
      });
    }
  }

  const storageCleanupComplete = failedFiles.length === 0;
  return {
    success: true,
    plan_id: id,
    deleted_storage_files: deletedFiles.length,
    failed_storage_files: failedFiles,
    storage_cleanup_complete: storageCleanupComplete,
    ...(storageCleanupComplete
      ? {}
      : {
          warning: `Plan database records were deleted, but ${failedFiles.length} stored file(s) could not be removed from storage.`,
        }),
  };
}
