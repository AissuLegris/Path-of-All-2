"use client";

// LOCAL PATCH 2.0.5 (Path of All 2): "Importer" opens this picker. It lists the builds saved
// in Path of Building 2, lets you pick any .xml build file, paste a code or a link, and opens
// PoB2 (the bundled one first) to update a build before loading it.
import { useCallback, useEffect, useRef, useState } from "react";
import { ExternalLink, FileUp, FolderOpen, Loader2, RefreshCw, X } from "lucide-react";

import { listLocalPoB2Builds, openPoB2 } from "@/lib/api";
import { useTr } from "@/lib/i18n";

type LocalBuild = { name: string; path: string; modified_at: number };

interface Props {
  isOpen: boolean;
  busy: boolean;
  onClose: () => void;
  onPickLocal: (path: string) => Promise<boolean> | boolean | void;
  onImportText: (text: string) => Promise<boolean> | boolean | void;
}

const MAX_FILE_BYTES = 8 * 1024 * 1024;

export default function BuildPickerModal({ isOpen, busy, onClose, onPickLocal, onImportText }: Props) {
  const tr = useTr();
  const [builds, setBuilds] = useState<LocalBuild[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [opening, setOpening] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    setListError(null);
    try {
      setBuilds(await listLocalPoB2Builds());
    } catch (err) {
      setBuilds([]);
      setListError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setNotice(null);
    setCode("");
    void refresh();
    // A build saved in PoB2 while this window is open shows up without a click
    const timer = window.setInterval(() => void refresh(), 5000);
    return () => window.clearInterval(timer);
  }, [isOpen, refresh]);

  if (!isOpen) return null;

  const formatDate = (seconds: number) =>
    new Date(seconds * 1000).toLocaleString(undefined, {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });

  const handleOpenPoB2 = async () => {
    setOpening(true);
    setNotice(null);
    try {
      await openPoB2();
      setNotice(
        tr(
          "Path of Building 2 is opening. Update your build (Import/Export Build > Import), press Ctrl+S, then pick it in the list below: it refreshes by itself.",
          "Path of Building 2 s'ouvre. Mets ton build à jour (Import/Export Build > Import), fais Ctrl+S, puis choisis-le dans la liste ci-dessous : elle se met à jour toute seule."
        )
      );
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setOpening(false);
    }
  };

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      setNotice(tr("This file is too large for a build.", "Ce fichier est trop gros pour un build."));
      return;
    }
    const text = await file.text();
    if (!text.trimStart().startsWith("<")) {
      setNotice(
        tr(
          "This file is not a Path of Building 2 build (.xml).",
          "Ce fichier n'est pas un build Path of Building 2 (.xml)."
        )
      );
      return;
    }
    const ok = await onImportText(text);
    if (ok !== false) onClose();
  };

  const handleCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim()) return;
    const ok = await onImportText(code.trim());
    if (ok !== false) onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div className="flex max-h-[85vh] w-full max-w-xl flex-col overflow-hidden rounded-lg border border-[#4a2225] bg-[#120a0b] text-[#f3e9dc] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#2e1819] px-4 py-3">
          <div>
            <div className="font-display text-sm font-semibold tracking-wide">
              {tr("Choose a build", "Choisir un build")}
            </div>
            <div className="text-[11px] text-[#9c8985]">
              {tr(
                "Builds saved in Path of Building 2, newest first.",
                "Les builds enregistrés dans Path of Building 2, du plus récent au plus ancien."
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label={tr("Close", "Fermer")}
            className="rounded p-1 text-[#9c8985] transition hover:bg-[#2a1517] hover:text-[#f3e9dc]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-wrap gap-2 border-b border-[#2e1819] px-4 py-3">
          <button
            type="button"
            onClick={handleOpenPoB2}
            disabled={opening}
            className="inline-flex items-center gap-1.5 rounded bg-gradient-to-r from-[#8a6420] to-[#b8862f] px-3 py-1.5 text-xs font-semibold text-white transition hover:brightness-110 disabled:opacity-60"
          >
            {opening ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ExternalLink className="h-3.5 w-3.5" />}
            {tr("Open Path of Building 2", "Ouvrir Path of Building 2")}
          </button>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={busy}
            className="inline-flex items-center gap-1.5 rounded border border-[#4a2225] bg-[#190e10] px-3 py-1.5 text-xs font-medium text-[#f3dca4] transition hover:border-[#dfba78] disabled:opacity-50"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            {tr("Pick a .xml file…", "Choisir un fichier .xml…")}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".xml,text/xml,application/xml"
            className="hidden"
            onChange={(e) => {
              void handleFile(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          <button
            type="button"
            onClick={() => void refresh()}
            className="ml-auto inline-flex items-center gap-1 rounded px-2 py-1.5 text-[11px] text-[#9c8985] transition hover:text-[#dfba78]"
            title={tr("Refresh the list", "Actualiser la liste")}
          >
            <RefreshCw className="h-3 w-3" />
            {tr("Refresh", "Actualiser")}
          </button>
        </div>

        {notice && (
          <div className="border-b border-[#2e1819] bg-[#1d150b] px-4 py-2 text-[11.5px] leading-relaxed text-[#e9cf94]">
            {notice}
          </div>
        )}

        <div className="min-h-[120px] flex-1 overflow-y-auto px-2 py-2">
          {builds === null ? (
            <div className="flex items-center justify-center gap-2 py-8 text-xs text-[#9c8985]">
              <Loader2 className="h-4 w-4 animate-spin" />
              {tr("Looking for your builds…", "Recherche de tes builds…")}
            </div>
          ) : builds.length === 0 ? (
            <div className="space-y-1 px-3 py-6 text-center text-xs text-[#9c8985]">
              <p>
                {listError ||
                  tr(
                    "No saved build found in Documents\\Path of Building (PoE2)\\Builds.",
                    "Aucun build enregistré dans Documents\\Path of Building (PoE2)\\Builds."
                  )}
              </p>
              <p>
                {tr(
                  "Open Path of Building 2, import your character, press Ctrl+S: it appears here.",
                  "Ouvre Path of Building 2, importe ton personnage, fais Ctrl+S : il apparaît ici."
                )}
              </p>
            </div>
          ) : (
            <ul className="space-y-1">
              {builds.map((b) => (
                <li key={b.path}>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      const ok = await onPickLocal(b.path);
                      if (ok !== false) onClose();
                    }}
                    title={b.path}
                    className="flex w-full items-center justify-between gap-3 rounded border border-transparent px-3 py-2 text-left text-xs transition hover:border-[#5a3a24] hover:bg-[#1d1210] disabled:opacity-50"
                  >
                    <span className="truncate font-medium text-[#f3e9dc]">{b.name}</span>
                    <span className="shrink-0 text-[10.5px] text-[#8a7672]">{formatDate(b.modified_at)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <form onSubmit={handleCode} className="flex items-center gap-2 border-t border-[#2e1819] px-4 py-3">
          <FileUp className="h-3.5 w-3.5 shrink-0 text-[#806866]" />
          <input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder={tr(
              "Or paste a PoB2 code, a pobb.in link or a Mobalytics guide…",
              "Ou colle un code PoB2, un lien pobb.in ou un guide Mobalytics…"
            )}
            className="min-w-0 flex-1 rounded border border-[#3a1e20] bg-[#0e0809] px-2.5 py-1.5 text-xs text-[#f3e9dc] placeholder:text-[#6e5a57] focus:border-[#9a2c2c] focus:outline-none"
          />
          <button
            type="submit"
            disabled={busy || !code.trim()}
            className="inline-flex shrink-0 items-center gap-1.5 rounded bg-gradient-to-r from-[#8f2626] to-[#b53535] px-3 py-1.5 text-xs font-semibold text-white transition hover:brightness-110 disabled:opacity-40"
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : tr("Import", "Importer")}
          </button>
        </form>
      </div>
    </div>
  );
}
