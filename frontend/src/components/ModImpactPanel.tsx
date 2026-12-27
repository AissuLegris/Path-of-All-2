"use client";

// LOCAL PATCH: what each line of the compared item gives the build (PoB2), and which to reforge first.
import { useEffect, useState } from "react";
import { ListOrdered, Loader2 } from "lucide-react";
import { ModImpactResult, NodeGain, getModImpact } from "@/lib/api";
import { useTr } from "@/lib/i18n";

function gainText(gain: NodeGain, tr: (en: string, fr: string) => string): string {
  const parts: string[] = [];
  const f = (v: number | null) => (v === null ? null : `${v > 0 ? "+" : ""}${v.toFixed(1)} %`);
  if (gain.dps_pct && Math.abs(gain.dps_pct) >= 0.05) parts.push(`${f(gain.dps_pct)} DPS`);
  if (gain.ehp_pct && Math.abs(gain.ehp_pct) >= 0.05) parts.push(`${f(gain.ehp_pct)} ${tr("EHP", "PV eff.")}`);
  if (gain.life) parts.push(`${gain.life > 0 ? "+" : ""}${gain.life} ${tr("life", "vie")}`);
  for (const [k, v] of Object.entries(gain.resistances || {})) parts.push(`${v > 0 ? "+" : ""}${v} % res ${k}`);
  return parts.join(" · ");
}

export default function ModImpactPanel({
  rawText,
  sessionId,
  slot,
}: {
  rawText: string;
  sessionId?: string | null;
  slot?: string | null;
}) {
  const tr = useTr();
  const [result, setResult] = useState<ModImpactResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setResult(null);
    setError(null);
  }, [rawText, slot]);

  const run = async () => {
    setLoading(true);
    setError(null);
    try {
      setResult(await getModImpact(rawText, sessionId, slot));
    } catch (err) {
      setError(err instanceof Error ? err.message : tr("Could not weigh the lines.", "Impossible de peser les lignes."));
    } finally {
      setLoading(false);
    }
  };

  if (!result) {
    return (
      <div className="space-y-1">
        <button
          type="button"
          onClick={run}
          disabled={loading || !rawText}
          className="flex w-full items-center justify-center gap-1.5 rounded-md border border-[#5c392a] bg-[#1b0f11] px-3 py-1.5 text-xs font-medium text-[#dfba78] hover:border-[#dfba78] disabled:opacity-50"
        >
          {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ListOrdered className="h-3.5 w-3.5" />}
          {tr("What each line gives (reforge)", "Apport de chaque ligne (reforge)")}
        </button>
        {error && <div className="text-[11px] text-rose-300">{error}</div>}
      </div>
    );
  }
  const max = Math.max(1, ...result.lines.map((l) => Math.abs(l.gain?.score ?? 0)));
  return (
    <div className="space-y-1.5 rounded-md border border-[#3b2a20] bg-black/30 p-2.5 text-xs text-[#efe6da]">
      <div className="font-semibold text-[#dfba78]">{tr("What each line gives", "Apport de chaque ligne")}</div>
      {result.lines.map((l) => (
        <div key={l.line}>
          <div className="flex items-start justify-between gap-2">
            <span className={l.useless ? "text-[#8a7671] line-through decoration-[#8a7671]/50" : ""}>{l.line}</span>
            {l.fractured && <span className="shrink-0 text-[10px] text-[#c9a86a]">{tr("fractured", "fracturée")}</span>}
          </div>
          {l.gain ? (
            <div className="flex items-center gap-2">
              <div className="h-1 flex-1 rounded bg-[#2a1718]">
                <div
                  className={`h-1 rounded ${l.useless ? "bg-[#5a4a45]" : "bg-[#c9a646]"}`}
                  style={{ width: `${Math.max(3, (Math.abs(l.gain.score) / max) * 100)}%` }}
                />
              </div>
              <span className="shrink-0 text-[10px] text-[#a89a85]">
                {gainText(l.gain, tr) || tr("useless for this build", "inutile pour ce build")}
              </span>
            </div>
          ) : (
            <div className="text-[10px] text-[#8a7671]">{tr("not calculated", "non calculée")}</div>
          )}
        </div>
      ))}
      {result.reforge_order.length > 0 && (
        <div className="border-t border-[#3b2a20] pt-1.5 text-[11px] text-[#c5b4ad]">
          <span className="font-semibold text-[#dfba78]">{tr("Reforge first: ", "À reforger en premier : ")}</span>
          {result.reforge_order[0]}
        </div>
      )}
    </div>
  );
}
