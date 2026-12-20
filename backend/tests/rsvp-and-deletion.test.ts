import test from "node:test";
import assert from "node:assert/strict";
import { parseGuestFile } from "../src/services/guest-parser";
import {
  reconcileRsvpGuests,
  type ExistingGuestRecord,
} from "../src/services/rsvp.service";
import {
  selectEligibleGuestsForOptimizer,
  validateAssignmentsAgainstConstraints,
} from "../src/services/optimizer.service";
import { evaluatePlanDiagnostics } from "../src/services/validation.service";

function makeCsv(content: string): Express.Multer.File {
  const buffer = Buffer.from(content, "utf-8");
  return {
    fieldname: "guest_file",
    originalname: "rsvp_update.csv",
    encoding: "7bit",
    mimetype: "text/csv",
    buffer,
    size: buffer.length,
    stream: null as any,
    destination: "",
    filename: "rsvp_update.csv",
    path: "",
  };
}

test("RSVP reconciliation matches by mobile first, falls back to name+group, retains absent guests, and adds new guests", async () => {
  const existing: ExistingGuestRecord[] = [
    {
      guestId: 1,
      name: "Arun Kumar",
      groupId: "101",
      age: 40,
      priority: "HIGH",
      rsvpStatus: "ACCEPTED",
      mobileNumber: "9876500001",
      accessibilityRequired: false,
      warmSeatRequirement: false,
    },
    {
      guestId: 2,
      name: "Meena Sharma",
      groupId: "101",
      age: 68,
      priority: "MEDIUM",
      rsvpStatus: "ACCEPTED",
      mobileNumber: null,
      accessibilityRequired: false,
      warmSeatRequirement: true,
    },
    {
      guestId: 3,
      name: "Absent Existing Guest",
      groupId: "102",
      age: 35,
      priority: "MEDIUM",
      rsvpStatus: "ACCEPTED",
      mobileNumber: "9876500003",
      accessibilityRequired: false,
      warmSeatRequirement: false,
    },
  ];

  const csv = [
    "name,group_id,age,priority,rsvp_status,mobile_no,accessibility_required,warm_seat_requirement",
    // Matched by mobile -> name spelling updated & RSVP changed to DECLINED
    "Arun K.,101,41,HIGH,DECLINED,98765-00001,false,false",
    // Matched by name+group (no mobile) -> unchanged
    "Meena Sharma,101,68,MEDIUM,ACCEPTED,,false,true",
    // New PENDING guest
    "Pending Guest,103,29,MEDIUM,PENDING,9876500099,false,false",
    // New ACCEPTED guest (blank rsvp_status defaults to ACCEPTED)
    "New Accepted Guest,103,31,HIGH,,9876500098,true,false",
  ].join("\n");

  const parsed = await parseGuestFile(makeCsv(csv), {
    existingGroupIds: ["101", "102"],
  });
  assert.equal(parsed.errors.length, 0);

  const res = reconcileRsvpGuests({
    existingGuests: existing,
    uploadedRows: parsed.rows,
    uploadedSeparationRules: parsed.separationRules,
    existingSeparationRules: [],
    availableCapacity: 10,
    seatsPerUnit: 5,
    parserErrors: parsed.errors,
  });

  assert.equal(res.errors.length, 0);
  assert.equal(res.ambiguities.length, 0);
  assert.equal(res.toUpdate.length, 1);
  assert.equal(res.toUpdate[0].guest_id, 1);
  assert.equal(res.toUpdate[0].matched_by, "mobile_number");
  assert.equal(res.toUpdate[0].rsvp_status, "DECLINED");
  assert.equal(res.unchangedInUpload.length, 1);
  assert.equal(res.unchangedInUpload[0].guest_id, 2);
  assert.equal(res.retainedAbsent.length, 1);
  assert.equal(res.retainedAbsent[0].guest_id, 3);
  assert.equal(res.toAdd.length, 2);
  // Active ACCEPTED = Meena (existing) + Absent Guest (retained) + New Accepted Guest (added) = 3
  assert.equal(res.activeAcceptedGuests, 3);
  assert.equal(res.pendingGuests, 1);
  assert.equal(res.declinedGuests, 1);
  assert.equal(res.totalGuestsAfter, 5);
  assert.equal(res.capacitySufficient, true);
  assert.equal(res.additionalUnitsNeeded, 0);
});

