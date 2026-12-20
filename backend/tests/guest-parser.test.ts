import test from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { parseGuestFile, normalizeHeader } from "../src/services/guest-parser";

function makeCsvFile(content: string, originalname = "guests.csv"): Express.Multer.File {
  const buffer = Buffer.from(content, "utf-8");
  return {
    fieldname: "guest_file",
    originalname,
    encoding: "7bit",
    mimetype: "text/csv",
    buffer,
    size: buffer.length,
    stream: null as any,
    destination: "",
    filename: originalname,
    path: "",
  };
}

async function makeXlsxFile(
  headers: string[],
  rows: unknown[][],
  originalname = "guests.xlsx"
): Promise<Express.Multer.File> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Guests");
  ws.addRow(headers);
  for (const r of rows) ws.addRow(r);
  const arr = await wb.xlsx.writeBuffer();
  const buffer = Buffer.from(arr);
  return {
    fieldname: "guest_file",
    originalname,
    encoding: "7bit",
    mimetype: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer,
    size: buffer.length,
    stream: null as any,
    destination: "",
    filename: originalname,
    path: "",
  };
}

test("normalizeHeader handles spaces and hyphens", () => {
  assert.equal(normalizeHeader(" Group ID "), "group_id");
  assert.equal(normalizeHeader("mobile-no"), "mobile_no");
});

test("parseGuestFile maps common column variations accurately", async () => {
  const csv = [
    "name,Group,age,priority,mobile_no,accessibility_required,warm_seat_requirement",
    "Aarav Sharma,Sharma,32,HIGH,9876543210,false,false",
    "Dadi Sharma,Sharma,74,MEDIUM,9876543211,yes,true",
  ].join("\n");

  const result = await parseGuestFile(makeCsvFile(csv));
  assert.equal(result.errors.length, 0);
  assert.equal(result.rows.length, 2);
  assert.deepEqual(result.rows[0], {
    name: "Aarav Sharma",
    age: 32,
    priority: "HIGH",
    rsvpStatus: "ACCEPTED",
    groupId: "Sharma",
    mobileNumber: "9876543210",
    accessibilityRequired: false,
    warmSeatRequirement: false,
  });
  assert.equal(result.rows[1].accessibilityRequired, true);
  assert.equal(result.rows[1].warmSeatRequirement, true);
});

test("parseGuestFile reports row-specific errors for invalid age, priority, and duplicates", async () => {
  const csv = [
    "name,group_id,age,priority",
    "Priya Patel,Patel,150,HIGH",
    "Rohan Patel,Patel,28,LOW",
    "Meera Patel,Patel,30,MEDIUM",
    "Meera Patel,Patel,30,MEDIUM",
  ].join("\n");

  const result = await parseGuestFile(makeCsvFile(csv));
  assert.equal(result.rows.length, 1);
  assert.equal(result.errors.length, 3);
  assert.equal(result.errors[0].row, 2);
  assert.equal(result.errors[0].field, "age");
  assert.equal(result.errors[1].row, 3);
  assert.equal(result.errors[1].field, "priority");
  assert.equal(result.errors[2].row, 5);
  assert.equal(result.errors[2].field, "name");
});

test("Test A: Excel separation_group import deduplicates reciprocal pairs and keeps guests clean", async () => {
  const xlsx = await makeXlsxFile(
    ["name", "group_id", "separation_group", "age", "priority", "accessibility_required", "warm_seat_requirement"],
    [
      ["Arun", "101", "102", 45, "HIGH", false, true],
      ["Priya", "101", "102", 42, "HIGH", false, false],
      ["Kumar", "102", "101", 50, "MEDIUM", false, true],
      ["Meena", "102", "101", 48, "MEDIUM", true, false],
      ["Ravi", "103", "", 30, "MEDIUM", false, false],
    ]
  );

  const result = await parseGuestFile(xlsx);
  assert.equal(result.errors.length, 0);
  assert.equal(result.rows.length, 5);
  // Separation must NOT be stored as a guest attribute
  assert.equal("separationGroup" in result.rows[0], false);
  // Reciprocal 101->102 and 102->101 must produce exactly ONE canonical pair
  assert.deepEqual(result.separationRules, [{ g1Id: "101", g2Id: "102" }]);
});

test("parseGuestFile supports legacy 'separation' alias and rejects self/nonexistent separation", async () => {
  const csvAlias = [
    "name,group_id,separation",
    "A,G1,G2",
    "B,G2,G1",
  ].join("\n");
  const aliasRes = await parseGuestFile(makeCsvFile(csvAlias));
  assert.equal(aliasRes.errors.length, 0);
  assert.deepEqual(aliasRes.separationRules, [{ g1Id: "G1", g2Id: "G2" }]);

  const csvBad = [
    "name,group_id,separation_group",
    "Self Guest,101,101",
    "Unknown Target,102,999",
    "No Group,,101",
  ].join("\n");
  const badRes = await parseGuestFile(makeCsvFile(csvBad));
  assert.equal(badRes.errors.length, 3);
  assert.match(badRes.errors[0].message, /cannot be separated from itself/i);
  assert.match(badRes.errors[1].message, /does not exist/i);
  assert.match(badRes.errors[2].message, /has no group_id/i);
});

test("parseGuestFile resolves separation_group against existingGroupIds on incremental import", async () => {
  const csv = [
    "name,group_id,separation_group",
    "Late Guest,104,101",
  ].join("\n");
  const res = await parseGuestFile(makeCsvFile(csv), { existingGroupIds: ["101", "102"] });
  assert.equal(res.errors.length, 0);
  assert.deepEqual(res.separationRules, [{ g1Id: "101", g2Id: "104" }]);
});
