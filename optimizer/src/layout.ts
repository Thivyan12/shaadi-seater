export const sectionOf = (n: number, units: number, sections: number) => Math.min(sections, Math.ceil(n / Math.ceil(units / sections)));
export const defaultAccessible = (type: string, unit: number, seat: number, cap: number) => type === "TABLE" ? true : unit === 1 || seat === 1 || seat === cap;
export const seatPos = (type: string, unit: number, seat: number) => type === "ROW" ? { position_x: (seat - 1) * 30, position_y: (unit - 1) * 40 } : { position_x: null, position_y: null };
export async function createUnitsAndSeats(tx: any, plan_id: number, type: "ROW" | "TABLE", unitCount: number, perUnit: number, sections: number, fromUnit = 1, defaults = true) {
  const nums = Array.from({ length: unitCount - fromUnit + 1 }, (_, i) => fromUnit + i);
  if (!nums.length) return;
  await tx.venueUnit.createMany({ data: nums.map(n => ({ plan_id, unit_type: type, unit_number: n, capacity: perUnit, front_rank: n, section_number: sectionOf(n, unitCount, sections) })) });
  const units = await tx.venueUnit.findMany({ where: { plan_id, unit_number: { gte: fromUnit } } });
  const seats: any[] = [];
  for (const u of units) for (let s = 1; s <= perUnit; s++)
    seats.push({ unit_id: u.unit_id, seat_number: s, ...seatPos(type, u.unit_number, s), is_accessible: defaults ? defaultAccessible(type, u.unit_number, s, perUnit) : false, accessibility_source: "DEFAULT", seat_type: "UNKNOWN", zone_source: "NONE" });
  await tx.seat.createMany({ data: seats });
}
