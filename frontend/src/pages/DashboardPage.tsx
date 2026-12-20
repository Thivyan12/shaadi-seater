import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Armchair,
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  FileUp,
  MoreVertical,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Trash2,
  UserCheck,
  UserMinus,
  Users,
} from "lucide-react";
import { api } from "../api";
import type { PlanStatus, PlanSummary, RsvpCommitResponse } from "../types";
import { AppShell } from "../components/AppShell";
import { RsvpUpdateModal } from "../components/RsvpUpdateModal";
import {
  AlertBanner,
  ConfirmDialog,
  EmptyState,
  LoadingState,
  StatCard,
  StatusBadge,
  btnPrimary,
  btnSecondary,
  cardClass,
  inputClass,
  useToast,
} from "../components/ui";

type StatusFilter = "ALL" | PlanStatus;

export function DashboardPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const [plans, setPlans] = useState<PlanSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("ALL");
  const [search, setSearch] = useState("");
  const [openMenuPlanId, setOpenMenuPlanId] = useState<number | null>(null);
  const [manageExpandedPlanId, setManageExpandedPlanId] = useState<number | null>(null);
  const [rsvpTarget, setRsvpTarget] = useState<PlanSummary | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PlanSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handlePointerDown = (e: MouseEvent) => {
      if (
        menuContainerRef.current &&
        !menuContainerRef.current.contains(e.target as Node)
      ) {
        setOpenMenuPlanId(null);
        setManageExpandedPlanId(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpenMenuPlanId(null);
        setManageExpandedPlanId(null);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  const loadPlans = async () => {
    try {
      setLoading(true);
      setError("");
      const list = await api.plans();
      setPlans(list);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to load seating plans."
      );
      setPlans([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadPlans();
  }, []);

  const stats = useMemo(() => {
    const totalPlans = plans.length;
    const totalGuests = plans.reduce(
      (sum, p) => sum + Number(p.guest_count ?? p.total_guests ?? 0),
      0
    );
    const totalAcceptedGuests = plans.reduce(
      (sum, p) =>
        sum + Number(p.accepted_guest_count ?? p.guest_count ?? p.total_guests ?? 0),
      0
    );
    const totalCapacity = plans.reduce(
      (sum, p) => sum + Number(p.total_capacity ?? 0),
      0
    );
    const assignedGuests = plans.reduce(
      (sum, p) => sum + Number(p.assigned_count ?? 0),
      0
    );
    const unassignedGuests = Math.max(0, totalAcceptedGuests - assignedGuests);
    const remainingSeats = Math.max(0, totalCapacity - assignedGuests);

    const draftCount = plans.filter((p) => p.status === "DRAFT").length;
    const generatedCount = plans.filter((p) => p.status === "GENERATED").length;
    const approvedCount = plans.filter((p) => p.status === "APPROVED").length;

    return {
      totalPlans,
      totalGuests,
      totalCapacity,
      assignedGuests,
      unassignedGuests,
      remainingSeats,
      draftCount,
      generatedCount,
      approvedCount,
    };
  }, [plans]);

  const filteredPlans = useMemo(() => {
    const q = search.trim().toLowerCase();
    return plans.filter((p) => {
      if (statusFilter !== "ALL" && p.status !== statusFilter) return false;
      if (!q) return true;
      return (
        p.plan_name.toLowerCase().includes(q) ||
        p.plan_no.toLowerCase().includes(q)
      );
    });
  }, [plans, statusFilter, search]);

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      setDeleting(true);
      const res = await api.deletePlan(deleteTarget.plan_id);
      if (res.warning) {
        toast(res.warning, "error");
      } else {
        toast(`Permanently deleted "${deleteTarget.plan_name}".`, "success");
      }
      setDeleteTarget(null);
      await loadPlans();
    } catch (err) {
      toast(
        err instanceof Error ? err.message : "Unable to delete plan.",
        "error"
      );
    } finally {
      setDeleting(false);
    }
  };

  const handleRsvpCommitted = (result: RsvpCommitResponse) => {
    setRsvpTarget(null);
    navigate(`/plan/${result.plan_id}/venue`, {
      state: { rsvpUpdate: result },
    });
  };

  return (
    <AppShell
      breadcrumbs={[{ label: "Dashboard" }]}
      headerActions={
        <>
          <button
            type="button"
            className={btnSecondary}
            onClick={() => void loadPlans()}
            disabled={loading}
          >
            <RefreshCw size={15} className={loading ? "animate-spin" : ""} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
          <Link to="/app/create" className={btnPrimary}>
            <Plus size={16} />
            New wedding plan
          </Link>
        </>
      }
    >
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#a4874d]">
            Overview
          </p>
          <h1 className="mt-1 font-serif text-3xl font-bold text-[#17243b]">
            Wedding seating dashboard
          </h1>
          <p className="mt-1.5 text-sm text-slate-500">
            Plan smarter. Seat better. Celebrate together.
          </p>
        </div>
      </div>

      {error && (
        <div className="mb-6">
          <AlertBanner message={error} onRetry={() => void loadPlans()} />
        </div>
      )}

      {/* KPI Grid */}
      <section className="mb-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <StatCard
          label="Wedding plans"
          value={stats.totalPlans}
          subtext={`${stats.draftCount} draft · ${stats.generatedCount} generated · ${stats.approvedCount} approved`}
          icon={<CalendarDays size={18} />}
        />
        <StatCard
          label="Total guests"
          value={stats.totalGuests}
          subtext="Across all plans"
          icon={<Users size={18} />}
        />
        <StatCard
          label="Venue capacity"
          value={stats.totalCapacity}
          subtext="Total configured seats"
          icon={<Armchair size={18} />}
        />
        <StatCard
          label="Assigned guests"
          value={stats.assignedGuests}
          subtext="Seated in layout"
          icon={<UserCheck size={18} />}
        />
        <StatCard
          label="Unassigned guests"
          value={stats.unassignedGuests}
          subtext="Awaiting seat assignment"
          icon={<UserMinus size={18} />}
        />
        <StatCard
          label="Remaining seats"
          value={stats.remainingSeats}
          subtext="Open venue capacity"
          icon={<CheckCircle2 size={18} />}
        />
      </section>

      {/* Plans Section */}
      <section className={cardClass}>
        <div className="mb-5 flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
          <div>
            <h2 className="font-serif text-xl font-bold text-[#17243b]">
              Wedding seating plans
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Select a plan to manage guests, configure the venue, or set preferences.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative">
              <Search
                size={15}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <input
                type="search"
                placeholder="Search plans..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className={`${inputClass} mt-0 w-52 pl-9`}
              />
            </div>

            <div className="flex rounded-lg border border-slate-200 bg-slate-50 p-1 text-xs font-medium">
              {(
                [
                  ["ALL", `All (${plans.length})`],
                  ["DRAFT", `Draft (${stats.draftCount})`],
                  ["GENERATED", `Generated (${stats.generatedCount})`],
                  ["APPROVED", `Approved (${stats.approvedCount})`],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setStatusFilter(key)}
                  className={`rounded-md px-2.5 py-1.5 transition ${
                    statusFilter === key
                      ? "bg-[#17243b] text-white shadow-xs"
                      : "text-slate-600 hover:text-[#17243b]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {loading ? (
          <LoadingState message="Loading wedding plans..." />
        ) : plans.length === 0 ? (
          <EmptyState
            icon={<CalendarDays size={24} />}
            title="No wedding plans yet"
            description="Launch the guided wedding creation wizard to set up your venue layout and import your guest list."
            action={
              <Link to="/app/create" className={btnPrimary}>
                <Plus size={16} />
                Create your first wedding plan
              </Link>
            }
          />
        ) : filteredPlans.length === 0 ? (
          <EmptyState
            icon={<Search size={22} />}
            title="No matching plans"
            description="Try clearing your search query or switching the status filter."
            action={
              <button
                type="button"
                className={btnSecondary}
                onClick={() => {
                  setSearch("");
                  setStatusFilter("ALL");
                }}
              >
                Reset filters
              </button>
            }
          />
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {filteredPlans.map((plan) => {
              const guestCount = plan.guest_count ?? plan.total_guests ?? 0;
              const assignedCount = plan.assigned_count ?? 0;
              const remainingSeats = Math.max(
                0,
                plan.total_capacity - assignedCount
              );
              const nextRoute =
                guestCount === 0
                  ? `/plan/${plan.plan_id}/guests`
                  : `/plan/${plan.plan_id}/venue`;

              return (
                <div
                  key={plan.plan_id}
                  className="flex flex-col justify-between rounded-xl border border-slate-200 bg-[#fcfbf8] p-4 transition hover:border-[#b99a59]"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="truncate font-serif text-lg font-bold text-[#17243b]">
                          {plan.plan_name}
                        </h3>
                        <p className="mt-0.5 text-xs text-slate-400">
                          {plan.plan_no} · {plan.arrangement_type} ·{" "}
                          {plan.unit_count}{" "}
                          {plan.arrangement_type === "ROW" ? "rows" : "tables"}
                        </p>
                      </div>
                      <StatusBadge status={plan.status} />
                    </div>

                    <div className="mt-4 grid grid-cols-3 gap-2 rounded-lg border border-slate-100 bg-white p-2.5 text-center">
                      <div>
                        <p className="text-[10px] uppercase tracking-wider text-slate-400">
                          Guests
                        </p>
                        <p className="text-sm font-bold text-[#17243b]">
                          {guestCount}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] uppercase tracking-wider text-slate-400">
                          Assigned
                        </p>
                        <p className="text-sm font-bold text-emerald-700">
                          {assignedCount}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] uppercase tracking-wider text-slate-400">
                          Open seats
                        </p>
                        <p className="text-sm font-bold text-[#8b713b]">
                          {remainingSeats}
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="mt-4 flex items-center justify-between gap-2 border-t border-slate-100 pt-3">
                    <div className="flex items-center gap-2">
                      <Link
                        to={nextRoute}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#17243b] hover:text-[#9b8047]"
                      >
                        Continue setup
                        <ArrowRight size={13} />
                      </Link>
                      <span className="text-slate-300">·</span>
                      <Link
                        to={`/plan/${plan.plan_id}`}
                        className="text-xs font-medium text-slate-500 hover:text-[#17243b]"
                      >
                        Workspace
                      </Link>
                    </div>

                    <div
                      className="relative"
                      ref={openMenuPlanId === plan.plan_id ? menuContainerRef : null}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          if (openMenuPlanId === plan.plan_id) {
                            setOpenMenuPlanId(null);
                            setManageExpandedPlanId(null);
                          } else {
                            setOpenMenuPlanId(plan.plan_id);
                            setManageExpandedPlanId(null);
                          }
                        }}
                        aria-label={`Manage ${plan.plan_name}`}
                        aria-haspopup="menu"
                        aria-expanded={openMenuPlanId === plan.plan_id}
                        className="rounded-lg p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-[#17243b]"
                      >
                        <MoreVertical size={16} />
                      </button>

                      {openMenuPlanId === plan.plan_id && (
                        <div
                          role="menu"
                          className="absolute bottom-full right-0 z-30 mb-1.5 w-56 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl"
                        >
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() =>
                              setManageExpandedPlanId((prev) =>
                                prev === plan.plan_id ? null : plan.plan_id
                              )
                            }
                            className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs font-semibold text-[#17243b] hover:bg-[#fbf8f0]"
                          >
                            <span className="flex items-center gap-2">
                              <Settings2 size={14} className="text-[#a4874d]" />
                              Manage Event
                            </span>
                            <ChevronRight
                              size={14}
                              className={`text-slate-400 transition-transform ${
                                manageExpandedPlanId === plan.plan_id
                                  ? "rotate-90"
                                  : ""
                              }`}
                            />
                          </button>

                          {manageExpandedPlanId === plan.plan_id && (
                            <div className="mt-1 space-y-1 border-t border-slate-100 pt-1">
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setOpenMenuPlanId(null);
                                  setManageExpandedPlanId(null);
                                  setRsvpTarget(plan);
                                }}
                                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-[#17243b]"
                              >
                                <FileUp size={14} className="text-[#a4874d]" />
                                Edit RSVP / Guest List
                              </button>

                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setOpenMenuPlanId(null);
                                  setManageExpandedPlanId(null);
                                  setDeleteTarget(plan);
                                }}
                                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-red-600 hover:bg-red-50"
                              >
                                <Trash2 size={14} />
                                Delete Plan
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete wedding plan?"
        description={
          <>
            Are you sure you want to permanently delete{" "}
            <strong>{deleteTarget?.plan_name}</strong>? All associated guest
            records, seating configurations, assignments, separation rules, and
            uploaded files will be deleted. This action cannot be undone.
          </>
        }
        confirmLabel="Delete Plan"
        busy={deleting}
        onConfirm={() => void handleDelete()}
        onCancel={() => setDeleteTarget(null)}
      />

      <RsvpUpdateModal
        plan={rsvpTarget}
        onClose={() => setRsvpTarget(null)}
        onCommitted={handleRsvpCommitted}
      />
    </AppShell>
  );
}
