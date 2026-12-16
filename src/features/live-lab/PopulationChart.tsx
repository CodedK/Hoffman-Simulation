import type { StepMetrics } from "@/engine/types";
import { useEffect, useRef, useState } from "react";
import uPlot from "uplot";

interface PopulationChartProps {
  history: readonly StepMetrics[];
}

type ChartMode = "population" | "flow";

export function PopulationChart({ history }: PopulationChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const plotRef = useRef<uPlot | null>(null);
  const [mode, setMode] = useState<ChartMode>("population");

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const width = Math.max(240, el.clientWidth);
    const opts: uPlot.Options = {
      width,
      height: 156,
      cursor: {
        drag: { x: false, y: false },
      },
      scales: {
        x: { time: false },
      },
      axes: [
        {
          stroke: "#71717A",
          grid: { stroke: "rgba(255,255,255,0.05)", width: 1 },
          ticks: { stroke: "rgba(255,255,255,0.08)", width: 1 },
          font: '10px "Geist Mono Variable", monospace',
        },
        {
          stroke: "#71717A",
          grid: { stroke: "rgba(255,255,255,0.05)", width: 1 },
          ticks: { stroke: "rgba(255,255,255,0.08)", width: 1 },
          font: '10px "Geist Mono Variable", monospace',
          size: 36,
        },
      ],
      series: [
        { label: "Step" },
        { label: "Truth", stroke: "#56B4E9", width: 2 },
        { label: "UI", stroke: "#E69F00", width: 2 },
        { label: "Evolving UI", stroke: "#009E73", width: 2 },
      ],
    };

    const empty: uPlot.AlignedData = [[0], [0], [0], [0]];
    const u = new uPlot(opts, empty, el);
    plotRef.current = u;

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const nextW = Math.max(220, Math.floor(entry.contentRect.width));
        u.setSize({ width: nextW, height: 156 });
      }
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      u.destroy();
      plotRef.current = null;
    };
  }, []);

  useEffect(() => {
    const u = plotRef.current;
    if (!u || history.length === 0) return;

    // Downsample if > 800 points for crisp <0.5ms rendering
    const stride = history.length > 800 ? Math.ceil(history.length / 800) : 1;
    const len = Math.ceil(history.length / stride);
    const xs = new Float64Array(len);
    const sTruth = new Float64Array(len);
    const sUi = new Float64Array(len);
    const sEvo = new Float64Array(len);

    let out = 0;
    for (let i = 0; i < history.length; i += stride) {
      const m = history[i]!;
      xs[out] = m.step;
      if (mode === "population") {
        sTruth[out] = m.counts.truth;
        sUi[out] = m.counts.ui;
        sEvo[out] = m.counts.evolving_ui;
      } else {
        sTruth[out] = m.birthsByKind.truth - m.deathsByKind.truth;
        sUi[out] = m.birthsByKind.ui - m.deathsByKind.ui;
        sEvo[out] = m.birthsByKind.evolving_ui - m.deathsByKind.evolving_ui;
      }
      out++;
    }

    u.setData([
      xs.subarray(0, out),
      sTruth.subarray(0, out),
      sUi.subarray(0, out),
      sEvo.subarray(0, out),
    ]);
  }, [history, mode]);

  return (
    <section className="space-y-2 p-4" aria-label="Population trajectory chart">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-3 text-[11px]">
          <span className="font-medium text-zinc-300">Dynamics</span>
          <div className="flex items-center gap-2 font-mono text-[10px] text-zinc-400">
            <span className="flex items-center gap-1">
              <span className="inline-block h-2 w-2 rounded-full bg-[#56B4E9]" />T
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block h-2 w-2 bg-[#E69F00]" />
              UI
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block h-2 w-2 rounded-xs bg-[#009E73]" />E
            </span>
          </div>
        </div>

        <div className="inline-flex rounded-md border border-white/8 bg-[#0C0C0F] p-0.5 text-[10px]">
          <button
            type="button"
            onClick={() => setMode("population")}
            className={`rounded px-2 py-0.5 transition ${
              mode === "population"
                ? "bg-white/10 text-zinc-100"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            Counts
          </button>
          <button
            type="button"
            onClick={() => setMode("flow")}
            className={`rounded px-2 py-0.5 transition ${
              mode === "flow" ? "bg-white/10 text-zinc-100" : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            Net B-D
          </button>
        </div>
      </div>

      <div ref={containerRef} className="w-full overflow-hidden rounded-lg bg-[#0C0C0F] p-1.5" />
    </section>
  );
}
