import { useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  LayoutGrid,
  Loader2,
  Rows3,
  Save,
  Upload,
} from "lucide-react";
import { api } from "../api";
import type { ArrangementType, GuestPreviewResponse } from "../types";
import { AppShell } from "../components/AppShell";
import {
  AlertBanner,
  btnPrimary,
  btnSecondary,
  cardClass,
  inputClass,
  labelClass,
  useToast,
} from "../components/ui";

const WIZARD_STEPS = [
  { id: 1, title: "Wedding details", subtitle: "Name & plan ID" },
  { id: 2, title: "Arrangement type", subtitle: "Rows or tables" },
  { id: 3, title: "Venue capacity", subtitle: "Units, seats & sections" },
  { id: 4, title: "Guest import", subtitle: "CSV / XLSX preview" },
] as const;

export function CreateWizardPage() {
  const navigate = useNavigate();
  const toast = useToast();

  const [step, setStep] = useState(1);
  const [planName, setPlanName] = useState("");
  const [planNo, setPlanNo] = useState("");
  const [arrangementType, setArrangementType] =
    useState<ArrangementType>("TABLE");

  const [rowCount, setRowCount] = useState(6);
  const [seatsPerRow, setSeatsPerRow] = useState(10);
  const [tableCount, setTableCount] = useState(8);
  const [seatsPerTable, setSeatsPerTable] = useState(8);
  const [sectionCount, setSectionCount] = useState(2);

  const [guestFile, setGuestFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<GuestPreviewResponse | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [stepError, setStepError] = useState("");

  const unitCount = arrangementType === "ROW" ? rowCount : tableCount;
  const seatsPerUnit =
    arrangementType === "ROW" ? seatsPerRow : seatsPerTable;
  const totalCapacity = unitCount * seatsPerUnit;

  const validateStep = (targetStep: number): string | null => {
    if (targetStep >= 1 && !planName.trim()) {
      return "Please enter a wedding or plan name before continuing.";
    }
    if (targetStep >= 3) {
      if (!Number.isInteger(unitCount) || unitCount < 1 || unitCount > 500) {
        return "Number of units must be between 1 and 500.";
      }
      if (
        !Number.isInteger(seatsPerUnit) ||
        seatsPerUnit < 1 ||
        seatsPerUnit > 100
      ) {
        return "Seats per unit must be between 1 and 100.";
      }
      if (
        !Number.isInteger(sectionCount) ||
        sectionCount < 1 ||
        sectionCount > unitCount
      ) {
        return `Sections must be between 1 and ${unitCount}.`;
      }
    }
    return null;
  };

  const goNext = () => {
    const err = validateStep(step);
    if (err) {
      setStepError(err);
      return;
    }
    setStepError("");
    setStep((s) => Math.min(4, s + 1));
  };

  const goPrev = () => {
    setStepError("");
    setStep((s) => Math.max(1, s - 1));
  };

  const handleFileSelect = async (file: File | null) => {
    setGuestFile(file);
    setPreview(null);
    setStepError("");
    if (!file) return;

    try {
      setPreviewing(true);
      const res = await api.previewGuests(file);
      setPreview(res);
      if (res.error_count > 0) {
        setStepError(
          `Found ${res.error_count} validation error(s) in "${file.name}". Fix the file before importing.`
        );
      } else if (res.valid_count > totalCapacity) {
        setStepError(
          `Guest count (${res.valid_count}) exceeds configured venue capacity (${totalCapacity}). Go back to Step 3 to increase capacity.`
        );
      }
    } catch (err) {
      setStepError(
        err instanceof Error ? err.message : "Failed to parse guest file."
      );
    } finally {
      setPreviewing(false);
    }
  };

  const submitPlan = async (asDraftWithoutGuests: boolean) => {
    const err = validateStep(3);
    if (err) {
      setStepError(err);
      return;
    }

    if (!asDraftWithoutGuests) {
      if (!guestFile || !preview) {
        setStepError("Upload and validate a guest file, or click Save Draft.");
        return;
      }
      if (preview.error_count > 0) {
        setStepError("Resolve all guest file validation errors before creating.");
        return;
      }
      if (preview.valid_count > totalCapacity) {
        setStepError(
          `Venue capacity (${totalCapacity}) is smaller than guest count (${preview.valid_count}).`
        );
        return;
      }
    }

    try {
      setSubmitting(true);
      setStepError("");
      const created = await api.createPlan(
        {
          plan_name: planName.trim(),
          plan_no: planNo.trim() || undefined,
          arrangement_type: arrangementType,
          section_count: sectionCount,
          ...(arrangementType === "ROW"
            ? { row_count: rowCount, seats_per_row: seatsPerRow }
            : { table_count: tableCount, seats_per_table: seatsPerTable }),
        },
        asDraftWithoutGuests ? null : guestFile
      );

      toast(
        asDraftWithoutGuests
          ? "Draft wedding plan saved. You can add or import guests now."
          : `Created "${planName.trim()}" with ${created.total_guests} guests.`,
        "success"
      );

      navigate(
        asDraftWithoutGuests
          ? `/plan/${created.plan_id}/guests`
          : `/plan/${created.plan_id}/venue`
      );
    } catch (err) {
      setStepError(
        err instanceof Error ? err.message : "Unable to create wedding plan."
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AppShell
      breadcrumbs={[
        { label: "Dashboard", to: "/app" },
        { label: "Create wedding" },
      ]}
    >
      <div className="mx-auto max-w-4xl">
        <div className="mb-6">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#a4874d]">
            Guided Setup
          </p>
          <h1 className="mt-1 font-serif text-3xl font-bold text-[#17243b]">
            Create wedding seating plan
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Configure your wedding details, venue layout, and guest list in four steps.
          </p>
        </div>

        {/* Progress Indicator */}
        <div className={`${cardClass} mb-6`}>
          <div className="grid gap-3 sm:grid-cols-4">
            {WIZARD_STEPS.map((item) => {
              const active = step === item.id;
              const done = step > item.id;
              return (
                <div
                  key={item.id}
                  className={`flex items-center gap-3 rounded-xl border p-3 transition ${
                    active
                      ? "border-[#b99a59] bg-[#fbf8f0]"
                      : done
                        ? "border-emerald-200 bg-emerald-50/50"
                        : "border-slate-100 bg-slate-50/60"
                  }`}
                >
                  <div
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                      active
                        ? "bg-[#17243b] text-white"
                        : done
                          ? "bg-emerald-600 text-white"
                          : "bg-slate-200 text-slate-600"
                    }`}
                  >
                    {done ? <CheckCircle2 size={15} /> : item.id}
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-xs font-bold text-[#17243b]">
                      {item.title}
                    </p>
                    <p className="truncate text-[11px] text-slate-400">
                      {item.subtitle}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {stepError && (
          <div className="mb-5">
            <AlertBanner message={stepError} />
          </div>
        )}

        <div className={cardClass}>
          {/* STEP 1: WEDDING DETAILS */}
          {step === 1 && (
            <div className="space-y-5">
              <div>
                <h2 className="font-serif text-xl font-bold text-[#17243b]">
                  Step 1: Wedding details
                </h2>
                <p className="mt-1 text-xs text-slate-400">
                  Identify your wedding celebration and optional reference number.
                </p>
              </div>

              <div>
                <label className={labelClass} htmlFor="plan-name">
                  Wedding / Plan Name *
                </label>
                <input
                  id="plan-name"
                  className={inputClass}
                  placeholder="e.g. Meera & Aarav Reception"
                  value={planName}
                  onChange={(e) => setPlanName(e.target.value)}
                />
              </div>

              <div>
                <label className={labelClass} htmlFor="plan-no">
                  Plan Number (optional)
                </label>
                <input
                  id="plan-no"
                  className={inputClass}
                  placeholder="e.g. WED-2026-014 (auto-generated if left blank)"
                  value={planNo}
                  onChange={(e) => setPlanNo(e.target.value)}
                />
              </div>
            </div>
          )}

          {/* STEP 2: ARRANGEMENT TYPE */}
          {step === 2 && (
            <div className="space-y-5">
              <div>
                <h2 className="font-serif text-xl font-bold text-[#17243b]">
                  Step 2: Arrangement type
                </h2>
                <p className="mt-1 text-xs text-slate-400">
                  Choose how your guests will be seated in the venue.
                </p>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => setArrangementType("TABLE")}
                  className={`flex flex-col items-start rounded-2xl border-2 p-5 text-left transition ${
                    arrangementType === "TABLE"
                      ? "border-[#17243b] bg-[#fbf8f0]"
                      : "border-slate-200 bg-white hover:border-[#d8c69d]"
                  }`}
                >
                  <div className="mb-3 rounded-xl bg-[#f3ebd8] p-3 text-[#9b8047]">
                    <LayoutGrid size={22} />
                  </div>
                  <h3 className="font-serif text-lg font-bold text-[#17243b]">
                    Banquet Tables
                  </h3>
                  <p className="mt-1 text-xs leading-5 text-slate-500">
                    Group guests around numbered round or banquet tables. Ideal
                    for receptions and family-clustered dining.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setArrangementType("ROW")}
                  className={`flex flex-col items-start rounded-2xl border-2 p-5 text-left transition ${
                    arrangementType === "ROW"
                      ? "border-[#17243b] bg-[#fbf8f0]"
                      : "border-slate-200 bg-white hover:border-[#d8c69d]"
                  }`}
                >
                  <div className="mb-3 rounded-xl bg-[#f3ebd8] p-3 text-[#9b8047]">
                    <Rows3 size={22} />
                  </div>
                  <h3 className="font-serif text-lg font-bold text-[#17243b]">
                    Theatre / Mandap Rows
                  </h3>
                  <p className="mt-1 text-xs leading-5 text-slate-500">
                    Arrange guests in numbered rows facing the stage or mandap.
                    Ideal for ceremonies and sangeet performances.
                  </p>
                </button>
              </div>
            </div>
          )}

          {/* STEP 3: VENUE CONFIGURATION */}
          {step === 3 && (
            <div className="space-y-5">
              <div>
                <h2 className="font-serif text-xl font-bold text-[#17243b]">
                  Step 3: Venue configuration
                </h2>
                <p className="mt-1 text-xs text-slate-400">
                  Set the number of {arrangementType === "ROW" ? "rows" : "tables"}, seats per{" "}
                  {arrangementType === "ROW" ? "row" : "table"}, and venue sections.
                </p>
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                {arrangementType === "ROW" ? (
                  <>
                    <div>
                      <label className={labelClass} htmlFor="row-count">
                        Number of rows
                      </label>
                      <input
                        id="row-count"
                        type="number"
                        min={1}
                        max={500}
                        className={inputClass}
                        value={rowCount}
                        onChange={(e) =>
                          setRowCount(Math.max(1, Number(e.target.value) || 1))
                        }
                      />
                    </div>
                    <div>
                      <label className={labelClass} htmlFor="seats-per-row">
                        Seats per row
                      </label>
                      <input
                        id="seats-per-row"
                        type="number"
                        min={1}
                        max={100}
                        className={inputClass}
                        value={seatsPerRow}
                        onChange={(e) =>
                          setSeatsPerRow(
                            Math.max(1, Number(e.target.value) || 1)
                          )
                        }
                      />
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      <label className={labelClass} htmlFor="table-count">
                        Number of tables
                      </label>
                      <input
                        id="table-count"
                        type="number"
                        min={1}
                        max={500}
                        className={inputClass}
                        value={tableCount}
                        onChange={(e) =>
                          setTableCount(
                            Math.max(1, Number(e.target.value) || 1)
                          )
                        }
                      />
                    </div>
                    <div>
                      <label className={labelClass} htmlFor="seats-per-table">
                        Seats per table
                      </label>
                      <input
                        id="seats-per-table"
                        type="number"
                        min={1}
                        max={100}
                        className={inputClass}
                        value={seatsPerTable}
                        onChange={(e) =>
                          setSeatsPerTable(
                            Math.max(1, Number(e.target.value) || 1)
                          )
                        }
                      />
                    </div>
                  </>
                )}

                <div>
                  <label className={labelClass} htmlFor="section-count">
                    Sections
                  </label>
                  <input
                    id="section-count"
                    type="number"
                    min={1}
                    max={unitCount}
                    className={inputClass}
                    value={sectionCount}
                    onChange={(e) =>
                      setSectionCount(Math.max(1, Number(e.target.value) || 1))
                    }
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#d8c69d] bg-[#fbf8f0] p-4">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-[#8b713b]">
                    Calculated Total Venue Capacity
                  </p>
                  <p className="mt-1 text-2xl font-bold text-[#17243b]">
                    {totalCapacity} seats
                  </p>
                </div>
                <p className="text-xs text-slate-500">
                  {unitCount} {arrangementType === "ROW" ? "rows" : "tables"} ×{" "}
                  {seatsPerUnit} seats across {sectionCount} section(s)
                </p>
              </div>
            </div>
          )}

          {/* STEP 4: GUEST IMPORT */}
          {step === 4 && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="font-serif text-xl font-bold text-[#17243b]">
                    Step 4: Guest import
                  </h2>
                  <p className="mt-1 text-xs text-slate-400">
                    Upload a CSV or XLSX guest list to preview and validate before saving.
                  </p>
                </div>

                <a
                  href={api.templateUrl()}
                  download="guest_template.csv"
                  className={btnSecondary}
                >
                  <Download size={15} />
                  Download CSV template
                </a>
              </div>

              <label className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[#d9cba9] bg-[#fbf9f4] px-6 py-8 text-center transition hover:bg-[#f7f2e7]">
                {previewing ? (
                  <Loader2
                    size={28}
                    className="mb-2 animate-spin text-[#a4874d]"
                  />
                ) : (
                  <Upload className="mb-2 text-[#a4874d]" size={26} />
                )}
                <span className="text-sm font-semibold text-[#17243b]">
                  {guestFile ? guestFile.name : "Select guest CSV or XLSX file"}
                </span>
                <span className="mt-1 text-xs text-slate-400">
                  Supports name, age, priority, group/group_id, separation_group,
                  mobile_no, accessibility_required, warm_seat_requirement
                </span>
                <input
                  type="file"
                  accept=".csv,.xlsx"
                  className="hidden"
                  onChange={(e) =>
                    void handleFileSelect(e.target.files?.[0] ?? null)
                  }
                />
              </label>

              {preview && (
                <div className="space-y-4">
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                      <p className="text-[11px] uppercase text-slate-400">
                        Valid guests
                      </p>
                      <p className="mt-1 text-xl font-bold text-emerald-700">
                        {preview.valid_count}
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                      <p className="text-[11px] uppercase text-slate-400">
                        Validation errors
                      </p>
                      <p
                        className={`mt-1 text-xl font-bold ${
                          preview.error_count > 0
                            ? "text-red-600"
                            : "text-slate-700"
                        }`}
                      >
                        {preview.error_count}
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                      <p className="text-[11px] uppercase text-slate-400">
                        Capacity check
                      </p>
                      <p
                        className={`mt-1 text-xl font-bold ${
                          preview.valid_count > totalCapacity
                            ? "text-red-600"
                            : "text-[#17243b]"
                        }`}
                      >
                        {preview.valid_count} / {totalCapacity}
                      </p>
                    </div>
                  </div>

                  {preview.errors.length > 0 && (
                    <div className="rounded-xl border border-red-200 bg-red-50 p-4">
                      <div className="mb-2 flex items-center gap-2 text-sm font-bold text-red-800">
                        <AlertCircle size={16} />
                        Row validation errors
                      </div>
                      <ul className="max-h-40 space-y-1 overflow-y-auto text-xs text-red-700">
                        {preview.errors.map((err, i) => (
                          <li key={i}>
                            Row {err.row} ({err.field}): {err.message}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {preview.separation_rules && preview.separation_rules.length > 0 && (
                    <div className="rounded-xl border border-[#d8c69d] bg-[#fbf8f0] p-4">
                      <p className="text-xs font-bold uppercase tracking-wider text-[#8b713b]">
                        Detected Separation Rules ({preview.separation_rules.length})
                      </p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {preview.separation_rules.map((rule, i) => (
                          <span
                            key={i}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-[#d8c69d] bg-white px-2.5 py-1 text-xs font-semibold text-[#17243b]"
                          >
                            {rule.g1_id} ↔ {rule.g2_id} (
                            {arrangementType === "ROW" ? "Rows" : "Tables"})
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {preview.guests.length > 0 && (
                    <div className="overflow-hidden rounded-xl border border-slate-200">
                      <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-4 py-2.5 text-xs font-semibold text-slate-600">
                        <span className="flex items-center gap-2">
                          <FileSpreadsheet size={14} className="text-[#a4874d]" />
                          Preview ({Math.min(preview.guests.length, 50)} of{" "}
                          {preview.guests.length} rows)
                        </span>
                      </div>
                      <div className="max-h-64 overflow-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="sticky top-0 bg-white text-slate-400">
                            <tr className="border-b border-slate-100">
                              <th className="px-3 py-2">Name</th>
                              <th className="px-3 py-2">Group</th>
                              <th className="px-3 py-2">Age</th>
                              <th className="px-3 py-2">Priority</th>
                              <th className="px-3 py-2">Accessible</th>
                              <th className="px-3 py-2">Warm</th>
                            </tr>
                          </thead>
                          <tbody>
                            {preview.guests.slice(0, 50).map((g, idx) => (
                              <tr
                                key={idx}
                                className="border-b border-slate-50 last:border-0"
                              >
                                <td className="px-3 py-2 font-medium text-[#17243b]">
                                  {g.name}
                                </td>
                                <td className="px-3 py-2 text-slate-500">
                                  {g.group_id || "—"}
                                </td>
                                <td className="px-3 py-2 text-slate-500">
                                  {g.age ?? "—"}
                                </td>
                                <td className="px-3 py-2">{g.priority}</td>
                                <td className="px-3 py-2">
                                  {g.accessibility_required ? "Yes" : "No"}
                                </td>
                                <td className="px-3 py-2">
                                  {g.warm_seat_requirement ? "Yes" : "No"}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Footer Navigation */}
          <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-5">
            <div>
              {step > 1 && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={goPrev}
                  className={btnSecondary}
                >
                  <ArrowLeft size={15} />
                  Previous
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {step >= 3 && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void submitPlan(true)}
                  className={btnSecondary}
                >
                  <Save size={15} />
                  Save draft
                </button>
              )}

              {step < 4 ? (
                <button type="button" onClick={goNext} className={btnPrimary}>
                  Next step
                  <ArrowRight size={15} />
                </button>
              ) : (
                <button
                  type="button"
                  disabled={
                    submitting ||
                    previewing ||
                    !guestFile ||
                    !preview ||
                    preview.error_count > 0 ||
                    preview.valid_count > totalCapacity
                  }
                  onClick={() => void submitPlan(false)}
                  className={btnPrimary}
                >
                  {submitting ? (
                    <>
                      <Loader2 size={15} className="animate-spin" />
                      Creating plan...
                    </>
                  ) : (
                    <>
                      <CheckCircle2 size={15} />
                      Create wedding plan
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
