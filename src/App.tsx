import { LiveLabView } from "@/features/live-lab/LiveLabView";
import { type WorkspaceTab, useLabStore } from "@/store/labStore";
import {
  ChartLineUp,
  Cpu,
  Flask,
  GridFour,
  SlidersHorizontal,
  SquaresFour,
} from "@phosphor-icons/react";
import { MotionConfig } from "motion/react";
import { Suspense, lazy, useEffect } from "react";

const ParametersDrawer = lazy(() =>
  import("@/features/live-lab/ParametersDrawer").then((m) => ({ default: m.ParametersDrawer })),
);
const StatisticalLabView = lazy(() =>
  import("@/features/stats-lab/StatisticalLabView").then((m) => ({
    default: m.StatisticalLabView,
  })),
);
const SweepsLabView = lazy(() =>
  import("@/features/sweeps/SweepsLabView").then((m) => ({ default: m.SweepsLabView })),
);
const FourControlsView = lazy(() =>
  import("@/features/controls/FourControlsView").then((m) => ({ default: m.FourControlsView })),
);

const NAV_TABS: { id: WorkspaceTab; label: string; icon: typeof Flask }[] = [
  { id: "live", label: "Live Lab", icon: GridFour },
  { id: "stats", label: "Statistical", icon: Flask },
  { id: "sweeps", label: "Sweeps & Pareto", icon: ChartLineUp },
  { id: "controls", label: "4 Controls", icon: SquaresFour },
];

export function App() {
  const activeTab = useLabStore((s) => s.activeTab);
  const config = useLabStore((s) => s.config);
  const paramsOpen = useLabStore((s) => s.paramsOpen);
  const computeCaps = useLabStore((s) => s.computeCaps);
  const workerError = useLabStore((s) => s.workerError);

  const setActiveTab = useLabStore((s) => s.setActiveTab);
  const setParamsOpen = useLabStore((s) => s.setParamsOpen);
  const applyConfig = useLabStore((s) => s.applyConfig);
  const initWorker = useLabStore((s) => s.initWorker);
  const destroyWorker = useLabStore((s) => s.destroyWorker);
  const probeCapabilities = useLabStore((s) => s.probeCapabilities);

  useEffect(() => {
    initWorker();
    probeCapabilities();
    return () => destroyWorker();
  }, [initWorker, destroyWorker, probeCapabilities]);

  return (
    <MotionConfig reducedMotion="user">
      <div className="flex min-h-[100dvh] flex-col bg-[#09090B] text-zinc-100">
        {/* Single-line Top Instrument Bar (<= 56px height) */}
        <header className="sticky top-0 z-30 flex h-[52px] shrink-0 items-center justify-between gap-3 border-b border-white/8 bg-[#111114]/95 px-4 backdrop-blur-md">
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2">
              <div
                aria-hidden="true"
                className="flex h-6 w-6 items-center justify-center rounded-md border border-[#2DD4BF]/40 bg-[#2DD4BF]/12 font-mono text-[11px] font-bold text-[#2DD4BF]"
              >
                F
              </div>
              <span className="text-sm font-semibold tracking-tight text-zinc-100">
                Hoffman FBT Lab
              </span>
            </div>

            <nav aria-label="Workspace navigation" className="hidden items-center gap-1 md:flex">
              {NAV_TABS.map((tab) => {
                const Icon = tab.icon;
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    data-testid={`nav-${tab.id}`}
                    aria-current={active ? "page" : undefined}
                    onClick={() => setActiveTab(tab.id)}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium whitespace-nowrap transition ${
                      active
                        ? "bg-white/10 text-zinc-100"
                        : "text-zinc-400 hover:bg-white/5 hover:text-zinc-200"
                    }`}
                  >
                    <Icon size={14} className={active ? "text-[#2DD4BF]" : "text-zinc-400"} />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-2">
            {computeCaps && (
              <div
                title={
                  computeCaps.webgpuAdapterLabel ?? `${computeCaps.workerThreads} Worker threads`
                }
                className="hidden items-center gap-1.5 rounded-md border border-white/8 bg-[#0C0C0F] px-2.5 py-1 font-mono text-[11px] text-zinc-400 lg:flex"
              >
                <Cpu size={13} className="text-[#2DD4BF]" />
                <span>
                  {computeCaps.webgpuAvailable
                    ? "WebGPU Ready"
                    : `Workers (${computeCaps.workerThreads}T)`}
                </span>
              </div>
            )}

            <button
              type="button"
              data-testid="open-params-btn"
              onClick={() => setParamsOpen(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/12 bg-[#18181D] px-3 text-xs font-medium text-zinc-200 whitespace-nowrap transition hover:border-[#2DD4BF]/45 hover:text-white"
            >
              <SlidersHorizontal size={14} />
              <span>Parameters</span>
            </button>
          </div>
        </header>

        {/* Mobile bottom-safe navigation bar (< 768px) */}
        <nav
          aria-label="Mobile workspace navigation"
          className="flex items-center justify-around border-b border-white/8 bg-[#111114] px-2 py-1.5 md:hidden"
        >
          {NAV_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex min-h-[38px] flex-1 flex-col items-center justify-center gap-0.5 rounded-lg px-1.5 text-[10px] font-medium ${
                  active ? "bg-white/8 text-[#2DD4BF]" : "text-zinc-400"
                }`}
              >
                <Icon size={15} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>

        {workerError && (
          <div className="border-b border-rose-500/40 bg-rose-500/15 px-4 py-2 text-xs text-rose-200">
            Simulation worker error: {workerError}
          </div>
        )}

        <main className="flex flex-1 flex-col">
          {activeTab === "live" && <LiveLabView />}
          <Suspense
            fallback={
              <div className="flex flex-1 items-center justify-center p-12 font-mono text-xs text-zinc-400">
                Loading laboratory module...
              </div>
            }
          >
            {activeTab === "stats" && <StatisticalLabView />}
            {activeTab === "sweeps" && <SweepsLabView />}
            {activeTab === "controls" && <FourControlsView />}
          </Suspense>
        </main>

        {paramsOpen && (
          <Suspense fallback={null}>
            <ParametersDrawer
              open={paramsOpen}
              config={config}
              onOpenChange={setParamsOpen}
              onApply={(cfg) => applyConfig(cfg)}
            />
          </Suspense>
        )}
      </div>
    </MotionConfig>
  );
}
