import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Printer,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { api } from "../api";
import { useWorkspace } from "../hooks/useWorkspace";
import type { ValidationReport } from "../types";
import { AppShell } from "../components/AppShell";
import {
  AlertBanner,
  ConfirmDialog,
  LoadingState,
  StatusBadge,
  btnPrimary,
  btnSecondary,
  cardClass,
  useToast,
} from "../components/ui";

type PrintMode = "CHART" | "GUEST_LIST" | "TABLE_LIST";

export function ValidationExportPage() {
  const { id = "" } = useParams();
  const toast = useToast();
  const { data, loading, error, reload } = useWorkspace(id);

  const [report, setReport] = useState<ValidationReport | null>(null);
  const [validating, setValidating] = useState(false);
  const [approving, setApproving] = useState(false);
  const [approveOpen, setApproveOpen] = useState(false);
  const [printMode, setPrintMode] = useState<PrintMode>("CHART");

  const runValidation = useCallback(async () => {
    if (!id) return;
    try {
      setValidating(true);
      const res = await api.validateWorkspace(id);
      setReport(res);
    } catch (err) {
      toast(
        err instanceof Error ? err.message : "Validation check failed.",
        "error"
      );
    } finally {
      setValidating(false);
    }
  }, [id, toast]);

  useEffect(() => {
    void runValidation();
  }, [runValidation]);

  const guestLookup = useMemo(() => {
    const map = new Map<number, { name: string; group_id: string | null; priority: string }>();
    if (!data) return map;
    for (const g of data.guests) {
      map.set(g.guest_id, {
        name: g.name,
        group_id: g.group_id,
        priority: g.priority,
      });
    }
    return map;
  }, [data]);

  const seatLookup = useMemo(() => {
    const map = new Map<
      number,
      { unit_number: number; unit_type: string; seat_number: number; section_number: number }
    >();
    if (!data) return map;
    for (const u of data.units) {
      for (const s of u.seats) {
        map.set(s.seat_id, {
          unit_number: u.unit_number,
          unit_type: u.unit_type,
          seat_number: s.seat_number,
          section_number: u.section_number,
        });
      }
    }
    return map;
  }, [data]);

  const assignmentByGuest = useMemo(() => {
    const map = new Map<number, number>();
    if (!data) return map;
    for (const a of data.assignments) {
      map.set(a.guest_id, a.seat_id);
    }
    return map;
  }, [data]);

  if (loading && !data) {
    return (
      <AppShell breadcrumbs={[{ label: "Validation & export" }]}>
        <LoadingState message="Loading validation & export..." />
      </AppShell>
    );
  }

  if (error && !data) {
    return (
      <AppShell breadcrumbs={[{ label: "Validation & export" }]}>
        <AlertBanner message={error} onRetry={() => void reload()} />
      </AppShell>
    );
  }

  if (!data) return null;

  const { plan, guests, units, assignments } = data;
  const isApproved = plan.status === "APPROVED";

  const handleApprove = async () => {
    try {
      setApproving(true);
      await api.approvePlan(id);
      setApproveOpen(false);
      await reload();
      await runValidation();
      toast("Wedding seating plan approved and locked.", "success");
    } catch (err) {
      toast(
        err instanceof Error ? err.message : "Unable to approve plan.",
        "error"
      );
    } finally {
      setApproving(false);
    }
  };

  const sortedGuests = [...guests].sort((a, b) => a.name.localeCompare(b.name));

  return (
    <AppShell
      plan={plan}
      assignedCount={assignments.length}
      breadcrumbs={[
        { label: plan.plan_name, to: `/plan/${id}` },
        { label: "Validation, approval & export" },
      ]}
    >
      {/* Header (hidden when printing) */}
      <div className="no-print mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="font-serif text-3xl font-bold text-[#17243b]">
              Validation, approval &amp; export
            </h1>
            <StatusBadge status={plan.status} />
          </div>
          <p className="mt-1 text-sm text-slate-500">
            Verify diagnostics, lock final approval, and export or print A4 seating sheets.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link to={`/plan/${id}/review`} className={btnSecondary}>
            <ArrowLeft size={15} />
            Seating review
          </Link>
          <button
            type="button"
            disabled={validating}
            onClick={() => void runValidation()}
            className={btnSecondary}
          >
            <RefreshCw size={15} className={validating ? "animate-spin" : ""} />
            Re-run checks
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className={btnPrimary}
          >
            <Printer size={15} />
            Print A4 view
          </button>
        </div>
      </div>

      {/* Diagnostics & Approval & Export Controls (hidden when printing) */}
      <div className="no-print mb-8 grid gap-6 lg:grid-cols-3">
        <section className={`${cardClass} lg:col-span-2`}>
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ShieldCheck size={20} className="text-[#a4874d]" />
              <h2 className="font-serif text-xl font-bold text-[#17243b]">
                Diagnostic &amp; validation checklist
              </h2>
            </div>
            {report && (
              <span
                className={`rounded-full px-3 py-1 text-xs font-bold ${
                  report.approval_ready
                    ? "bg-emerald-50 text-emerald-700"
                    : report.pre_optimize_ready
                      ? "bg-amber-50 text-amber-800"
                      : "bg-red-50 text-red-700"
                }`}
              >
                {report.approval_ready
                  ? "Ready for approval"
                  : report.pre_optimize_ready
                    ? "Ready to optimize"
                    : "Action required"}
              </span>
            )}
          </div>

          <div className="space-y-2.5">
            {report?.checks.map((chk) => (
              <div
                key={chk.code}
                className="flex items-start gap-3 rounded-xl border border-slate-100 bg-[#fcfbf8] px-4 py-3"
              >
                {chk.status === "PASS" ? (
                  <CheckCircle2
                    size={18}
                    className="mt-0.5 shrink-0 text-emerald-600"
                  />
                ) : chk.status === "WARN" ? (
                  <AlertTriangle
                    size={18}
                    className="mt-0.5 shrink-0 text-amber-600"
                  />
                ) : (
                  <XCircle
                    size={18}
                    className="mt-0.5 shrink-0 text-red-600"
                  />
                )}
                <div>
                  <p className="text-sm font-bold text-[#17243b]">
                    {chk.title}
                  </p>
                  <p className="text-xs text-slate-500">{chk.detail}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="space-y-6">
          {/* Approval Card */}
          <div className={cardClass}>
            <h2 className="font-serif text-lg font-bold text-[#17243b]">
              Final approval
            </h2>
            <p className="mt-1 text-xs leading-5 text-slate-500">
              {isApproved
                ? "This plan is approved and locked against further edits."
                : "Lock the seating arrangement once all validation checks pass."}
            </p>
            <button
              type="button"
              disabled={isApproved || approving || !report?.approval_ready}
              onClick={() => setApproveOpen(true)}
              className={`${btnPrimary} mt-4 w-full`}
            >
              <CheckCircle2 size={15} />
              {isApproved ? "Plan approved & locked" : "Approve final plan"}
            </button>
          </div>

          {/* Export Downloads Card */}
          <div className={cardClass}>
            <h2 className="font-serif text-lg font-bold text-[#17243b]">
              Export files
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Downloads reflect the latest saved PostgreSQL state.
            </p>
            <div className="mt-4 space-y-2.5">
              <a
                href={api.exportUrl(id, "guest")}
                download={`seating-plan-${id}-guest.csv`}
                className={`${btnSecondary} w-full justify-between`}
              >
                <span className="flex items-center gap-2">
                  <Download size={15} />
                  Guest-wise CSV
                </span>
                <span className="text-xs text-slate-400">.csv</span>
              </a>
              <a
                href={api.exportUrl(id, "table")}
                download={`seating-plan-${id}-table.csv`}
                className={`${btnSecondary} w-full justify-between`}
              >
                <span className="flex items-center gap-2">
                  <Download size={15} />
                  Table-wise CSV
                </span>
                <span className="text-xs text-slate-400">.csv</span>
              </a>
              <a
                href={api.exportXlsxUrl(id)}
                download={`seating-plan-${id}.xlsx`}
                className={`${btnSecondary} w-full justify-between`}
              >
                <span className="flex items-center gap-2">
                  <FileSpreadsheet size={15} className="text-emerald-700" />
                  Complete Excel Workbook
                </span>
                <span className="text-xs text-slate-400">.xlsx</span>
              </a>
            </div>
          </div>
        </section>
      </div>

      {/* Printable Preview Switcher (hidden when printing) */}
      <div className="no-print mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex rounded-xl border border-slate-200 bg-white p-1 text-xs font-semibold">
          {(
            [
              ["CHART", "Printable Seating Chart"],
              ["GUEST_LIST", "Printable Guest-wise List"],
              ["TABLE_LIST", "Printable Table-wise List"],
            ] as const
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              onClick={() => setPrintMode(mode)}
              className={`rounded-lg px-3 py-2 transition ${
                printMode === mode
                  ? "bg-[#17243b] text-white"
                  : "text-slate-600 hover:text-[#17243b]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <p className="text-xs text-slate-400">
          Formatted for A4 paper with automatic page breaks.
        </p>
      </div>

      {/* Printable Document Area */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm print:border-0 print:p-0 print:shadow-none">
        <div className="mb-6 border-b border-slate-200 pb-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-[#9b8047]">
                Shaadi Seating Solver · Official Arrangement
              </p>
              <h2 className="mt-1 font-serif text-2xl font-bold text-[#17243b]">
                {plan.plan_name}
              </h2>
            </div>
            <div className="text-right text-xs text-slate-500">
              <p>Plan: {plan.plan_no}</p>
              <p>
                Status: <strong>{plan.status}</strong> · {assignments.length}/
                {guests.length} seated
              </p>
            </div>
          </div>
        </div>

        {/* Mode 1: Seating Chart */}
        {printMode === "CHART" && (
          <div>
            <div className="mb-4 rounded-lg bg-[#17243b] py-2 text-center text-xs font-semibold uppercase tracking-[0.25em] text-[#d4b875]">
              Stage / Mandap
            </div>
            <div
              className={
                plan.arrangement_type === "ROW"
                  ? "space-y-4"
                  : "grid gap-4 sm:grid-cols-2"
              }
            >
              {units.map((unit) => (
                <div
                  key={unit.unit_id}
                  className="print-break-inside-avoid rounded-xl border border-slate-200 p-3.5"
                >
                  <div className="mb-2 flex items-center justify-between border-b border-slate-100 pb-1.5 text-xs font-bold text-[#17243b]">
                    <span>
                      {unit.unit_type === "ROW" ? "Row" : "Table"}{" "}
                      {unit.unit_number} (Section {unit.section_number})
                    </span>
                    <span className="text-slate-400">
                      {unit.seats.filter((s) => s.assigned_guest_id).length}/
                      {unit.capacity}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 text-xs">
                    {unit.seats.map((seat) => {
                      const guest = seat.assigned_guest_id
                        ? guestLookup.get(seat.assigned_guest_id)
                        : undefined;
                      return (
                        <div
                          key={seat.seat_id}
                          className="flex items-center justify-between rounded border border-slate-100 bg-[#fcfbf8] px-2 py-1"
                        >
                          <span className="text-[10px] font-bold text-slate-400">
                            S{seat.seat_number}
                          </span>
                          <span className="truncate pl-2 font-medium text-[#17243b]">
                            {guest?.name ?? "—"}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Mode 2: Guest-wise List */}
        {printMode === "GUEST_LIST" && (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-400">
                <th className="py-2 pr-3">Guest Name</th>
                <th className="py-2 pr-3">Group / Family</th>
                <th className="py-2 pr-3">Priority</th>
                <th className="py-2 pr-3">Assigned Unit</th>
                <th className="py-2">Seat #</th>
              </tr>
            </thead>
            <tbody>
              {sortedGuests.map((g) => {
                const seatId = assignmentByGuest.get(g.guest_id);
                const seat = seatId ? seatLookup.get(seatId) : undefined;
                return (
                  <tr
                    key={g.guest_id}
                    className="print-break-inside-avoid border-b border-slate-100"
                  >
                    <td className="py-2 pr-3 font-semibold text-[#17243b]">
                      {g.name}
                    </td>
                    <td className="py-2 pr-3 text-slate-600">
                      {g.group_id || "—"}
                    </td>
                    <td className="py-2 pr-3">{g.priority}</td>
                    <td className="py-2 pr-3">
                      {seat
                        ? `${seat.unit_type === "ROW" ? "Row" : "Table"} ${seat.unit_number}`
                        : "Unassigned"}
                    </td>
                    <td className="py-2 font-semibold">
                      {seat ? seat.seat_number : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}

        {/* Mode 3: Table-wise List */}
        {printMode === "TABLE_LIST" && (
          <div className="space-y-4">
            {units.map((unit) => (
              <div
                key={unit.unit_id}
                className="print-break-inside-avoid rounded-xl border border-slate-200 p-3.5"
              >
                <h3 className="mb-2 text-sm font-bold text-[#17243b]">
                  {unit.unit_type === "ROW" ? "Row" : "Table"} {unit.unit_number}{" "}
                  · Section {unit.section_number}
                </h3>
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 text-slate-400">
                      <th className="py-1.5 pr-3">Seat</th>
                      <th className="py-1.5 pr-3">Guest Name</th>
                      <th className="py-1.5 pr-3">Group / Family</th>
                      <th className="py-1.5">Notes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {unit.seats.map((seat) => {
                      const guest = seat.assigned_guest_id
                        ? guestLookup.get(seat.assigned_guest_id)
                        : undefined;
                      return (
                        <tr
                          key={seat.seat_id}
                          className="border-b border-slate-50 last:border-0"
                        >
                          <td className="py-1.5 pr-3 font-semibold text-slate-500">
                            Seat {seat.seat_number}
                          </td>
                          <td className="py-1.5 pr-3 font-semibold text-[#17243b]">
                            {guest?.name ?? "Available"}
                          </td>
                          <td className="py-1.5 pr-3 text-slate-500">
                            {guest?.group_id || "—"}
                          </td>
                          <td className="py-1.5 text-slate-400">
                            {seat.is_accessible ? "Accessible" : ""}
                            {seat.seat_type !== "UNKNOWN"
                              ? ` ${seat.seat_type}`
                              : ""}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        )}
      </section>

      <ConfirmDialog
        open={approveOpen}
        title="Approve and lock wedding seating plan?"
        description="Once approved, guests, venue configuration, and seat assignments will be permanently locked."
        confirmLabel="Approve final plan"
        destructive={false}
        busy={approving}
        onConfirm={() => void handleApprove()}
        onCancel={() => setApproveOpen(false)}
      />
    </AppShell>
  );
}
