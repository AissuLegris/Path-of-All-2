"use client";

// LOCAL PATCH: the items compared during this session, best gain first, by slot.
import { Trophy, X } from "lucide-react";
import { useTr } from "@/lib/i18n";

export interface CompareHistoryEntry {
  key: string;
  name: string;
  slot: string;
  slotLabel: string;
  dpsPct: number | null;
  ehpPct: number | null;
  score: number;
  raw: string;
  at: number;
}

export default function CompareHistory({
  entries,
  onPick,
  onClear,
}: {
  entries: CompareHistoryEntry[];
  onPick: (entry: CompareHistoryEntry) => void;
  onClear: () => void;
}) {
  const tr = useTr();
  if (entries.length < 2) return null;
  const bySlot = new Map<string, CompareHistoryEntry[]>();
  for (const e of entries) bySlot.set(e.slot, [...(bySlot.get(e.slot) || []), e]);
  const fmt = (v: number | null) => (v === null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(1)} %`);
  return (
    <div className="rounded-lg border border-[#3b2224] bg-[#100809]/80 p-2.5 text-xs text-[#efe6da]">
      <div className="mb-1.5 flex items-center justify-between">
        <span className="inline-flex items-center gap-1.5 font-semibold text-[#dfba78]">
          <Trophy className="h-3.5 w-3.5" />
          {tr("Compared items, best first", "Objets comparés, du meilleur au moins bon")}
        </span>
        <button type="button" onClick={onClear} title={tr("Clear the list", "Vider la liste")} className="text-[#9b8984] hover:text-rose-200">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      {[...bySlot.entries()].map(([slot, list]) => (
        <div key={slot} className="mb-1.5">
          <div className="text-[10px] uppercase tracking-wide text-[#8f7c77]">{list[0].slotLabel}</div>
          <ol className="space-y-0.5">
            {[...list].sort((a, b) => b.score - a.score).map((e, i) => (
              <li key={e.key}>
                <button
                  type="button"
                  onClick={() => onPick(e)}
                  className="flex w-full items-center justify-between gap-2 rounded px-1 py-0.5 text-left hover:bg-[#1c1112]"
                >
                  <span className="truncate">
                    {i + 1}. {e.name}
                  </span>
                  <span className="shrink-0 font-mono text-[10px]">
                    <span className={(e.dpsPct ?? 0) >= 0 ? "text-[#7fd17f]" : "text-[#e07a7a]"}>{fmt(e.dpsPct)} DPS</span>{" "}
                    <span className="text-sky-300">{fmt(e.ehpPct)} {tr("EHP", "PV")}</span>
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </div>
      ))}
    </div>
  );
}
