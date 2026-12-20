import { cfg } from "./config"; import { HttpError } from "./errors";
export async function runOptimizer(plan: any, guests: any[], seats: any[], rules: { g1_id: string; g2_id: string }[]) {
  const groups = new Set(guests.map(g => g.group_id));
  const body = {
    arrangement_type: plan.arrangement_type,
    guests: guests.map(g => ({ guest_id: g.guest_id, group_id: g.group_id, age: g.age, priority: g.priority, accessibility_required: g.accessibility_required, warm_seat_requirement: g.warm_seat_requirement })),
    seats: seats.map(s => ({ seat_id: s.seat_id, unit_number: s.unit.unit_number, seat_number: s.seat_number, seat_type: s.seat_type, is_accessible: s.is_accessible, front_rank: s.unit.front_rank })),
    separation_rules: rules.filter(r => groups.has(r.g1_id) && groups.has(r.g2_id)).map(r => ({ g1_id: r.g1_id, g2_id: r.g2_id })),
    default_separation_distance: 5,
  };
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), cfg.optimizerTimeoutMs);
  try {
    const res = await fetch(`${cfg.optimizerUrl}/optimize`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: ctrl.signal });
    const json: any = await res.json().catch(() => ({}));
    if (res.status === 422) throw new HttpError(422, "Optimizer rejected the input", { status: "VALIDATION_FAILED", reason: JSON.stringify(json.detail ?? json) });
    if (!res.ok) throw new HttpError(502, "Optimizer service failed", { status: json.status ?? "MODEL_INVALID", reason: json.reason ?? res.statusText });
    return json;
  } catch (e: any) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(502, e.name === "AbortError" ? "Optimizer timed out" : `Optimizer service unreachable (${cfg.optimizerUrl})`, { status: "UNKNOWN" });
  } finally { clearTimeout(t); }
}
