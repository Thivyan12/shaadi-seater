import ExcelJS from "exceljs";
import path from "node:path";
import { Readable } from "node:stream";

export type RsvpStatusValue = "ACCEPTED" | "DECLINED" | "PENDING";

export type ParsedGuestRow = {
  name: string;
  age: number | null;
  priority: "HIGH" | "MEDIUM";
  rsvpStatus: RsvpStatusValue;
  groupId: string | null;
  mobileNumber: string | null;
  accessibilityRequired: boolean;
  warmSeatRequirement: boolean;
};

export type ParsedSeparationRule = {
  g1Id: string;
  g2Id: string;
};

export type GuestRowValidationError = {
  row: number;
  field: string;
  message: string;
};

export type GuestParseResult = {
  rows: ParsedGuestRow[];
  separationRules: ParsedSeparationRule[];
  errors: GuestRowValidationError[];
  detectedColumns: string[];
  totalRows: number;
};

export type ParseGuestFileOptions = {
  existingGroupIds?: Iterable<string>;
};

export function normalizeHeader(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

function asText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") {
    if ("richText" in value && Array.isArray((value as { richText?: unknown }).richText)) {
      return ((value as { richText: Array<{ text?: unknown }> }).richText)
        .map((part) => String(part?.text ?? ""))
        .join("")
        .trim();
    }
    if ("result" in value) {
      return asText((value as { result?: unknown }).result);
    }
    if ("text" in value) {
      return String((value as { text?: unknown }).text ?? "").trim();
    }
  }
  return String(value).trim();
}

function parseBooleanCell(value: unknown): { valid: boolean; value: boolean } {
  if (typeof value === "boolean") return { valid: true, value };
  const text = asText(value).toLowerCase();
  if (text === "" || ["false", "no", "n", "0"].includes(text)) {
    return { valid: true, value: false };
  }
  if (["yes", "true", "1", "required", "y"].includes(text)) {
    return { valid: true, value: true };
  }
  return { valid: false, value: false };
}

function parseRsvpStatusCell(value: unknown): {
  valid: boolean;
  value: RsvpStatusValue;
} {
  const text = asText(value).toLowerCase().replace(/[\s-]+/g, "_");
  if (
    text === "" ||
    ["accepted", "attending", "confirmed", "yes", "y"].includes(text)
  ) {
    return { valid: true, value: "ACCEPTED" };
  }
  if (
    ["declined", "not_attending", "no", "n", "cancelled", "canceled"].includes(
      text
    )
  ) {
    return { valid: true, value: "DECLINED" };
  }
  if (["pending", "maybe", "invited", "tentative"].includes(text)) {
    return { valid: true, value: "PENDING" };
  }
  return { valid: false, value: "ACCEPTED" };
}

function findColumnIndex(headers: string[], aliases: string[]): number {
  for (const alias of aliases) {
    const idx = headers.indexOf(alias);
    if (idx >= 0) return idx;
  }
  return -1;
}

