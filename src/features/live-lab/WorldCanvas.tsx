import { isGoodInBands, truthBinIndex } from "@/engine/payoff";
import { agentsAt } from "@/engine/snapshot";
import type { AgentSnapshot, Band, SimulationSnapshot } from "@/engine/types";
import type { WorldViewMode } from "@/store/labStore";
import { useEffect, useMemo, useRef, useState } from "react";

interface WorldCanvasProps {
  snapshot: SimulationSnapshot | null;
  viewMode: WorldViewMode;
  splitRatio: number;
  zoom: number;
  selectedCell: readonly [number, number] | null;
  selectedAgent: AgentSnapshot | null;
  hoveredCell: readonly [number, number] | null;
  onSelectCell: (cell: readonly [number, number]) => void;
  onHoverCell: (cell: readonly [number, number] | null) => void;
  onSplitRatioChange: (ratio: number) => void;
  canvasRef?: React.RefObject<HTMLCanvasElement | null>;
}

/** Pack RGBA bytes into little-endian Uint32 for direct ImageData blit. */
function packRgba(r: number, g: number, b: number, a = 255): number {
  return ((a << 24) | (b << 16) | (g << 8) | r) >>> 0;
}

/** Perceptually legible dark scientific ramp (obsidian -> slate-blue -> teal -> warm amber). */
function buildTruthLut(): Uint32Array {
  const lut = new Uint32Array(256);
  const stops: [number, number, number, number][] = [
    [0, 12, 14, 22],
    [64, 26, 46, 74],
    [128, 34, 86, 102],
    [192, 92, 138, 114],
    [255, 206, 174, 106],
  ];
  for (let w = 0; w < 256; w++) {
    let s0 = stops[0]!;
    let s1 = stops[stops.length - 1]!;
    for (let i = 0; i < stops.length - 1; i++) {
      if (w >= stops[i]![0] && w <= stops[i + 1]![0]) {
        s0 = stops[i]!;
        s1 = stops[i + 1]!;
        break;
      }
    }
    const t = s1[0] === s0[0] ? 0 : (w - s0[0]) / (s1[0] - s0[0]);
    const r = Math.round(s0[1] + (s1[1] - s0[1]) * t);
    const g = Math.round(s0[2] + (s1[2] - s0[2]) * t);
    const b = Math.round(s0[3] + (s1[3] - s0[3]) * t);
    lut[w] = packRgba(r, g, b);
  }
  return lut;
}

function buildFitnessLut(goodBands: readonly Band[], muted: boolean): Uint32Array {
  const lut = new Uint32Array(256);
  for (let w = 0; w < 256; w++) {
    const good = isGoodInBands(w, goodBands);
    if (muted) {
      // Subtle terrain contrast so Okabe-Ito agent markers pop at 4.5:1+ contrast
      lut[w] = good ? packRgba(18, 54, 46) : packRgba(17, 19, 25);
    } else {
      lut[w] = good ? packRgba(24, 96, 78) : packRgba(20, 22, 30);
    }
  }
  return lut;
}

function buildPerceptionLut(
  truthBins: number,
  goodBands: readonly Band[],
  selectedAgent: AgentSnapshot | null,
): Uint32Array {
  const lut = new Uint32Array(256);

  // If inspecting a UI or EvolvingUIAgent, show the world through THAT agent's exact lens!
  if (selectedAgent && selectedAgent.kind === "ui") {
    for (let w = 0; w < 256; w++) {
      lut[w] = isGoodInBands(w, goodBands) ? packRgba(34, 114, 92) : packRgba(24, 24, 31);
    }
    return lut;
  }
  if (selectedAgent && selectedAgent.kind === "evolving_ui" && selectedAgent.bands) {
    for (let w = 0; w < 256; w++) {
      const predFood = isGoodInBands(w, selectedAgent.bands);
      const realFood = isGoodInBands(w, goodBands);
      if (predFood && realFood) {
        lut[w] = packRgba(26, 128, 96); // true positive
      } else if (predFood && !realFood) {
        lut[w] = packRgba(148, 72, 38); // false positive (danger seen as food)
      } else if (!predFood && realFood) {
        lut[w] = packRgba(44, 62, 84); // missed food
      } else {
        lut[w] = packRgba(18, 19, 25); // true negative
      }
    }
    return lut;
  }

  // Default perception lens: TruthAgent's discretized order-preserving magnitude bins
  const bins = Math.max(2, truthBins);
  for (let w = 0; w < 256; w++) {
    const idx = truthBinIndex(w, bins);
    const t = bins > 1 ? idx / (bins - 1) : 0;
    const r = Math.round(18 + t * 140);
    const g = Math.round(32 + t * 110);
    const b = Math.round(52 + (1 - Math.abs(t - 0.5) * 1.4) * 95);
    lut[w] = packRgba(r, g, b);
  }
  return lut;
}

