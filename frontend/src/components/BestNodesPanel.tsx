"use client";

// LOCAL PATCH: best passive points - PoB2 tests every reachable node and ranks the gains per point.
import { useState } from "react";
import { Loader2, Sparkles } from "lucide-react";
import { BestNode, BestNodesResult, NodeGain, getBestNodes } from "@/lib/api";
import { useTr } from "@/lib/i18n";

type Tab = "best" | "damage" | "defence";

const RES_FR: Record<string, string> = { fire: "feu", cold: "froid", lightning: "foudre", chaos: "chaos" };

function signed(value: number | null | undefined, unit = "", digits = 1): string | null {
  if (value === null || value === undefined || Math.abs(value) < 0.05) return null;
  return `${value > 0 ? "+" : ""}${value.toFixed(digits)}${unit}`;
}

function GainPills({ gain }: { gain: NodeGain }) {
  const tr = useTr();
  const pills: { text: string; tone: string }[] = [];
  const dps = signed(gain.dps_pct, " %");
  if (dps) pills.push({ text: `${dps} DPS`, tone: "text-[#f0c665]" });
  const ehp = signed(gain.ehp_pct, " %");
  if (ehp) pills.push({ text: `${ehp} ${tr("EHP", "PV eff.")}`, tone: "text-sky-300" });
  if (gain.life) pills.push({ text: `${gain.life > 0 ? "+" : ""}${gain.life} ${tr("life", "vie")}`, tone: "text-[#ef8a8a]" });
  if (gain.energy_shield) pills.push({ text: `${gain.energy_shield > 0 ? "+" : ""}${gain.energy_shield} ${tr("ES", "BE")}`, tone: "text-indigo-300" });
  for (const [k, v] of Object.entries(gain.resistances || {})) {
    pills.push({ text: `${v > 0 ? "+" : ""}${v} % ${tr(k, RES_FR[k] || k)}`, tone: "text-emerald-300" });
  }
  if (!pills.length) return <span className="text-[#8a7671]">{tr("no visible gain", "aucun gain visible")}</span>;
  return (
    <span className="flex flex-wrap gap-x-2 gap-y-0.5">
      {pills.map((p) => (
        <span key={p.text} className={`font-mono ${p.tone}`}>{p.text}</span>
      ))}
    </span>
  );
}

export default function BestNodesPanel({
  sessionId,
  onHighlight,
}: {
  sessionId: string | null;
  onHighlight: (ids: string[]) => void;
}) {
  const tr = useTr();
  const [result, setResult] = useState<BestNodesResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("best");
  const [selected, setSelected] = useState<string | null>(null);

  const run = async () => {
    if (!sessionId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await getBestNodes(sessionId);
      setResult(res);
      const first = res.best[0];
      if (first) {
        setSelected(first.id);
        onHighlight(first.path.map((p) => p.id));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : tr("Could not rank the nodes.", "Impossible de classer les nœuds."));
    } finally {
      setLoading(false);
    }
  };

  const pick = (node: BestNode) => {
    setSelected(node.id);
    onHighlight(node.path.map((p) => p.id));
  };

  const list = result ? result[tab] : [];
  return (
    <div className="rounded-lg border border-[#3a1e20] bg-[#120a0b] p-3 text-xs text-[#d6c9bf]">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="font-display text-sm font-semibold text-[#f3e9dc]">{tr("Best passive points", "Meilleurs nœuds")}</div>
          <div className="text-[11px] text-[#9c8985]">
            {tr(
              "Your PoB2 adds each reachable node, then the whole path, and ranks the gain per point.",
              "Ton PoB2 ajoute chaque nœud atteignable, puis tout le chemin, et classe le gain par point dépensé."
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={run}
          disabled={loading || !sessionId}
          className="inline-flex shrink-0 items-center gap-1.5 rounded border border-[#c9a646] bg-[#8a6a1f] px-2.5 py-1 font-semibold text-[#fff8f0] hover:bg-[#9a7a2a] disabled:opacity-50"
        >
          {loading ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
          {result ? tr("Recalculate", "Recalculer") : tr("Calculate", "Calculer")}
        </button>
      </div>
      {loading && (
        <div className="mt-2 text-[#c9a86a]">
          {tr("PoB2 is testing the nodes (up to a minute)…", "PoB2 teste les nœuds (jusqu'à une minute)…")}
        </div>
      )}
      {error && <div className="mt-2 text-rose-300">{error}</div>}
      {result && (
        <>
          <div className="mt-2 flex gap-1">
            {([
              ["best", tr("Overall", "Global")],
              ["damage", tr("Damage", "Dégâts")],
              ["defence", tr("Defence", "Défense")],
            ] as [Tab, string][]).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`rounded px-2 py-0.5 ${tab === id ? "bg-[#3a1e20] text-[#f3e9dc]" : "text-[#9c8985] hover:text-[#f3e9dc]"}`}
              >
                {label}
              </button>
            ))}
          </div>
          {list.length === 0 ? (
            <div className="mt-2 text-[#8a7671]">{tr("No node gives a gain here.", "Aucun nœud ne donne de gain ici.")}</div>
          ) : (
            <ol className="mt-2 space-y-1.5">
              {list.map((node, i) => (
                <li key={node.id}>
                  <button
                    type="button"
                    onClick={() => pick(node)}
                    className={`w-full rounded border p-2 text-left ${
                      selected === node.id ? "border-[#6ee796]/70 bg-[#0f1a12]" : "border-[#2a1718] hover:border-[#5a2428]"
                    }`}
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-semibold text-[#f3e9dc]">
                        {i + 1}. {node.name}
                        {node.type === "Keystone" || node.type === "Notable" ? (
                          <span className="ml-1 text-[10px] font-normal text-[#c9a86a]">({node.type})</span>
                        ) : null}
                      </span>
                      <span className="shrink-0 text-[#9c8985]">
                        {node.distance} {node.distance > 1 ? tr("points", "points") : tr("point", "point")}
                      </span>
                    </div>
                    <div className="mt-0.5">
                      <GainPills gain={node.path_gain || node.node_gain} />
                    </div>
                    {!node.exact_path && node.distance > 1 && (
                      <div className="text-[10px] text-[#8a7671]">
                        {tr("(target node only: path not calculated)", "(nœud seul : chemin non calculé)")}
                      </div>
                    )}
                    {selected === node.id && node.lines.length > 0 && (
                      <div className="mt-1 text-[11px] text-[#a89a85]">{node.lines.join(" · ")}</div>
                    )}
                  </button>
                </li>
              ))}
            </ol>
          )}
          <div className="mt-2 text-[10px] text-[#8a7671]">
            {tr("Green on the tree: the path to take.", "En vert sur l'arbre : le chemin à prendre.")}{" "}
            {result.truncated
              ? tr("Time limit reached: some far nodes were not tested.", "Limite de temps atteinte : quelques nœuds lointains n'ont pas été testés.")
              : ""}
          </div>
        </>
      )}
    </div>
  );
}
