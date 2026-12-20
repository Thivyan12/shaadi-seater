import type { ReactNode } from "react";
import type { WorkspaceUnit as Unit, WorkspaceSeat as Seat } from "../types";
export type SeatView = { bg: string; text?: string; marks?: string; title: string; ring?: boolean };
export function SeatMap({ units, view, onSeat, type }: { units: Unit[]; view: (s: Seat, u: Unit) => SeatView; onSeat?: (s: Seat, u: Unit) => void; type: string }) {
  let lastSection = 0; const out: ReactNode[] = [];
  for (const u of units) {
    if (u.section_number !== lastSection) { lastSection = u.section_number; out.push(<div key={`sec${u.section_number}`} className="text-xs font-semibold text-gold uppercase tracking-wide mt-3">Section {u.section_number}</div>); }
    out.push(<div key={u.unit_id} className={`flex items-center gap-2 ${type === "TABLE" ? "bg-slate-50 border border-slate-200 rounded-2xl p-2" : ""}`}>
      <div className="w-16 shrink-0 text-xs font-medium text-slate-500">{type === "ROW" ? "Row" : "Table"} {u.unit_number}</div>
      <div className="flex flex-wrap gap-1">{u.seats.map((s: Seat) => { const v = view(s, u); return <button key={s.seat_id} type="button" title={v.title} aria-label={v.title} disabled={!onSeat} onClick={() => onSeat?.(s, u)}
        className={`relative min-w-9 h-9 px-1 rounded-md text-[10px] leading-tight font-medium border focus:outline-none focus:ring-2 focus:ring-gold ${v.ring ? "ring-2 ring-gold" : ""}`} style={{ background: v.bg, color: v.bg === "#ffffff" || v.bg === "#e2e8f0" ? "#14213d" : "#fff", borderColor: "#cbd5e1" }}>
        {v.text ?? s.seat_number}{v.marks && <span className="absolute -top-1 -right-1 text-[9px] bg-white text-navy border rounded px-0.5">{v.marks}</span>}</button>; })}</div></div>);
  }
  return <div className="space-y-2 overflow-x-auto"><div className="mx-auto w-48 text-center text-xs text-white bg-gold rounded py-1 mb-2">Stage / Mandap</div>{out}</div>;
}
export const Legend = ({ items }: { items: [string, string][] }) => <div className="flex flex-wrap gap-3 text-xs text-slate-600 mt-3">{items.map(([c, l]) => <span key={l} className="flex items-center gap-1"><i className="inline-block w-3 h-3 rounded border border-slate-300" style={{ background: c }} />{l}</span>)}<span>W = warm · C = cold · ♿ = accessible</span></div>;
