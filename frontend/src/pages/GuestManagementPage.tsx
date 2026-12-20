import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  Download,
  Edit3,
  Eye,
  Plus,
  Search,
  Trash2,
  Upload,
  Users,
  X,
} from "lucide-react";
import { api } from "../api";
import { useWorkspace } from "../hooks/useWorkspace";
import type { Priority, RsvpStatus, WorkspaceGuest } from "../types";
import { AppShell } from "../components/AppShell";
import {
  AlertBanner,
  ConfirmDialog,
  EmptyState,
  LoadingState,
  btnPrimary,
  btnSecondary,
  cardClass,
  inputClass,
  labelClass,
  useToast,
} from "../components/ui";

interface GuestFormState {
  name: string;
  group_id: string;
  age: string;
  priority: Priority;
  rsvp_status: RsvpStatus;
  mobile_number: string;
  accessibility_required: boolean;
  warm_seat_requirement: boolean;
}

const emptyGuestForm: GuestFormState = {
  name: "",
  group_id: "",
  age: "",
  priority: "MEDIUM",
  rsvp_status: "ACCEPTED",
  mobile_number: "",
  accessibility_required: false,
  warm_seat_requirement: false,
};

export function GuestManagementPage() {
  const { id = "" } = useParams();
  const toast = useToast();
  const { data, loading, error, reload } = useWorkspace(id);

  const [search, setSearch] = useState("");
  const [groupFilter, setGroupFilter] = useState("ALL");
  const [priorityFilter, setPriorityFilter] = useState<"ALL" | Priority>("ALL");
  const [accessFilter, setAccessFilter] = useState<"ALL" | "YES" | "NO">("ALL");
  const [assignFilter, setAssignFilter] = useState<
    "ALL" | "ASSIGNED" | "UNASSIGNED"
  >("ALL");

  const [formOpen, setFormOpen] = useState(false);
  const [editingGuest, setEditingGuest] = useState<WorkspaceGuest | null>(null);
  const [form, setForm] = useState<GuestFormState>(emptyGuestForm);
  const [saving, setSaving] = useState(false);

  const [detailGuest, setDetailGuest] = useState<WorkspaceGuest | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<WorkspaceGuest | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [importing, setImporting] = useState(false);

  const seatLookup = useMemo(() => {
    const map = new Map<
      number,
      { seat_number: number; unit_number: number; unit_type: string }
    >();
    if (!data) return map;
    for (const u of data.units) {
      for (const s of u.seats) {
        map.set(s.seat_id, {
          seat_number: s.seat_number,
          unit_number: u.unit_number,
          unit_type: u.unit_type,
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
      if (priorityFilter !== "ALL" && g.priority !== priorityFilter) {
        return false;
      }
      if (accessFilter === "YES" && !g.accessibility_required) return false;
      if (accessFilter === "NO" && g.accessibility_required) return false;
      const isAssigned = assignmentByGuest.has(g.guest_id);
      if (assignFilter === "ASSIGNED" && !isAssigned) return false;
      if (assignFilter === "UNASSIGNED" && isAssigned) return false;
      if (!q) return true;
      return (
        g.name.toLowerCase().includes(q) ||
        (g.group_id ?? "").toLowerCase().includes(q) ||
        (g.mobile_number ?? "").toLowerCase().includes(q)
      );
    });
  }, [
    data,
    search,
    groupFilter,
    priorityFilter,
    accessFilter,
    assignFilter,
    assignmentByGuest,
  ]);

  if (loading && !data) {
    return (
      <AppShell breadcrumbs={[{ label: "Guest management" }]}>
        <LoadingState message="Loading guest list..." />
      </AppShell>
    );
  }

  if (error && !data) {
    return (
      <AppShell breadcrumbs={[{ label: "Guest management" }]}>
        <AlertBanner message={error} onRetry={() => void reload()} />
      </AppShell>
    );
  }

  if (!data) return null;

  const { plan, guests, assignments } = data;
  const isLocked = plan.status === "APPROVED" || plan.status === "ARCHIVED";

  const openAdd = () => {
    setEditingGuest(null);
    setForm(emptyGuestForm);
    setFormOpen(true);
  };

  const openEdit = (guest: WorkspaceGuest) => {
    setEditingGuest(guest);
    setForm({
      name: guest.name,
      group_id: guest.group_id ?? "",
      age: guest.age === null ? "" : String(guest.age),
      priority: guest.priority,
      rsvp_status: guest.rsvp_status ?? "ACCEPTED",
      mobile_number: guest.mobile_number ?? "",
      accessibility_required: guest.accessibility_required,
      warm_seat_requirement: guest.warm_seat_requirement,
    });
    setFormOpen(true);
  };

  const submitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) {
      toast("Guest name is required.", "error");
      return;
    }
    const ageVal = form.age.trim() ? Number(form.age.trim()) : null;
    if (
      ageVal !== null &&
      (!Number.isInteger(ageVal) || ageVal < 0 || ageVal > 120)
    ) {
      toast("Age must be a whole number between 0 and 120.", "error");
      return;
    }

    try {
      setSaving(true);
      const payload = {
        name: form.name.trim(),
        group_id: form.group_id.trim() || null,
        age: ageVal,
        priority: form.priority,
        rsvp_status: form.rsvp_status,
        mobile_number: form.mobile_number.trim() || null,
        accessibility_required: form.accessibility_required,
        warm_seat_requirement: form.warm_seat_requirement,
      };
      if (editingGuest) {
        await api.updateGuest(id, editingGuest.guest_id, payload);
        toast(`Updated "${payload.name}".`, "success");
      } else {
        await api.addGuest(id, payload);
        toast(`Added "${payload.name}" to the guest list.`, "success");
      }
      setFormOpen(false);
      await reload();
    } catch (err) {
      toast(
        err instanceof Error ? err.message : "Unable to save guest.",
        "error"
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      setDeleting(true);
      await api.deleteGuest(id, deleteTarget.guest_id);
      toast(`Removed "${deleteTarget.name}".`, "success");
      setDeleteTarget(null);
      await reload();
    } catch (err) {
      toast(
        err instanceof Error ? err.message : "Unable to delete guest.",
        "error"
      );
    } finally {
      setDeleting(false);
    }
  };

  const handleImportFile = async (file: File | null) => {
    if (!file) return;
    try {
      setImporting(true);
      const preview = await api.previewGuests(file);
      if (preview.error_count > 0) {
        const first = preview.errors[0];
        toast(
          `Import blocked (${preview.error_count} error(s)). Row ${first.row}: ${first.message}`,
          "error"
        );
        return;
      }
      const res = await api.importGuestsToPlan(id, file);
      const sepMsg =
        res.imported_separation_rules && res.imported_separation_rules > 0
          ? ` and ${res.imported_separation_rules} separation rule(s)`
          : "";
      toast(
        `Imported ${res.imported_count} guest(s)${sepMsg} from "${file.name}".`,
        "success"
      );
      await reload();
    } catch (err) {
      toast(
        err instanceof Error ? err.message : "Guest import failed.",
        "error"
      );
    } finally {
      setImporting(false);
    }
  };

  return (
    <AppShell
      plan={plan}
      assignedCount={assignments.length}
      breadcrumbs={[
        { label: plan.plan_name, to: `/plan/${id}` },
        { label: "Guest management" },
      ]}
      headerActions={
        <div className="flex items-center gap-2">
          <a
            href={api.templateUrl()}
            download="guest_template.csv"
            className={`${btnSecondary} hidden sm:inline-flex`}
          >
            <Download size={15} />
            Template
          </a>
          {!isLocked && (
            <>
              <label className={`${btnSecondary} cursor-pointer`}>
                <Upload size={15} />
                <span className="hidden sm:inline">
                  {importing ? "Importing..." : "Import CSV/XLSX"}
                </span>
                <input
                  type="file"
                  accept=".csv,.xlsx"
                  disabled={importing}
                  className="hidden"
                  onChange={(e) => {
                    void handleImportFile(e.target.files?.[0] ?? null);
                    e.target.value = "";
                  }}
                />
              </label>
              <button
                type="button"
                disabled={guests.length >= plan.total_capacity}
                onClick={openAdd}
                className={btnPrimary}
              >
                <Plus size={15} />
                Add guest
              </button>
            </>
          )}
        </div>
      }
    >
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#a4874d]">
            Step 3 of 10 · Guest Roster
          </p>
          <h1 className="mt-1 font-serif text-3xl font-bold text-[#17243b]">
            Guest management
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            {guests.length} of {plan.total_capacity} venue seats allocated to guests.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Link to="/app" className={btnSecondary}>
            <ArrowLeft size={15} />
            Dashboard
          </Link>
          <Link to={`/plan/${id}/venue`} className={btnPrimary}>
            Next: Venue configuration
            <ArrowRight size={15} />
          </Link>
        </div>
      </div>

      {isLocked && (
        <div className="mb-5">
          <AlertBanner
            kind="warning"
            message="This wedding plan is approved and locked. Guest records are read-only."
          />
        </div>
      )}

      {/* Search & Filters */}
      <section className={`${cardClass} mb-6`}>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="relative lg:col-span-2">
            <Search
              size={15}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
            />
            <input
              type="search"
              placeholder="Search by name, group, or mobile..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className={`${inputClass} mt-0 pl-9`}
            />
          </div>

          <select
            aria-label="Filter by group"
            value={groupFilter}
            onChange={(e) => setGroupFilter(e.target.value)}
            className={`${inputClass} mt-0`}
          >
            <option value="ALL">All groups ({groups.length})</option>
            {groups.map((g) => (
              <option key={g} value={g}>
                Group: {g}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by priority"
            value={priorityFilter}
            onChange={(e) =>
              setPriorityFilter(e.target.value as "ALL" | Priority)
            }
            className={`${inputClass} mt-0`}
          >
            <option value="ALL">All priorities</option>
            <option value="HIGH">HIGH priority</option>
            <option value="MEDIUM">MEDIUM priority</option>
          </select>

          <div className="grid grid-cols-2 gap-2">
            <select
              aria-label="Filter by accessibility"
              value={accessFilter}
              onChange={(e) =>
                setAccessFilter(e.target.value as "ALL" | "YES" | "NO")
              }
              className={`${inputClass} mt-0`}
            >
              <option value="ALL">Access: All</option>
              <option value="YES">Accessible</option>
              <option value="NO">Standard</option>
            </select>

            <select
              aria-label="Filter by assignment"
              value={assignFilter}
              onChange={(e) =>
                setAssignFilter(
                  e.target.value as "ALL" | "ASSIGNED" | "UNASSIGNED"
                )
              }
              className={`${inputClass} mt-0`}
            >
              <option value="ALL">Status: All</option>
              <option value="ASSIGNED">Assigned</option>
              <option value="UNASSIGNED">Unassigned</option>
            </select>
          </div>
        </div>
      </section>

      {/* Guest Table */}
      <section className={cardClass}>
        {guests.length === 0 ? (
          <EmptyState
            icon={<Users size={24} />}
            title="No guests added yet"
            description="Add guests individually or import a CSV / XLSX spreadsheet using the buttons above."
          />
        ) : filteredGuests.length === 0 ? (
          <EmptyState
            icon={<Search size={22} />}
            title="No matching guests"
            description="Adjust your search or filter selections to see guests."
            action={
              <button
                type="button"
                className={btnSecondary}
                onClick={() => {
                  setSearch("");
                  setGroupFilter("ALL");
                  setPriorityFilter("ALL");
                  setAccessFilter("ALL");
                  setAssignFilter("ALL");
                }}
              >
                Clear filters
              </button>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs uppercase tracking-wider text-slate-400">
                  <th className="py-3 pr-3">Guest</th>
                  <th className="py-3 pr-3">Group / Family</th>
                  <th className="py-3 pr-3">Age</th>
                  <th className="py-3 pr-3">Priority</th>
                  <th className="py-3 pr-3">RSVP</th>
                  <th className="py-3 pr-3">Requirements</th>
                  <th className="py-3 pr-3">Assignment</th>
                  <th className="py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredGuests.map((guest) => {
                  const seatId = assignmentByGuest.get(guest.guest_id);
                  const seatInfo = seatId ? seatLookup.get(seatId) : undefined;
                  return (
                    <tr
                      key={guest.guest_id}
                      className="border-b border-slate-100 last:border-0 hover:bg-[#fcfbf8]"
                    >
                      <td className="py-3 pr-3">
                        <p className="font-semibold text-[#17243b]">
                          {guest.name}
                        </p>
                        {guest.mobile_number && (
                          <p className="text-xs text-slate-400">
                            {guest.mobile_number}
                          </p>
                        )}
                      </td>
                      <td className="py-3 pr-3 text-slate-600">
                        {guest.group_id || "—"}
                      </td>
                      <td className="py-3 pr-3 text-slate-600">
                        {guest.age ?? "—"}
                      </td>
                      <td className="py-3 pr-3">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                            guest.priority === "HIGH"
                              ? "bg-[#fbf8f0] text-[#8b713b] border border-[#d8c69d]"
                              : "bg-slate-100 text-slate-600"
                          }`}
                        >
                          {guest.priority}
                        </span>
                      </td>
                      <td className="py-3 pr-3">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                            (guest.rsvp_status ?? "ACCEPTED") === "ACCEPTED"
                              ? "bg-emerald-50 text-emerald-700"
                              : guest.rsvp_status === "DECLINED"
                                ? "bg-red-50 text-red-700"
                                : "bg-amber-50 text-amber-800"
                          }`}
                        >
                          {guest.rsvp_status ?? "ACCEPTED"}
                        </span>
                      </td>
                      <td className="py-3 pr-3">
                        <div className="flex flex-wrap gap-1.5">
                          {guest.accessibility_required && (
                            <span className="rounded-md bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-700">
                              Accessible
                            </span>
                          )}
                          {guest.warm_seat_requirement && (
                            <span className="rounded-md bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700">
                              Warm seat
                            </span>
                          )}
                          {!guest.accessibility_required &&
                            !guest.warm_seat_requirement && (
                              <span className="text-xs text-slate-400">—</span>
                            )}
                        </div>
                      </td>
                      <td className="py-3 pr-3">
                        {seatInfo ? (
                          <span className="inline-flex rounded-md bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">
                            {seatInfo.unit_type === "ROW" ? "Row" : "Table"}{" "}
                            {seatInfo.unit_number} · Seat {seatInfo.seat_number}
                          </span>
                        ) : (
                          <span className="text-xs text-slate-400">
                            Unassigned
                          </span>
                        )}
                      </td>
                      <td className="py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setDetailGuest(guest)}
                            aria-label={`View ${guest.name}`}
                            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-[#17243b]"
                          >
                            <Eye size={15} />
                          </button>
                          {!isLocked && (
                            <>
                              <button
                                type="button"
                                onClick={() => openEdit(guest)}
                                aria-label={`Edit ${guest.name}`}
                                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-[#17243b]"
                              >
                                <Edit3 size={15} />
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(guest)}
                                aria-label={`Delete ${guest.name}`}
                                className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                              >
                                <Trash2 size={15} />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Add / Edit Guest Modal */}
      {formOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#17243b]/40 p-4"
        >
          <div className={`${cardClass} w-full max-w-lg shadow-xl`}>
            <div className="mb-4 flex items-center justify-between">
              <h3 className="font-serif text-xl font-bold text-[#17243b]">
                {editingGuest ? "Edit guest" : "Add guest"}
              </h3>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={(e) => void submitForm(e)} className="space-y-4">
              <div>
                <label className={labelClass} htmlFor="g-name">
                  Guest Name *
                </label>
                <input
                  id="g-name"
                  required
                  className={inputClass}
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className={labelClass} htmlFor="g-group">
                    Group / Family ID
                  </label>
                  <input
                    id="g-group"
                    className={inputClass}
                    placeholder="e.g. Sharma"
                    value={form.group_id}
                    onChange={(e) =>
                      setForm({ ...form, group_id: e.target.value })
                    }
                  />
                </div>
                <div>
                  <label className={labelClass} htmlFor="g-age">
                    Age
                  </label>
                  <input
                    id="g-age"
                    type="number"
                    min={0}
                    max={120}
                    className={inputClass}
                    value={form.age}
                    onChange={(e) => setForm({ ...form, age: e.target.value })}
                  />
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <div>
                  <label className={labelClass} htmlFor="g-priority">
                    Priority
                  </label>
                  <select
                    id="g-priority"
                    className={inputClass}
                    value={form.priority}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        priority: e.target.value as Priority,
                      })
                    }
                  >
                    <option value="MEDIUM">MEDIUM</option>
                    <option value="HIGH">HIGH</option>
                  </select>
                </div>
                <div>
                  <label className={labelClass} htmlFor="g-rsvp">
                    RSVP Status
                  </label>
                  <select
                    id="g-rsvp"
                    className={inputClass}
                    value={form.rsvp_status}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        rsvp_status: e.target.value as RsvpStatus,
                      })
                    }
                  >
                    <option value="ACCEPTED">ACCEPTED</option>
                    <option value="PENDING">PENDING</option>
                    <option value="DECLINED">DECLINED</option>
                  </select>
                </div>
                <div>
                  <label className={labelClass} htmlFor="g-mobile">
                    Mobile Number
                  </label>
                  <input
                    id="g-mobile"
                    className={inputClass}
                    value={form.mobile_number}
                    onChange={(e) =>
                      setForm({ ...form, mobile_number: e.target.value })
                    }
                  />
                </div>
              </div>

              <div className="flex flex-col gap-2 pt-1 text-sm">
                <label className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={form.accessibility_required}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        accessibility_required: e.target.checked,
                      })
                    }
                  />
                  <span>Requires accessible seat</span>
                </label>
                <label className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={form.warm_seat_requirement}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        warm_seat_requirement: e.target.checked,
                      })
                    }
                  />
                  <span>Requires warm-zone seat</span>
                </label>
              </div>

              <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
                <button
                  type="button"
                  className={btnSecondary}
                  onClick={() => setFormOpen(false)}
                >
                  Cancel
                </button>
                <button type="submit" disabled={saving} className={btnPrimary}>
                  {saving
                    ? "Saving..."
                    : editingGuest
                      ? "Save changes"
                      : "Add guest"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Guest Detail Modal */}
      {detailGuest && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#17243b]/40 p-4"
        >
          <div className={`${cardClass} w-full max-w-md shadow-xl`}>
            <div className="mb-4 flex items-center justify-between">
              <h3 className="font-serif text-xl font-bold text-[#17243b]">
                {detailGuest.name}
              </h3>
              <button
                type="button"
                onClick={() => setDetailGuest(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X size={18} />
              </button>
            </div>
            <dl className="space-y-2.5 text-sm">
              <div className="flex justify-between border-b border-slate-100 pb-2">
                <dt className="text-slate-400">Group / Family</dt>
                <dd className="font-medium text-[#17243b]">
                  {detailGuest.group_id || "—"}
                </dd>
              </div>
              <div className="flex justify-between border-b border-slate-100 pb-2">
                <dt className="text-slate-400">Age</dt>
                <dd className="font-medium text-[#17243b]">
                  {detailGuest.age ?? "—"}
                </dd>
              </div>
              <div className="flex justify-between border-b border-slate-100 pb-2">
                <dt className="text-slate-400">Priority</dt>
                <dd className="font-medium text-[#17243b]">
                  {detailGuest.priority}
                </dd>
              </div>
              <div className="flex justify-between border-b border-slate-100 pb-2">
                <dt className="text-slate-400">Mobile Number</dt>
                <dd className="font-medium text-[#17243b]">
                  {detailGuest.mobile_number || "—"}
                </dd>
              </div>
              <div className="flex justify-between border-b border-slate-100 pb-2">
                <dt className="text-slate-400">Accessibility Required</dt>
                <dd className="font-medium text-[#17243b]">
                  {detailGuest.accessibility_required ? "Yes" : "No"}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-400">Warm Seat Required</dt>
                <dd className="font-medium text-[#17243b]">
                  {detailGuest.warm_seat_requirement ? "Yes" : "No"}
                </dd>
              </div>
            </dl>
            <div className="mt-6 flex justify-end">
              <button
                type="button"
                className={btnSecondary}
                onClick={() => setDetailGuest(null)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Remove guest?"
        description={
          <>
            Remove <strong>{deleteTarget?.name}</strong> from this wedding plan?
            Any seat assignment for this guest will also be cleared.
          </>
        }
        confirmLabel="Remove guest"
        busy={deleting}
        onConfirm={() => void handleDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </AppShell>
  );
}
