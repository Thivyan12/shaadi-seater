import { useMemo } from "react";
import { Link, useParams } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  FileSpreadsheet,
  Info,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import { useWorkspace } from "../hooks/useWorkspace";
import { AppShell } from "../components/AppShell";
import {
  AlertBanner,
  EmptyState,
  LoadingState,
  btnPrimary,
  btnSecondary,
  cardClass,
} from "../components/ui";

export function PreferencesPage() {
  const { id = "" } = useParams();
  const { data, loading, error, reload } = useWorkspace(id);

  const groupStats = useMemo(() => {
    if (!data) return [];
    const counts = new Map<string, number>();
    for (const g of data.guests) {
      if (g.group_id) {
        counts.set(g.group_id, (counts.get(g.group_id) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [data]);

  if (loading && !data) {
    return (
      <AppShell breadcrumbs={[{ label: "Seating preferences" }]}>
        <LoadingState message="Loading seating preferences..." />
      </AppShell>
    );
  }

  if (error && !data) {
    return (
      <AppShell breadcrumbs={[{ label: "Seating preferences" }]}>
        <AlertBanner message={error} onRetry={() => void reload()} />
      </AppShell>
    );
  }

  if (!data) return null;

  const { plan, guests, units, assignments, separation_rules } = data;
  const isLocked = plan.status === "APPROVED" || plan.status === "ARCHIVED";

  const allSeats = units.flatMap((u) => u.seats);
  const accessibleGuests = guests.filter((g) => g.accessibility_required).length;
  const accessibleSeats = allSeats.filter((s) => s.is_accessible).length;
  const warmGuests = guests.filter((g) => g.warm_seat_requirement).length;
  const warmSeats = allSeats.filter((s) => s.seat_type === "WARM").length;
  const highPriorityGuests = guests.filter((g) => g.priority === "HIGH").length;

  return (
    <AppShell
      plan={plan}
      assignedCount={assignments.length}
      breadcrumbs={[
        { label: plan.plan_name, to: `/plan/${id}` },
        { label: "Seating preferences" },
      ]}
    >
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#a4874d]">
            Step 5 of 10 · Constraints &amp; Rules
          </p>
          <h1 className="mt-1 font-serif text-3xl font-bold text-[#17243b]">
            Seating preferences &amp; restrictions
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Review separation rules imported from the guest workbook and the constraints enforced by the optimizer.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Link to={`/plan/${id}/venue`} className={btnSecondary}>
            <ArrowLeft size={15} />
            Venue configuration
          </Link>
          <Link to={`/plan/${id}`} className={btnPrimary}>
            Next: Generate seating
            <ArrowRight size={15} />
          </Link>
        </div>
      </div>

      {isLocked && (
        <div className="mb-5">
          <AlertBanner
            kind="warning"
            message="This wedding plan is approved and locked. Rules and assignments are read-only."
          />
        </div>
      )}

      {/* Supported Optimizer Constraints */}
      <section className="mb-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <div className={cardClass}>
          <div className="flex items-center gap-2 text-emerald-700">
            <CheckCircle2 size={17} />
            <span className="text-xs font-bold uppercase tracking-wider">
              Supported · Soft Objective
            </span>
          </div>
          <h3 className="mt-2 font-serif text-lg font-bold text-[#17243b]">
            Family / Group Cohesion
          </h3>
          <p className="mt-1 text-xs leading-5 text-slate-500">
            Guests sharing the same <code>group_id</code> are kept together at
            the same {plan.arrangement_type === "ROW" ? "row" : "table"} when
            capacity permits.
          </p>
          <p className="mt-3 text-xs font-semibold text-[#17243b]">
            {groupStats.length} distinct group(s) in this plan
          </p>
        </div>

        <div className={cardClass}>
          <div className="flex items-center gap-2 text-emerald-700">
            <CheckCircle2 size={17} />
            <span className="text-xs font-bold uppercase tracking-wider">
              Supported · Hard Constraint
            </span>
          </div>
          <h3 className="mt-2 font-serif text-lg font-bold text-[#17243b]">
            Accessibility Requirement
          </h3>
          <p className="mt-1 text-xs leading-5 text-slate-500">
            Guests marked with accessibility needs are strictly placed in seats
            designated as accessible.
          </p>
          <p
            className={`mt-3 text-xs font-semibold ${
              accessibleGuests > accessibleSeats
                ? "text-red-600"
                : "text-emerald-700"
            }`}
          >
            {accessibleGuests} guest(s) need accessible · {accessibleSeats}{" "}
            seat(s) configured
          </p>
        </div>

        <div className={cardClass}>
          <div className="flex items-center gap-2 text-emerald-700">
            <CheckCircle2 size={17} />
            <span className="text-xs font-bold uppercase tracking-wider">
              Supported · Hard Constraint
            </span>
          </div>
          <h3 className="mt-2 font-serif text-lg font-bold text-[#17243b]">
            Warm-Seat Requirement
          </h3>
          <p className="mt-1 text-xs leading-5 text-slate-500">
            Guests with <code>warm_seat_requirement = true</code> are strictly
            allocated to <code>WARM</code> seats (never <code>COLD</code> or{" "}
            <code>UNKNOWN</code>).
          </p>
          <p
            className={`mt-3 text-xs font-semibold ${
              warmGuests > warmSeats ? "text-red-600" : "text-emerald-700"
            }`}
          >
            {warmGuests} guest(s) require WARM · {warmSeats} WARM seat(s)
            configured
          </p>
        </div>

        <div className={cardClass}>
          <div className="flex items-center gap-2 text-emerald-700">
            <Sparkles size={17} />
            <span className="text-xs font-bold uppercase tracking-wider">
              Supported · Soft Objective
            </span>
          </div>
          <h3 className="mt-2 font-serif text-lg font-bold text-[#17243b]">
            Priority &amp; Age Preference
          </h3>
          <p className="mt-1 text-xs leading-5 text-slate-500">
            <code>HIGH</code> priority guests receive preferred front seating,
            and older eligible guests are prioritized for preferred warm seats
            without violating hard rules.
          </p>
          <p className="mt-3 text-xs font-semibold text-[#17243b]">
            {highPriorityGuests} HIGH-priority guest(s) in this plan
          </p>
        </div>
      </section>

      {/* Imported Separation Rules */}
      <section className={cardClass}>
        <div className="mb-4 flex items-center justify-between gap-2">
          <div>
            <h2 className="font-serif text-xl font-bold text-[#17243b]">
              Imported Separation Rules
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Extracted automatically from the <code>separation_group</code>{" "}
              column in the uploaded Excel/CSV guest list. Enforced as hard
              cross-group constraints while keeping each family together.
            </p>
          </div>
          <ShieldAlert size={20} className="shrink-0 text-[#a4874d]" />
        </div>

        {separation_rules.length === 0 ? (
          <EmptyState
            icon={<FileSpreadsheet size={22} />}
            title="No separation rules imported"
            description="The uploaded Excel/CSV file did not specify any group separation rules. To define separation rules, populate the separation_group column in your guest workbook and import it."
          />
        ) : (
          <div className="overflow-hidden rounded-xl border border-slate-200">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-[#fbfaf7] text-xs font-semibold uppercase tracking-wider text-slate-500">
                  <th className="px-4 py-3">Group 1</th>
                  <th className="px-4 py-3">Group 2</th>
                  <th className="px-4 py-3">Scope</th>
                  <th className="px-4 py-3 text-right">Strength</th>
                </tr>
              </thead>
              <tbody>
                {separation_rules.map((rule) => (
                  <tr
                    key={rule.rule_id}
                    className="border-b border-slate-100 last:border-0 hover:bg-[#fcfbf8]"
                  >
                    <td className="px-4 py-3">
                      <span className="inline-flex rounded-lg bg-[#fbf8f0] px-2.5 py-1 font-semibold text-[#17243b]">
                        {rule.g1_id}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex rounded-lg bg-[#fbf8f0] px-2.5 py-1 font-semibold text-[#17243b]">
                        {rule.g2_id}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {rule.separation_scope === "ROW" ? "Rows" : "Tables"}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <span className="inline-flex rounded-full bg-red-50 px-2.5 py-0.5 text-[11px] font-bold text-red-700">
                        {rule.rule_strength}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="mt-4 flex items-start gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3 text-xs text-slate-600">
          <Info size={15} className="mt-0.5 shrink-0 text-slate-400" />
          <span>
            Separation rules are sourced strictly from your guest Excel/CSV
            workbook (reciprocal pairs like <code>101 → 102</code> and{" "}
            <code>102 → 101</code> are automatically deduplicated). Members
            within the same group can still sit together.
          </span>
        </div>
      </section>
    </AppShell>
  );
}
