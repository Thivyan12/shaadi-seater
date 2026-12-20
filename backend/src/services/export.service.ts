import ExcelJS from "exceljs";
import type { getWorkspace } from "./workspace.service";

type WorkspacePayload = Awaited<ReturnType<typeof getWorkspace>>;

export function sanitizeCsvCell(value: unknown): string {
  const raw = String(value ?? "");
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function buildCsvExport(
  data: WorkspacePayload,
  view: "guest" | "table" = "guest"
): string {
  const guestById = new Map(data.guests.map((g) => [g.guest_id, g]));
  const seatById = new Map(
    data.units.flatMap((u) =>
      u.seats.map((seat) => [
        seat.seat_id,
        {
          ...seat,
          unit_number: u.unit_number,
          unit_type: u.unit_type,
          section_number: u.section_number,
        },
      ])
    )
  );
  const assignByGuest = new Map(
    data.assignments.map((a) => [a.guest_id, a])
  );

  if (view === "table") {
    const lines = [
      "unit_type,unit_number,section_number,seat_number,guest_id,guest_name,group_id,priority,seat_zone,is_accessible,assignment_source,is_locked",
    ];
    for (const unit of data.units) {
      for (const seat of unit.seats) {
        const guest = seat.assigned_guest_id
          ? guestById.get(seat.assigned_guest_id)
          : undefined;
        const assign = guest ? assignByGuest.get(guest.guest_id) : undefined;
        lines.push(
          [
            sanitizeCsvCell(unit.unit_type),
            unit.unit_number,
            unit.section_number,
            seat.seat_number,
            guest ? guest.guest_id : "",
            sanitizeCsvCell(guest?.name ?? "Available"),
            sanitizeCsvCell(guest?.group_id ?? ""),
            sanitizeCsvCell(guest?.priority ?? ""),
            sanitizeCsvCell(seat.seat_type),
            seat.is_accessible ? "Yes" : "No",
            sanitizeCsvCell(assign?.source ?? ""),
            assign?.is_locked ? "Yes" : "No",
          ].join(",")
        );
      }
    }
    return lines.join("\n");
  }

  const lines = [
    "guest_id,guest_name,group_id,priority,rsvp_status,age,accessibility_required,warm_seat_requirement,unit_type,unit_number,seat_number,assignment_source,is_locked",
  ];
  const sortedGuests = [...data.guests].sort((a, b) =>
    a.name.localeCompare(b.name)
  );
  for (const guest of sortedGuests) {
    const assign = assignByGuest.get(guest.guest_id);
    const seat = assign ? seatById.get(assign.seat_id) : undefined;
    lines.push(
      [
        guest.guest_id,
        sanitizeCsvCell(guest.name),
        sanitizeCsvCell(guest.group_id ?? ""),
        sanitizeCsvCell(guest.priority),
        sanitizeCsvCell(guest.rsvp_status ?? "ACCEPTED"),
        guest.age ?? "",
        guest.accessibility_required ? "Yes" : "No",
        guest.warm_seat_requirement ? "Yes" : "No",
        sanitizeCsvCell(seat?.unit_type ?? ""),
        seat?.unit_number ?? "",
        seat?.seat_number ?? "",
        sanitizeCsvCell(assign?.source ?? "UNASSIGNED"),
        assign?.is_locked ? "Yes" : "No",
      ].join(",")
    );
  }
  return lines.join("\n");
}

export async function buildXlsxExport(data: WorkspacePayload): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Shaadi Seating Solver";
  workbook.created = new Date();

  const guestById = new Map(data.guests.map((g) => [g.guest_id, g]));
  const seatById = new Map(
    data.units.flatMap((u) =>
      u.seats.map((seat) => [
        seat.seat_id,
        {
          ...seat,
          unit_number: u.unit_number,
          unit_type: u.unit_type,
          section_number: u.section_number,
        },
      ])
    )
  );
  const assignByGuest = new Map(
    data.assignments.map((a) => [a.guest_id, a])
  );

  // Sheet 1: Summary
  const summary = workbook.addWorksheet("Summary");
  summary.columns = [
    { header: "Field", key: "field", width: 28 },
    { header: "Value", key: "value", width: 40 },
  ];
  summary.addRows([
    { field: "Wedding / Plan Name", value: data.plan.plan_name },
    { field: "Plan Number", value: data.plan.plan_no },
    { field: "Status", value: data.plan.status },
    { field: "Arrangement Type", value: data.plan.arrangement_type },
    { field: "Total Guests", value: data.guests.length },
    { field: "Assigned Guests", value: data.assignments.length },
    { field: "Total Venue Capacity", value: data.plan.total_capacity },
    { field: "Sections", value: data.plan.section_count },
    { field: "Exported At (UTC)", value: new Date().toISOString() },
  ]);
  summary.getRow(1).font = { bold: true };

  // Sheet 2: Guest-wise Seating
  const guestSheet = workbook.addWorksheet("Guest-wise Seating");
  guestSheet.columns = [
    { header: "Guest Name", key: "name", width: 26 },
    { header: "Group / Family", key: "group", width: 18 },
    { header: "Priority", key: "priority", width: 12 },
    { header: "RSVP", key: "rsvp", width: 12 },
    { header: "Age", key: "age", width: 8 },
    { header: "Accessible Req.", key: "acc", width: 15 },
    { header: "Warm Seat Req.", key: "warm", width: 15 },
    { header: "Unit", key: "unit", width: 14 },
    { header: "Seat #", key: "seat", width: 10 },
    { header: "Source", key: "source", width: 12 },
    { header: "Locked", key: "locked", width: 10 },
  ];
  guestSheet.getRow(1).font = { bold: true };

  const sortedGuests = [...data.guests].sort((a, b) =>
    a.name.localeCompare(b.name)
  );
  for (const g of sortedGuests) {
    const assign = assignByGuest.get(g.guest_id);
    const seat = assign ? seatById.get(assign.seat_id) : undefined;
    guestSheet.addRow({
      name: g.name,
      group: g.group_id ?? "",
      priority: g.priority,
      rsvp: g.rsvp_status ?? "ACCEPTED",
      age: g.age ?? "",
      acc: g.accessibility_required ? "Yes" : "No",
      warm: g.warm_seat_requirement ? "Yes" : "No",
      unit: seat ? `${seat.unit_type} ${seat.unit_number}` : "Unassigned",
      seat: seat?.seat_number ?? "",
      source: assign?.source ?? "UNASSIGNED",
      locked: assign?.is_locked ? "Yes" : "No",
    });
  }

  // Sheet 3: Table-wise Seating
  const unitSheet = workbook.addWorksheet("Table-wise Seating");
  unitSheet.columns = [
    { header: "Unit", key: "unit", width: 14 },
    { header: "Section", key: "section", width: 10 },
    { header: "Seat #", key: "seat", width: 10 },
    { header: "Guest Name", key: "guest", width: 26 },
    { header: "Group / Family", key: "group", width: 18 },
    { header: "Seat Zone", key: "zone", width: 12 },
    { header: "Accessible Seat", key: "acc", width: 15 },
    { header: "Locked", key: "locked", width: 10 },
  ];
  unitSheet.getRow(1).font = { bold: true };

  for (const unit of data.units) {
    for (const seat of unit.seats) {
      const guest = seat.assigned_guest_id
        ? guestById.get(seat.assigned_guest_id)
        : undefined;
      const assign = guest ? assignByGuest.get(guest.guest_id) : undefined;
      unitSheet.addRow({
        unit: `${unit.unit_type} ${unit.unit_number}`,
        section: unit.section_number,
        seat: seat.seat_number,
        guest: guest?.name ?? "Available",
        group: guest?.group_id ?? "",
        zone: seat.seat_type,
        acc: seat.is_accessible ? "Yes" : "No",
        locked: assign?.is_locked ? "Yes" : "No",
      });
    }
  }

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}
