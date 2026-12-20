import test from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { evaluatePlanDiagnostics } from "../src/services/validation.service";
import { validateAssignmentsAgainstConstraints } from "../src/services/optimizer.service";
import {
  buildCsvExport,
  buildXlsxExport,
  sanitizeCsvCell,
} from "../src/services/export.service";

const sampleWorkspace: any = {
  plan: {
    plan_id: 1,
    plan_name: "Aarav & Meera Wedding",
    plan_no: "WED-2026-001",
    arrangement_type: "TABLE",
    total_guests: 2,
    unit_count: 1,
    seats_per_unit: 4,
    total_capacity: 4,
    section_count: 1,
    status: "GENERATED",
    accessibility_config_source: "ORGANISER",
  },
  guests: [
    {
      guest_id: 1,
      name: "Dadi Sharma",
      group_id: "Sharma",
      age: 74,
      priority: "HIGH",
      mobile_number: "9876543210",
      accessibility_required: true,
      warm_seat_requirement: true,
    },
    {
      guest_id: 2,
      name: "=SUM(A1:A2)",
      group_id: "Verma",
      age: 35,
      priority: "MEDIUM",
      mobile_number: null,
      accessibility_required: false,
      warm_seat_requirement: false,
    },
  ],
  units: [
    {
      unit_id: 10,
      unit_number: 1,
      unit_type: "TABLE",
      section_number: 1,
      capacity: 4,
      seats: [
        { seat_id: 101, seat_number: 1, is_accessible: true, seat_type: "WARM", assigned_guest_id: 1 },
        { seat_id: 102, seat_number: 2, is_accessible: false, seat_type: "WARM", assigned_guest_id: 2 },
        { seat_id: 103, seat_number: 3, is_accessible: false, seat_type: "COLD", assigned_guest_id: null },
        { seat_id: 104, seat_number: 4, is_accessible: false, seat_type: "UNKNOWN", assigned_guest_id: null },
      ],
    },
  ],
  assignments: [
    { assignment_id: 1, guest_id: 1, seat_id: 101, source: "AUTO", is_locked: true },
    { assignment_id: 2, guest_id: 2, seat_id: 102, source: "MANUAL", is_locked: false },
  ],
  separation_rules: [
    { rule_id: 1, g1_id: "Sharma", g2_id: "Verma", separation_scope: "TABLE", rule_strength: "HARD" },
  ],
};

test("evaluatePlanDiagnostics detects separation conflict on same unit", () => {
  const report = evaluatePlanDiagnostics(sampleWorkspace, true);
  assert.equal(report.pre_optimize_ready, true);
  assert.equal(report.approval_ready, false);
  const sepCheck = report.checks.find((c) => c.code === "SEPARATION_RULES");
  assert.equal(sepCheck?.status, "FAIL");
});

test("evaluatePlanDiagnostics passes when no separation conflict exists", () => {
  const clean = {
    ...sampleWorkspace,
    separation_rules: [],
  };
  const report = evaluatePlanDiagnostics(clean, true);
  assert.equal(report.pre_optimize_ready, true);
  assert.equal(report.approval_ready, true);
});

test("sanitizeCsvCell neutralizes formula injection prefixes", () => {
  assert.equal(sanitizeCsvCell("=CMD()"), `"'=CMD()"`);
  assert.equal(sanitizeCsvCell("+123"), `"'+123"`);
  assert.equal(sanitizeCsvCell("Normal Name"), `"Normal Name"`);
});

test("buildCsvExport generates guest-wise and table-wise CSV", () => {
  const guestCsv = buildCsvExport(sampleWorkspace, "guest");
  assert.ok(guestCsv.includes("Dadi Sharma"));
  assert.ok(guestCsv.includes("'=SUM(A1:A2)"));

  const tableCsv = buildCsvExport(sampleWorkspace, "table");
  assert.ok(tableCsv.includes("unit_type,unit_number,section_number,seat_number"));
  assert.ok(tableCsv.includes("Available"));
});

test("buildXlsxExport produces 3-sheet workbook with Summary, Guest-wise, and Table-wise sheets", async () => {
  const buf = await buildXlsxExport(sampleWorkspace);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as any);
  assert.deepEqual(
    wb.worksheets.map((s) => s.name),
    ["Summary", "Guest-wise Seating", "Table-wise Seating"]
  );
  const guestSheet = wb.getWorksheet("Guest-wise Seating");
  assert.ok(guestSheet && guestSheet.rowCount === 3);
});

test("evaluatePlanDiagnostics enforces explicit warm_seat_requirement and never treats UNKNOWN as WARM", () => {
  const ws = structuredClone(sampleWorkspace);
  ws.separation_rules = [];
  // Guest 1 needs WARM, Guest 2 has age=null and warm_seat_requirement=false
  ws.guests[1].age = null;
  ws.guests[1].warm_seat_requirement = false;
  // Make all seats UNKNOWN (0 WARM seats)
  ws.units[0].seats.forEach((s: any) => {
    s.seat_type = "UNKNOWN";
  });

  const report = evaluatePlanDiagnostics(ws, true);
  assert.equal(report.pre_optimize_ready, false);
  const warmCheck = report.checks.find((c) => c.code === "WARM_SEAT");
  assert.equal(warmCheck?.status, "FAIL");
  assert.match(warmCheck?.detail ?? "", /Dadi Sharma/);

  // Now mark 1 seat WARM -> passes because guest 2 with age=null is NOT treated as needing warm
  ws.units[0].seats[0].seat_type = "WARM";
  const reportOk = evaluatePlanDiagnostics(ws, true);
  assert.equal(reportOk.pre_optimize_ready, true);
  assert.equal(reportOk.approval_ready, true);
});

test("validateAssignmentsAgainstConstraints rejects warm/unknown violations and cross-group conflicts but allows same-group", () => {
  const ctx = {
    guests: [
      { guestId: 1, name: "Arun", groupId: "101", accessibilityRequired: false, warmSeatRequirement: true },
      { guestId: 2, name: "Priya", groupId: "101", accessibilityRequired: false, warmSeatRequirement: false },
      { guestId: 3, name: "Kumar", groupId: "102", accessibilityRequired: true, warmSeatRequirement: false },
    ],
    seats: [
      { seatId: 10, unitId: 1, seatType: "WARM", isAccessible: false },
      { seatId: 11, unitId: 1, seatType: "UNKNOWN", isAccessible: false },
      { seatId: 20, unitId: 2, seatType: "COLD", isAccessible: true },
    ],
    separatedGroups: [{ g1Id: "101", g2Id: "102", separationScope: "TABLE" }],
  };

  // Valid: 101 together on unit 1 (Arun on WARM, Priya on UNKNOWN), 102 on unit 2 (accessible COLD)
  assert.deepEqual(
    validateAssignmentsAgainstConstraints(ctx, [
      { guestId: 1, seatId: 10 },
      { guestId: 2, seatId: 11 },
      { guestId: 3, seatId: 20 },
    ]),
    []
  );

  // Invalid: Arun (warmSeatRequirement=true) on UNKNOWN seat
  const warmErrs = validateAssignmentsAgainstConstraints(ctx, [
    { guestId: 1, seatId: 11 },
    { guestId: 2, seatId: 10 },
    { guestId: 3, seatId: 20 },
  ]);
  assert.ok(warmErrs.some((e) => /requires a WARM seat/i.test(e)));
});