test("RSVP reconciliation flags duplicate mobiles in upload and ambiguous existing guest matches", async () => {
  const existing: ExistingGuestRecord[] = [
    {
      guestId: 10,
      name: "Shared Phone A",
      groupId: "G1",
      age: 40,
      priority: "MEDIUM",
      rsvpStatus: "ACCEPTED",
      mobileNumber: "9000011111",
      accessibilityRequired: false,
      warmSeatRequirement: false,
    },
    {
      guestId: 11,
      name: "Shared Phone B",
      groupId: "G1",
      age: 38,
      priority: "MEDIUM",
      rsvpStatus: "ACCEPTED",
      mobileNumber: "9000011111",
      accessibilityRequired: false,
      warmSeatRequirement: false,
    },
  ];

  const csvAmbiguous = [
    "name,group_id,mobile_no",
    "Shared Phone A,G1,9000011111",
  ].join("\n");
  const parsedAmb = await parseGuestFile(makeCsv(csvAmbiguous));
  const ambRes = reconcileRsvpGuests({
    existingGuests: existing,
    uploadedRows: parsedAmb.rows,
    uploadedSeparationRules: [],
    existingSeparationRules: [],
    availableCapacity: 8,
    seatsPerUnit: 8,
  });
  assert.equal(ambRes.ambiguities.length, 1);
  assert.deepEqual(ambRes.ambiguities[0].candidate_guest_ids, [10, 11]);

  const csvDupMobile = [
    "name,group_id,mobile_no",
    "Guest One,G2,9999988888",
    "Guest Two,G2,99999-88888",
  ].join("\n");
  const parsedDup = await parseGuestFile(makeCsv(csvDupMobile));
  const dupRes = reconcileRsvpGuests({
    existingGuests: [],
    uploadedRows: parsedDup.rows,
    uploadedSeparationRules: [],
    existingSeparationRules: [],
    availableCapacity: 8,
    seatsPerUnit: 8,
  });
  assert.equal(dupRes.errors.length, 1);
  assert.match(dupRes.errors[0].message, /Duplicate mobile number/i);
});

test("RSVP capacity calculation adds only required sequential units (64 seats -> 75 accepted = +2 tables)", () => {
  const existing: ExistingGuestRecord[] = Array.from({ length: 60 }, (_, i) => ({
    guestId: i + 1,
    name: `Existing ${i + 1}`,
    groupId: `G${(i % 10) + 1}`,
    age: 35,
    priority: "MEDIUM" as const,
    rsvpStatus: "ACCEPTED" as const,
    mobileNumber: `900000${String(i).padStart(4, "0")}`,
    accessibilityRequired: false,
    warmSeatRequirement: false,
  }));

  // Add 15 new ACCEPTED guests and 5 PENDING guests -> 75 accepted total
  const uploadedRows = [
    ...Array.from({ length: 15 }, (_, i) => ({
      name: `New Accepted ${i + 1}`,
      age: 30,
      priority: "MEDIUM" as const,
      rsvpStatus: "ACCEPTED" as const,
      groupId: "G11",
      mobileNumber: `910000${String(i).padStart(4, "0")}`,
      accessibilityRequired: false,
      warmSeatRequirement: false,
    })),
    ...Array.from({ length: 5 }, (_, i) => ({
      name: `New Pending ${i + 1}`,
      age: 30,
      priority: "MEDIUM" as const,
      rsvpStatus: "PENDING" as const,
      groupId: "G12",
      mobileNumber: `920000${String(i).padStart(4, "0")}`,
      accessibilityRequired: false,
      warmSeatRequirement: false,
    })),
  ];

  const res = reconcileRsvpGuests({
    existingGuests: existing,
    uploadedRows,
    uploadedSeparationRules: [],
    existingSeparationRules: [],
    availableCapacity: 64,
    seatsPerUnit: 8,
  });

  assert.equal(res.activeAcceptedGuests, 75);
  assert.equal(res.pendingGuests, 5);
  assert.equal(res.capacitySufficient, false);
  assert.equal(res.additionalSeatsNeeded, 11);
  assert.equal(res.additionalUnitsNeeded, 2);
});

