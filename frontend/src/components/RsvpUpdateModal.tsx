import { useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Upload,
  X,
} from "lucide-react";
import { api } from "../api";
import type {
  PlanSummary,
  RsvpCommitResponse,
  RsvpPreviewResponse,
} from "../types";
import {
  AlertBanner,
  btnPrimary,
  btnSecondary,
  cardClass,
  useToast,
} from "./ui";

interface RsvpUpdateModalProps {
  plan: PlanSummary | null;
  onClose: () => void;
  onCommitted: (result: RsvpCommitResponse) => void;
}

export function RsvpUpdateModal({
  plan,
  onClose,
  onCommitted,
}: RsvpUpdateModalProps) {
  const toast = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<RsvpPreviewResponse | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  if (!plan) return null;

  const resetAndClose = () => {
    if (previewing || committing) return;
    setFile(null);
    setPreview(null);
    setErrorMsg("");
    onClose();
  };

  const handlePreview = async () => {
    if (!file) {
      setErrorMsg("Please select an Excel (.xlsx) or CSV (.csv) guest file.");
      return;
    }
    try {
      setPreviewing(true);
      setErrorMsg("");
      const res = await api.previewRsvp(plan.plan_id, file);
      setPreview(res);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to preview RSVP updates."
      );
    } finally {
      setPreviewing(false);
    }
  };

  const handleCommit = async () => {
    if (!file || !preview || !preview.can_commit) return;
    try {
      setCommitting(true);
      setErrorMsg("");
      const res = await api.commitRsvp(plan.plan_id, file);
      toast(
        res.capacity_expanded
          ? `Guest list updated (${res.updated_count} updated, ${res.added_count} added) and ${res.added_units_count} new ${res.arrangement_type === "ROW" ? "row" : "table"}(s) added.`
          : `Guest list updated (${res.updated_count} updated, ${res.added_count} added). Existing venue configuration retained.`,
        "success"
      );
      setFile(null);
      setPreview(null);
      onCommitted(res);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to apply RSVP updates."
      );
    } finally {
      setCommitting(false);
    }
  };

  const unitWord = plan.arrangement_type === "ROW" ? "row" : "table";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="rsvp-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#17243b]/45 p-4"
    >
      <div
        className={`${cardClass} flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden p-0 shadow-2xl`}
      >
        {/* Modal Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 px-6 py-5">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#a4874d]">
              {plan.plan_name} · {plan.plan_no}
            </p>
            <h2
              id="rsvp-modal-title"
              className="mt-1 font-serif text-2xl font-bold text-[#17243b]"
            >
              Update Guest List
            </h2>
            <p className="mt-1 text-xs leading-5 text-slate-500">
              Upload the updated guest list to add new guests or update existing
              RSVP details. Your existing venue and seating preferences will be
              retained.
            </p>
          </div>
          <button
            type="button"
            onClick={resetAndClose}
            disabled={previewing || committing}
            aria-label="Close modal"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-[#17243b]"
          >
            <X size={18} />
          </button>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5">
          {errorMsg && (
            <div className="mb-4">
              <AlertBanner message={errorMsg} />
            </div>
          )}

          {!preview ? (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs font-medium text-slate-500">
                  Existing guests absent from the uploaded file will remain
                  unchanged. Optional <code>rsvp_status</code> accepts{" "}
                  <code>ACCEPTED</code>, <code>PENDING</code>, or{" "}
                  <code>DECLINED</code>.
                </p>
                <a
                  href={api.templateUrl()}
                  download="guest_template.csv"
                  className={btnSecondary}
                >
                  <Download size={14} />
                  Download template
                </a>
              </div>

              <label className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[#d9cba9] bg-[#fbf9f4] px-6 py-10 text-center transition hover:bg-[#f7f2e7]">
                {previewing ? (
                  <Loader2
                    size={28}
                    className="mb-2 animate-spin text-[#a4874d]"
                  />
                ) : (
                  <Upload className="mb-2 text-[#a4874d]" size={26} />
                )}
                <span className="text-sm font-semibold text-[#17243b]">
                  {file ? file.name : "Select updated Excel (.xlsx) or CSV (.csv) file"}
                </span>
                <span className="mt-1 text-xs text-slate-400">
                  Matches existing guests by mobile number first, then normalized
                  name + group_id
                </span>
                <input
                  type="file"
                  accept=".xlsx,.csv"
                  className="hidden"
                  onChange={(e) => {
                    setFile(e.target.files?.[0] ?? null);
                    setErrorMsg("");
                  }}
                />
              </label>

              {plan.status === "APPROVED" && (
                <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-xs text-amber-900">
                  This plan is currently <strong>APPROVED</strong>. Confirming
                  RSVP changes will move the plan back to <strong>DRAFT</strong>{" "}
                  so you can review capacity, configure any newly added seats,
                  and regenerate seating before re-approving.
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-5">
              {/* Reconciliation Summary KPIs */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                <div className="rounded-xl border border-slate-200 bg-[#fbfaf7] p-3">
                  <p className="text-[10px] font-semibold uppercase text-slate-400">
                    To update
                  </p>
                  <p className="mt-1 text-xl font-bold text-[#8b713b]">
                    {preview.summary.to_update_count}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-[#fbfaf7] p-3">
                  <p className="text-[10px] font-semibold uppercase text-slate-400">
                    New guests
                  </p>
                  <p className="mt-1 text-xl font-bold text-emerald-700">
                    {preview.summary.to_add_count}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-[#fbfaf7] p-3">
                  <p className="text-[10px] font-semibold uppercase text-slate-400">
                    Unchanged
                  </p>
                  <p className="mt-1 text-xl font-bold text-slate-700">
                    {preview.summary.total_unchanged_count}
                  </p>
                  <p className="text-[10px] text-slate-400">
                    {preview.summary.retained_absent_count} retained
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-[#fbfaf7] p-3">
                  <p className="text-[10px] font-semibold uppercase text-slate-400">
                    Errors / Ambiguities
                  </p>
                  <p
                    className={`mt-1 text-xl font-bold ${
                      preview.summary.error_count +
                        preview.summary.ambiguity_count >
                      0
                        ? "text-red-600"
                        : "text-slate-700"
                    }`}
                  >
                    {preview.summary.error_count +
                      preview.summary.ambiguity_count}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-[#fbfaf7] p-3">
                  <p className="text-[10px] font-semibold uppercase text-slate-400">
                    Active guests
                  </p>
                  <p className="mt-1 text-xl font-bold text-[#17243b]">
                    {preview.summary.active_accepted_guests}
                  </p>
                  <p className="text-[10px] text-slate-400">
                    {preview.summary.pending_guests} pend ·{" "}
                    {preview.summary.declined_guests} decl
                  </p>
                </div>
              </div>

              {/* Capacity Assessment */}
              <div
                className={`rounded-xl border px-4 py-3 text-xs ${
                  preview.summary.capacity_sufficient
                    ? "border-emerald-200 bg-emerald-50/70 text-emerald-900"
                    : "border-amber-200 bg-amber-50/80 text-amber-950"
                }`}
              >
                {preview.summary.capacity_sufficient ? (
                  <span>
                    <strong>Capacity sufficient:</strong>{" "}
                    {preview.summary.active_accepted_guests} active accepted
                    guest(s) fit within the existing{" "}
                    <strong>{preview.summary.available_capacity}</strong> seats.
                    All existing {unitWord}s and seat markings will be retained.
                  </span>
                ) : (
                  <span>
                    <strong>Additional capacity required:</strong>{" "}
                    {preview.summary.active_accepted_guests} active accepted
                    guest(s) exceed the current{" "}
                    {preview.summary.available_capacity} seats by{" "}
                    <strong>{preview.summary.additional_seats_needed}</strong>{" "}
                    seat(s). Confirming will preserve all existing {unitWord}s
                    and append{" "}
                    <strong>
                      {preview.summary.additional_units_needed} new {unitWord}(s)
                    </strong>{" "}
                    ({preview.seats_per_unit} seats each).
                  </span>
                )}
              </div>

              {/* Blocking Validation Errors */}
              {preview.errors.length > 0 && (
                <div className="rounded-xl border border-red-200 bg-red-50 p-4">
                  <div className="mb-2 flex items-center gap-2 text-xs font-bold text-red-800">
                    <AlertCircle size={15} />
                    Validation errors ({preview.errors.length}) — fix these
                    before committing
                  </div>
                  <ul className="max-h-36 space-y-1 overflow-y-auto text-xs text-red-700">
                    {preview.errors.map((err, i) => (
                      <li key={i}>
                        Row {err.row} ({err.field}): {err.message}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Blocking Ambiguities */}
              {preview.ambiguities.length > 0 && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 p-4">
                  <div className="mb-2 flex items-center gap-2 text-xs font-bold text-amber-900">
                    <AlertTriangle size={15} />
                    Ambiguous guest matches ({preview.ambiguities.length}) —
                    resolve before committing
                  </div>
                  <ul className="max-h-36 space-y-1 overflow-y-auto text-xs text-amber-900">
                    {preview.ambiguities.map((amb, i) => (
                      <li key={i}>
                        Row {amb.row} ({amb.guest_name}): {amb.message}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* New Separation Rules */}
              {preview.new_separation_rules.length > 0 && (
                <div className="rounded-xl border border-[#d8c69d] bg-[#fbf8f0] p-3.5">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#8b713b]">
                    New Separation Rules ({preview.new_separation_rules.length})
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {preview.new_separation_rules.map((r, idx) => (
                      <span
                        key={idx}
                        className="rounded-lg border border-[#d8c69d] bg-white px-2.5 py-1 text-xs font-semibold text-[#17243b]"
                      >
                        {r.g1_id} ↔ {r.g2_id}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Guests to Update Table */}
              {preview.to_update.length > 0 && (
                <div className="overflow-hidden rounded-xl border border-slate-200">
                  <div className="flex items-center gap-2 border-b border-slate-100 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-600">
                    <FileSpreadsheet size={14} className="text-[#a4874d]" />
                    Existing guests to update ({preview.to_update.length})
                  </div>
                  <div className="max-h-44 overflow-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="sticky top-0 bg-white text-slate-400">
                        <tr className="border-b border-slate-100">
                          <th className="px-3 py-2">Guest</th>
                          <th className="px-3 py-2">Group</th>
                          <th className="px-3 py-2">RSVP</th>
                          <th className="px-3 py-2">Changed fields</th>
                        </tr>
                      </thead>
                      <tbody>
                        {preview.to_update.map((g) => (
                          <tr
                            key={g.guest_id}
                            className="border-b border-slate-50 last:border-0"
                          >
                            <td className="px-3 py-2 font-medium text-[#17243b]">
                              {g.name}
                            </td>
                            <td className="px-3 py-2 text-slate-500">
                              {g.group_id || "—"}
                            </td>
                            <td className="px-3 py-2">
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                  g.rsvp_status === "ACCEPTED"
                                    ? "bg-emerald-50 text-emerald-700"
                                    : g.rsvp_status === "DECLINED"
                                      ? "bg-red-50 text-red-700"
                                      : "bg-amber-50 text-amber-800"
                                }`}
                              >
                                {g.rsvp_status}
                              </span>
                            </td>
                            <td className="px-3 py-2 text-slate-500">
                              {g.changes.join(", ")}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* New Guests to Add Table */}
              {preview.to_add.length > 0 && (
                <div className="overflow-hidden rounded-xl border border-slate-200">
                  <div className="flex items-center gap-2 border-b border-slate-100 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-600">
                    <FileSpreadsheet size={14} className="text-emerald-600" />
                    New guests to add ({preview.to_add.length})
                  </div>
                  <div className="max-h-44 overflow-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="sticky top-0 bg-white text-slate-400">
                        <tr className="border-b border-slate-100">
                          <th className="px-3 py-2">Name</th>
                          <th className="px-3 py-2">Group</th>
                          <th className="px-3 py-2">RSVP</th>
                          <th className="px-3 py-2">Priority</th>
                          <th className="px-3 py-2">Mobile</th>
                        </tr>
                      </thead>
                      <tbody>
                        {preview.to_add.map((g, idx) => (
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
                            <td className="px-3 py-2">
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                  g.rsvp_status === "ACCEPTED"
                                    ? "bg-emerald-50 text-emerald-700"
                                    : g.rsvp_status === "DECLINED"
                                      ? "bg-red-50 text-red-700"
                                      : "bg-amber-50 text-amber-800"
                                }`}
                              >
                                {g.rsvp_status}
                              </span>
                            </td>
                            <td className="px-3 py-2">{g.priority}</td>
                            <td className="px-3 py-2 text-slate-500">
                              {g.mobile_number || "—"}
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

        {/* Modal Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-[#fcfbf8] px-6 py-4">
          <div>
            {preview && (
              <button
                type="button"
                disabled={committing}
                onClick={() => {
                  setPreview(null);
                  setErrorMsg("");
                }}
                className={btnSecondary}
              >
                <ArrowLeft size={14} />
                Choose another file
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={previewing || committing}
              onClick={resetAndClose}
              className={btnSecondary}
            >
              Cancel
            </button>

            {!preview ? (
              <button
                type="button"
                disabled={!file || previewing}
                onClick={() => void handlePreview()}
                className={btnPrimary}
              >
                {previewing ? (
                  <>
                    <Loader2 size={15} className="animate-spin" />
                    Validating...
                  </>
                ) : (
                  "Preview & Continue"
                )}
              </button>
            ) : (
              <button
                type="button"
                disabled={!preview.can_commit || committing}
                onClick={() => void handleCommit()}
                className={btnPrimary}
              >
                {committing ? (
                  <>
                    <Loader2 size={15} className="animate-spin" />
                    Applying changes...
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={15} />
                    Confirm &amp; Apply Changes
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
