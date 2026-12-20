import { useMemo, useState } from "react";
import { ArrowRight, Lock, Search, Sparkles, X } from "lucide-react";
import type { AssignmentComparisonRow } from "../types";
import { btnSecondary, cardClass, inputClass } from "./ui";

type StatusFilter = "ALL" | AssignmentComparisonRow["status"];

interface ComparisonModalProps {
  open: boolean;
  rows: AssignmentComparisonRow[];
  onClose: () => void;
}

export function ComparisonModal({
  open,
  rows,
  onClose,
}: ComparisonModalProps) {
  const [filter, setFilter] = useState<StatusFilter>("ALL");
  const [search, setSearch] = useState("");

  const counts = useMemo(() => {
    return {
      total: rows.length,
      moved: rows.filter((r) => r.status === "MOVED").length,
      newlyAssigned: rows.filter((r) => r.status === "NEWLY_ASSIGNED").length,
      unchanged: rows.filter((r) => r.status === "UNCHANGED").length,
      locked: rows.filter((r) => r.status === "LOCKED").length,
    };
  }, [rows]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (filter !== "ALL" && r.status !== filter) return false;
      if (!q) return true;
      return (
        r.guest_name.toLowerCase().includes(q) ||
        (r.group_id ?? "").toLowerCase().includes(q)
      );
    });
  }, [rows, filter, search]);

  if (!open) return null;

  const badgeStyle = (status: AssignmentComparisonRow["status"]) => {
    switch (status) {
      case "MOVED":
        return "border-amber-200 bg-amber-50 text-amber-800";
      case "NEWLY_ASSIGNED":
        return "border-emerald-200 bg-emerald-50 text-emerald-700";
      case "LOCKED":
        return "border-[#d8c69d] bg-[#fbf8f0] text-[#8b713b]";
      default:
        return "border-slate-200 bg-slate-100 text-slate-600";
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#17243b]/50 p-4 backdrop-blur-xs"
    >
      <div
        className={`${cardClass} flex max-h-[88vh] w-full max-w-4xl flex-col shadow-2xl`}
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#9b8047]">
              <Sparkles size={14} />
              Optimization Summary
            </div>
            <h2 className="mt-1 font-serif text-2xl font-bold text-[#17243b]">
              Before &amp; after assignment comparison
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close comparison"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X size={20} />
          </button>
        </div>

        {/* Summary Counters */}
        <div className="my-4 grid grid-cols-2 gap-2.5 sm:grid-cols-5">
          {(
            [
              ["ALL", "Total guests", counts.total],
              ["NEWLY_ASSIGNED", "Newly assigned", counts.newlyAssigned],
              ["MOVED", "Moved", counts.moved],
              ["UNCHANGED", "Unchanged", counts.unchanged],
              ["LOCKED", "Locked", counts.locked],
            ] as const
          ).map(([key, label, value]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`rounded-xl border p-2.5 text-left transition ${
                filter === key
                  ? "border-[#17243b] bg-[#17243b] text-white"
                  : "border-slate-200 bg-[#fbfaf7] text-[#17243b] hover:border-[#b99a59]"
              }`}
            >
              <p
                className={`text-[10px] uppercase tracking-wider ${
                  filter === key ? "text-slate-300" : "text-slate-400"
                }`}
              >
                {label}
              </p>
              <p className="mt-0.5 text-lg font-bold">{value}</p>
            </button>
          ))}
        </div>

        <div className="mb-3 flex items-center gap-3">
          <div className="relative flex-1">
            <Search
              size={15}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
            />
            <input
              type="search"
              placeholder="Filter by guest name or group..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className={`${inputClass} mt-0 pl-9`}
            />
          </div>
        </div>

        <div className="flex-1 overflow-auto rounded-xl border border-slate-200">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="sticky top-0 bg-slate-50 text-xs uppercase tracking-wider text-slate-400">
              <tr className="border-b border-slate-200">
                <th className="px-4 py-3">Guest</th>
                <th className="px-4 py-3">Previous seat</th>
                <th className="px-4 py-3">New seat</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Reason</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((row) => (
                <tr
                  key={row.guest_id}
                  className="border-b border-slate-100 last:border-0"
                >
                  <td className="px-4 py-2.5">
                    <p className="font-semibold text-[#17243b]">
                      {row.guest_name}
                    </p>
                    <p className="text-xs text-slate-400">
                      {row.group_id || "No group"} · {row.priority}
                    </p>
                  </td>
                  <td className="px-4 py-2.5 text-xs text-slate-500">
                    {row.previous_seat ? row.previous_seat.label : "Unassigned"}
                  </td>
                  <td className="px-4 py-2.5 text-xs font-semibold text-[#17243b]">
                    <span className="inline-flex items-center gap-1.5">
                      {row.previous_seat &&
                        row.new_seat &&
                        row.previous_seat.seat_id !== row.new_seat.seat_id && (
                          <ArrowRight size={12} className="text-[#b99a59]" />
                        )}
                      {row.new_seat ? row.new_seat.label : "Unassigned"}
                    </span>
                  </td>
                  <td className="px-4 py-2.5">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold ${badgeStyle(
                        row.status
                      )}`}
                    >
                      {row.status === "LOCKED" && <Lock size={10} />}
                      {row.status.replace("_", " ")}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-xs text-slate-500">
                    {row.reason}
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td
                    colSpan={5}
                    className="px-4 py-8 text-center text-sm text-slate-400"
                  >
                    No matching guest records.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="mt-4 flex justify-end border-t border-slate-100 pt-3">
          <button type="button" onClick={onClose} className={btnSecondary}>
            Close comparison
          </button>
        </div>
      </div>
    </div>
  );
}