const TRUTH_LUT = buildTruthLut();

const KIND_COLOR: Record<string, string> = {
  truth: "#56B4E9",
  ui: "#E69F00",
  evolving_ui: "#009E73",
};

export function WorldCanvas({
  snapshot,
  viewMode,
  splitRatio,
  zoom,
  selectedCell,
  selectedAgent,
  hoveredCell,
  onSelectCell,
  onHoverCell,
  onSplitRatioChange,
  canvasRef: externalRef,
}: WorldCanvasProps) {
  const internalRef = useRef<HTMLCanvasElement | null>(null);
  const canvasRef = externalRef ?? internalRef;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const offscreenRef = useRef<HTMLCanvasElement | null>(null);
  const splitOffscreenRef = useRef<HTMLCanvasElement | null>(null);
  const [draggingSplit, setDraggingSplit] = useState(false);
  const [baseSize, setBaseSize] = useState(520);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(240, entry.contentRect.width - 16);
        const h = Math.max(240, Math.min(entry.contentRect.height - 16, 680));
        setBaseSize(Math.max(240, Math.floor(Math.min(w, h))));
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const boxSize = Math.max(220, Math.min(1400, Math.round(baseSize * zoom)));

  const goodBands = snapshot?.environment.goodBands;
  const truthBins = snapshot?.rules.truthBins ?? 8;

  const fitnessLut = useMemo(
    () => buildFitnessLut(goodBands ?? [], viewMode === "agents"),
    [goodBands, viewMode],
  );

  const perceptionLut = useMemo(
    () => buildPerceptionLut(truthBins, goodBands ?? [], selectedAgent),
    [truthBins, goodBands, selectedAgent],
  );

  // Render at 60 FPS using direct ImageData blit + crisp HiDPI vector markers
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !snapshot) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const size = boxSize;
    if (canvas.width !== Math.round(size * dpr) || canvas.height !== Math.round(size * dpr)) {
      canvas.width = Math.round(size * dpr);
      canvas.height = Math.round(size * dpr);
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.imageSmoothingEnabled = false;

    const G = snapshot.environment.gridSize;
    const states = snapshot.environment.trueStates;

    const blitLut = (
      targetOffscreen: React.MutableRefObject<HTMLCanvasElement | null>,
      lut: Uint32Array,
    ): HTMLCanvasElement => {
      if (!targetOffscreen.current) {
        targetOffscreen.current = document.createElement("canvas");
      }
      const oc = targetOffscreen.current;
      if (oc.width !== G || oc.height !== G) {
        oc.width = G;
        oc.height = G;
      }
      const octx = oc.getContext("2d")!;
      const img = octx.createImageData(G, G);
      const px = new Uint32Array(img.data.buffer);
      // Transpose [x * G + y] -> pixel (col=x, row=y) so x is horizontal, y is vertical
      for (let x = 0; x < G; x++) {
        const xOff = x * G;
        for (let y = 0; y < G; y++) {
          px[y * G + x] = lut[states[xOff + y]!]!;
        }
      }
      octx.putImageData(img, 0, 0);
      return oc;
    };

    if (viewMode === "split") {
      const leftImg = blitLut(offscreenRef, TRUTH_LUT);
      const rightImg = blitLut(splitOffscreenRef, perceptionLut);
      const dividerX = Math.round(size * splitRatio);

      ctx.drawImage(leftImg, 0, 0, size, size);
      ctx.save();
      ctx.beginPath();
      ctx.rect(dividerX, 0, size - dividerX, size);
      ctx.clip();
      ctx.drawImage(rightImg, 0, 0, size, size);
      ctx.restore();
    } else {
      const activeLut =
        viewMode === "truth" ? TRUTH_LUT : viewMode === "perception" ? perceptionLut : fitnessLut;
      const img = blitLut(offscreenRef, activeLut);
      ctx.drawImage(img, 0, 0, size, size);
    }

    const cellPx = size / G;

    // Subtle crisp hairlines when cells are wide enough
    if (cellPx >= 10) {
      ctx.strokeStyle = "rgba(255, 255, 255, 0.055)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 1; i < G; i++) {
        const p = Math.round(i * cellPx) + 0.5;
        ctx.moveTo(p, 0);
        ctx.lineTo(p, size);
        ctx.moveTo(0, p);
        ctx.lineTo(size, p);
      }
      ctx.stroke();
    }

    // Draw agents on Agents, Fitness, Perception, and Split views (light overlay on Truth)
    const showAgents = viewMode !== "truth";
    if (showAgents) {
      // Group by cell to draw distinct top marker + count badge for co-located cells
      const byCell = new Map<number, AgentSnapshot[]>();
      for (const a of snapshot.agents) {
        const key = a.x * G + a.y;
        const arr = byCell.get(key);
        if (arr) arr.push(a);
        else byCell.set(key, [a]);
      }

      const radius = Math.max(3, Math.min(cellPx * 0.34, 11));
      const alpha = viewMode === "agents" ? 1 : 0.88;
      ctx.globalAlpha = alpha;

      for (const [, list] of byCell) {
        const primary = list[0]!;
        const cx = (primary.x + 0.5) * cellPx;
        const cy = (primary.y + 0.5) * cellPx;
        const color = KIND_COLOR[primary.kind] ?? "#F4F4F5";

        ctx.fillStyle = color;
        ctx.strokeStyle = "#09090B";
        ctx.lineWidth = Math.max(1.2, radius * 0.24);

        if (primary.kind === "truth") {
          // Circle = Truth
          ctx.beginPath();
          ctx.arc(cx, cy, radius, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        } else if (primary.kind === "ui") {
          // Square = Static UI
          const s = radius * 1.75;
          ctx.beginPath();
          ctx.rect(cx - s / 2, cy - s / 2, s, s);
          ctx.fill();
          ctx.stroke();
        } else {
          // Triangle = Evolving UI
          const r = radius * 1.18;
          ctx.beginPath();
          ctx.moveTo(cx, cy - r);
          ctx.lineTo(cx + r * 0.94, cy + r * 0.78);
          ctx.lineTo(cx - r * 0.94, cy + r * 0.78);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        }

        // Co-located occupancy count badge
        if (list.length > 1 && cellPx >= 14) {
          ctx.fillStyle = "#09090B";
          ctx.beginPath();
          ctx.arc(
            cx + radius * 0.85,
            cy - radius * 0.85,
            Math.max(5.5, radius * 0.58),
            0,
            Math.PI * 2,
          );
          ctx.fill();
          ctx.fillStyle = "#F4F4F5";
          ctx.font = `600 ${Math.max(8, Math.round(cellPx * 0.28))}px "Geist Mono Variable", monospace`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(String(list.length), cx + radius * 0.85, cy - radius * 0.8);
        }
      }
      ctx.globalAlpha = 1;
    }

    // Hover highlight
    if (hoveredCell) {
      const [hx, hy] = hoveredCell;
      ctx.strokeStyle = "rgba(255, 255, 255, 0.45)";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(hx * cellPx + 0.75, hy * cellPx + 0.75, cellPx - 1.5, cellPx - 1.5);
    }

    // Selected cell precision reticle
    if (selectedCell) {
      const [sx, sy] = selectedCell;
      const x0 = sx * cellPx;
      const y0 = sy * cellPx;
      ctx.strokeStyle = "#2DD4BF";
      ctx.lineWidth = 2;
      ctx.strokeRect(x0 + 1, y0 + 1, cellPx - 2, cellPx - 2);
    }

    // Split-Lens vertical divider
    if (viewMode === "split") {
      const dividerX = Math.round(size * splitRatio) + 0.5;
      ctx.strokeStyle = "#2DD4BF";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(dividerX, 0);
      ctx.lineTo(dividerX, size);
      ctx.stroke();
    }

    ctx.restore();
  }, [
    snapshot,
    viewMode,
    splitRatio,
    boxSize,
    fitnessLut,
    perceptionLut,
    selectedCell,
    hoveredCell,
    canvasRef,
  ]);

  const coordFromPointer = (clientX: number, clientY: number): readonly [number, number] | null => {
    const canvas = canvasRef.current;
    if (!canvas || !snapshot) return null;
    const rect = canvas.getBoundingClientRect();
    const rx = (clientX - rect.left) / rect.width;
    const ry = (clientY - rect.top) / rect.height;
    if (rx < 0 || rx >= 1 || ry < 0 || ry >= 1) return null;
    const G = snapshot.environment.gridSize;
    return [Math.floor(rx * G), Math.floor(ry * G)] as const;
  };

  const handlePointerMove = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    if (draggingSplit && viewMode === "split") {
      const rect = ev.currentTarget.getBoundingClientRect();
      onSplitRatioChange((ev.clientX - rect.left) / rect.width);
      return;
    }
    onHoverCell(coordFromPointer(ev.clientX, ev.clientY));
  };

  const handlePointerDown = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    if (viewMode === "split") {
      const rect = ev.currentTarget.getBoundingClientRect();
      const relX = (ev.clientX - rect.left) / rect.width;
      if (Math.abs(relX - splitRatio) < 0.04) {
        setDraggingSplit(true);
        ev.currentTarget.setPointerCapture(ev.pointerId);
        return;
      }
    }
    const cell = coordFromPointer(ev.clientX, ev.clientY);
    if (cell) onSelectCell(cell);
  };

  const handlePointerUp = () => {
    if (draggingSplit) setDraggingSplit(false);
  };

  const hoverInfo = useMemo(() => {
    if (!snapshot || !hoveredCell) return null;
    const [x, y] = hoveredCell;
    const w = snapshot.environment.trueStates[x * snapshot.environment.gridSize + y]!;
    const good = isGoodInBands(w, snapshot.environment.goodBands);
    const bin = truthBinIndex(w, snapshot.rules.truthBins);
    const occ = agentsAt(snapshot, x, y).length;
    return { x, y, w, good, bin, occ };
  }, [snapshot, hoveredCell]);

  const lensLabel =
    selectedAgent?.kind === "evolving_ui"
      ? `Evolving UI Lens (${selectedAgent.agentId})`
      : selectedAgent?.kind === "ui"
        ? "Interface Food/Danger Lens"
        : `Truth Bins (t0..t${truthBins - 1})`;

  return (
    <div
      ref={containerRef}
      className="relative flex flex-1 items-center justify-center overflow-auto p-3 sm:p-5"
    >
      <div className="bezel-outer relative rounded-2xl p-1.5">
        <div className="bezel-inner relative overflow-hidden rounded-xl">
          <canvas
            ref={canvasRef}
            data-testid="world-canvas"
            style={{ width: `${boxSize}px`, height: `${boxSize}px` }}
            className="block cursor-crosshair touch-none"
            onPointerMove={handlePointerMove}
            onPointerDown={handlePointerDown}
            onPointerUp={handlePointerUp}
            onPointerLeave={() => {
              setDraggingSplit(false);
              onHoverCell(null);
            }}
          />

          {viewMode === "split" && (
            <>
              <div className="pointer-events-none absolute top-2.5 left-2.5 rounded-md border border-white/10 bg-[#09090B]/85 px-2 py-0.5 font-mono text-[11px] text-zinc-300 backdrop-blur-sm">
                True World (0..255)
              </div>
              <div className="pointer-events-none absolute top-2.5 right-2.5 rounded-md border border-[#2DD4BF]/30 bg-[#09090B]/85 px-2 py-0.5 font-mono text-[11px] text-[#2DD4BF] backdrop-blur-sm">
                {lensLabel}
              </div>
              <input
                aria-label="Split lens divider position"
                type="range"
                min={10}
                max={90}
                value={Math.round(splitRatio * 100)}
                onChange={(e) => onSplitRatioChange(Number(e.target.value) / 100)}
                className="absolute bottom-2.5 left-1/2 z-10 w-44 -translate-x-1/2 accent-[#2DD4BF]"
              />
            </>
          )}

          {hoverInfo && (
            <div className="pointer-events-none absolute bottom-2.5 left-2.5 flex items-center gap-2.5 rounded-md border border-white/10 bg-[#09090B]/90 px-2.5 py-1 font-mono text-[11px] text-zinc-200 tabular-nums backdrop-blur-sm">
              <span className="text-zinc-400">
                ({hoverInfo.x},{hoverInfo.y})
              </span>
              <span>w={hoverInfo.w}</span>
              <span className={hoverInfo.good ? "text-[#2DD4BF]" : "text-rose-400"}>
                {hoverInfo.good ? "food" : "danger"}
              </span>
              <span className="text-sky-300">t{hoverInfo.bin}</span>
              {hoverInfo.occ > 0 && <span className="text-amber-300">{hoverInfo.occ} ag</span>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
