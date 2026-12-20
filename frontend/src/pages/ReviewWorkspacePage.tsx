import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  ArrowLeft,
  GitCompare,
  Lock,
  RotateCcw,
  Search,
  Sparkles,
  Star,
  Unlock,
  UserMinus,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { api } from "../api";
import { useWorkspace } from "../hooks/useWorkspace";
import type {
  AssignmentComparisonRow,
  WorkspaceAssignment,
  WorkspaceGuest,
  WorkspaceSeat,
  WorkspaceUnit,
} from "../types";
import { AppShell } from "../components/AppShell";
import { ComparisonModal } from "../components/ComparisonModal";
import {
  AlertBanner,
  LoadingState,
  StatusBadge,
  btnPrimary,
  btnSecondary,
  cardClass,
  inputClass,
  useToast,
} from "../components/ui";

function DraggableGuestChip({
  guest,
  assignment,
  seatLabel,
  disabled,
  selected,
  onSelect,
  onToggleLock,
  onUnassign,
}: {
  guest: WorkspaceGuest;
  assignment?: WorkspaceAssignment;
  seatLabel?: string;
  disabled: boolean;
  selected: boolean;
  onSelect: () => void;
  onToggleLock: () => void;
  onUnassign: () => void;
}) {
  const isLocked = Boolean(assignment?.is_locked);
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `guest-${guest.guest_id}`,
    data: { guestId: guest.guest_id },
    disabled: disabled || isLocked,
  });

  return (
    <div
      ref={setNodeRef}
      className={`rounded-xl border p-2.5 transition ${
        isDragging ? "opacity-40" : ""
      } ${
        selected
          ? "border-[#17243b] bg-[#fbf8f0] ring-2 ring-[#b99a59]/40"
          : "border-slate-200 bg-white hover:border-[#b99a59]"
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <button
          type="button"
          onClick={onSelect}
          {...(disabled || isLocked ? {} : attributes)}
          {...(disabled || isLocked ? {} : listeners)}
          className={`min-w-0 flex-1 text-left ${
            disabled || isLocked ? "cursor-pointer" : "cursor-grab active:cursor-grabbing"
          }`}
        >
          <div className="flex items-center gap-1.5">
            {guest.priority === "HIGH" && (
              <Star
                size={12}
                className="shrink-0 fill-[#b99a59] text-[#b99a59]"
                aria-label="High priority"
              />
            )}
            <span className="truncate text-xs font-bold text-[#17243b]">
              {guest.name}
            </span>
          </div>
          <p className="mt-0.5 truncate text-[11px] text-slate-400">
            {guest.group_id || "No group"}
            {guest.accessibility_required ? " · ♿" : ""}
            {guest.warm_seat_requirement ? " · Warm" : ""}
          </p>
        </button>

        {assignment && !disabled && (
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={onToggleLock}
              title={isLocked ? "Unlock assignment" : "Lock assignment"}
              aria-label={isLocked ? "Unlock assignment" : "Lock assignment"}
              className={`rounded p-1 transition ${
                isLocked
                  ? "bg-[#fbf8f0] text-[#8b713b]"
                  : "text-slate-400 hover:bg-slate-100 hover:text-[#17243b]"
              }`}
            >
              {isLocked ? <Lock size={13} /> : <Unlock size={13} />}
            </button>
            {!isLocked && (
              <button
                type="button"
                onClick={onUnassign}
                title="Remove assignment"
                aria-label="Remove assignment"
                className="rounded p-1 text-slate-400 transition hover:bg-red-50 hover:text-red-600"
              >
                <UserMinus size={13} />
              </button>
            )}
          </div>
        )}
      </div>

      <div className="mt-1.5 flex items-center justify-between text-[10px]">
        <span
          className={
            seatLabel
              ? "font-semibold text-emerald-700"
              : "font-medium text-slate-400"
          }
        >
          {seatLabel ?? "Unassigned"}
        </span>
        {isLocked && (
          <span className="rounded bg-[#fbf8f0] px-1.5 py-0.5 font-bold text-[#8b713b]">
            Locked
          </span>
        )}
      </div>
    </div>
  );
}

function DroppableSeatCard({
  seat,
  unit,
  occupant,
  assignment,
  disabled,
  selectedGuestId,
  highlighted,
  onClickSeat,
  onToggleLock,
  onUnassign,
}: {
  seat: WorkspaceSeat;
  unit: WorkspaceUnit;
  occupant?: WorkspaceGuest;
  assignment?: WorkspaceAssignment;
  disabled: boolean;
  selectedGuestId: number | null;
  highlighted: boolean;
  onClickSeat: () => void;
  onToggleLock: () => void;
  onUnassign: () => void;
}) {
  const isLocked = Boolean(assignment?.is_locked);
  const { setNodeRef: setDropRef, isOver } = useDroppable({
    id: `seat-${seat.seat_id}`,
    data: { seatId: seat.seat_id, occupantId: occupant?.guest_id ?? null },
    disabled: disabled || isLocked,
  });

  const {
    attributes,
    listeners,
    setNodeRef: setDragRef,
    isDragging,
  } = useDraggable({
    id: occupant ? `seat-guest-${occupant.guest_id}` : `empty-${seat.seat_id}`,
    data: occupant ? { guestId: occupant.guest_id } : undefined,
    disabled: disabled || !occupant || isLocked,
  });

  const zoneRing =
    seat.seat_type === "WARM"
      ? "ring-2 ring-amber-300"
      : seat.seat_type === "COLD"
        ? "ring-2 ring-cyan-300"
        : "";

  const setRefs = (el: HTMLDivElement | null) => {
    setDropRef(el);
    setDragRef(el);
  };

  return (
    <div
      ref={setRefs}
      onClick={onClickSeat}
      title={`${unit.unit_type === "ROW" ? "Row" : "Table"} ${unit.unit_number} · Seat ${seat.seat_number}${occupant ? ` · ${occupant.name}` : " · Available"}`}
      className={`group relative flex min-h-[68px] flex-col justify-between rounded-xl border p-2 text-left transition ${
        isDragging ? "opacity-40" : ""
      } ${
        isOver
          ? "border-[#17243b] bg-[#f3ebd8] ring-2 ring-[#17243b]"
          : occupant
            ? "border-[#b99a59] bg-[#fbf6ea] text-[#17243b]"
            : seat.is_accessible
              ? "border-sky-300 bg-sky-50/70 text-sky-900"
              : "border-slate-200 bg-white text-slate-500 hover:border-[#b99a59]"
      } ${zoneRing} ${
        highlighted ? "ring-2 ring-[#17243b]" : ""
      } ${selectedGuestId && !isLocked ? "cursor-pointer" : ""}`}
      {...(occupant && !disabled && !isLocked ? attributes : {})}
      {...(occupant && !disabled && !isLocked ? listeners : {})}
    >
      <div className="flex items-center justify-between gap-1 text-[10px] font-bold">
        <span className="text-slate-400">#{seat.seat_number}</span>
        <div className="flex items-center gap-0.5">
          {seat.is_accessible && <span title="Accessible seat">♿</span>}
          {occupant?.priority === "HIGH" && (
            <Star
              size={10}
              className="fill-[#b99a59] text-[#b99a59]"
              aria-label="High priority"
            />
          )}
          {isLocked && <Lock size={10} className="text-[#8b713b]" />}
        </div>
      </div>

      {occupant ? (
        <div className="mt-1">
          <p className="truncate text-[11px] font-bold leading-tight text-[#17243b]">
            {occupant.name}
          </p>
          <p className="truncate text-[9px] text-slate-500">
            {occupant.group_id || "—"}
          </p>
        </div>
      ) : (
        <span className="mt-1 text-[10px] text-slate-400">Available</span>
      )}

      {occupant && !disabled && (
        <div
          className="absolute -right-1 -top-1 hidden gap-0.5 rounded-md border border-slate-200 bg-white p-0.5 shadow-sm group-hover:flex"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={onToggleLock}
            title={isLocked ? "Unlock" : "Lock"}
            className="rounded p-0.5 text-slate-500 hover:bg-slate-100"
          >
            {isLocked ? <Unlock size={11} /> : <Lock size={11} />}
          </button>
          {!isLocked && (
            <button
              type="button"
              onClick={onUnassign}
              title="Unassign"
              className="rounded p-0.5 text-slate-500 hover:bg-red-50 hover:text-red-600"
            >
              <UserMinus size={11} />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function ReviewWorkspacePage() {
  const { id = "" } = useParams();
  const toast = useToast();
  const { data, loading, error, reload } = useWorkspace(id);

  const [zoom, setZoom] = useState(1);
  const [search, setSearch] = useState("");
  const [groupFilter, setGroupFilter] = useState("ALL");
  const [assignFilter, setAssignFilter] = useState<
    "ALL" | "ASSIGNED" | "UNASSIGNED"
  >("ALL");
  const [selectedGuestId, setSelectedGuestId] = useState<number | null>(null);
  const [draggingGuestId, setDraggingGuestId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const [comparison, setComparison] = useState<AssignmentComparisonRow[]>([]);
  const [comparisonOpen, setComparisonOpen] = useState(false);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } })
  );

  const guestById = useMemo(() => {
    const map = new Map<number, WorkspaceGuest>();
    if (!data) return map;
    for (const g of data.guests) map.set(g.guest_id, g);
    return map;
  }, [data]);

  const assignmentByGuest = useMemo(() => {
    const map = new Map<number, WorkspaceAssignment>();
    if (!data) return map;
    for (const a of data.assignments) map.set(a.guest_id, a);
    return map;
  }, [data]);

  const seatLabelById = useMemo(() => {
    const map = new Map<number, string>();
    if (!data) return map;
    const prefix = data.plan.arrangement_type === "ROW" ? "Row" : "Table";
    for (const u of data.units) {
      for (const s of u.seats) {
        map.set(s.seat_id, `${prefix} ${u.unit_number} · Seat ${s.seat_number}`);
      }
    }
    return map;
  }, [data]);

  const groups = useMemo(() => {
    if (!data) return [];
    const set = new Set<string>();
    for (const g of data.guests) {
      if (g.group_id) set.add(g.group_id);
    }
    return Array.from(set).sort();
  }, [data]);

  const filteredGuests = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    return data.guests.filter((g) => {
      if (groupFilter !== "ALL" && (g.group_id ?? "") !== groupFilter) {
        return false;
      }
      const isAssigned = assignmentByGuest.has(g.guest_id);
      if (assignFilter === "ASSIGNED" && !isAssigned) return false;
      if (assignFilter === "UNASSIGNED" && isAssigned) return false;
      if (!q) return true;
      return (
        g.name.toLowerCase().includes(q) ||
        (g.group_id ?? "").toLowerCase().includes(q)
      );
    });
  }, [data, search, groupFilter, assignFilter, assignmentByGuest]);

  const highlightedGuestIds = useMemo(() => {
    if (!search.trim() && groupFilter === "ALL") return new Set<number>();
    return new Set(filteredGuests.map((g) => g.guest_id));
  }, [filteredGuests, search, groupFilter]);

  if (loading && !data) {
    return (
      <AppShell breadcrumbs={[{ label: "Seating review" }]}>
        <LoadingState message="Loading interactive seating review..." />
      </AppShell>
    );
  }

  if (error && !data) {
    return (
      <AppShell breadcrumbs={[{ label: "Seating review" }]}>
        <AlertBanner message={error} onRetry={() => void reload()} />
      </AppShell>
    );
  }

  if (!data) return null;

  const { plan, units, assignments } = data;
  const isLockedPlan = plan.status === "APPROVED" || plan.status === "ARCHIVED";

  const assignOrSwap = async (guestId: number, targetSeat: WorkspaceSeat) => {
    if (isLockedPlan || busy) return;
    try {
      setBusy(true);
      const occupantId = targetSeat.assigned_guest_id;
      if (occupantId && occupantId !== guestId) {
        const guestAssigned = assignmentByGuest.has(guestId);
        if (!guestAssigned) {
          toast(
            "Target seat is occupied. Select an available seat or unassign the occupant first.",
            "error"
          );
          return;
        }
        await api.swapAssignments(id, guestId, occupantId);
        toast(
          `Swapped ${guestById.get(guestId)?.name ?? "guest"} and ${guestById.get(occupantId)?.name ?? "guest"}.`,
          "success"
        );
      } else {
        await api.manualAssign(id, guestId, targetSeat.seat_id);
        toast(
          `Assigned ${guestById.get(guestId)?.name ?? "guest"} to ${seatLabelById.get(targetSeat.seat_id) ?? "seat"}.`,
          "success"
        );
      }
      setSelectedGuestId(null);
      await reload();
    } catch (err) {
      toast(
        err instanceof Error ? err.message : "Assignment update failed.",
        "error"
      );
    } finally {
      setBusy(false);
    }
  };

  const handleToggleLock = async (guestId: number) => {
    if (isLockedPlan || busy) return;
    const current = assignmentByGuest.get(guestId);
    if (!current) return;
    try {
      setBusy(true);
      await api.toggleLock(id, guestId, !current.is_locked);
      toast(
        !current.is_locked ? "Assignment locked." : "Assignment unlocked.",
        "success"
      );
      await reload();
    } catch (err) {
      toast(
        err instanceof Error ? err.message : "Unable to update lock state.",
        "error"
      );
    } finally {
      setBusy(false);
    }
  };

  const handleUnassign = async (guestId: number) => {
    if (isLockedPlan || busy) return;
    try {
      setBusy(true);
      await api.manualAssign(id, guestId, null);
      toast(
        `Unassigned ${guestById.get(guestId)?.name ?? "guest"}.`,
        "success"
      );
      if (selectedGuestId === guestId) setSelectedGuestId(null);
      await reload();
    } catch (err) {
      toast(
        err instanceof Error ? err.message : "Unable to remove assignment.",
        "error"
      );
    } finally {
      setBusy(false);
    }
  };

  const handleOptimize = async () => {
    if (isLockedPlan || busy) return;
    try {
      setBusy(true);
      const res = await api.optimizePlan(id);
      if (res.status === "INFEASIBLE") {
        const primary = (
          res.errors ??
          res.reasons ?? ["No feasible seating found."]
        ).join(" ");
        const hint =
          res.suggestions && res.suggestions.length > 0
            ? ` Suggestion: ${res.suggestions.join(" ")}`
            : "";
        toast(`${primary}${hint}`, "error");
        return;
      }
      await reload();
      if (Array.isArray(res.comparison)) {
        setComparison(res.comparison);
        setComparisonOpen(true);
      }
      toast("Optimization complete. Review the before/after changes.", "success");
    } catch (err) {
      toast(
        err instanceof Error ? err.message : "Optimization failed.",
        "error"
      );
    } finally {
      setBusy(false);
    }
  };

  const handleDragStart = (event: DragStartEvent) => {
    const gid = event.active.data.current?.guestId as number | undefined;
    if (gid) setDraggingGuestId(gid);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setDraggingGuestId(null);
    const gid = event.active.data.current?.guestId as number | undefined;
    const targetSeatId = event.over?.data.current?.seatId as number | undefined;
    if (!gid || !targetSeatId) return;

    const targetSeat = units
      .flatMap((u) => u.seats)
      .find((s) => s.seat_id === targetSeatId);
    if (!targetSeat) return;

    void assignOrSwap(gid, targetSeat);
  };

  const draggingGuest = draggingGuestId
    ? guestById.get(draggingGuestId)
    : undefined;

  return (
    <AppShell
      plan={plan}
      assignedCount={assignments.length}
      breadcrumbs={[
        { label: plan.plan_name, to: `/plan/${id}` },
        { label: "Seating review" },
      ]}
      headerActions={
        <div className="flex items-center gap-2">
          {comparison.length > 0 && (
            <button
              type="button"
              onClick={() => setComparisonOpen(true)}
              className={btnSecondary}
            >
              <GitCompare size={15} />
              <span className="hidden sm:inline">Comparison</span>
            </button>
          )}
          <button
            type="button"
            disabled={busy || isLockedPlan || data.guests.length === 0}
            onClick={() => void handleOptimize()}
            className={btnPrimary}
          >
            <Sparkles size={15} />
            {busy ? "Working..." : "Re-optimize"}
          </button>
        </div>
      }
    >
      <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="font-serif text-3xl font-bold text-[#17243b]">
              Interactive seating review
            </h1>
            <StatusBadge status={plan.status} />
          </div>
          <p className="mt-1 text-sm text-slate-500">
            Drag guests onto seats to move or swap, or click a guest then click a target seat.
          </p>
        </div>

        <Link to={`/plan/${id}`} className={btnSecondary}>
          <ArrowLeft size={15} />
          Back to overview
        </Link>
      </div>

      {isLockedPlan && (
        <div className="mb-5">
          <AlertBanner
            kind="warning"
            message="This plan is approved and locked. Assignments cannot be modified."
          />
        </div>
      )}

      <DndContext
        sensors={sensors}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
      >
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          {/* Venue Canvas */}
          <section className={cardClass}>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                <span className="flex items-center gap-1">
                  <span className="h-3 w-3 rounded border border-[#b99a59] bg-[#fbf6ea]" />
                  Occupied
                </span>
                <span className="flex items-center gap-1">
                  <span className="h-3 w-3 rounded border border-slate-200 bg-white" />
                  Available
                </span>
                <span>♿ Accessible</span>
                <span className="text-amber-600">Amber ring: Warm</span>
                <span className="text-cyan-600">Blue ring: Cold</span>
                <span className="inline-flex items-center gap-0.5 text-[#8b713b]">
                  <Star size={11} className="fill-[#b99a59] text-[#b99a59]" /> High priority
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.75, Number((z - 0.15).toFixed(2))))}
                  aria-label="Zoom out"
                  className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"
                >
                  <ZoomOut size={15} />
                </button>
                <span className="w-12 text-center text-xs font-semibold text-slate-600">
                  {Math.round(zoom * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(1.45, Number((z + 0.15).toFixed(2))))}
                  aria-label="Zoom in"
                  className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"
                >
                  <ZoomIn size={15} />
                </button>
                <button
                  type="button"
                  onClick={() => setZoom(1)}
                  aria-label="Reset zoom"
                  className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"
                >
                  <RotateCcw size={15} />
                </button>
              </div>
            </div>

            {selectedGuestId && (
              <div className="mb-4 flex items-center justify-between rounded-xl border border-[#d8c69d] bg-[#fbf8f0] px-4 py-2.5 text-xs text-[#17243b]">
                <span>
                  Selected:{" "}
                  <strong>{guestById.get(selectedGuestId)?.name}</strong> —
                  click any available seat to move, or an occupied seat to swap.
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedGuestId(null)}
                  className="font-semibold underline"
                >
                  Cancel
                </button>
              </div>
            )}

            <div className="overflow-auto">
              <div
                style={{
                  transform: `scale(${zoom})`,
                  transformOrigin: "top left",
                  width: zoom > 1 ? `${100 / zoom}%` : "100%",
                }}
                className="space-y-4 transition-transform"
              >
                <div className="rounded-xl bg-[#17243b] py-2 text-center text-xs font-semibold uppercase tracking-[0.25em] text-[#d4b875]">
                  Stage / Mandap
                </div>

                <div
                  className={
                    plan.arrangement_type === "ROW"
                      ? "space-y-3"
                      : "grid gap-4 sm:grid-cols-2"
                  }
                >
                  {units.map((unit) => {
                    const occupiedCount = unit.seats.filter(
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
                            {unit.unit_number} · Sec {unit.section_number}
                          </span>
                          <span className="text-slate-400">
                            {occupiedCount}/{unit.capacity}
                          </span>
                        </div>

                        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                          {unit.seats.map((seat) => {
                            const occupant = seat.assigned_guest_id
                              ? guestById.get(seat.assigned_guest_id)
                              : undefined;
                            const seatAssign = occupant
                              ? assignmentByGuest.get(occupant.guest_id)
                              : undefined;

                            return (
                              <DroppableSeatCard
                                key={seat.seat_id}
                                seat={seat}
                                unit={unit}
                                occupant={occupant}
                                assignment={seatAssign}
                                disabled={isLockedPlan || busy}
                                selectedGuestId={selectedGuestId}
                                highlighted={
                                  Boolean(occupant) &&
                                  highlightedGuestIds.has(occupant!.guest_id)
                                }
                                onClickSeat={() => {
                                  if (selectedGuestId) {
                                    void assignOrSwap(selectedGuestId, seat);
                                  } else if (occupant && !seatAssign?.is_locked) {
                                    setSelectedGuestId(occupant.guest_id);
                                  }
                                }}
                                onToggleLock={() =>
                                  occupant && void handleToggleLock(occupant.guest_id)
                                }
                                onUnassign={() =>
                                  occupant && void handleUnassign(occupant.guest_id)
                                }
                              />
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </section>

          {/* Guest Roster Sidebar */}
          <aside className={`${cardClass} lg:sticky lg:top-20`}>
            <h2 className="font-serif text-lg font-bold text-[#17243b]">
              Guest roster ({filteredGuests.length})
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Drag onto a seat or click to select
            </p>

            <div className="mt-3 space-y-2.5">
              <div className="relative">
                <Search
                  size={14}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                />
                <input
                  type="search"
                  placeholder="Search guest or group..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className={`${inputClass} mt-0 pl-8`}
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <select
                  aria-label="Filter by group"
                  value={groupFilter}
                  onChange={(e) => setGroupFilter(e.target.value)}
                  className={`${inputClass} mt-0 text-xs`}
                >
                  <option value="ALL">All groups</option>
                  {groups.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter by assignment status"
                  value={assignFilter}
                  onChange={(e) =>
                    setAssignFilter(
                      e.target.value as "ALL" | "ASSIGNED" | "UNASSIGNED"
                    )
                  }
                  className={`${inputClass} mt-0 text-xs`}
                >
                  <option value="ALL">All ({data.guests.length})</option>
                  <option value="ASSIGNED">
                    Assigned ({assignments.length})
                  </option>
                  <option value="UNASSIGNED">
                    Unassigned ({Math.max(0, data.guests.length - assignments.length)})
                  </option>
                </select>
              </div>
            </div>

            <div className="mt-4 max-h-[540px] space-y-2 overflow-y-auto pr-1">
              {filteredGuests.map((guest) => {
                const assign = assignmentByGuest.get(guest.guest_id);
                const label = assign
                  ? seatLabelById.get(assign.seat_id)
                  : undefined;

                return (
                  <DraggableGuestChip
                    key={guest.guest_id}
                    guest={guest}
                    assignment={assign}
                    seatLabel={label}
                    disabled={isLockedPlan || busy}
                    selected={selectedGuestId === guest.guest_id}
                    onSelect={() =>
                      setSelectedGuestId((prev) =>
                        prev === guest.guest_id ? null : guest.guest_id
                      )
                    }
                    onToggleLock={() => void handleToggleLock(guest.guest_id)}
                    onUnassign={() => void handleUnassign(guest.guest_id)}
                  />
                );
              })}

              {filteredGuests.length === 0 && (
                <p className="py-8 text-center text-xs text-slate-400">
                  No matching guests.
                </p>
              )}
            </div>
          </aside>
        </div>

        <DragOverlay>
          {draggingGuest && (
            <div className="rounded-xl border border-[#17243b] bg-[#17243b] px-3 py-2 text-xs font-bold text-white shadow-xl">
              {draggingGuest.name}
            </div>
          )}
        </DragOverlay>
      </DndContext>

      <ComparisonModal
        open={comparisonOpen}
        rows={comparison}
        onClose={() => setComparisonOpen(false)}
      />
    </AppShell>
  );
}
