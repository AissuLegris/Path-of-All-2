"use client";

// LOCAL PATCH 2.0.3 (Path of All 2): a new version is announced on the home screen, with a
// one-click update, instead of only a dot on the Settings button. "Plus tard" hides it until
// the next launch; the cross hides it for this version (it comes back for the next one).
import { useEffect, useState } from "react";
import { Download, ExternalLink, Loader2, RotateCw, X } from "lucide-react";

import { useTr } from "@/lib/i18n";
import {
  checkForUpdates,
  restartApp,
  runAppUpdate,
  waitForServerRestart,
  type UpdateStatus,
} from "@/lib/settings";

const DISMISSED_KEY = "poa_update_dismissed_v1";

function readDismissed(): string | null {
  try {
    return window.localStorage.getItem(DISMISSED_KEY);
  } catch {
    return null;
  }
}

function writeDismissed(version: string): void {
  try {
    window.localStorage.setItem(DISMISSED_KEY, version);
  } catch {
    // storage unavailable: the banner simply comes back next launch
  }
}

type Phase = "idle" | "updating" | "restarting" | "failed";

export default function UpdateBanner() {
  const tr = useTr();
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [hidden, setHidden] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    checkForUpdates().then((s) => {
      if (cancelled) return;
      if (s.state === "update_available" && s.latest && readDismissed() === s.latest) return;
      if (s.state === "update_available" || s.state === "restart_pending") setStatus(s);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!status || hidden) return null;

  const latest = status.latest ?? "";
  const current = status.current ?? "";
  const needsRestart = status.state === "restart_pending";

  const restart = async (target: string | null) => {
    setPhase("restarting");
    const { target_version } = await restartApp();
    const ready = await waitForServerRestart(current || null, target_version ?? target);
    if (ready) {
      window.location.reload();
      return;
    }
    throw new Error(
      tr(
        "The restart is taking too long. Close the app and open it again from the Start menu.",
        "Le redémarrage est trop long. Ferme l'appli et rouvre-la depuis le menu Démarrer."
      )
    );
  };

  const update = async () => {
    if (phase === "updating" || phase === "restarting") return;
    setError(null);
    try {
      if (needsRestart) {
        await restart(latest || null);
        return;
      }
      setPhase("updating");
      const result = await runAppUpdate();
      if (result.status === "failed" || result.status === "busy") {
        throw new Error(result.message || tr("The update failed.", "La mise à jour a échoué."));
      }
      if (result.restart_required && result.can_restart) {
        await restart(result.version || null);
        return;
      }
      if (result.restart_required) {
        setStatus({ ...status, state: "restart_pending", latest: result.version, can_restart: false });
        setPhase("idle");
        return;
      }
      window.location.reload();
    } catch (err) {
      setPhase("failed");
      setError(err instanceof Error ? err.message : tr("The update failed.", "La mise à jour a échoué."));
    }
  };

  const busy = phase === "updating" || phase === "restarting";
  const title = needsRestart
    ? tr(`Version ${latest} is installed`, `La version ${latest} est installée`)
    : tr(`New version ${latest} available`, `Nouvelle version ${latest} disponible`);
  const body = needsRestart
    ? status.can_restart === false
      ? tr(
          "Close the app and the overlay, then open them again to finish.",
          "Ferme l'appli et l'overlay, puis rouvre-les pour terminer."
        )
      : tr("One restart finishes the update.", "Un redémarrage termine la mise à jour.")
    : tr(
        `You have ${current}. One click: the update is checked (signature), installed, and the app restarts. Your builds, settings and Gemini key are kept.`,
        `Tu as la ${current}. En un clic : la mise à jour est vérifiée (signature), installée, puis l'appli redémarre. Tes builds, réglages et clé Gemini sont conservés.`
      );

  return (
    <div
      role="status"
      className="fixed left-1/2 top-3 z-[60] w-[min(560px,calc(100vw-24px))] -translate-x-1/2 rounded-lg border border-[#b8862f]/70 bg-[#1d150b]/95 px-4 py-3 text-xs text-[#f3e9dc] shadow-[0_8px_30px_rgba(0,0,0,0.6)] backdrop-blur"
    >
      <div className="flex items-start gap-3">
        <Download className="mt-0.5 h-4 w-4 shrink-0 text-[#f0c665]" />
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="text-[13px] font-semibold text-[#f0c665]">{title}</div>
          <p className="leading-relaxed text-[#d6c9bf]">{body}</p>
          {error && <p className="text-[#f2a7a7]">{error}</p>}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {!(needsRestart && status.can_restart === false) && (
              <button
                type="button"
                onClick={update}
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded bg-gradient-to-r from-[#8a6420] to-[#b8862f] px-3 py-1.5 text-[11.5px] font-semibold text-white transition hover:brightness-110 disabled:cursor-wait disabled:opacity-70"
              >
                {busy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : needsRestart ? (
                  <RotateCw className="h-3.5 w-3.5" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                {phase === "updating"
                  ? tr("Downloading and checking…", "Téléchargement et vérification…")
                  : phase === "restarting"
                    ? tr("Restarting…", "Redémarrage…")
                    : needsRestart
                      ? tr("Restart now", "Redémarrer maintenant")
                      : tr("Update now", "Mettre à jour maintenant")}
              </button>
            )}
            {status.release_url && (
              <a
                href={status.release_url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded border border-[#4a3a22] px-2.5 py-1.5 text-[11.5px] text-[#e9cf94] transition hover:border-[#dfba78]"
              >
                {tr("What's new", "Voir les nouveautés")}
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
            {!busy && (
              <button
                type="button"
                onClick={() => setHidden(true)}
                className="px-1.5 py-1.5 text-[11.5px] text-[#9c8985] transition hover:text-[#dfba78]"
              >
                {tr("Later", "Plus tard")}
              </button>
            )}
          </div>
          {!needsRestart && (
            <p className="text-[10.5px] text-[#8a7672]">
              {tr(
                "Also available later: Settings (gear icon) > Update.",
                "Toujours possible plus tard : Paramètres (roue dentée) > Mettre à jour."
              )}
            </p>
          )}
        </div>
        {!busy && (
          <button
            type="button"
            onClick={() => {
              if (latest && !needsRestart) writeDismissed(latest);
              setHidden(true);
            }}
            title={tr("Hide for this version", "Masquer pour cette version")}
            aria-label={tr("Hide for this version", "Masquer pour cette version")}
            className="shrink-0 rounded p-1 text-[#9c8985] transition hover:bg-[#2a1f12] hover:text-[#f3e9dc]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}