test("Optimizer eligibility and validation exclude PENDING and DECLINED guests", () => {
  const guests = [
    { guestId: 1, name: "Accepted Guest", groupId: "G1", rsvpStatus: "ACCEPTED", accessibilityRequired: false, warmSeatRequirement: false },
    { guestId: 2, name: "Pending Guest", groupId: "G1", rsvpStatus: "PENDING", accessibilityRequired: false, warmSeatRequirement: false },
    { guestId: 3, name: "Declined Guest", groupId: "G1", rsvpStatus: "DECLINED", accessibilityRequired: false, warmSeatRequirement: false },
  ];

  const eligible = selectEligibleGuestsForOptimizer(guests);
  assert.deepEqual(
    eligible.map((g) => g.guestId),
    [1]
  );

  // Assignment to a DECLINED guest must fail validation
  const errs = validateAssignmentsAgainstConstraints(
    {
      guests,
      seats: [
        { seatId: 10, unitId: 1, seatType: "WARM", isAccessible: false },
        { seatId: 11, unitId: 1, seatType: "WARM", isAccessible: false },
      ],
      separatedGroups: [],
    },
    [
      { guestId: 1, seatId: 10 },
      { guestId: 3, seatId: 11 },
    ]
  );
  assert.ok(errs.some((e) => /RSVP status DECLINED/i.test(e)));

  // Workspace diagnostics should be approval_ready when only the ACCEPTED guest is seated
  const report = evaluatePlanDiagnostics(
    {
      plan: {
        plan_id: 1,
        plan_name: "Test",
        plan_no: "T-1",
        arrangement_type: "TABLE",
        total_guests: 3,
        unit_count: 1,
        seats_per_unit: 2,
        total_capacity: 2,
        section_count: 1,
        status: "GENERATED",
        accessibility_config_source: "DEFAULT",
        created_at: new Date(),
        updated_at: new Date(),
      },
      guests: [
        { guest_id: 1, name: "Accepted Guest", group_id: "G1", age: 30, priority: "MEDIUM", rsvp_status: "ACCEPTED", mobile_number: null, accessibility_required: false, warm_seat_requirement: false },
        { guest_id: 2, name: "Pending Guest", group_id: "G1", age: 30, priority: "MEDIUM", rsvp_status: "PENDING", mobile_number: null, accessibility_required: false, warm_seat_requirement: false },
        { guest_id: 3, name: "Declined Guest", group_id: "G1", age: 30, priority: "MEDIUM", rsvp_status: "DECLINED", mobile_number: null, accessibility_required: false, warm_seat_requirement: false },
      ],
      units: [
        {
          unit_id: 1,
          unit_number: 1,
          unit_type: "TABLE",
          section_number: 1,
          capacity: 2,
          seats: [
            { seat_id: 10, seat_number: 1, is_accessible: false, seat_type: "WARM", assigned_guest_id: 1 },
            { seat_id: 11, seat_number: 2, is_accessible: false, seat_type: "WARM", assigned_guest_id: null },
          ],
        },
      ],
      assignments: [{ assignment_id: 1, guest_id: 1, seat_id: 10, source: "AUTO", is_locked: false }],
      separation_rules: [],
    },
    true
  );

  assert.equal(report.approval_ready, true);
  assert.equal(report.summary.accepted_guests, 1);
  assert.equal(report.summary.pending_guests, 1);
  assert.equal(report.summary.declined_guests, 1);
});
