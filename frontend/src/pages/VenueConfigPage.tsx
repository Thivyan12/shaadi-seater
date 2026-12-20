import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import {
  Accessibility,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Flame,
  Save,
  Snowflake,
  Sparkles,
} from "lucide-react";
import { api } from "../api";
import { useWorkspace } from "../hooks/useWorkspace";
import type { ArrangementType, RsvpCommitResponse, SeatType } from "../types";
import { AppShell } from "../components/AppShell";
import {
  AlertBanner,
  ConfirmDialog,
  LoadingState,
  btnPrimary,
  btnSecondary,
  cardClass,
  inputClass,
  labelClass,
  useToast,
} from "../components/ui";

type BrushMode = "ACCESSIBLE" | "WARM" | "COLD" | "CLEAR_ZONE";

export function VenueConfigPage() {
  const { id = "" } = useParams();
  const location = useLocation();
  const rsvpUpdate = (
    location.state as { rsvpUpdate?: RsvpCommitResponse } | null
  )?.rsvpUpdate;
  const addedUnitIdSet = useMemo(
    () => new Set<number>(rsvpUpdate?.added_unit_ids ?? []),
    [rsvpUpdate]
  );
  const toast = useToast();
  const { data, loading, error, reload } = useWorkspace(id);

  const [brush, setBrush] = useState<BrushMode>("ACCESSIBLE");
  const [accessibleIds, setAccessibleIds] = useState<Set<number>>(new Set());
  const [zoneMap, setZoneMap] = useState<Map<number, SeatType>>(new Map());
  const [dirtySeats, setDirtySeats] = useState(false);
  const [savingSeats, setSavingSeats] = useState(false);

  // Venue dimensions editor state
  const [layoutType, setLayoutType] = useState<ArrangementType>("TABLE");
  const [unitCount, setUnitCount] = useState(8);
  const [seatsPerUnit, setSeatsPerUnit] = useState(8);
  const [sectionCount, setSectionCount] = useState(1);
  const [confirmLayoutOpen, setConfirmLayoutOpen] = useState(false);
  const [savingLayout, setSavingLayout] = useState(false);

  useEffect(() => {
    if (!data) return;
    const acc = new Set<number>();
    const zones = new Map<number, SeatType>();
    for (const u of data.units) {
      for (const s of u.seats) {
        if (s.is_accessible) acc.add(s.seat_id);
        zones.set(s.seat_id, s.seat_type);
      }
    }
    setAccessibleIds(acc);
    setZoneMap(zones);
    setDirtySeats(false);

    setLayoutType(data.plan.arrangement_type);
    setUnitCount(data.plan.unit_count);
    setSeatsPerUnit(data.plan.seats_per_unit);
    setSectionCount(data.plan.section_count);
  }, [data]);

  const sections = useMemo(() => {
    if (!data) return [];
    const grouped = new Map<number, typeof data.units>();
    for (const u of data.units) {
      const list = grouped.get(u.section_number) ?? [];
      list.push(u);
      grouped.set(u.section_number, list);
    }
    return Array.from(grouped.entries()).sort((a, b) => a[0] - b[0]);
  }, [data]);

  const guestLookup = useMemo(() => {
    const map = new Map<number, string>();
    if (!data) return map;
    for (const g of data.guests) map.set(g.guest_id, g.name);
    return map;
  }, [data]);

  if (loading && !data) {
    return (
      <AppShell breadcrumbs={[{ label: "Venue configuration" }]}>
        <LoadingState message="Loading venue layout..." />
      </AppShell>
    );
  }

  if (error && !data) {
    return (
      <AppShell breadcrumbs={[{ label: "Venue configuration" }]}>
        <AlertBanner message={error} onRetry={() => void reload()} />
      </AppShell>
    );
  }

  if (!data) return null;

  const { plan, assignments, guests } = data;
  const isLocked = plan.status === "APPROVED" || plan.status === "ARCHIVED";

  const applySeatBrush = (seatIds: number[]) => {
    if (isLocked) return;
    setDirtySeats(true);
    if (brush === "ACCESSIBLE") {
      setAccessibleIds((prev) => {
        const next = new Set(prev);
        const allSelected = seatIds.every((sid) => next.has(sid));
        for (const sid of seatIds) {
          if (allSelected) next.delete(sid);
          else next.add(sid);
        }
        return next;
      });
      return;
    }

    setZoneMap((prev) => {
      const next = new Map(prev);
      const target: SeatType =
        brush === "WARM" ? "WARM" : brush === "COLD" ? "COLD" : "UNKNOWN";
      for (const sid of seatIds) {
        if (seatIds.length === 1 && next.get(sid) === target) {
          next.set(sid, "UNKNOWN");
        } else {
          next.set(sid, target);
        }
      }
      return next;
    });
  };

  const saveSeatSettings = async () => {
    try {
      setSavingSeats(true);
      const warmIds: number[] = [];
      const coldIds: number[] = [];
      zoneMap.forEach((type, seatId) => {
        if (type === "WARM") warmIds.push(seatId);
        else if (type === "COLD") coldIds.push(seatId);
      });

      await Promise.all([
        api.setAccessibility(id, {
          accessible_seat_ids: Array.from(accessibleIds),
        }),
        api.setZones(id, { warm_seat_ids: warmIds, cold_seat_ids: coldIds }),
      ]);
      toast("Seat accessibility and zone settings saved.", "success");
      setDirtySeats(false);
      await reload();
    } catch (err) {
      toast(
        err instanceof Error ? err.message : "Unable to save seat settings.",
        "error"
      );
    } finally {
      setSavingSeats(false);
    }
  };

  const newCapacity = unitCount * seatsPerUnit;
  const layoutChanged =
    layoutType !== plan.arrangement_type ||
    unitCount !== plan.unit_count ||
    seatsPerUnit !== plan.seats_per_unit ||
    sectionCount !== plan.section_count;

  const acceptedGuests = guests.filter(
    (g) => (g.rsvp_status ?? "ACCEPTED") === "ACCEPTED"
  );
  const acceptedGuestCount = acceptedGuests.length;

  const saveLayout = async () => {
    if (newCapacity < acceptedGuestCount) {
      toast(
        `Capacity (${newCapacity}) cannot be less than accepted guest count (${acceptedGuestCount}).`,
        "error"
      );
      return;
    }
    try {
      setSavingLayout(true);
      await api.updateVenue(id, {
        arrangement_type: layoutType,
        unit_count: unitCount,
        seats_per_unit: seatsPerUnit,
        section_count: sectionCount,
      });
      toast("Venue layout updated.", "success");
      setConfirmLayoutOpen(false);
      await reload();
    } catch (err) {
      toast(
        err instanceof Error ? err.message : "Unable to update venue layout.",
        "error"
      );
    } finally {
      setSavingLayout(false);
    }
  };

  const warmCount = Array.from(zoneMap.values()).filter((v) => v === "WARM").length;
  const coldCount = Array.from(zoneMap.values()).filter((v) => v === "COLD").length;
  const accessNeeded = acceptedGuests.filter((g) => g.accessibility_required).length;

  return (
    <AppShell
      plan={plan}
      assignedCount={assignments.length}
      breadcrumbs={[
        { label: plan.plan_name, to: `/plan/${id}` },
        { label: "Venue configuration" },
      ]}
      headerActions={
        !isLocked && (
          <button
            type="button"
            disabled={!dirtySeats || savingSeats}
            onClick={() => void saveSeatSettings()}
            className={btnPrimary}
          >
            <Save size={15} />
            {savingSeats ? "Saving..." : "Save seat config"}
          </button>
        )
      }
    >
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#a4874d]">
            Step 4 of 10 · Venue Layout
          </p>
          <h1 className="mt-1 font-serif text-3xl font-bold text-[#17243b]">
            Venue configuration
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Designate accessible seats, warm/cold zones, and verify capacity before generating seating.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Link to={`/plan/${id}/guests`} className={btnSecondary}>
            <ArrowLeft size={15} />
            Guest management
          </Link>
          <Link to={`/plan/${id}/preferences`} className={btnPrimary}>
            Next: Preferences
            <ArrowRight size={15} />
          </Link>
        </div>
      </div>

      {rsvpUpdate && (
        <div className="mb-5 flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50/80 px-4 py-3.5 text-sm text-emerald-950">
          <CheckCircle2
            size={18}
            className="mt-0.5 shrink-0 text-emerald-600"
          />
          <div>
            <p className="font-semibold">
              RSVP Guest List Updated ({rsvpUpdate.updated_count} updated ·{" "}
              {rsvpUpdate.added_count} added ·{" "}
              {rsvpUpdate.active_accepted_guests} accepted guests)
            </p>
            <p className="mt-0.5 text-xs text-emerald-900/90">
              {rsvpUpdate.capacity_expanded
                ? `Added ${rsvpUpdate.added_units_count} new ${rsvpUpdate.arrangement_type === "ROW" ? "row" : "table"}(s) (${rsvpUpdate.added_unit_numbers.map((n) => `${rsvpUpdate.arrangement_type === "ROW" ? "Row" : "Table"} ${n}`).join(", ")}), expanding capacity from ${rsvpUpdate.previous_capacity} to ${rsvpUpdate.new_capacity} seats. All original ${rsvpUpdate.arrangement_type === "ROW" ? "rows" : "tables"} and seat markings were preserved — configure warm/cold zones and accessibility for the newly added seats highlighted below.`
                : `Existing venue capacity (${rsvpUpdate.new_capacity} seats) is sufficient for all ${rsvpUpdate.active_accepted_guests} accepted guests. Your existing venue layout, warm/cold markings, and accessibility selections have been retained.`}
            </p>
          </div>
        </div>
      )}

      {isLocked && (
        <div className="mb-5">
          <AlertBanner
            kind="warning"
            message="This wedding plan is approved and locked. Venue configuration is read-only."
          />
        </div>
      )}

      {/* Summary & Brush Toolbar */}
      <div className="mb-6 grid gap-5 lg:grid-cols-3">
        <section className={`${cardClass} lg:col-span-2`}>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-serif text-lg font-bold text-[#17243b]">
                Seat designation brush
              </h2>
              <p className="text-xs text-slate-400">
                Select a tool and click any seat (or a whole row/table header) to configure it.
              </p>
            </div>
            <div className="flex flex-wrap gap-2 text-xs">
              <span className="rounded-md bg-sky-50 px-2.5 py-1 font-semibold text-sky-700">
                Accessible: {accessibleIds.size} (need {accessNeeded})
              </span>
              <span className="rounded-md bg-amber-50 px-2.5 py-1 font-semibold text-amber-700">
                Warm: {warmCount}
              </span>
              <span className="rounded-md bg-cyan-50 px-2.5 py-1 font-semibold text-cyan-700">
                Cold: {coldCount}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {(
              [
                ["ACCESSIBLE", "Accessible seat", Accessibility],
                ["WARM", "Warm zone", Flame],
                ["COLD", "Cold zone", Snowflake],
                ["CLEAR_ZONE", "Neutral zone", Sparkles],
              ] as const
            ).map(([mode, title, Icon]) => (
              <button
                key={mode}
                type="button"
                disabled={isLocked}
                onClick={() => setBrush(mode)}
                className={`flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-semibold transition ${
                  brush === mode
                    ? "border-[#17243b] bg-[#17243b] text-white"
                    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                <Icon size={15} />
                {title}
              </button>
            ))}
          </div>
        </section>

        <section className={cardClass}>
          <h2 className="font-serif text-lg font-bold text-[#17243b]">
            Layout dimensions
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Total capacity: <strong>{newCapacity}</strong> seats (accepted
            guests: {acceptedGuestCount})
          </p>

          <div className="mt-3 grid grid-cols-2 gap-2.5">
            <div>
              <label className={labelClass}>Type</label>
              <select
                disabled={isLocked}
                value={layoutType}
                onChange={(e) =>
                  setLayoutType(e.target.value as ArrangementType)
                }
                className={inputClass}
              >
                <option value="TABLE">TABLE</option>
                <option value="ROW">ROW</option>
              </select>
            </div>
            <div>
              <label className={labelClass}>Sections</label>
              <input
                type="number"
                min={1}
                max={unitCount}
                disabled={isLocked}
                value={sectionCount}
                onChange={(e) =>
                  setSectionCount(Math.max(1, Number(e.target.value) || 1))
                }
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>
                {layoutType === "ROW" ? "Rows" : "Tables"}
              </label>
              <input
                type="number"
                min={1}
                max={500}
                disabled={isLocked}
                value={unitCount}
                onChange={(e) =>
                  setUnitCount(Math.max(1, Number(e.target.value) || 1))
                }
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Seats / unit</label>
              <input
                type="number"
                min={1}
                max={100}
                disabled={isLocked}
                value={seatsPerUnit}
                onChange={(e) =>
                  setSeatsPerUnit(Math.max(1, Number(e.target.value) || 1))
                }
                className={inputClass}
              />
            </div>
          </div>

          {!isLocked && (
            <button
              type="button"
              disabled={!layoutChanged || savingLayout || newCapacity < acceptedGuestCount}
              onClick={() =>
                assignments.length > 0
                  ? setConfirmLayoutOpen(true)
                  : void saveLayout()
              }
              className={`${btnSecondary} mt-3 w-full`}
            >
              Apply layout changes
            </button>
          )}
        </section>
      </div>

      {/* Visual Seat Map */}
      <section className={cardClass}>
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-serif text-xl font-bold text-[#17243b]">
              Interactive seat map
            </h2>
            <p className="text-xs text-slate-400">
              {plan.total_capacity} seats across {plan.unit_count}{" "}
              {plan.arrangement_type === "ROW" ? "rows" : "tables"} ·{" "}
              {plan.section_count} section(s)
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600">
            <span className="flex items-center gap-1.5">
              <span className="h-3 w-3 rounded border border-slate-300 bg-white" />
              Available
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-3 w-3 rounded border border-[#a88b50] bg-[#d9c28c]" />
              Occupied
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-3 w-3 rounded border border-sky-400 bg-sky-100" />
              Accessible (♿)
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-3 w-3 rounded border border-amber-400 bg-amber-50" />
              Warm
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-3 w-3 rounded border border-cyan-400 bg-cyan-50" />
              Cold
            </span>
          </div>
        </div>

        <div className="mb-6 rounded-xl bg-[#17243b] py-2.5 text-center text-xs font-semibold uppercase tracking-[0.25em] text-[#d4b875]">
          Stage / Mandap
        </div>

        <div className="space-y-6">
          {sections.map(([sectionNum, units]) => (
            <div key={sectionNum}>
              <h3 className="mb-3 text-xs font-bold uppercase tracking-[0.18em] text-[#9b8047]">
                Section {sectionNum}
              </h3>
              <div
                className={
                  plan.arrangement_type === "ROW"
                    ? "space-y-3"
                    : "grid gap-4 sm:grid-cols-2 xl:grid-cols-3"
                }
              >
                {units.map((unit) => {
                  const unitSeatIds = unit.seats.map((s) => s.seat_id);
                  const occupiedCount = unit.seats.filter(
                    (s) => s.assigned_guest_id !== null
                  ).length;

                  const isNewUnit = addedUnitIdSet.has(unit.unit_id);

                  return (
                    <div
                      key={unit.unit_id}
                      className={`rounded-xl border p-3.5 ${
                        isNewUnit
                          ? "border-emerald-300 bg-emerald-50/40 ring-1 ring-emerald-200"
                          : "border-[#e8e2d3] bg-[#fbfaf7]"
                      }`}
                    >
                      <div className="mb-3 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={isLocked}
                            onClick={() => applySeatBrush(unitSeatIds)}
                            className="text-left text-sm font-bold text-[#17243b] hover:text-[#9b8047] disabled:cursor-default"
                            title="Click to apply active brush to all seats in this unit"
                          >
                            {unit.unit_type === "ROW" ? "Row" : "Table"}{" "}
                            {unit.unit_number}
                          </button>
                          {isNewUnit && (
                            <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-bold uppercase text-white">
                              New
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] text-slate-400">
                          {occupiedCount}/{unit.capacity} occupied
                        </span>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        {unit.seats.map((seat) => {
                          const isAcc = accessibleIds.has(seat.seat_id);
                          const zType = zoneMap.get(seat.seat_id) ?? "UNKNOWN";
                          const occupiedBy = seat.assigned_guest_id
                            ? guestLookup.get(seat.assigned_guest_id)
                            : null;

                          const zoneRing =
                            zType === "WARM"
                              ? "ring-2 ring-amber-300"
                              : zType === "COLD"
                                ? "ring-2 ring-cyan-300"
                                : "";

                          return (
                            <button
                              key={seat.seat_id}
                              type="button"
                              disabled={isLocked}
                              onClick={() => applySeatBrush([seat.seat_id])}
                              title={`${unit.unit_type === "ROW" ? "Row" : "Table"} ${unit.unit_number} · Seat ${seat.seat_number}${occupiedBy ? ` · Occupied by ${occupiedBy}` : " · Available"}${isAcc ? " · Accessible" : ""}${zType !== "UNKNOWN" ? ` · ${zType}` : ""}`}
                              className={`relative flex h-10 w-10 items-center justify-center rounded-lg border text-xs font-semibold transition ${
                                occupiedBy
                                  ? "border-[#a88b50] bg-[#d9c28c] text-[#17243b]"
                                  : isAcc
                                    ? "border-sky-300 bg-sky-50 text-sky-900"
                                    : "border-slate-200 bg-white text-slate-600 hover:border-[#b99a59]"
                              } ${zoneRing}`}
                            >
                              {seat.seat_number}
                              {isAcc && (
                                <span className="absolute -right-1 -top-1 rounded bg-sky-600 px-1 text-[9px] font-bold text-white">
                                  ♿
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </section>

      <ConfirmDialog
        open={confirmLayoutOpen}
        title="Rebuild venue layout?"
        description="Changing the venue dimensions will clear existing seat assignments and reset seat zone/accessibility markings for this plan. Continue?"
        confirmLabel="Rebuild layout"
        busy={savingLayout}
        onConfirm={() => void saveLayout()}
        onCancel={() => setConfirmLayoutOpen(false)}
      />
    </AppShell>
  );
}
