"use client";

// LOCAL PATCH: crafting assistant - pick the wanted mods, see the steps, odds and cost of each method.
import { useMemo, useState } from "react";
import { Hammer, Loader2 } from "lucide-react";
import { CraftFamily, CraftPlan, CraftPool, CraftSource, getCraftPlan, getCraftPool } from "@/lib/api";

const SLOTS: { slot: string; label: string }[] = [
  { slot: "mainHand", label: "Arme" },
  { slot: "offHand", label: "Seconde main" },
  { slot: "helmet", label: "Casque" },
  { slot: "body", label: "Torse" },
  { slot: "gloves", label: "Gants" },
  { slot: "boots", label: "Bottes" },
  { slot: "amulet", label: "Amulette" },
  { slot: "leftRing", label: "Anneau gauche" },
  { slot: "rightRing", label: "Anneau droit" },
  { slot: "belt", label: "Ceinture" },
];

function pct(p: number): string {
  const v = p * 100;
  if (v >= 10) return `${v.toFixed(0)} %`;
  if (v >= 0.1) return `${v.toFixed(1)} %`;
  if (v > 0) return `${v.toFixed(3)} %`;
  return "≈ 0 %";
}

export default function CraftPanel({ sessionId }: { sessionId: string | null }) {
  const [mode, setMode] = useState<"slot" | "base">(sessionId ? "slot" : "base");
  const [slot, setSlot] = useState("leftRing");
  const [base, setBase] = useState("");
  const [itemLevel, setItemLevel] = useState<string>("");
  const [pool, setPool] = useState<CraftPool | null>(null);
  const [wanted, setWanted] = useState<Record<string, number>>({});
  const [plan, setPlan] = useState<CraftPlan | null>(null);
  const [busy, setBusy] = useState<"pool" | "plan" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const source = (): CraftSource => ({
    session_id: sessionId,
    slot: mode === "slot" ? slot : null,
    base: mode === "base" ? base.trim() : null,
    item_level: itemLevel ? Math.max(1, Math.min(100, Number(itemLevel))) : null,
  });

  const loadPool = async () => {
    setBusy("pool");
    setError(null);
    setPlan(null);
    try {
      setPool(await getCraftPool(source()));
      setWanted({});
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible de lister les modificateurs.");
    } finally {
      setBusy(null);
    }
  };

  const runPlan = async () => {
    setBusy("plan");
    setError(null);
    try {
      setPlan(await getCraftPlan(source(), Object.entries(wanted).map(([key, min_tier]) => ({ key, min_tier }))));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Calcul impossible.");
    } finally {
      setBusy(null);
    }
  };

  const groups = useMemo(() => {
    const out: Record<string, CraftFamily[]> = { Prefix: [], Suffix: [] };
    for (const f of pool?.families || []) out[f.type]?.push(f);
    return out;
  }, [pool]);
  const count = (type: string) => (pool?.families || []).filter((f) => f.type === type && wanted[f.key]).length;

  return (
    <div className="space-y-3 text-xs text-[#d6c9bf]">
      <div className="rounded-lg border border-[#3a1e20] bg-[#120a0b] p-3">
        <div className="font-display text-sm font-semibold text-[#f3e9dc]">Assistant de craft</div>
        <div className="text-[11px] text-[#9c8985]">
          Choisis la base, coche les modificateurs voulus : l&apos;outil calcule les chances et le coût de chaque méthode.
        </div>
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <div className="flex rounded border border-[#3a1e20]">
            {sessionId && (
              <button type="button" onClick={() => setMode("slot")}
                className={`px-2 py-1 ${mode === "slot" ? "bg-[#3a1e20] text-[#f3e9dc]" : "text-[#9c8985]"}`}>
                Objet équipé
              </button>
            )}
            <button type="button" onClick={() => setMode("base")}
              className={`px-2 py-1 ${mode === "base" ? "bg-[#3a1e20] text-[#f3e9dc]" : "text-[#9c8985]"}`}>
              Autre base
            </button>
          </div>
          {mode === "slot" ? (
            <select value={slot} onChange={(e) => setSlot(e.target.value)}
              className="rounded border border-[#3a1e20] bg-[#0d0707] px-2 py-1 text-[#f3e9dc]">
              {SLOTS.map((s) => <option key={s.slot} value={s.slot}>{s.label}</option>)}
            </select>
          ) : (
            <input value={base} onChange={(e) => setBase(e.target.value)} placeholder="Base en anglais, ex. Gold Ring"
              className="w-48 rounded border border-[#3a1e20] bg-[#0d0707] px-2 py-1 text-[#f3e9dc]" />
          )}
          <input value={itemLevel} onChange={(e) => setItemLevel(e.target.value.replace(/\D/g, ""))}
            placeholder="Niveau d'objet" className="w-28 rounded border border-[#3a1e20] bg-[#0d0707] px-2 py-1 text-[#f3e9dc]" />
          <button type="button" onClick={loadPool} disabled={busy !== null || (mode === "base" && !base.trim())}
            className="inline-flex items-center gap-1.5 rounded border border-[#5c392a] bg-[#1b0f11] px-2.5 py-1 text-[#dfba78] hover:border-[#dfba78] disabled:opacity-50">
            {busy === "pool" ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
            Voir les modificateurs
          </button>
        </div>
        {error && <div className="mt-2 text-rose-300">{error}</div>}
      </div>

      {pool && (
        <div className="rounded-lg border border-[#3a1e20] bg-[#120a0b] p-3">
          <div className="mb-2 text-[#f3e9dc]">
            <span className="font-semibold">{pool.base}</span> · niveau d&apos;objet {pool.item_level}
            <span className="ml-2 text-[#9c8985]">
              Préfixes {count("Prefix")}/3 · Suffixes {count("Suffix")}/3
            </span>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            {(["Prefix", "Suffix"] as const).map((type) => (
              <div key={type}>
                <div className="mb-1 text-[10px] uppercase tracking-wide text-[#8f7c77]">{type === "Prefix" ? "Préfixes" : "Suffixes"}</div>
                <div className="space-y-1">
                  {groups[type].map((f) => {
                    const on = wanted[f.key] !== undefined;
                    const full = !on && count(type) >= 3;
                    return (
                      <div key={f.key} className={`flex items-center gap-2 rounded px-1 py-0.5 ${on ? "bg-[#1f1410]" : ""}`}>
                        <input type="checkbox" checked={on} disabled={full}
                          onChange={(e) => setWanted((w) => {
                            const next = { ...w };
                            if (e.target.checked) next[f.key] = f.tiers.length; else delete next[f.key];
                            return next;
                          })} />
                        <span className={`flex-1 truncate ${full ? "text-[#5e4f4b]" : ""}`} title={f.tiers.map((t) => `T${t.tier} (niv. ${t.level}) : ${t.lines.join(" / ")}`).join("\n")}>
                          {f.text}
                        </span>
                        {on && (
                          <select value={wanted[f.key]} onChange={(e) => setWanted((w) => ({ ...w, [f.key]: Number(e.target.value) }))}
                            className="rounded border border-[#3a1e20] bg-[#0d0707] px-1 text-[11px] text-[#f3e9dc]">
                            {f.tiers.map((t) => (
                              <option key={t.id} value={t.tier}>
                                {t.tier === f.tiers.length ? "N'importe quel palier" : `Palier ${t.tier} ou mieux (${t.lines[0]})`}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
          <button type="button" onClick={runPlan} disabled={busy !== null || Object.keys(wanted).length === 0}
            className="mt-3 inline-flex items-center gap-1.5 rounded border border-[#c9a646] bg-[#8a6a1f] px-3 py-1.5 font-semibold text-[#fff8f0] hover:bg-[#9a7a2a] disabled:opacity-50">
            {busy === "plan" ? <Loader2 className="h-3 w-3 animate-spin" /> : <Hammer className="h-3 w-3" />}
            Calculer chances et coût
          </button>
        </div>
      )}

      {plan && (
        <div className="space-y-2 rounded-lg border border-[#3a1e20] bg-[#120a0b] p-3">
          {plan.weights_estimated && (
            <div className="rounded border border-[#8a6a1f]/60 bg-[#1c140a] p-2 text-[11px] text-[#e8d6b0]">
              Estimation : PoE 2 ne publie pas les vraies chances d&apos;apparition des modificateurs. Ici, chaque palier
              compte autant ; dans le jeu, les meilleurs paliers sont plus rares. Prends ces chances comme un maximum.
            </div>
          )}
          {plan.methods.map((m) => (
            <div key={m.key} className={`rounded border p-2 ${plan.cheapest === m.key ? "border-[#6ee796]/60 bg-[#0f1a12]" : "border-[#2a1718]"}`}>
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-semibold text-[#f3e9dc]">
                  {m.name}
                  {plan.cheapest === m.key && <span className="ml-1 text-[10px] text-[#6ee796]">(la moins chère)</span>}
                </span>
                <span className="font-mono text-[#f0c665]">
                  {m.key === "chaos" ? m.note?.split(" : ")[1] : `${pct(m.p_success)} par essai`}
                </span>
              </div>
              <ol className="mt-1 list-decimal pl-4 text-[11px] text-[#a89a85]">
                {m.steps.map((s) => <li key={s}>{s}</li>)}
              </ol>
              <div className="mt-1 text-[11px]">
                {m.tries ? <span>≈ {m.tries.toLocaleString("fr-FR")} essais en moyenne · </span> : null}
                {m.expected_currency && (
                  <span>
                    {Object.entries(m.expected_currency).map(([c, n]) => `${n.toLocaleString("fr-FR")} ${c}`).join(", ")}
                  </span>
                )}
                {m.expected_cost_exalted !== null && (
                  <span className="ml-1 font-semibold text-[#f0c665]">≈ {m.expected_cost_exalted.toLocaleString("fr-FR")} Exalts</span>
                )}
              </div>
              {m.key === "chaos" && m.note && <div className="text-[10px] text-[#8a7671]">{m.note}</div>}
            </div>
          ))}
          <div className="text-[10px] text-[#8a7671]">
            {Object.keys(plan.rates).length > 0
              ? "Cours des monnaies : poe.ninja (mis à jour environ toutes les heures). Le prix de la base n'est pas compté."
              : "Cours des monnaies indisponibles (hors ligne ?) : seul le nombre d'orbes est donné."}
          </div>
        </div>
      )}
    </div>
  );
}
