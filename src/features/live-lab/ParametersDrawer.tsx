import { cloneConfig, validateConfig } from "@/engine/config";
import { AGENT_TYPES_ORDERED, type AgentKind, type SimulationConfig } from "@/engine/types";
import { DownloadSimple, Plus, Trash, UploadSimple, X } from "@phosphor-icons/react";
import * as Dialog from "@radix-ui/react-dialog";
import * as Switch from "@radix-ui/react-switch";
import { useEffect, useRef, useState } from "react";

interface ParametersDrawerProps {
  open: boolean;
  config: SimulationConfig;
  onOpenChange: (open: boolean) => void;
  onApply: (config: SimulationConfig) => void;
}

interface EditableBand {
  readonly id: number;
  readonly lo: number;
  readonly hi: number;
}

export function ParametersDrawer({ open, config, onOpenChange, onApply }: ParametersDrawerProps) {
  const [draft, setDraft] = useState<SimulationConfig>(() => cloneConfig(config));
  const [bandRows, setBandRows] = useState<EditableBand[]>(() =>
    config.payoff.good_bands.map(([lo, hi], i) => ({ id: i + 1, lo, hi })),
  );
  const nextBandIdRef = useRef(100);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      const cloned = cloneConfig(config);
      setDraft(cloned);
      setBandRows(
        cloned.payoff.good_bands.map(([lo, hi]) => ({
          id: ++nextBandIdRef.current,
          lo,
          hi,
        })),
      );
      setError(null);
    }
  }, [open, config]);

  const handleApply = () => {
    try {
      const validated = validateConfig(draft);
      setError(null);
      onApply(validated);
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const toggleKind = (kind: AgentKind) => {
    setDraft((prev) => {
      const has = prev.initial_agent_types.includes(kind);
      if (has && prev.initial_agent_types.length <= 1) return prev;
      const next = has
        ? prev.initial_agent_types.filter((t) => t !== kind)
        : AGENT_TYPES_ORDERED.filter((t) => t === kind || prev.initial_agent_types.includes(t));
      return { ...prev, initial_agent_types: next };
    });
  };

  const updateBand = (id: number, bound: 0 | 1, value: number) => {
    setBandRows((prevRows) => {
      const nextRows = prevRows.map((row) => {
        if (row.id !== id) return row;
        const clamped = Math.max(0, Math.min(255, Math.trunc(value) || 0));
        if (bound === 0) return { ...row, lo: Math.min(clamped, row.hi) };
        return { ...row, hi: Math.max(clamped, row.lo) };
      });
      setDraft((prev) => ({
        ...prev,
        payoff: { ...prev.payoff, good_bands: nextRows.map((r) => [r.lo, r.hi]) },
      }));
      return nextRows;
    });
  };

  const addBand = () => {
    setBandRows((prevRows) => {
      if (prevRows.length >= 4) return prevRows;
      const nextRows = [...prevRows, { id: ++nextBandIdRef.current, lo: 110, hi: 140 }];
      setDraft((prev) => ({
        ...prev,
        payoff: { ...prev.payoff, good_bands: nextRows.map((r) => [r.lo, r.hi]) },
      }));
      return nextRows;
    });
  };

  const removeBand = (id: number) => {
    setBandRows((prevRows) => {
      if (prevRows.length <= 1) return prevRows;
      const nextRows = prevRows.filter((r) => r.id !== id);
      setDraft((prev) => ({
        ...prev,
        payoff: { ...prev.payoff, good_bands: nextRows.map((r) => [r.lo, r.hi]) },
      }));
      return nextRows;
    });
  };

  const exportConfigJson = () => {
    const blob = new Blob([JSON.stringify(draft, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "hoffman-config.json";
    a.click();
    URL.revokeObjectURL(url);
  };

  const importConfigJson = (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as unknown;
        const validated = validateConfig(parsed);
        setDraft(validated);
        setBandRows(
          validated.payoff.good_bands.map(([lo, hi]) => ({
            id: ++nextBandIdRef.current,
            lo,
            hi,
          })),
        );
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Invalid config JSON file");
      }
    };
    reader.readAsText(file);
    ev.target.value = "";
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/60 backdrop-blur-xs" />
        <Dialog.Content className="fixed top-0 right-0 bottom-0 z-50 flex w-full max-w-md flex-col border-l border-white/10 bg-[#111114] text-zinc-100 shadow-2xl">
          <div className="flex items-center justify-between border-b border-white/8 px-5 py-4">
            <div>
              <Dialog.Title className="text-sm font-semibold tracking-tight">
                Simulation Parameters
              </Dialog.Title>
              <Dialog.Description className="text-xs text-zinc-400">
                Modify world payoff, perception capacity, or import legacy config.json.
              </Dialog.Description>
            </div>
            <Dialog.Close
              aria-label="Close parameters"
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/8 text-zinc-400 hover:text-zinc-100"
            >
              <X size={16} />
            </Dialog.Close>
          </div>

          <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4 text-xs">
            {error && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-rose-200">
                {error}
              </div>
            )}

            {/* Payoff Good Bands */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-zinc-200">
                  World Payoff Good Bands (0 to 255)
                </span>
                <button
                  type="button"
                  onClick={addBand}
                  disabled={draft.payoff.good_bands.length >= 4}
                  className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#18181D] px-2 py-1 text-[11px] text-zinc-200 hover:border-[#2DD4BF]/50 disabled:opacity-40"
                >
                  <Plus size={12} />
                  <span>Add band</span>
                </button>
              </div>

              <div className="relative h-3 w-full overflow-hidden rounded bg-[#09090B] ring-1 ring-white/10">
                {bandRows.map((row) => (
                  <div
                    key={`preview-${row.id}`}
                    style={{
                      left: `${(row.lo / 255) * 100}%`,
                      width: `${((row.hi - row.lo + 1) / 256) * 100}%`,
                    }}
                    className="absolute top-0 bottom-0 bg-[#2DD4BF]/80"
                  />
                ))}
              </div>

              <div className="space-y-2">
                {bandRows.map((row, idx) => (
                  <div
                    key={`band-row-${row.id}`}
                    className="flex items-center gap-2 font-mono tabular-nums"
                  >
                    <span className="w-12 text-[11px] text-zinc-400">Band {idx + 1}</span>
                    <input
                      type="number"
                      min={0}
                      max={255}
                      value={row.lo}
                      aria-label={`Band ${idx + 1} low`}
                      onChange={(e) => updateBand(row.id, 0, Number(e.target.value))}
                      className="h-8 w-20 rounded-md border border-white/10 bg-[#18181D] px-2 text-xs text-zinc-100"
                    />
                    <span className="text-zinc-400">to</span>
                    <input
                      type="number"
                      min={0}
                      max={255}
                      value={row.hi}
                      aria-label={`Band ${idx + 1} high`}
                      onChange={(e) => updateBand(row.id, 1, Number(e.target.value))}
                      className="h-8 w-20 rounded-md border border-white/10 bg-[#18181D] px-2 text-xs text-zinc-100"
                    />
                    <button
                      type="button"
                      onClick={() => removeBand(row.id)}
                      disabled={bandRows.length <= 1}
                      aria-label={`Remove band ${idx + 1}`}
                      className="ml-auto flex h-8 w-8 items-center justify-center rounded-md border border-white/8 text-zinc-400 hover:text-rose-400 disabled:opacity-30"
                    >
                      <Trash size={14} />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {/* Perception */}
            <div className="space-y-3 border-t border-white/8 pt-4">
              <div className="font-semibold text-zinc-200">Perception & Metabolic Cost</div>
              <div className="grid grid-cols-3 gap-2.5">
                <label className="space-y-1">
                  <span className="text-[11px] text-zinc-400">Truth Bins</span>
                  <input
                    type="number"
                    min={2}
                    max={64}
                    value={draft.perception.truth_bins}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        perception: { ...p.perception, truth_bins: Number(e.target.value) },
                      }))
                    }
                    className="h-8 w-full rounded-md border border-white/10 bg-[#18181D] px-2 font-mono text-xs text-zinc-100"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-zinc-400">Truth Cost</span>
                  <input
                    type="number"
                    min={0}
                    step={0.1}
                    value={draft.perception.truth_cost}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        perception: { ...p.perception, truth_cost: Number(e.target.value) },
                      }))
                    }
                    className="h-8 w-full rounded-md border border-white/10 bg-[#18181D] px-2 font-mono text-xs text-zinc-100"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-zinc-400">UI Cost</span>
                  <input
                    type="number"
                    min={0}
                    step={0.1}
                    value={draft.perception.ui_cost}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        perception: { ...p.perception, ui_cost: Number(e.target.value) },
                      }))
                    }
                    className="h-8 w-full rounded-md border border-white/10 bg-[#18181D] px-2 font-mono text-xs text-zinc-100"
                  />
                </label>
              </div>
            </div>

            {/* Active Strategies & Mutation Lock */}
            <div className="space-y-3 border-t border-white/8 pt-4">
              <div className="font-semibold text-zinc-200">Initial Strategies & Evolution</div>
              <div className="flex flex-wrap gap-2">
                {AGENT_TYPES_ORDERED.map((kind) => {
                  const active = draft.initial_agent_types.includes(kind);
                  return (
                    <button
                      key={kind}
                      type="button"
                      onClick={() => toggleKind(kind)}
                      className={`rounded-lg border px-2.5 py-1.5 font-mono text-[11px] transition ${
                        active
                          ? "border-[#2DD4BF]/50 bg-[#2DD4BF]/12 text-[#CCFBF1]"
                          : "border-white/10 bg-[#18181D] text-zinc-400"
                      }`}
                    >
                      {kind}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center justify-between gap-3 rounded-lg border border-white/8 bg-[#0C0C0F] px-3 py-2.5">
                <div>
                  <div className="text-xs text-zinc-200">Lock mutation to initial kinds</div>
                  <div className="text-[11px] text-zinc-400">
                    Prevents unconfigured kinds (e.g. oracle UI) from invading a 2-species run.
                  </div>
                </div>
                <Switch.Root
                  checked={draft.mutation_respects_initial_types}
                  onCheckedChange={(checked) =>
                    setDraft((p) => ({ ...p, mutation_respects_initial_types: checked }))
                  }
                  className="relative h-5 w-9 shrink-0 rounded-full bg-zinc-700 transition data-[state=checked]:bg-[#2DD4BF]"
                >
                  <Switch.Thumb className="block h-4 w-4 translate-x-0.5 rounded-full bg-white transition data-[state=checked]:translate-x-[18px]" />
                </Switch.Root>
              </div>
            </div>

            {/* World & Dynamics */}
            <div className="space-y-3 border-t border-white/8 pt-4">
              <div className="font-semibold text-zinc-200">World, Population & Seasonal Drift</div>
              <div className="grid grid-cols-2 gap-2.5">
                <label className="space-y-1">
                  <span className="text-[11px] text-zinc-400">Grid Size</span>
                  <input
                    type="number"
                    min={5}
                    max={80}
                    value={draft.grid_size}
                    onChange={(e) => setDraft((p) => ({ ...p, grid_size: Number(e.target.value) }))}
                    className="h-8 w-full rounded-md border border-white/10 bg-[#18181D] px-2 font-mono text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-zinc-400">Initial / Max Agents</span>
                  <div className="flex gap-1.5">
                    <input
                      type="number"
                      min={2}
                      max={1000}
                      value={draft.num_agents}
                      onChange={(e) =>
                        setDraft((p) => ({ ...p, num_agents: Number(e.target.value) }))
                      }
                      className="h-8 w-1/2 rounded-md border border-white/10 bg-[#18181D] px-2 font-mono text-xs"
                    />
                    <input
                      type="number"
                      min={2}
                      max={2000}
                      value={draft.max_agents}
                      onChange={(e) =>
                        setDraft((p) => ({ ...p, max_agents: Number(e.target.value) }))
                      }
                      className="h-8 w-1/2 rounded-md border border-white/10 bg-[#18181D] px-2 font-mono text-xs"
                    />
                  </div>
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-zinc-400">Env Volatility</span>
                  <input
                    type="number"
                    min={0}
                    max={2}
                    step={0.1}
                    value={draft.environment_volatility}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, environment_volatility: Number(e.target.value) }))
                    }
                    className="h-8 w-full rounded-md border border-white/10 bg-[#18181D] px-2 font-mono text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-zinc-400">Mutation Rate</span>
                  <input
                    type="number"
                    min={0}
                    max={1}
                    step={0.01}
                    value={draft.mutation_rate}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, mutation_rate: Number(e.target.value) }))
                    }
                    className="h-8 w-full rounded-md border border-white/10 bg-[#18181D] px-2 font-mono text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-zinc-400">Seasonal Drift Period</span>
                  <input
                    type="number"
                    min={0}
                    step={100}
                    value={draft.payoff.seasonal_drift_period ?? 0}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setDraft((p) => ({
                        ...p,
                        payoff: { ...p.payoff, seasonal_drift_period: val > 0 ? val : null },
                      }));
                    }}
                    className="h-8 w-full rounded-md border border-white/10 bg-[#18181D] px-2 font-mono text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-zinc-400">Drift Amplitude</span>
                  <input
                    type="number"
                    min={0}
                    max={120}
                    value={draft.payoff.seasonal_drift_amplitude ?? 20}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        payoff: { ...p.payoff, seasonal_drift_amplitude: Number(e.target.value) },
                      }))
                    }
                    className="h-8 w-full rounded-md border border-white/10 bg-[#18181D] px-2 font-mono text-xs"
                  />
                </label>
              </div>
            </div>

            {/* Config JSON Import / Export */}
            <div className="flex items-center gap-2 border-t border-white/8 pt-4">
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                onChange={importConfigJson}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-[#18181D] py-2 text-xs text-zinc-200 hover:border-white/20"
              >
                <UploadSimple size={14} />
                <span>Import JSON</span>
              </button>
              <button
                type="button"
                onClick={exportConfigJson}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-[#18181D] py-2 text-xs text-zinc-200 hover:border-white/20"
              >
                <DownloadSimple size={14} />
                <span>Export JSON</span>
              </button>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-white/8 px-5 py-3.5">
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              className="rounded-lg border border-white/10 bg-[#18181D] px-3.5 py-2 text-xs font-medium text-zinc-300 hover:text-zinc-100"
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="apply-params-btn"
              onClick={handleApply}
              className="rounded-lg bg-[#2DD4BF] px-4 py-2 text-xs font-semibold text-[#042F2E] hover:bg-[#5EEAD4]"
            >
              Apply and Restart
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
