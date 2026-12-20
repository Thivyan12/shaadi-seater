import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  Armchair,
  ArrowLeft,
  CheckCircle2,
  Download,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Users,
} from "lucide-react";
import { api } from "../api";
import { useWorkspace } from "../hooks/useWorkspace";
import { AppShell } from "../components/AppShell";
import { ComparisonModal } from "../components/ComparisonModal";
import type { AssignmentComparisonRow } from "../types";
import {
  AlertBanner,
  ConfirmDialog,
  LoadingState,
  StatCard,
  StatusBadge,
  btnPrimary,
  btnSecondary,
  cardClass,
  useToast,
} from "../components/ui";

export function PlanOverviewPage() {
  const { id = "" } = useParams();
  const toast = useToast();
  const { data, loading, error, reload } = useWorkspace(id);

  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [approveOpen, setApproveOpen] = useState(false);
  const [comparison, setComparison] = useState<AssignmentComparisonRow[]>([]);
  const [comparisonOpen, setComparisonOpen] = useState(false);

  const guestLookup = useMemo(() => {
    const map = new Map<number, string>();
    if (!data) return map;
    for (const g of data.guests) map.set(g.guest_id, g.name);
    return map;
  }, [data]);

  if (loading && !data) {
    return (
      <AppShell breadcrumbs={[{ label: "Plan workspace" }]}>
        <LoadingState message="Loading seating workspace..." />
      </AppShell>
    );
  }

  if (error && !data) {
    return (
      <AppShell breadcrumbs={[{ label: "Plan workspace" }]}>
        <AlertBanner message={error} onRetry={() => void reload()} />
      </AppShell>
    );
  }

  if (!data) return null;

  const { plan, guests, units, assignments, separation_rules } = data;
  const isLocked = plan.status === "APPROVED" || plan.status === "ARCHIVED";

  const handleOptimize = async () => {
    try {
      setBusy(true);
      setActionError("");
      const result = await api.optimizePlan(id);
      if (result.status === "INFEASIBLE") {
        const primary = (
          result.errors ??
          result.reasons ?? ["No feasible seating arrangement found."]
        ).join(" ");
        const hint =
          result.suggestions && result.suggestions.length > 0
            ? ` Suggestion: ${result.suggestions.join(" ")}`
            : "";
        const msg = `${primary}${hint}`;
        setActionError(msg);
        toast(msg, "error");
        return;
      }
      await reload();
      if (Array.isArray(result.comparison)) {
        setComparison(result.comparison);
        setComparisonOpen(true);
      }
      toast("Seating generated successfully.", "success");
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Seating generation failed.";
      setActionError(msg);
      toast(msg, "error");
    } finally {
      setBusy(false);
    }
  };

  const handleApprove = async () => {
    try {
      setBusy(true);
      setActionError("");
      await api.approvePlan(id);
      setApproveOpen(false);
      await reload();
      toast("Plan approved and locked.", "success");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Approval failed.";
      setActionError(msg);
      toast(msg, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppShell
      plan={plan}
      assignedCount={assignments.length}
      breadcrumbs={[{ label: plan.plan_name }]}
      headerActions={
        <>
          <button
            type="button"
            disabled={busy}
            onClick={() => void reload()}
            className={btnSecondary}
          >
            <RefreshCw size={15} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
          <a
            href={api.exportUrl(id)}
            target="_blank"
            rel="noreferrer"
            className={btnSecondary}
          >
            <Download size={15} />
            <span className="hidden sm:inline">Export CSV</span>
          </a>
        </>
      }
    >
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="font-serif text-3xl font-bold text-[#17243b]">
              {plan.plan_name}
            </h1>
            <StatusBadge status={plan.status} />
          </div>
          <p className="mt-1 text-sm text-slate-500">
            {plan.plan_no} · {plan.arrangement_type} arrangement ·{" "}
            {plan.unit_count}{" "}
            {plan.arrangement_type === "ROW" ? "rows" : "tables"} across{" "}
            {plan.section_count} section(s)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link to={`/plan/${id}/preferences`} className={btnSecondary}>
            <ArrowLeft size={15} />
            Preferences
          </Link>
          <button
            type="button"
            disabled={busy || isLocked || guests.length === 0}
            onClick={() => void handleOptimize()}
            className={btnPrimary}
          >
            <Sparkles size={15} />
            {busy ? "Optimising..." : "Generate seating"}
          </button>
        </div>
      </div>

      {actionError && (
        <div className="mb-5">
          <AlertBanner message={actionError} />
        </div>
      )}

      <section className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Guests"
          value={guests.length}
          subtext={`${guests.filter((g) => g.accessibility_required).length} accessible`}
          icon={<Users size={18} />}
        />
        <StatCard
          label="Venue capacity"
          value={plan.total_capacity}
          subtext={`${plan.seats_per_unit} seats per ${plan.arrangement_type === "ROW" ? "row" : "table"}`}
          icon={<Armchair size={18} />}
        />
        <StatCard
          label="Assigned"
          value={assignments.length}
          subtext={`${Math.max(0, guests.length - assignments.length)} unassigned`}
          icon={<CheckCircle2 size={18} />}
        />
        <StatCard
          label="Separation rules"
          value={separation_rules.length}
          subtext="Hard group rules"
          icon={<SlidersHorizontal size={18} />}
        />
      </section>

      <div className="grid gap-6 lg:grid-cols-3">
        <section className={`${cardClass} lg:col-span-2`}>
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="font-serif text-xl font-bold text-[#17243b]">
                Seating layout preview
              </h2>
              <p className="text-xs text-slate-400">
                Live seat occupancy from PostgreSQL
              </p>
            </div>
            <Link
              to={`/plan/${id}/venue`}
              className="text-xs font-semibold text-[#9b8047] hover:underline"
            >
              Configure seats →
            </Link>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {units.map((unit) => {
              const occupied = unit.seats.filter(
                (s) => s.assigned_guest_id !== null
              ).length;
              return (
                <div
                  key={unit.unit_id}
                  className="rounded-xl border border-[#e8e2d3] bg-[#fbfaf7] p-3"
                >
                  <div className="mb-2.5 flex items-center justify-between text-xs">
                    <span className="font-bold text-[#17243b]">
                      {unit.unit_type === "ROW" ? "Row" : "Table"}{" "}
                      {unit.unit_number}
                    </span>
                    <span className="text-slate-400">
                      {occupied}/{unit.capacity}
                    </span>
                  </div>
                  <div className="grid grid-cols-5 gap-1.5">
                    {unit.seats.map((seat) => {
                      const guestName = seat.assigned_guest_id
                        ? guestLookup.get(seat.assigned_guest_id)
                        : null;
                      return (
                        <div
                          key={seat.seat_id}
                          title={guestName || "Available"}
                          className={`flex aspect-square items-center justify-center rounded-md border text-[10px] font-semibold ${
                            guestName
                              ? "border-[#a88b50] bg-[#d9c28c] text-[#17243b]"
                              : "border-slate-200 bg-white text-slate-400"
                          } ${seat.seat_type === "COLD" ? "ring-2 ring-cyan-200" : ""}`}
                        >
                          {seat.seat_number}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section className={cardClass}>
          <h2 className="font-serif text-xl font-bold text-[#17243b]">
            Workflow actions
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            Complete setup steps or generate &amp; approve seating.
          </p>

          <div className="mt-4 space-y-2.5">
            <Link
              to={`/plan/${id}/guests`}
              className={`${btnSecondary} w-full justify-between`}
            >
              <span>3. Manage guests ({guests.length})</span>
              <span>→</span>
            </Link>
            <Link
              to={`/plan/${id}/venue`}
              className={`${btnSecondary} w-full justify-between`}
            >
              <span>4. Configure venue ({plan.total_capacity} seats)</span>
              <span>→</span>
            </Link>
            <Link
              to={`/plan/${id}/preferences`}
              className={`${btnSecondary} w-full justify-between`}
            >
              <span>5. Preferences ({separation_rules.length} rules)</span>
              <span>→</span>
            </Link>
            <Link
              to={`/plan/${id}/review`}
              className={`${btnSecondary} w-full justify-between`}
            >
              <span>7. Interactive review &amp; swap</span>
              <span>→</span>
            </Link>
            {comparison.length > 0 && (
              <button
                type="button"
                onClick={() => setComparisonOpen(true)}
                className={`${btnSecondary} w-full justify-between`}
              >
                <span>View before/after comparison</span>
                <span>→</span>
              </button>
            )}
          </div>

          <div className="mt-6 border-t border-slate-100 pt-5">
            <button
              type="button"
              disabled={busy || plan.status !== "GENERATED"}
              onClick={() => setApproveOpen(true)}
              className={`${btnPrimary} w-full`}
            >
              <CheckCircle2 size={15} />
              Approve final plan
            </button>
            <p className="mt-2.5 text-xs leading-5 text-slate-400">
              Approval is enabled once seating has been generated. Approved
              plans are locked against edits.
            </p>
          </div>
        </section>
      </div>

      <ConfirmDialog
        open={approveOpen}
        title="Approve and lock wedding plan?"
        description="Approving this plan will lock all guest records, venue settings, and seat assignments against further edits."
        confirmLabel="Approve plan"
        destructive={false}
        busy={busy}
        onConfirm={() => void handleApprove()}
        onCancel={() => setApproveOpen(false)}
      />

      <ComparisonModal
        open={comparisonOpen}
        rows={comparison}
        onClose={() => setComparisonOpen(false)}
      />
    </AppShell>
  );
}
