import * as XLSX from "xlsx";
export type ParsedGuest = { name: string; group_id: string; age: number; priority: "HIGH" | "MEDIUM"; mobile_number: string | null; accessibility_required: boolean; warm_seat_requirement: boolean };
export type RowError = { row: number; column: string; message: string };
const norm = (k: string) => k.trim().toLowerCase().replace(/[\s-]+/g, "_");
const bool = (v: any): boolean | null => {
  const s = String(v ?? "").trim().toLowerCase();
  if (["true", "yes", "y", "1"].includes(s)) return true;
  if (["false", "no", "n", "0", ""].includes(s)) return false;
  return null;
};
export function parseWorkbook(buf: Buffer) {
  const errors: RowError[] = [];
  let rows: Record<string, any>[] = [];
  try {
    const wb = XLSX.read(buf, { type: "buffer" });
    const ws = wb.Sheets[wb.SheetNames[0]];
    rows = XLSX.utils.sheet_to_json(ws, { defval: "", raw: false });
  } catch { return { guests: [], pairs: [], errors: [{ row: 0, column: "file", message: "Could not read workbook" }] }; }
  if (!rows.length) return { guests: [], pairs: [], errors: [{ row: 1, column: "file", message: "Workbook has no guest rows" }] };
  const headers = new Set(Object.keys(rows[0]).map(norm));
  for (const c of ["name", "age", "group_id"]) if (!headers.has(c)) errors.push({ row: 1, column: c, message: `Missing required column '${c}'` });
  if (errors.length) return { guests: [], pairs: [], errors };
  const guests: ParsedGuest[] = []; const seps: { row: number; group: string; targets: string[] }[] = [];
  rows.forEach((raw, i) => {
    const r: Record<string, any> = {}; for (const k of Object.keys(raw)) r[norm(k)] = raw[k];
    const row = i + 2; const before = errors.length;
    const name = String(r.name ?? "").trim(), group = String(r.group_id ?? "").trim();
    if (!name) errors.push({ row, column: "name", message: "Name is required" });
    if (!group) errors.push({ row, column: "group_id", message: "group_id is required" });
    const age = Number(r.age);
    if (String(r.age).trim() === "" || !Number.isInteger(age) || age < 0 || age > 120) errors.push({ row, column: "age", message: "Must be an integer from 0 to 120" });
    const pr = String(r.priority ?? "").trim().toUpperCase() || "MEDIUM";
    if (!["HIGH", "MEDIUM"].includes(pr)) errors.push({ row, column: "priority", message: "Must be HIGH or MEDIUM" });
    const acc = bool(r.accessibility ?? r.accessibility_required); if (acc === null) errors.push({ row, column: "accessibility", message: "Must be true or false" });
    const warmRaw = String(r.warm_seat_requirement ?? "").trim(); const warm = warmRaw === "" ? null : bool(warmRaw);
    if (warmRaw !== "" && warm === null) errors.push({ row, column: "warm_seat_requirement", message: "Must be true or false" });
    if (errors.length > before) return;
    guests.push({ name, group_id: group, age, priority: pr as any, mobile_number: String(r.mobile_no ?? r.mobile_number ?? "").trim() || null,
      accessibility_required: !!acc, warm_seat_requirement: warm === null ? age >= 57 : warm });
    seps.push({ row, group, targets: String(r.separation ?? "").split(/[,;]/).map(s => s.trim()).filter(Boolean) });
  });
  const known = new Set(guests.map(g => g.group_id)); const pairs = new Map<string, [string, string]>();
  for (const s of seps) for (const t of s.targets) {
    if (t === s.group) errors.push({ row: s.row, column: "separation", message: `Group ${t} cannot be separated from itself` });
    else if (!known.has(t)) errors.push({ row: s.row, column: "separation", message: `Unknown group_id '${t}'` });
    else { const p = [s.group, t].sort() as [string, string]; pairs.set(p.join("|"), p); }
  }
  return { guests, pairs: [...pairs.values()], errors };
}
