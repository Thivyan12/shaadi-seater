import { Link } from "react-router-dom";
import {
  ArrowRight,
  CheckCircle2,
  Heart,
  LayoutDashboard,
  Sparkles,
  Users,
} from "lucide-react";
import { btnPrimary, btnSecondary } from "../components/ui";

export function LandingPage() {
  return (
    <div className="min-h-screen bg-[#f7f6f2] text-slate-800">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center gap-3 px-5 py-4">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#17243b]">
            <Heart className="text-[#d4b875]" size={21} />
          </div>
          <div>
            <Link to="/" className="font-serif text-lg font-bold text-[#17243b]">
              Shaadi Seating Solver
            </Link>
            <p className="text-[10px] uppercase tracking-[0.2em] text-slate-400">
              Intelligent wedding planning
            </p>
          </div>
          <nav className="ml-auto flex items-center gap-3">
            <Link to="/app" className={btnSecondary}>
              <LayoutDashboard size={15} />
              Dashboard
            </Link>
            <Link to="/app/create" className={btnPrimary}>
              Create plan
              <ArrowRight size={15} />
            </Link>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-5 py-10 lg:py-20">
        <section className="grid items-center gap-12 lg:grid-cols-2">
          <div>
            <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-[#d8c69d] bg-[#fbf8f0] px-4 py-2 text-xs font-semibold uppercase tracking-wider text-[#8b713b]">
              <Sparkles size={14} />
              A smarter way to plan wedding seating
            </div>

            <h1 className="max-w-xl font-serif text-4xl font-bold leading-tight text-[#17243b] sm:text-5xl lg:text-6xl">
              Every guest deserves
              <span className="text-[#b99a59]"> the perfect seat.</span>
            </h1>

            <p className="mt-6 max-w-lg text-base leading-7 text-slate-500">
              Organise wedding guests, configure your venue layout, define
              family and accessibility preferences, and generate thoughtful
              seating arrangements with OR-Tools optimisation.
            </p>

            <div className="mt-8 flex flex-wrap gap-3">
              <Link to="/app/create" className={btnPrimary}>
                Create seating plan
                <ArrowRight size={16} />
              </Link>
              <Link to="/app" className={btnSecondary}>
                Open dashboard
              </Link>
            </div>

            <div className="mt-10 flex flex-wrap gap-6 text-sm text-slate-500">
              <span className="flex items-center gap-2">
                <CheckCircle2 size={16} className="text-[#b99a59]" />
                CSV &amp; XLSX guest import
              </span>
              <span className="flex items-center gap-2">
                <CheckCircle2 size={16} className="text-[#b99a59]" />
                Visual venue configuration
              </span>
              <span className="flex items-center gap-2">
                <CheckCircle2 size={16} className="text-[#b99a59]" />
                OR-Tools constraint solver
              </span>
            </div>
          </div>

          <div className="relative overflow-hidden rounded-3xl border border-[#e7dfcd] bg-[#eee8dc] p-5 sm:p-8">
            <div className="rounded-2xl bg-white p-5 shadow-xl">
              <div className="mb-5 flex items-center justify-between">
                <div>
                  <p className="font-serif text-xl font-bold text-[#17243b]">
                    Wedding seating
                  </p>
                  <p className="mt-1 text-xs text-slate-400">
                    Mandap &amp; banquet arrangement
                  </p>
                </div>
                <Heart className="text-[#b99a59]" />
              </div>

              <div className="mb-6 rounded-lg bg-[#17243b] py-3 text-center text-xs font-semibold uppercase tracking-widest text-white">
                Stage / Mandap
              </div>

              <div className="grid grid-cols-3 gap-4">
                {Array.from({ length: 6 }).map((_, index) => (
                  <div
                    key={index}
                    className="flex aspect-square flex-col items-center justify-center rounded-full border border-[#d9c79f] bg-[#fbf8f0]"
                  >
                    <Users size={19} className="text-[#9b8047]" />
                    <span className="mt-1 text-[10px] text-slate-500">
                      Table {index + 1}
                    </span>
                    <div className="mt-2 flex gap-1">
                      {Array.from({ length: 4 }).map((__, seat) => (
                        <span
                          key={seat}
                          className="h-2 w-2 rounded-full bg-[#b99a59]"
                        />
                      ))}
                    </div>
                  </div>
                ))}
              </div>

              <div className="mt-6 flex justify-between border-t border-slate-100 pt-4 text-xs text-slate-400">
                <span>Family &amp; accessibility aware</span>
                <span className="font-semibold text-[#9b8047]">
                  Smart planning
                </span>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="mt-12 border-t border-slate-200 bg-white px-5 py-5 text-center text-xs text-slate-400">
        Shaadi Seating Solver · Thoughtful seating for memorable celebrations
      </footer>
    </div>
  );
}
