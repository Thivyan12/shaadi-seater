import { useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  Armchair,
  Check,
  ChevronRight,
  GitCompare,
  Heart,
  LayoutDashboard,
  Menu,
  PlusCircle,
  Printer,
  SlidersHorizontal,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import type { WorkspacePlan } from "../types";
import { StatusBadge } from "./ui";

export interface BreadcrumbItem {
  label: string;
  to?: string;
}

interface AppShellProps {
  children: ReactNode;
  breadcrumbs?: BreadcrumbItem[];
  plan?: WorkspacePlan | null;
  assignedCount?: number;
  headerActions?: ReactNode;
}

export function AppShell({
  children,
  breadcrumbs = [],
  plan,
  assignedCount = 0,
  headerActions,
}: AppShellProps) {
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);

  const isActive = (path: string) => location.pathname === path;

  const planSteps = plan
    ? [
        {
          step: 3,
          label: "Guest management",
          to: `/plan/${plan.plan_id}/guests`,
          icon: Users,
          done: plan.total_guests > 0,
        },
        {
          step: 4,
          label: "Venue configuration",
          to: `/plan/${plan.plan_id}/venue`,
          icon: Armchair,
          done: plan.total_capacity > 0,
        },
        {
          step: 5,
          label: "Seating preferences",
          to: `/plan/${plan.plan_id}/preferences`,
          icon: SlidersHorizontal,
          done: false,
        },
        {
          step: 6,
          label: "Generate & overview",
          to: `/plan/${plan.plan_id}`,
          icon: Sparkles,
          done: plan.status === "GENERATED" || plan.status === "APPROVED",
        },
        {
          step: 7,
          label: "Review & adjustments",
          to: `/plan/${plan.plan_id}/review`,
          icon: GitCompare,
          done: assignedCount > 0 && plan.status === "APPROVED",
        },
        {
          step: 8,
          label: "Validate, approve & export",
          to: `/plan/${plan.plan_id}/export`,
          icon: Printer,
          done: plan.status === "APPROVED",
        },
      ]
    : [];

  const sidebarContent = (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-3 border-b border-slate-200/80 px-5 py-4">
        <Link
          to="/"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#17243b]"
        >
          <Heart className="text-[#d4b875]" size={20} />
        </Link>
        <div className="min-w-0">
          <Link
            to="/"
            className="block truncate font-serif text-base font-bold text-[#17243b]"
          >
            Shaadi Seating
          </Link>
          <p className="text-[10px] uppercase tracking-[0.18em] text-[#9b8047]">
            Wedding Platform
          </p>
        </div>
      </div>

      <nav className="flex-1 space-y-6 overflow-y-auto px-3 py-5">
        <div>
          <p className="mb-2 px-3 text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">
            Workspace
          </p>
          <div className="space-y-1">
            <Link
              to="/app"
              onClick={() => setMobileOpen(false)}
              className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                isActive("/app")
                  ? "bg-[#17243b] text-white shadow-sm"
                  : "text-slate-600 hover:bg-[#f4efe4] hover:text-[#17243b]"
              }`}
            >
              <LayoutDashboard size={17} />
              Dashboard
            </Link>
            <Link
              to="/app/create"
              onClick={() => setMobileOpen(false)}
              className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                isActive("/app/create")
                  ? "bg-[#17243b] text-white shadow-sm"
                  : "text-slate-600 hover:bg-[#f4efe4] hover:text-[#17243b]"
              }`}
            >
              <PlusCircle size={17} />
              Create wedding
            </Link>
          </div>
        </div>

        {plan && (
          <div>
            <p className="mb-2 px-3 text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">
              Active Wedding Plan
            </p>
            <div className="mb-3 rounded-xl border border-[#e3d7bc] bg-[#fbf8f0] p-3">
              <div className="flex items-start justify-between gap-2">
                <p className="truncate font-serif text-sm font-bold text-[#17243b]">
                  {plan.plan_name}
                </p>
                <StatusBadge status={plan.status} />
              </div>
              <p className="mt-1 text-[11px] text-slate-500">
                {plan.plan_no} · {plan.arrangement_type}
              </p>
              <div className="mt-2.5 flex items-center justify-between border-t border-[#eadfc5] pt-2 text-[11px] text-slate-600">
                <span>{plan.total_guests} guests</span>
                <span>{assignedCount}/{plan.total_capacity} seated</span>
              </div>
            </div>

            <div className="space-y-1">
              {planSteps.map((item) => {
                const Icon = item.icon;
                const active = isActive(item.to);
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    onClick={() => setMobileOpen(false)}
                    className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                      active
                        ? "bg-[#17243b] text-white shadow-sm"
                        : "text-slate-600 hover:bg-[#f4efe4] hover:text-[#17243b]"
                    }`}
                  >
                    <Icon size={16} />
                    <span className="flex-1 truncate">{item.label}</span>
                    {item.done && !active && (
                      <Check size={14} className="text-emerald-600" />
                    )}
                  </Link>
                );
              })}
            </div>
          </div>
        )}
      </nav>

      <div className="border-t border-slate-200/80 px-5 py-3 text-[11px] text-slate-400">
        Shaadi Seating Solver
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#f7f6f2] text-slate-800 lg:flex">
      {/* Desktop sidebar */}
      <aside className="no-print hidden w-68 shrink-0 border-r border-slate-200 bg-white lg:block lg:w-64">
        <div className="sticky top-0 h-screen">{sidebarContent}</div>
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-[#17243b]/40"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-50 w-72 max-w-[85vw] bg-white shadow-2xl">
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Close navigation"
              className="absolute right-3 top-4 rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
            >
              <X size={18} />
            </button>
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main content area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                aria-label="Open navigation"
                className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 lg:hidden"
              >
                <Menu size={18} />
              </button>

              <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-sm">
                <Link
                  to="/app"
                  className="font-medium text-slate-400 hover:text-[#17243b]"
                >
                  Workspace
                </Link>
                {breadcrumbs.map((crumb, idx) => (
                  <span key={idx} className="flex min-w-0 items-center gap-1.5">
                    <ChevronRight size={14} className="shrink-0 text-slate-300" />
                    {crumb.to ? (
                      <Link
                        to={crumb.to}
                        className="truncate font-medium text-slate-500 hover:text-[#17243b]"
                      >
                        {crumb.label}
                      </Link>
                    ) : (
                      <span className="truncate font-semibold text-[#17243b]">
                        {crumb.label}
                      </span>
                    )}
                  </span>
                ))}
              </nav>
            </div>

            {headerActions && (
              <div className="flex shrink-0 items-center gap-2">
                {headerActions}
              </div>
            )}
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:py-8">
          {children}
        </main>
      </div>
    </div>
  );
}