export async function parseGuestFile(
  file: Express.Multer.File,
  options?: ParseGuestFileOptions
): Promise<GuestParseResult> {
  const workbook = new ExcelJS.Workbook();
  const ext = path.extname(file.originalname).toLowerCase();
  const isCsv = ext === ".csv" || file.mimetype.includes("csv");

  if (isCsv) {
    await workbook.csv.read(Readable.from([Buffer.from(file.buffer)]));
  } else {
    await workbook.xlsx.load(
      Buffer.from(file.buffer) as unknown as Parameters<
        typeof workbook.xlsx.load
      >[0]
    );
  }

  const sheet = workbook.worksheets[0];
  if (!sheet || sheet.rowCount < 2) {
    return {
      rows: [],
      separationRules: [],
      errors: [
        {
          row: 1,
          field: "file",
          message: "The guest file must contain a header row and at least one guest row.",
        },
      ],
      detectedColumns: [],
      totalRows: 0,
    };
  }

  const rawHeaders = (sheet.getRow(1).values as unknown[]).slice(1);
  const headers = rawHeaders.map(normalizeHeader);

  const colIdx = {
    name: findColumnIndex(headers, ["name", "guest_name", "full_name"]),
    age: findColumnIndex(headers, ["age"]),
    priority: findColumnIndex(headers, ["priority"]),
    rsvpStatus: findColumnIndex(headers, [
      "rsvp_status",
      "rsvp",
      "attendance",
      "status",
    ]),
    groupId: findColumnIndex(headers, ["group_id", "group", "family_id", "family"]),
    separationGroup: findColumnIndex(headers, [
      "separation_group",
      "separated_groups",
      "separation",
      "separated_group",
    ]),
    mobileNumber: findColumnIndex(headers, [
      "mobile_no",
      "mobile_number",
      "mobile",
      "phone",
      "phone_number",
    ]),
    accessibility: findColumnIndex(headers, [
      "accessibility",
      "accessibility_required",
      "accessible",
    ]),
    warmSeat: findColumnIndex(headers, [
      "warm_seat_requirement",
      "warm_seat",
      "warm",
    ]),
  };

  if (colIdx.name < 0) {
    return {
      rows: [],
      separationRules: [],
      errors: [
        {
          row: 1,
          field: "name",
          message:
            "Missing required 'name' column (accepted headers: name, guest_name, full_name).",
        },
      ],
      detectedColumns: headers.filter(Boolean),
      totalRows: 0,
    };
  }

  const rows: ParsedGuestRow[] = [];
  const errors: GuestRowValidationError[] = [];
  const seenKeys = new Set<string>();
  const pendingSeparations: Array<{
    rowNumber: number;
    guestName: string;
    groupId: string | null;
    targets: string[];
  }> = [];
  let totalRows = 0;

  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;

    const values = row.values as unknown[];
    const get = (idx: number) => (idx < 0 ? undefined : values[idx + 1]);

    // Skip completely blank rows
    const hasAnyValue = values
      .slice(1)
      .some((v) => asText(v).length > 0);
    if (!hasAnyValue) return;

    totalRows += 1;

    const name = asText(get(colIdx.name));
    if (!name) {
      errors.push({
        row: rowNumber,
        field: "name",
        message: "Guest name is required.",
      });
      return;
    }

    const rawAge = asText(get(colIdx.age));
    let age: number | null = null;
    if (rawAge) {
      const parsed = Number(rawAge);
      if (!Number.isInteger(parsed) || parsed < 0 || parsed > 120) {
        errors.push({
          row: rowNumber,
          field: "age",
          message: `Invalid age "${rawAge}" for "${name}". Must be an integer between 0 and 120.`,
        });
        return;
      }
      age = parsed;
    }

    const priorityText = asText(get(colIdx.priority)).toUpperCase();
    if (priorityText && !["HIGH", "MEDIUM"].includes(priorityText)) {
      errors.push({
        row: rowNumber,
        field: "priority",
        message: `Invalid priority "${priorityText}" for "${name}". Use HIGH or MEDIUM.`,
      });
      return;
    }

    const rsvpParsed = parseRsvpStatusCell(get(colIdx.rsvpStatus));
    if (!rsvpParsed.valid) {
      errors.push({
        row: rowNumber,
        field: "rsvp_status",
        message: `Invalid rsvp_status "${asText(get(colIdx.rsvpStatus))}" for "${name}". Use ACCEPTED, DECLINED, or PENDING.`,
      });
      return;
    }

    const accParsed = parseBooleanCell(get(colIdx.accessibility));
    if (!accParsed.valid) {
      errors.push({
        row: rowNumber,
        field: "accessibility_required",
        message: `Invalid accessibility value "${asText(get(colIdx.accessibility))}" for "${name}". Use true/false or yes/no.`,
      });
      return;
    }

    const warmParsed = parseBooleanCell(get(colIdx.warmSeat));
    if (!warmParsed.valid) {
      errors.push({
        row: rowNumber,
        field: "warm_seat_requirement",
        message: `Invalid warm_seat_requirement value "${asText(get(colIdx.warmSeat))}" for "${name}". Use true/false or yes/no.`,
      });
      return;
    }

    const groupId = asText(get(colIdx.groupId)) || null;
    const dedupeKey = `${name.toLowerCase()}::${(groupId ?? "").toLowerCase()}`;
    if (seenKeys.has(dedupeKey)) {
      errors.push({
        row: rowNumber,
        field: "name",
        message: `Duplicate guest "${name}"${groupId ? ` in group "${groupId}"` : ""}.`,
      });
      return;
    }
    seenKeys.add(dedupeKey);

    const rawSeparation = asText(get(colIdx.separationGroup));
    if (rawSeparation) {
      const targets = rawSeparation
        .split(/[,;]/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (targets.length > 0) {
        pendingSeparations.push({
          rowNumber,
          guestName: name,
          groupId,
          targets,
        });
      }
    }

    rows.push({
      name,
      age,
      priority: priorityText === "HIGH" ? "HIGH" : "MEDIUM",
      rsvpStatus: rsvpParsed.value,
      groupId,
      mobileNumber: asText(get(colIdx.mobileNumber)) || null,
      accessibilityRequired: accParsed.value,
      warmSeatRequirement: warmParsed.value,
    });
  });

  if (totalRows === 0) {
    errors.push({
      row: 2,
      field: "file",
      message: "No guest rows were found in the uploaded file.",
    });
  }

  // Resolve and validate separation rules across all known groups
  const canonicalGroupByLower = new Map<string, string>();
  if (options?.existingGroupIds) {
    for (const gid of options.existingGroupIds) {
      const trimmed = String(gid ?? "").trim();
      if (trimmed && !canonicalGroupByLower.has(trimmed.toLowerCase())) {
        canonicalGroupByLower.set(trimmed.toLowerCase(), trimmed);
      }
    }
  }
  for (const row of rows) {
    if (row.groupId && !canonicalGroupByLower.has(row.groupId.toLowerCase())) {
      canonicalGroupByLower.set(row.groupId.toLowerCase(), row.groupId);
    }
  }

  const separationMap = new Map<string, ParsedSeparationRule>();
  for (const entry of pendingSeparations) {
    if (!entry.groupId) {
      errors.push({
        row: entry.rowNumber,
        field: "separation_group",
        message: `Guest "${entry.guestName}" specifies separation_group "${entry.targets.join(", ")}" but has no group_id.`,
      });
      continue;
    }

    const srcCanonical =
      canonicalGroupByLower.get(entry.groupId.toLowerCase()) ?? entry.groupId;

    for (const target of entry.targets) {
      const targetLower = target.toLowerCase();
      if (targetLower === entry.groupId.toLowerCase()) {
        errors.push({
          row: entry.rowNumber,
          field: "separation_group",
          message: `Group "${srcCanonical}" cannot be separated from itself.`,
        });
        continue;
      }

      const targetCanonical = canonicalGroupByLower.get(targetLower);
      if (!targetCanonical) {
        errors.push({
          row: entry.rowNumber,
          field: "separation_group",
          message: `Separation target group "${target}" does not exist in the guest list.`,
        });
        continue;
      }

      const [g1Id, g2Id] =
        srcCanonical.toLowerCase() <= targetCanonical.toLowerCase()
          ? [srcCanonical, targetCanonical]
          : [targetCanonical, srcCanonical];
      const key = `${g1Id.toLowerCase()}::${g2Id.toLowerCase()}`;
      if (!separationMap.has(key)) {
        separationMap.set(key, { g1Id, g2Id });
      }
    }
  }

  return {
    rows,
    separationRules: Array.from(separationMap.values()),
    errors,
    detectedColumns: headers.filter(Boolean),
    totalRows,
  };
}
