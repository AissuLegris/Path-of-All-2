"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import {
  CheckCircle2,
  Clipboard,
  Coins,
  Eye,
  EyeOff,
  GripVertical,
  Loader2,
  Lock,
  MapPin,
  MessageSquare,
  MessageSquarePlus,
  Minus,
  PanelRightOpen,
  RefreshCw,
  Send,
  Shield,
  Square,
  Swords,
  Trash2,
  Undo2,
  Unlock,
  X,
} from "lucide-react";
import {
  AttachedBuildElement,
  ClientLogState,
  ItemValueResult,
  SellQueueState,
  MobalyticsBuild,
  OverlayComparisonResult,
  OverlayPreferences,
  OverlayStateResponse,
  askAboutComparison,
  clearOverlayComparison,
  compareOverlayItem,
  comparisonElement,
  createSession,
  equipOverlayItem,
  getOverlayEventsUrl,
  getOverlayState,
  listLocalPoB2Builds,
  priceOverlayItem,
  clearSellQueue,
  getSellQueue,
  refreshSellQueue,
  removeSellItem,
  setSellMode,
  stopChatTurn,
  streamChat,
  syncLocalPoB2Build,
  undoOverlayLocalChanges,
  updateOverlayConfig,
} from "@/lib/api";
import { DrawerHotkey, hotkeyFromEvent } from "@/lib/hotkey";
import ComparisonCard from "./ComparisonCard";
import { useKeptScroll } from "@/lib/useKeptScroll";
import MarkdownRenderer from "./MarkdownRenderer";
import { useTr } from "@/lib/i18n";
import { getAppSettings, setPriceCheckEnabled } from "@/lib/settings";
import ModImpactPanel from "./ModImpactPanel";
import CompareHistory, { CompareHistoryEntry } from "./CompareHistory";

type OverlayMode = "mini" | "compare" | "drawer";
type DrawerTab = "compare" | "chat" | "build" | "sell"; // LOCAL PATCH: sale queue adds "sell"

interface OverlayChatMsg {
  id: string;
  role: "user" | "assistant";
  content: string;
  isStreaming?: boolean;
  error?: string;
}

interface PyWebViewBridge {
  set_mode?: (mode: OverlayMode) => Promise<unknown>;
  set_opacity?: (opacity: number) => Promise<unknown>;
  set_click_through?: (enabled: boolean) => Promise<unknown>;
  set_auto_compare?: (enabled: boolean) => Promise<unknown>;
  set_auto_hide?: (enabled: boolean) => Promise<unknown>;
  compare_clipboard_now?: () => Promise<{ ok: boolean; reason?: string }>;
  get_hotkey?: () => Promise<HotkeyResult>;
  set_hotkey?: (vk: number, mods: number, label: string) => Promise<HotkeyResult>;
  reset_hotkey?: () => Promise<HotkeyResult>;
  pause_hotkey?: (paused: boolean) => Promise<unknown>;
  hide_overlay?: () => Promise<unknown>;
  close_overlay?: () => Promise<unknown>;
  // LOCAL PATCH: resizable panels
  get_panel_sizes?: () => Promise<PanelSizes>;
  set_panel_size?: (mode: PanelMode, width: number, height: number) => Promise<PanelSizes>;
  reset_panel_size?: (mode: PanelMode) => Promise<PanelSizes>;
  get_anchor_side?: () => Promise<{ side: "left" | "right" }>;
}

type PanelMode = "drawer" | "compare";
type PanelSizes = Record<
  PanelMode,
  { width: number; height: number; default_width: number; default_height: number }
>;
const PANEL_LIMITS: Record<PanelMode, { w: [number, number]; h: [number, number] }> = {
  drawer: { w: [340, 1400], h: [360, 1600] },
  compare: { w: [320, 1400], h: [260, 1600] },
};


interface HotkeyResult {
  ok: boolean;
  reason?: string;
  hotkey: DrawerHotkey;
}

declare global {
  interface Window {
    pywebview?: { api?: PyWebViewBridge };
    __poaOverlayCommand?: (cmd: string, payload?: Record<string, unknown>) => void;
  }
}

function getBridge(): PyWebViewBridge | null {
  if (typeof window === "undefined") return null;
  return window.pywebview?.api ?? null;
}

function fmtCompact(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(val)) return "—";
  if (Math.abs(val) >= 1_000_000) return `${(val / 1_000_000).toFixed(2)}M`;
  if (Math.abs(val) >= 10_000) return `${(val / 1_000).toFixed(1)}k`;
  return Math.round(val).toLocaleString();
}

export default function OverlayHUD() {
  const [isNative, setIsNative] = useState(false);
  const [drawerKey, setDrawerKey] = useState<string>('"');
  const [isCapturingKey, setIsCapturingKey] = useState(false);
  const [mode, setModeState] = useState<OverlayMode>("mini");
  const [drawerTab, setDrawerTab] = useState<DrawerTab>("compare");
  // LOCAL PATCH: French version - tr("English", "Français"); T is the same, safe inside callbacks
  const tr = useTr();
  const trRef = useRef(tr);
  trRef.current = tr;
  const T = useCallback((en: string, fr: string) => trRef.current(en, fr), []);
  // LOCAL PATCH: interface haut - text shown in the mini HUD while a button is hovered
  const [hoverHint, setHoverHint] = useState<string | null>(null);
  const hint = (text: string, detail?: string) => ({
    title: detail ?? text,
    onMouseEnter: () => setHoverHint(text),
    onMouseLeave: () => setHoverHint(null),
    onFocus: () => setHoverHint(text),
    onBlur: () => setHoverHint(null),
  });

  const [state, setState] = useState<OverlayStateResponse | null>(null);
  const [selectedSessionId, setSelectedSessionId] = useState<string>("");
  const [clientLog, setClientLog] = useState<ClientLogState | null>(null);
  const [prefs, setPrefs] = useState<OverlayPreferences>({
    auto_compare_clipboard: true,
    auto_hide_outside_poe2: false,
    opacity: 0.94,
    click_through: false,
  });

  // Comparison state
  const [comparison, setComparison] = useState<OverlayComparisonResult | null>(null);
  const [comparisonRaw, setComparisonRaw] = useState<string>("");
  // LOCAL PATCH: compared items ranked by gain (kept for this browser, per build)
  const [compareHistory, setCompareHistory] = useState<CompareHistoryEntry[]>([]);
  useEffect(() => {
    const ch = comparison?.deltas?.character;
    if (!comparison || !ch || !comparison.matched_slot || !comparisonRaw) return;
    const pct = (a?: number, b?: number) => (a && b ? (a / b - 1) * 100 : null);
    const dpsPct = ch.dps_pct ?? null;
    const ehpPct = pct(ch.ehp_after, ch.ehp_before);
    const name = comparison.candidate?.name || comparison.candidate?.base_type || "?";
    const entry: CompareHistoryEntry = {
      key: `${comparison.matched_slot}|${comparisonRaw.length}|${name}`,
      name,
      slot: comparison.matched_slot,
      slotLabel: comparison.matched_slot_label || comparison.matched_slot,
      dpsPct,
      ehpPct,
      score: (dpsPct ?? 0) + (ehpPct ?? 0),
      raw: comparisonRaw,
      at: Date.now(),
    };
    setCompareHistory((prev) => [entry, ...prev.filter((e) => e.key !== entry.key)].slice(0, 30));
  }, [comparison, comparisonRaw]);
  const [manualPaste, setManualPaste] = useState<string>("");
  const [compareError, setCompareError] = useState<string>("");
  const [isComparing, setIsComparing] = useState<boolean>(false);
  // LOCAL PATCH: market value of the compared item
  const [itemValue, setItemValue] = useState<ItemValueResult | null>(null);
  const [isPricing, setIsPricing] = useState<boolean>(false);
  // LOCAL PATCH: sale queue ("Ventes" tab). The mode lives in the backend and is off at every start.
  const [sellQueue, setSellQueue] = useState<SellQueueState | null>(null);
  const [sellBusy, setSellBusy] = useState<boolean>(false);
  const [sellError, setSellError] = useState<string>("");
  useEffect(() => {
    getSellQueue().then(setSellQueue).catch(() => undefined);
  }, []);
  const runSell = useCallback(async (call: () => Promise<SellQueueState>) => {
    setSellBusy(true);
    setSellError("");
    try {
      setSellQueue(await call());
    } catch (err) {
      setSellError(err instanceof Error ? err.message : "File de vente indisponible.");
    } finally {
      setSellBusy(false);
    }
  }, []);
  useEffect(() => {
    setItemValue(null);
  }, [comparisonRaw]);
  // LOCAL PATCH: price check switch (author's v1.8.8 made the trade price check opt-in, off by default)
  const [priceCheck, setPriceCheck] = useState<{ enabled: boolean; locked: boolean } | null>(null);
  const [priceSwitchBusy, setPriceSwitchBusy] = useState<boolean>(false);
  useEffect(() => {
    getAppSettings()
      .then((s) => setPriceCheck({ enabled: s.trade_price_check.enabled, locked: s.trade_price_check.locked }))
      .catch(() => undefined);
  }, []);
  const isPriceOffMessage = (msg?: string | null) => Boolean(msg && msg.includes("price check is turned off"));
  const handleEnablePriceCheck = useCallback(async () => {
    setPriceSwitchBusy(true);
    try {
      const s = await setPriceCheckEnabled(true);
      setPriceCheck({ enabled: s.trade_price_check.enabled, locked: s.trade_price_check.locked });
      setItemValue(null);
      setSellQueue(await refreshSellQueue());
    } catch (err) {
      setSellError(err instanceof Error ? err.message : "Impossible d'activer l'estimation des prix.");
    } finally {
      setPriceSwitchBusy(false);
    }
  }, []);
  const handlePriceItem = useCallback(async () => {
    if (!comparisonRaw) return;
    setIsPricing(true);
    try {
      setItemValue(await priceOverlayItem(comparisonRaw));
    } catch (err) {
      setItemValue({
        error: "request",
        message: err instanceof Error ? err.message : "Estimation du prix impossible.",
      });
    } finally {
      setIsPricing(false);
    }
  }, [comparisonRaw]);
  // The background translation of the shown item never reported back (see the pending effect below)
  const [pendingTimedOut, setPendingTimedOut] = useState<boolean>(false);
  // Counts fresh comparisons, so copying the same item again restarts the pending wait
  const [compareSeq, setCompareSeq] = useState<number>(0);

  // "Equipped": the compared item goes into the session build as a local change
  const [isEquipping, setIsEquipping] = useState<boolean>(false);
  const [equipError, setEquipError] = useState<string>("");
  const [isUndoingLocal, setIsUndoingLocal] = useState<boolean>(false);
  const [localChangesError, setLocalChangesError] = useState<string>("");
  const [showLocalChanges, setShowLocalChanges] = useState<boolean>(false);
  const [confirmRefreshPoB, setConfirmRefreshPoB] = useState<boolean>(false);
  const selectedSessionIdRef = useRef<string>("");

  // Sync & settings state
  const [isRefreshingPoB, setIsRefreshingPoB] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string>("");
  const [customLogPath, setCustomLogPath] = useState<string>("");

  // Quick AI Chat state
  const [messages, setMessages] = useState<OverlayChatMsg[]>([]);
  const [chatInput, setChatInput] = useState<string>("");
  const [isStreaming, setIsStreaming] = useState<boolean>(false);
  const [attachCompared, setAttachCompared] = useState<boolean>(true);
  const [isStartingChat, setIsStartingChat] = useState<boolean>(false);
  // The last session made by "New chat", so pressing it again before writing does not make another
  const freshSessionIdRef = useRef<string>("");
  const abortRef = useRef<AbortController | null>(null);
  const turnIdRef = useRef<string | null>(null);
  const { attach: chatScrollRef, follow: followChat } = useKeptScroll(messages);
  const isDraggingOpacityRef = useRef<boolean>(false);
  const opacitySaveTimerRef = useRef<number | null>(null);

  const setMode = useCallback((next: OverlayMode) => {
    setModeState(next);
    const bridge = getBridge();
    if (bridge?.set_mode) {
      bridge.set_mode(next).catch(() => {});
    }
  }, []);

  const flashNotice = useCallback((msg: string) => {
    setStatusNotice(msg);
    window.setTimeout(() => {
      setStatusNotice((prev) => (prev === msg ? "" : prev));
    }, 3200);
  }, []);

  const loadState = useCallback(async (sessionId?: string | null) => {
    try {
      const data = await getOverlayState(sessionId);
      setState(data);
      if (data.active_session?.id) {
        setSelectedSessionId(data.active_session.id);
      }
      setClientLog(data.client_log);
      setCustomLogPath((prev) => prev || data.client_log.log_path || "");
      setPrefs(data.preferences);
      if (data.latest_comparison) {
        setComparison(data.latest_comparison);
        setComparisonRaw(data.latest_comparison_raw || "");
      }
    } catch {
      // Backend might still be warming up
    }
  }, []);

  useEffect(() => {
    selectedSessionIdRef.current = selectedSessionId;
  }, [selectedSessionId]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const nativeFlag = params.get("native") === "1" || Boolean(window.pywebview?.api);
    setIsNative(nativeFlag);
    if (!nativeFlag) {
      // When previewed in a regular browser tab, open the full drawer immediately
      setModeState("drawer");
    }
    loadState();
  }, [loadState]);

  // The drawer hotkey lives in the native overlay process; ask it once the pywebview bridge is ready.
  useEffect(() => {
    if (!isNative) return;
    const load = () => {
      getBridge()
        ?.get_hotkey?.()
        .then((res) => res?.hotkey?.label && setDrawerKey(res.hotkey.label))
        .catch(() => {});
    };
    load();
    window.addEventListener("pywebviewready", load);
    return () => window.removeEventListener("pywebviewready", load);
  }, [isNative]);

  // LOCAL PATCH: resizable panels — sizes live in the native overlay process
  const [panelSizes, setPanelSizes] = useState<PanelSizes | null>(null);
  const panelSaveTimerRef = useRef<number | null>(null);
  useEffect(() => {
    if (!isNative) return;
    const load = () => {
      getBridge()
        ?.get_panel_sizes?.()
        .then((res) => res && setPanelSizes(res))
        .catch(() => {});
    };
    load();
    window.addEventListener("pywebviewready", load);
    return () => window.removeEventListener("pywebviewready", load);
  }, [isNative]);
  const handlePanelSize = useCallback((panel: PanelMode, dim: "width" | "height", value: number) => {
    setPanelSizes((prev) => {
      if (!prev) return prev;
      const next = { ...prev, [panel]: { ...prev[panel], [dim]: value } };
      if (panelSaveTimerRef.current) window.clearTimeout(panelSaveTimerRef.current);
      panelSaveTimerRef.current = window.setTimeout(() => {
        getBridge()
          ?.set_panel_size?.(panel, next[panel].width, next[panel].height)
          .catch(() => {});
      }, 150);
      return next;
    });
  }, []);
  // LOCAL PATCH: drag-to-resize handles on the free edges (the anchored edge stays put)
  const [anchorSide, setAnchorSide] = useState<"left" | "right">("right");
  useEffect(() => {
    if (!isNative || mode === "mini") return;
    getBridge()
      ?.get_anchor_side?.()
      .then((r) => r?.side && setAnchorSide(r.side))
      .catch(() => {});
  }, [isNative, mode]);
  const resizeDragRef = useRef<{
    x: number;
    y: number;
    w: number;
    h: number;
    panel: PanelMode;
    axes: { w: boolean; h: boolean };
    last: number;
  } | null>(null);
  const sendResize = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>, final: boolean) => {
      const d = resizeDragRef.current;
      if (!d) return;
      const now = Date.now();
      if (!final && now - d.last < 40) return;
      d.last = now;
      const dx = e.screenX - d.x;
      const dy = e.screenY - d.y;
      const [wmin, wmax] = PANEL_LIMITS[d.panel].w;
      const [hmin, hmax] = PANEL_LIMITS[d.panel].h;
      const w = d.axes.w ? d.w + (anchorSide === "right" ? -dx : dx) : d.w;
      const h = d.axes.h ? d.h + dy : d.h;
      getBridge()
        ?.set_panel_size?.(
          d.panel,
          Math.round(Math.max(wmin, Math.min(wmax, w))),
          Math.round(Math.max(hmin, Math.min(hmax, h)))
        )
        .then((res) => res && setPanelSizes(res))
        .catch(() => {});
    },
    [anchorSide]
  );
  const startResize = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>, axes: { w: boolean; h: boolean }) => {
      if (mode === "mini") return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      resizeDragRef.current = {
        x: e.screenX,
        y: e.screenY,
        w: window.innerWidth,
        h: window.innerHeight,
        panel: mode === "compare" ? "compare" : "drawer",
        axes,
        last: 0,
      };
    },
    [mode]
  );
  const endResize = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      sendResize(e, true);
      resizeDragRef.current = null;
    },
    [sendResize]
  );
  const resizeHandles = isNative ? (
    <>
      {(
        [
          [
            { w: true, h: false },
            `fixed top-10 bottom-4 z-50 w-1.5 cursor-ew-resize ${anchorSide === "right" ? "left-0" : "right-0"}`,
          ],
          [{ w: false, h: true }, "fixed bottom-0 left-4 right-4 z-50 h-1.5 cursor-ns-resize"],
          [
            { w: true, h: true },
            `fixed bottom-0 z-50 flex h-4 w-4 items-end ${
              anchorSide === "right" ? "left-0 cursor-nesw-resize" : "right-0 cursor-nwse-resize justify-end"
            }`,
          ],
        ] as [{ w: boolean; h: boolean }, string][]
      ).map(([axes, cls], i) => (
        <div
          key={i}
          title="Glisser pour redimensionner"
          onPointerDown={(e) => startResize(e, axes)}
          onPointerMove={(e) => sendResize(e, false)}
          onPointerUp={endResize}
          onPointerCancel={endResize}
          className={`touch-none select-none hover:bg-[#dfba78]/25 ${cls}`}
        >
          {axes.w && axes.h && (
            <svg
              viewBox="0 0 16 16"
              className="h-4 w-4 text-[#dfba78]/80"
              style={anchorSide === "right" ? { transform: "scaleX(-1)" } : undefined}
            >
              <path d="M15 6 L6 15 M15 11 L11 15" stroke="currentColor" strokeWidth="1.6" fill="none" />
            </svg>
          )}
        </div>
      ))}
    </>
  ) : null;

  const handlePanelReset = useCallback((panel: PanelMode) => {
    getBridge()
      ?.reset_panel_size?.(panel)
      .then((res) => res && setPanelSizes(res))
      .catch(() => {});
  }, []);

  const startKeyCapture = useCallback(() => {
    setIsCapturingKey(true);
    getBridge()?.pause_hotkey?.(true).catch(() => {});
  }, []);

  const stopKeyCapture = useCallback(() => {
    setIsCapturingKey(false);
    getBridge()?.pause_hotkey?.(false).catch(() => {});
  }, []);

  const applyHotkeyResult = useCallback(
    (res: HotkeyResult | undefined) => {
      if (!res) return;
      if (res.hotkey?.label) setDrawerKey(res.hotkey.label);
      flashNotice(
        res.ok
          ? T(`Drawer key set to ${res.hotkey.label}`, `Touche du panneau : ${res.hotkey.label}`)
          : res.reason || T("Could not set that key.", "Impossible d'utiliser cette touche.")
      );
    },
    [flashNotice]
  );

  const resetDrawerKey = useCallback(() => {
    getBridge()
      ?.reset_hotkey?.()
      .then(applyHotkeyResult)
      .catch(() => {});
  }, [applyHotkeyResult]);

  // Listening for a new drawer key: the next non-modifier key (with Ctrl/Alt/Shift) becomes the binding; Esc cancels.
  useEffect(() => {
    if (!isCapturingKey) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === "Escape") {
        stopKeyCapture();
        return;
      }
      const hotkey = hotkeyFromEvent(e);
      if (!hotkey) return;
      setIsCapturingKey(false);
      const bridge = getBridge();
      if (!bridge?.set_hotkey) {
        stopKeyCapture();
        return;
      }
      bridge
        .set_hotkey(hotkey.vk, hotkey.mods, hotkey.label)
        .then((res) => {
          applyHotkeyResult(res);
          if (!res?.ok) bridge.pause_hotkey?.(false).catch(() => {});
        })
        .catch(() => stopKeyCapture());
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [isCapturingKey, stopKeyCapture, applyHotkeyResult]);

  const applyOverlayCommand = useCallback(
    (cmd: string, payload?: Record<string, unknown>) => {
      if (cmd === "toggle_drawer") {
        const target = (payload?.mode as OverlayMode) || "drawer";
        setModeState(target);
      } else if (cmd === "open_compare") {
        setDrawerTab("compare");
        setModeState("drawer");
      } else if (cmd === "open_chat") {
        setDrawerTab("chat");
        setModeState("drawer");
      } else if (cmd === "toggle_click_through") {
        const locked = Boolean(payload?.click_through);
        setPrefs((p) => ({ ...p, click_through: locked }));
        if (locked) setModeState("mini");
      } else if (cmd === "collapse") {
        setModeState("mini");
      } else if (cmd === "set_drawer_key") {
        const key = payload as unknown as DrawerHotkey | undefined;
        if (key) {
          getBridge()
            ?.set_hotkey?.(key.vk, key.mods, key.label)
            .then(applyHotkeyResult)
            .catch(() => {});
        }
      } else if (cmd === "reset_drawer_key") {
        resetDrawerKey();
      } else if (cmd === "quit") {
        getBridge()?.close_overlay?.().catch(() => {});
      }
    },
    [applyHotkeyResult, resetDrawerKey]
  );

  // Settings can also be changed in the main app: only this window can apply them to itself
  const prefsRef = useRef(prefs);
  useEffect(() => {
    prefsRef.current = prefs;
  }, [prefs]);
  const applyPrefsToWindow = useCallback((next: OverlayPreferences) => {
    const bridge = getBridge();
    const current = prefsRef.current;
    if (!bridge) return;
    if (next.opacity !== current.opacity && !isDraggingOpacityRef.current) {
      bridge.set_opacity?.(next.opacity).catch(() => {});
    }
    if (next.auto_hide_outside_poe2 !== current.auto_hide_outside_poe2) {
      bridge.set_auto_hide?.(next.auto_hide_outside_poe2).catch(() => {});
    }
    if (next.auto_compare_clipboard !== current.auto_compare_clipboard) {
      bridge.set_auto_compare?.(next.auto_compare_clipboard).catch(() => {});
    }
    if (next.click_through !== current.click_through) {
      bridge.set_click_through?.(next.click_through).catch(() => {});
      if (next.click_through) setModeState("mini");
    }
  }, []);

  // Register direct 0ms JS command receiver for native pywebview hotkey calls
  useEffect(() => {
    window.__poaOverlayCommand = applyOverlayCommand;
    return () => {
      delete window.__poaOverlayCommand;
    };
  }, [applyOverlayCommand]);

  // Fetch the server's current comparison for the item on the card. Used when the event stream
  // (re)connects and while a translation is pending, so a missed "update" event cannot leave the
  // card on "translating" forever. Never opens a card or switches to another item.
  const resyncComparison = useCallback(async () => {
    try {
      const data = await getOverlayState();
      const latest = data.latest_comparison;
      const raw = data.latest_comparison_raw || "";
      if (!latest) return;
      setComparisonRaw((prevRaw) => {
        if (prevRaw && prevRaw === raw) setComparison(latest);
        return prevRaw;
      });
    } catch {
      // Backend unreachable: the next reconnect tries again
    }
  }, []);

  // While character DPS is pending: re-check every 15 s, and stop waiting once the server's own
  // limit has passed.
  const pendingTimeoutS = comparison?.character_pending
    ? comparison.character_pending_timeout_s ?? 195
    : 0;
  useEffect(() => {
    setPendingTimedOut(false);
    if (!pendingTimeoutS) return;
    const poll = window.setInterval(resyncComparison, 15000);
    const giveUp = window.setTimeout(() => {
      resyncComparison().finally(() => setPendingTimedOut(true));
    }, (pendingTimeoutS + 10) * 1000);
    return () => {
      window.clearInterval(poll);
      window.clearTimeout(giveUp);
    };
  }, [comparisonRaw, compareSeq, pendingTimeoutS, resyncComparison]);

  // Live SSE subscription for clipboard item compares, Client.txt zone/level updates, and global hotkeys
  useEffect(() => {
    const es = new EventSource(getOverlayEventsUrl());

    es.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === "connected") {
          // First frame of every (re)connection: catch up on anything published while offline
          resyncComparison();
        } else if (msg.type === "client_log" && msg.payload) {
          setClientLog(msg.payload as ClientLogState);
        } else if (msg.type === "preferences" && msg.payload) {
          const incoming = msg.payload as OverlayPreferences;
          applyPrefsToWindow(incoming);
          setPrefs((prev) =>
            isDraggingOpacityRef.current
              ? { ...incoming, opacity: prev.opacity }
              : incoming
          );
        } else if (msg.type === "comparison_cleared") {
          setComparison(null);
          setComparisonRaw("");
          setManualPaste("");
          setCompareError("");
          setEquipError("");
        } else if (msg.type === "build_updated") {
          // An item was equipped (here or by the chat assistant), undone, or replaced by Refresh PoB2
          loadState(selectedSessionIdRef.current || null);
        } else if (msg.type === "item_compared" && msg.payload?.comparison && msg.payload?.update) {
          // Background result (e.g. PoB2 character DPS of a translated item): refresh the card only
          // while it still shows the same item, without reopening a popup the player closed.
          const raw = msg.payload.raw_text || "";
          setComparisonRaw((prevRaw) => {
            if (prevRaw === raw) setComparison(msg.payload.comparison as OverlayComparisonResult);
            return prevRaw;
          });
        } else if (msg.type === "item_compared" && msg.payload?.comparison) {
          setComparison(msg.payload.comparison as OverlayComparisonResult);
          setComparisonRaw(msg.payload.raw_text || "");
          setCompareSeq((n) => n + 1);
          setCompareError("");
          setEquipError("");
          setAttachCompared(true);
          setDrawerTab("compare");
          setModeState((prev) => (prev === "drawer" ? "drawer" : "compare"));
        } else if (msg.type === "sell_queue" && msg.payload) {
          setSellQueue(msg.payload as SellQueueState); // LOCAL PATCH: sale queue
        } else if (msg.type === "overlay_command" && msg.payload?.command) {
          applyOverlayCommand(msg.payload.command as string, msg.payload.payload);
        }
      } catch {
        // Ignore malformed keepalive frames
      }
    };

    return () => {
      es.close();
    };
  }, [applyOverlayCommand, applyPrefsToWindow, loadState, resyncComparison]);

  // ESC collapses popup/drawer back to Mini HUD when running inside native WebView2
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isNative && mode !== "mini" && !isCapturingKey) {
        setMode("mini");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isNative, mode, setMode, isCapturingKey]);

  const handleManualCompare = useCallback(
    async (raw: string, slotOverride?: string | null) => {
      const cleaned = raw.trim();
      if (!cleaned) return;
      setIsComparing(true);
      setCompareError("");
      setEquipError("");
      try {
        const res = await compareOverlayItem(cleaned, {
          // The ref, not the state: after a session switch this still runs with the old closure
          sessionId: selectedSessionIdRef.current || null,
          slotOverride: slotOverride || null,
          source: "manual",
        });
        setComparison(res.comparison);
        setComparisonRaw(cleaned);
        setCompareSeq((n) => n + 1);
        setManualPaste("");
        setAttachCompared(true);
      } catch (err) {
        const message = err instanceof Error ? err.message : T("Could not parse item.", "Objet illisible.");
        setCompareError(message);
        // The selected session was deleted meanwhile: pick up the session list again
        if (/session does not exist/i.test(message)) void loadState(null);
      } finally {
        setIsComparing(false);
      }
    },
    [loadState]
  );

  const handleClearComparison = useCallback(async () => {
    setComparison(null);
    setComparisonRaw("");
    setManualPaste("");
    setCompareError("");
    setEquipError("");
    try {
      await clearOverlayComparison();
    } catch {
      // Local state already cleared
    }
  }, []);

  const handleClipboardButton = useCallback(async () => {
    const bridge = getBridge();
    if (bridge?.compare_clipboard_now) {
      const res = await bridge.compare_clipboard_now();
      if (!res?.ok) {
        setCompareError(res?.reason || T("No PoE 2 Ctrl+C item found in clipboard.", "Aucun objet PoE 2 (Ctrl+C) dans le presse-papiers."));
        setDrawerTab("compare");
        setMode("drawer");
      }
      return;
    }
    if (navigator.clipboard?.readText) {
      try {
        const text = await navigator.clipboard.readText();
        await handleManualCompare(text);
      } catch {
        setCompareError(T("Clipboard read blocked by browser — paste item text below.", "Lecture du presse-papiers bloquée : colle le texte de l'objet ci-dessous."));
      }
    }
  }, [handleManualCompare, setMode]);

  const localChanges = useMemo(() => state?.build?.local_changes ?? [], [state?.build?.local_changes]);

  const runRefreshPoB = useCallback(async () => {
    setConfirmRefreshPoB(false);
    setIsRefreshingPoB(true);
    try {
      const res = await syncLocalPoB2Build(selectedSessionId || undefined);
      await loadState(res.session?.id || selectedSessionId);
      flashNotice(
        res.replaced_local_changes
          ? T(
              `PoB2 build synced! It replaced ${res.replaced_local_changes} local change${
                res.replaced_local_changes === 1 ? "" : "s"
              }.`,
              `Build PoB2 synchronisé ! ${res.replaced_local_changes} modification${
                res.replaced_local_changes === 1 ? " locale remplacée" : "s locales remplacées"
              }.`
            )
          : T("PoB2 build synced!", "Build PoB2 synchronisé !")
      );
    } catch (err) {
      flashNotice(err instanceof Error ? err.message : T("PoB2 sync failed.", "Échec de la synchro PoB2."));
    } finally {
      setIsRefreshingPoB(false);
    }
  }, [flashNotice, loadState, selectedSessionId]);

  // Refresh PoB2 replaces items equipped from the overlay: ask first when there are any
  const handleRefreshPoB = useCallback(() => {
    if (localChanges.length > 0) {
      setConfirmRefreshPoB(true);
      return;
    }
    runRefreshPoB();
  }, [localChanges.length, runRefreshPoB]);

  // LOCAL PATCH: auto-refresh when the newest PoB2 build file is saved again (Ctrl+S in PoB2)
  const lastPobMtimeRef = useRef<number | null>(null);
  useEffect(() => {
    let stopped = false;
    const tick = async () => {
      try {
        const builds = await listLocalPoB2Builds();
        const newest = builds[0]?.modified_at ?? null;
        if (newest === null || stopped) return;
        if (lastPobMtimeRef.current === null) {
          lastPobMtimeRef.current = newest;
          return;
        }
        if (newest > lastPobMtimeRef.current) {
          lastPobMtimeRef.current = newest;
          await handleRefreshPoB();
        }
      } catch {
        // backend not ready yet: try again on the next tick
      }
    };
    tick();
    const id = window.setInterval(tick, 5000);
    return () => {
      stopped = true;
      window.clearInterval(id);
    };
  }, [handleRefreshPoB]);

  // The player equipped the compared item in game: put it into the build it was compared against
  const handleEquipped = useCallback(async () => {
    const slot = comparison?.matched_slot;
    const sessionId = comparison?.session_id;
    if (!comparison || !slot || !sessionId || !comparisonRaw || isEquipping) return;
    setIsEquipping(true);
    setEquipError("");
    try {
      const res = await equipOverlayItem(sessionId, comparisonRaw, slot);
      if (res.comparison) setComparison(res.comparison);
      await loadState(selectedSessionIdRef.current || sessionId);
    } catch (err) {
      setEquipError(err instanceof Error ? err.message : T("Could not equip the item.", "Impossible d'équiper l'objet."));
    } finally {
      setIsEquipping(false);
    }
  }, [comparison, comparisonRaw, isEquipping, loadState]);

  const handleUndoLocalChanges = useCallback(async () => {
    const sessionId = state?.active_session?.id;
    if (!sessionId || isUndoingLocal) return;
    setIsUndoingLocal(true);
    setLocalChangesError("");
    try {
      const res = await undoOverlayLocalChanges(sessionId);
      await loadState(sessionId);
      setShowLocalChanges(false);
      flashNotice(res.message);
    } catch (err) {
      setLocalChangesError(err instanceof Error ? err.message : T("Could not undo the local changes.", "Impossible d'annuler les modifications locales."));
    } finally {
      setIsUndoingLocal(false);
    }
  }, [flashNotice, isUndoingLocal, loadState, state?.active_session?.id]);

  const handleSessionChange = useCallback(
    async (newId: string) => {
      setSelectedSessionId(newId);
      await loadState(newId);
      if (comparisonRaw) {
        handleManualCompare(comparisonRaw);
      }
    },
    [comparisonRaw, handleManualCompare, loadState]
  );

  // A new session of the same build: the CLI starts over with a small context and the full build
  const handleNewChat = useCallback(async () => {
    if (isStreaming || isStartingChat) return;
    if (messages.length === 0 && freshSessionIdRef.current && freshSessionIdRef.current === selectedSessionId) {
      flashNotice(T("This is already a new chat.", "C'est déjà une nouvelle discussion."));
      return;
    }
    setIsStartingChat(true);
    try {
      const current = state?.active_session;
      const envKey = current?.env_key || "general";
      const created = await createSession(
        envKey === "general" ? "New Build Session" : `${current?.env_title} — New Chat`,
        undefined,
        envKey,
        current?.env_title || "General"
      );
      freshSessionIdRef.current = created.id;
      setMessages([]);
      setChatInput("");
      await handleSessionChange(created.id);
      flashNotice(T("New chat started with the same build.", "Nouvelle discussion avec le même build."));
    } catch (err) {
      flashNotice(err instanceof Error ? err.message : T("Could not start a new chat.", "Impossible de démarrer une discussion."));
    } finally {
      setIsStartingChat(false);
    }
  }, [
    flashNotice,
    handleSessionChange,
    isStartingChat,
    isStreaming,
    messages.length,
    selectedSessionId,
    state?.active_session,
  ]);

  const handleOpacityChange = useCallback((nextOpacity: number) => {
    const clamped = Math.max(0.35, Math.min(1, nextOpacity));
    isDraggingOpacityRef.current = true;
    // Update slider thumb immediately (zero lag!)
    setPrefs((prev) => ({ ...prev, opacity: clamped }));
    const bridge = getBridge();
    if (bridge?.set_opacity) {
      bridge.set_opacity(clamped).catch(() => {});
    }
    if (opacitySaveTimerRef.current) {
      window.clearTimeout(opacitySaveTimerRef.current);
    }
    opacitySaveTimerRef.current = window.setTimeout(() => {
      isDraggingOpacityRef.current = false;
      updateOverlayConfig({ opacity: clamped }).catch(() => {});
    }, 180);
  }, []);

  const updatePref = useCallback(
    async (patch: Partial<OverlayPreferences> & { client_txt_path?: string }) => {
      // Optimistic synchronous state update so checkboxes/toggles respond instantly
      setPrefs((prev) => ({
        ...prev,
        ...(patch.auto_compare_clipboard !== undefined
          ? { auto_compare_clipboard: patch.auto_compare_clipboard }
          : {}),
        ...(patch.auto_hide_outside_poe2 !== undefined
          ? { auto_hide_outside_poe2: patch.auto_hide_outside_poe2 }
          : {}),
        ...(patch.opacity !== undefined ? { opacity: patch.opacity } : {}),
        ...(patch.click_through !== undefined
          ? { click_through: patch.click_through }
          : {}),
      }));
      const bridge = getBridge();
      if (patch.opacity !== undefined && bridge?.set_opacity) {
        bridge.set_opacity(patch.opacity).catch(() => {});
      }
      if (patch.click_through !== undefined && bridge?.set_click_through) {
        bridge.set_click_through(patch.click_through).catch(() => {});
      }
      if (patch.auto_compare_clipboard !== undefined && bridge?.set_auto_compare) {
        bridge.set_auto_compare(patch.auto_compare_clipboard).catch(() => {});
      }
      if (patch.auto_hide_outside_poe2 !== undefined && bridge?.set_auto_hide) {
        bridge.set_auto_hide(patch.auto_hide_outside_poe2).catch(() => {});
      }
      try {
        const res = await updateOverlayConfig(patch);
        setPrefs(res.preferences);
        setClientLog(res.client_log);
        if (patch.client_txt_path !== undefined) {
          flashNotice(
            res.client_log.found
              ? T("Client.txt connected!", "Client.txt connecté !")
              : T("Client.txt not found at that path.", "Client.txt introuvable à cet emplacement.")
          );
        }
      } catch (err) {
        // e.g. a log path that is not an existing Client.txt (HTTP 400 with the reason)
        flashNotice(
          patch.client_txt_path !== undefined && err instanceof Error
            ? err.message
            : T("Could not save overlay preference.", "Impossible d'enregistrer le réglage.")
        );
      }
    },
    [flashNotice]
  );

  const loadedBuildForChat: Record<string, unknown> | null = useMemo(() => {
    if (!state?.build) return null;
    const buildPayload: MobalyticsBuild = {
      url: state.build.url,
      title: state.build.title,
      author: "",
      tags: [],
      guide_notes: state.build.guide_notes || "",
      pob_stats: state.build.pob_stats,
      pob_config: state.build.pob_config,
      variants: [
        {
          id: "active",
          title: state.build.title,
          items: state.build.items,
          swap_items: state.build.swap_items,
          skills: state.build.skills,
          passives: {
            total_selected: state.build.keystones.length + state.build.notables.length,
            selected_ids: [],
            keystones: state.build.keystones,
            notables: state.build.notables,
          },
        },
      ],
    };
    return buildPayload as unknown as Record<string, unknown>;
  }, [state?.build]);

  const sendOverlayPrompt = useCallback(
    async (promptText: string, includeComparedItem = attachCompared) => {
      const trimmed = promptText.trim();
      if (!trimmed || isStreaming) return;

      const userId = `u-${Date.now()}`;
      const assistantId = `a-${Date.now() + 1}`;
      const nextHistory = [
        ...messages.map((m) => ({ role: m.role, content: m.content })),
        { role: "user" as const, content: trimmed },
      ];

      const attachedElements: AttachedBuildElement[] = [];
      if (includeComparedItem && comparison) {
        attachedElements.push(comparisonElement(comparison));
      }

      followChat();
      setMessages((prev) => [
        ...prev,
        { id: userId, role: "user", content: trimmed },
        { id: assistantId, role: "assistant", content: "", isStreaming: true },
      ]);
      setChatInput("");
      setIsStreaming(true);

      const controller = new AbortController();
      abortRef.current = controller;
      const turnId = crypto.randomUUID();
      turnIdRef.current = turnId;

      try {
        await streamChat(
          nextHistory,
          "auto",
          "wiki_only",
          (ev) => {
            if (ev.type === "token") {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId ? { ...m, content: m.content + ev.text } : m
                )
              );
            } else if (ev.type === "error") {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId
                    ? { ...m, error: ev.message, isStreaming: false }
                    : m
                )
              );
            } else if (ev.type === "done") {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId ? { ...m, isStreaming: false } : m
                )
              );
            }
          },
          controller.signal,
          selectedSessionId || undefined,
          attachedElements.length > 0 ? attachedElements : undefined,
          loadedBuildForChat,
          undefined,
          turnId
        );
      } catch (err) {
        if ((err as Error)?.name !== "AbortError") {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? {
                    ...m,
                    error: err instanceof Error ? err.message : T("Chat failed.", "La discussion a échoué."),
                    isStreaming: false,
                  }
                : m
            )
          );
        }
      } finally {
        setIsStreaming(false);
        abortRef.current = null;
      }
    },
    [
      attachCompared,
      comparison,
      followChat,
      isStreaming,
      loadedBuildForChat,
      messages,
      selectedSessionId,
    ]
  );

  const askAIAboutComparedItem = useCallback(() => {
    if (!comparison) return;
    setDrawerTab("chat");
    setMode("drawer");
    sendOverlayPrompt(askAboutComparison(comparison).prompt, true);
  }, [comparison, sendOverlayPrompt, setMode]);

  const pobOff = state?.build?.pob_stats?.offence;
  const pobDef = state?.build?.pob_stats?.defence;
  const pobRes = state?.build?.pob_stats?.resistances;

  const renderResBadge = (label: string, val: number | null | undefined, color: string) => {
    if (val === null || val === undefined) return null;
    const low = label !== "Ch" && val < 75;
    return (
      <span
        className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 font-mono text-[11px] font-semibold ${
          low
            ? "border border-rose-500/50 bg-rose-500/20 text-rose-200"
            : "border border-[#2e1b1d] bg-[#140b0c] " + color
        }`}
        title={`${label} Resistance: ${val}%`}
      >
        <span className="opacity-70">{label}</span>
        <span>{val}%</span>
      </span>
    );
  };

  // Items equipped from the overlay or the chat since the last PoB2 import, with the undo control
  const renderLocalChanges = () => {
    if (localChanges.length === 0) return null;
    const summary = localChanges
      .map((c) => `${c.slot_label}: ${c.item}${c.replaced ? ` (was ${c.replaced})` : ""}`)
      .join("\n");
    return (
      <div className="border-b border-[#4a3720] bg-[#17100a] px-3 py-1.5 text-[11px]" data-local-changes={localChanges.length}>
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setShowLocalChanges((v) => !v)}
            title={summary}
            className="shrink-0 rounded border border-amber-500/45 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-amber-200 transition hover:border-amber-400"
          >
            {tr("Local changes", "Modifs locales")} ({localChanges.length})
          </button>
          <span className="min-w-0 flex-1 truncate text-[10.5px] text-[#a08a7f]">
            {tr("Equipped here, not saved in PoB2", "Équipé ici, pas enregistré dans PoB2")}
          </span>
          <button
            type="button"
            disabled={isUndoingLocal}
            onClick={handleUndoLocalChanges}
            title={tr(
              "Discard all local changes and restore the build as imported from PoB2",
              "Annuler toutes les modifications locales et revenir au build importé de PoB2"
            )}
            className="inline-flex shrink-0 items-center gap-1 rounded border border-[#543427] bg-[#1a0e10] px-1.5 py-0.5 text-[10.5px] font-medium text-[#dfba78] transition hover:border-[#dfba78] disabled:opacity-50"
          >
            {isUndoingLocal ? <Loader2 className="h-3 w-3 animate-spin" /> : <Undo2 className="h-3 w-3" />}
            {tr("Undo all", "Tout annuler")}
          </button>
        </div>
        {showLocalChanges && (
          <ul className="mt-1.5 space-y-0.5 text-[10.5px] text-[#d6c9bf]">
            {localChanges.map((c, i) => (
              <li key={`${c.slot}-${c.at}-${i}`} className="leading-snug">
                <span className="text-[#c9a86a]">{c.slot_label}:</span> {c.item}
                {c.replaced ? <span className="text-[#8f7c77]"> ({tr("was", "avant")} {c.replaced})</span> : null}
              </li>
            ))}
          </ul>
        )}
        {localChangesError && <div className="mt-1 text-[10.5px] text-rose-300">{localChangesError}</div>}
      </div>
    );
  };

  // =========================================================================
  // RENDER MODE 1: ULTRA-COMPACT MINI FLOATING HUD PILL (340 x 38)
  // =========================================================================
  if (mode === "mini") {
    return (
      <div
        className={`flex h-screen w-screen items-center justify-between gap-1.5 overflow-hidden border px-2 select-none ${
          prefs.click_through
            ? "border-[#dfba78]/35 bg-[#0b0607]/85"
            : "border-[#543427] bg-[#0b0607]/95"
        }`}
      >
        {/* Draggable handle + Zone / DPS */}
        <div className="pywebview-drag-region flex min-w-0 flex-1 cursor-grab items-center gap-1.5 active:cursor-grabbing">
          <GripVertical className="h-3 w-3 shrink-0 text-[#8a7066]" />
          {hoverHint ? (
            <span className="truncate text-[10.5px] italic text-[#f3cf88]">{hoverHint}</span>
          ) : clientLog?.zone ? (
            <span className="flex min-w-0 items-center gap-1 truncate text-[11px] font-medium text-[#f2e8dc]">
              <MapPin className="h-2.5 w-2.5 shrink-0 text-[#dfba78]" />
              <span className="truncate">{clientLog.zone}</span>
              {clientLog.area_level ? (
                <span className="shrink-0 font-mono text-[10px] text-[#dfba78]">
                  L{clientLog.area_level}
                </span>
              ) : null}
            </span>
          ) : (
            <span className="truncate font-serif text-[11px] font-semibold tracking-wide text-[#dfba78]">
              PoA HUD
            </span>
          )}
          {!hoverHint && pobOff?.dps ? (
            <span className="shrink-0 font-mono text-[10.5px] font-semibold text-[#f3cf88]">
              · {fmtCompact(pobOff.dps)}
            </span>
          ) : null}
        </div>

        {/* LOCAL PATCH: sale queue - badge while "Mode vente" is on */}
        {sellQueue?.enabled && (
          <button
            type="button"
            onClick={() => {
              setDrawerTab("sell");
              setMode("drawer");
            }}
            {...hint("Mode vente : ouvrir Ventes", "Mode vente actif : chaque Ctrl+C ajoute l'objet aux ventes. Clic : ouvrir l'onglet Ventes")}
            className="flex shrink-0 items-center gap-1 rounded border border-[#c9a646]/60 bg-[#2a2010] px-1.5 py-0.5 font-mono text-[10px] text-[#f3cf88]"
          >
            <Coins className="h-2.5 w-2.5" />
            {sellQueue.items.length}
          </button>
        )}

        {/* Compact Controls */}
        <div className="flex shrink-0 items-center gap-1">
          {prefs.click_through ? (
            // LOCAL PATCH: the lock can be clicked again while Ctrl is held (Ctrl makes the HUD clickable)
            <button
              type="button"
              onClick={() => updatePref({ click_through: false })}
              className="flex items-center gap-1 rounded border border-[#dfba78]/35 bg-[#1b110d] px-1.5 py-0.5 font-mono text-[10px] text-[#dfba78] hover:border-[#dfba78]"
              {...hint("Ctrl + clic : déverrouiller", `Verrouillé : maintiens Ctrl et clique ici pour déverrouiller (ou touche ${drawerKey})`)}
            >
              <Lock className="h-2.5 w-2.5" />
              Ctrl
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={handleClipboardButton}
                {...hint("Comparer l'objet copié", "Comparer le dernier objet copié (Ctrl+C) avec ton équipement")}
                className="flex items-center gap-1 rounded border border-[#3a2224] bg-[#160c0d] px-1.5 py-0.5 text-[10.5px] font-medium text-[#dfba78] transition hover:border-[#dfba78]/70 hover:bg-[#221214]"
              >
                <Swords className="h-2.5 w-2.5" />
              </button>
              <button
                type="button"
                onClick={() => setMode("drawer")}
                {...hint(`Ouvrir le panneau (touche ${drawerKey})`, `Ouvrir le panneau : comparaison, ventes, IA, build (touche ${drawerKey})`)}
                className="flex items-center gap-1 rounded border border-[#dfba78]/60 bg-[#1b110d] px-1.5 py-0.5 text-[10.5px] font-semibold text-[#dfba78] transition hover:border-[#dfba78] hover:bg-[#2a1a12]"
              >
                <PanelRightOpen className="h-2.5 w-2.5" />
                <span className="font-mono text-[10px]">{drawerKey}</span>
              </button>
              <button
                type="button"
                onClick={() => updatePref({ click_through: true })}
                {...hint("Verrouiller (clics vers le jeu)", `Verrouiller : les clics traversent le HUD vers le jeu (touche ${drawerKey} pour annuler)`)}
                className="rounded p-0.5 text-[#998680] hover:text-[#dfba78]"
              >
                <Unlock className="h-3 w-3" />
              </button>
              {isNative && (
                <button
                  type="button"
                  onClick={() => getBridge()?.close_overlay?.()}
                  {...hint("Fermer l'overlay", "Fermer complètement l'overlay")}
                  className="rounded p-0.5 text-[#998680] hover:text-rose-300"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </>
          )}
        </div>
      </div>
    );
  }

  // =========================================================================
  // SHARED COMPARISON CARD COMPONENT (used in both Compare Popup & Drawer)
  // =========================================================================
  // LOCAL PATCH: price check switch - shown while the price check is off
  const renderPriceOff = () =>
    priceCheck && !priceCheck.enabled ? (
      <div className="space-y-1.5 rounded-md border border-[#8a6a1f]/60 bg-[#1c140a] p-2.5 text-[11px] leading-snug text-[#e8d6b0]">
        <div className="font-semibold text-[#f3cf88]">Estimation des prix coupée</div>
        <div>
          Depuis la version 1.8.8 de l&apos;auteur, l&apos;estimation sur le site de trade est un choix à activer.
          Elle lit les annonces via l&apos;API non documentée du site de trade (api/trade2) : non approuvé par
          Grinding Gear Games, à tes risques (limité à quelques recherches par minute). Le lien vers le site de
          trade marche sans.
        </div>
        {priceCheck.locked ? (
          <div className="text-[#a89a85]">
            Réglage imposé par la variable TRADE_PRICE_CHECK_ENABLED du lancement : retire-la pour le changer.
          </div>
        ) : (
          <button
            type="button"
            disabled={priceSwitchBusy}
            onClick={handleEnablePriceCheck}
            className="inline-flex items-center gap-1.5 rounded border border-[#c9a646] bg-[#8a6a1f] px-2.5 py-1 font-semibold text-[#fff8f0] hover:bg-[#9a7a2a] disabled:opacity-50"
          >
            {priceSwitchBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Coins className="h-3 w-3" />}
            Activer l&apos;estimation des prix
          </button>
        )}
      </div>
    ) : null;

  const renderComparisonCard = () => {
    if (!comparison) {
      return (
        <div className="rounded-lg border border-dashed border-[#3b2224] bg-[#100809]/80 p-4 text-center">
          <Swords className="mx-auto mb-2 h-6 w-6 text-[#dfba78]/70" />
          <p className="text-xs font-semibold text-[#efe6da]">
            {tr("Hover any item in PoE 2 and press", "Survole un objet dans PoE 2 et fais")} <kbd className="rounded border border-[#4c2d23] bg-[#1a0f10] px-1.5 py-0.5 font-mono text-[11px] text-[#dfba78]">Ctrl+C</kbd>
          </p>
          <p className="mt-1 text-[11px] text-[#a69590]">
            {tr(
              "Instant weapon DPS, defences, and live PoB2 resistance cap delta against your equipped gear.",
              "DPS, défenses et résistances calculés par PoB2, comparés à ton équipement actuel."
            )}
          </p>
          <button
            type="button"
            onClick={handleClipboardButton}
            className="mt-3 inline-flex items-center gap-1.5 rounded-md border border-[#5c392a] bg-[#1b0f11] px-3 py-1.5 text-xs font-medium text-[#dfba78] hover:border-[#dfba78]"
          >
            <Clipboard className="h-3.5 w-3.5" />
            {tr("Read Clipboard Now", "Lire le presse-papiers")}
          </button>
        </div>
      );
    }

    return (
      <>
      <ComparisonCard
        comparison={comparison}
        pendingTimedOut={pendingTimedOut}
        isEquipping={isEquipping}
        equipError={equipError}
        onSelectSlot={(slot) => handleManualCompare(comparisonRaw, slot)}
        onClear={handleClearComparison}
        onEquip={handleEquipped}
        onAskAI={askAIAboutComparedItem}
        footer={
          // LOCAL PATCH: market value (replaces the AI button, the AI chat is disabled)
          <>
        <button
          type="button"
          onClick={handlePriceItem}
          disabled={isPricing || !comparisonRaw}
          className="flex w-full items-center justify-center gap-1.5 rounded-md border border-[#c9a646] bg-gradient-to-b from-[#8a6a1f] to-[#6b5117] px-3 py-2 text-xs font-semibold text-[#fff8f0] shadow transition hover:from-[#9a7a2a] hover:to-[#7a5d1c] disabled:opacity-50"
        >
          {isPricing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Coins className="h-3.5 w-3.5" />}
          {isPricing ? "Recherche sur le marché..." : "Valeur marché : le vendre ?"}
        </button>
        {itemValue && (
          <div className="space-y-1.5 rounded-md border border-[#4a3a22] bg-black/30 p-2.5 text-xs text-[#efe6da]">
            {itemValue.verdict && (
              <div
                className={`font-semibold ${
                  itemValue.verdict.level === "high" || itemValue.verdict.level === "sell"
                    ? "text-[#7fd17f]"
                    : itemValue.verdict.level === "none"
                      ? "text-[#e07a7a]"
                      : "text-[#e8c66a]"
                }`}
              >
                {itemValue.verdict.label}
              </div>
            )}
            {itemValue.price ? (
              <div>
                Moins cher : <strong>{itemValue.price.min}</strong> · Typique :{" "}
                <strong>{itemValue.price.median}</strong>{" "}
                {itemValue.price.currency_fr || itemValue.price.currency}
                <span className="text-[#a89a85]">
                  {" "}
                  ({itemValue.price.listings} annonces lues, {itemValue.total ?? 0} au total)
                </span>
              </div>
            ) : isPriceOffMessage(itemValue.message) ? (
              renderPriceOff()
            ) : (
              itemValue.message && <div className="text-[#e8c66a]">{itemValue.message}</div>
            )}
            {itemValue.verdict?.detail && !isPriceOffMessage(itemValue.verdict.detail) && (
              <div className="text-[#a89a85]">{itemValue.verdict.detail}</div>
            )}
            {itemValue.mode === "mods" && (itemValue.used_mods?.length ?? 0) > 0 && (
              <div className="text-[#a89a85]">
                Comparé sur {itemValue.used_mods?.length} mod(s) à 85 % de leur valeur
                {(itemValue.dropped_mods?.length ?? 0) > 0 && `, ${itemValue.dropped_mods?.length} ignoré(s)`}.
              </div>
            )}
            {itemValue.url && (
              <a
                href={itemValue.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-block text-[#dfba78] underline hover:text-[#f0d49a]"
              >
                Ouvrir la recherche sur le site de trade
              </a>
            )}
          </div>
        )}
        {/* LOCAL PATCH: what each line gives, and which to reforge */}
        {comparisonRaw && comparison.deltas?.character && (
          <ModImpactPanel rawText={comparisonRaw} sessionId={comparison.session_id} slot={comparison.matched_slot} />
        )}
          </>
        }
      />
      <div className="mt-3">
        <CompareHistory
          entries={compareHistory}
          onPick={(e) => handleManualCompare(e.raw, e.slot)}
          onClear={() => setCompareHistory([])}
        />
      </div>
      </>
    );
  };

  // =========================================================================
  // RENDER MODE 2: INSTANT ITEM COMPARE POPUP
  // =========================================================================
  if (mode === "compare") {
    return (
      <div className="flex h-screen w-screen flex-col overflow-hidden rounded-xl border border-[#5c392a] bg-[#0b0607]/95 text-[#efe6da] shadow-2xl backdrop-blur-md">
        {resizeHandles}
        <div className="flex items-center justify-between border-b border-[#2e1a1c] bg-[#12090a] px-3 py-2">
          <div className="pywebview-drag-region flex min-w-0 flex-1 cursor-grab items-center gap-1.5 active:cursor-grabbing">
            <GripVertical className="h-3.5 w-3.5 shrink-0 text-[#7d6862]" />
            <Swords className="h-3.5 w-3.5 shrink-0 text-[#dfba78]" />
            <span className="truncate font-serif text-xs font-semibold tracking-wide text-[#dfba78]">
              {tr("Live Item Compare", "Comparaison d'objet")}
            </span>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setDrawerTab("compare");
                setMode("drawer");
              }}
              title="Ouvrir le panneau complet"
              className="rounded border border-[#3a2224] bg-[#180d0e] px-2 py-0.5 text-[10.5px] font-medium text-[#d6c9bf] hover:border-[#dfba78] hover:text-[#dfba78]"
            >
              {tr("Drawer", "Panneau")}
            </button>
            <button
              type="button"
              onClick={() => setMode("mini")}
              title="Réduire en mini HUD (Échap)"
              className="rounded p-1 text-[#9a8680] hover:bg-[#1e1012] hover:text-[#efe6da]"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            {isNative && (
              <button
                type="button"
                onClick={() => getBridge()?.close_overlay?.()}
                title="Fermer complètement l'overlay"
                className="rounded p-1 text-[#9a8680] hover:bg-rose-500/20 hover:text-rose-300"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {renderLocalChanges()}
        <div className="flex-1 overflow-y-auto p-3">{renderComparisonCard()}</div>

        <div className="flex items-center justify-between border-t border-[#241416] bg-[#0e0708] px-3 py-1.5 font-mono text-[10px] text-[#7f6d68]">
          <span>
            {tr("Esc: Mini HUD", "Échap : mini HUD")} · {drawerKey}: {tr("Drawer", "panneau")} · Ctrl+C :{" "}
            {tr("Auto-Compare", "comparer")}
          </span>
          <span>{tr("100% ToS-Safe", "Conforme aux CGU")}</span>
        </div>
      </div>
    );
  }

  // =========================================================================
  // RENDER MODE 3: FULL OVERLAY DRAWER (Alt+A)
  // =========================================================================
  return (
    <div
      className={`flex flex-col overflow-hidden bg-[#0b0607]/95 text-[#efe6da] backdrop-blur-md ${
        isNative
          ? "h-screen w-screen rounded-xl border border-[#5c392a] shadow-2xl"
          : "mx-auto my-4 h-[min(760px,calc(100vh-32px))] w-[min(490px,calc(100vw-24px))] rounded-xl border border-[#5c392a] shadow-2xl"
      }`}
    >
      {resizeHandles}
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-[#2e1a1c] bg-[#12090a] px-3 py-2">
        <div className="pywebview-drag-region flex min-w-0 flex-1 cursor-grab items-center gap-2 active:cursor-grabbing">
          <GripVertical className="h-3.5 w-3.5 shrink-0 text-[#7d6862]" />
          <span className="truncate font-serif text-xs font-semibold tracking-wide text-[#dfba78]">
            {tr("Path of Assistant Overlay", "Overlay Path of Assistant")}
          </span>
          {clientLog?.zone && (
            <span className="flex min-w-0 items-center gap-1 truncate rounded border border-[#321e20] bg-[#190e10] px-1.5 py-0.5 text-[10.5px] text-[#d6c9bf]">
              <MapPin className="h-2.5 w-2.5 shrink-0 text-[#dfba78]" />
              <span className="truncate">{clientLog.zone}</span>
              {clientLog.area_level ? (
                <span className="font-mono text-[#dfba78]">L{clientLog.area_level}</span>
              ) : null}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => setMode("mini")}
            title="Réduire en mini HUD (Échap)"
            className="rounded p-1 text-[#9a8680] hover:bg-[#1e1012] hover:text-[#efe6da]"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          {isNative && (
            <button
              type="button"
              onClick={() => getBridge()?.close_overlay?.()}
              title="Fermer complètement l'overlay"
              className="rounded p-1 text-[#9a8680] hover:bg-rose-500/20 hover:text-rose-300"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Live PoB2 Stat Strip */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-[#241416] bg-[#0f0809] px-3 py-1.5">
        <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
          {pobOff?.dps ? (
            <span className="font-semibold text-[#f3cf88]">
              DPS {fmtCompact(pobOff.dps)}
            </span>
          ) : (
            <span className="text-[#8a7671]">{tr("No PoB2 build loaded", "Aucun build PoB2 chargé")}</span>
          )}
          {pobDef?.life ? (
            <span className="text-[#ef8a8a]">{tr("Life", "Vie")} {fmtCompact(pobDef.life)}</span>
          ) : null}
          {pobDef?.energy_shield ? (
            <span className="text-[#8fc7f8]">ES {fmtCompact(pobDef.energy_shield)}</span>
          ) : null}
          {pobDef?.ehp ? (
            <span className="text-[#d6c9bf]">EHP {fmtCompact(pobDef.ehp)}</span>
          ) : null}
        </div>
        <div className="flex items-center gap-1">
          {renderResBadge("F", pobRes?.fire, "text-[#f28c6b]")}
          {renderResBadge("C", pobRes?.cold, "text-[#7cc7f7]")}
          {renderResBadge("L", pobRes?.lightning, "text-[#f5db73]")}
          {renderResBadge("Ch", pobRes?.chaos, "text-[#d8b4fe]")}
        </div>
      </div>

      {renderLocalChanges()}

      {/* Navigation Tabs */}
      <div className="grid grid-cols-4 border-b border-[#2a1719] bg-[#110809] text-xs font-medium">
        {(
          [
            // LOCAL PATCH: interface haut - order asked by the user
            { id: "compare", label: tr("Item Compare", "Comparer"), icon: Swords },
            { id: "sell", label: "Ventes", icon: Coins }, // LOCAL PATCH: sale queue
            { id: "chat", label: tr("Quick AI", "IA rapide"), icon: MessageSquare },
            { id: "build", label: "Build & HUD", icon: Shield },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = drawerTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setDrawerTab(tab.id)}
              className={`flex items-center justify-center gap-1.5 border-b-2 py-2 transition ${
                active
                  ? "border-[#dfba78] bg-[#190e10] text-[#dfba78]"
                  : "border-transparent text-[#9d8a84] hover:text-[#efe6da]"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {statusNotice && (
        <div className="flex items-center gap-1.5 border-b border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-[11px] text-emerald-200">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          <span>{statusNotice}</span>
        </div>
      )}

      {/* TAB 1: ITEM COMPARE */}
      {drawerTab === "compare" && (
        <div className="flex-1 space-y-3 overflow-y-auto p-3">
          {renderComparisonCard()}

          {compareError && (
            <div className="rounded-md border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-200">
              {compareError}
            </div>
          )}

          <div className="rounded-lg border border-[#2c191b] bg-[#100809] p-2.5">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[11px] font-semibold text-[#c5b4ad]">
                {tr("Manual Ctrl+C Item Paste", "Coller un objet (Ctrl+C) à la main")}
              </span>
              <div className="flex items-center gap-2">
                {manualPaste && (
                  <button
                    type="button"
                    onClick={() => setManualPaste("")}
                    className="text-[11px] text-[#9b8984] hover:text-rose-200"
                  >
                    {tr("Clear", "Effacer")}
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleClipboardButton}
                  className="inline-flex items-center gap-1 text-[11px] text-[#dfba78] hover:underline"
                >
                  <Clipboard className="h-3 w-3" />
                  {tr("Read Clipboard", "Lire le presse-papiers")}
                </button>
              </div>
            </div>
            <textarea
              value={manualPaste}
              onChange={(e) => setManualPaste(e.target.value)}
              onPaste={(e) => {
                const pasted = e.clipboardData.getData("text");
                if (pasted.includes("--------")) {
                  window.setTimeout(() => handleManualCompare(pasted), 20);
                }
              }}
              placeholder={tr("Paste PoE 2 Ctrl+C item text here...", "Colle ici le texte copié (Ctrl+C) dans PoE 2...")}
              className="h-20 w-full resize-none rounded border border-[#351f21] bg-[#080405] p-2 font-mono text-[11px] text-[#e6dfd7] placeholder:text-[#6d5c57] focus:border-[#dfba78] focus:outline-none"
            />
            <button
              type="button"
              disabled={isComparing || !manualPaste.trim()}
              onClick={() => handleManualCompare(manualPaste)}
              className="mt-1.5 flex w-full items-center justify-center gap-1.5 rounded border border-[#4c2d23] bg-[#1a0e10] py-1.5 text-xs font-medium text-[#dfba78] transition hover:border-[#dfba78] disabled:opacity-50"
            >
              {isComparing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Swords className="h-3.5 w-3.5" />
              )}
              {tr("Compare Against Equipped Gear", "Comparer avec mon équipement")}
            </button>
          </div>
        </div>
      )}

      {/* TAB 2: QUICK AI CHAT */}
      {drawerTab === "chat" && (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex items-center justify-between gap-2 border-b border-[#241416] px-3 py-1.5">
            <span className="min-w-0 truncate text-[11px] text-[#9b8984]">
              {state?.active_session?.env_title || tr("No build loaded", "Aucun build chargé")}
            </span>
            <button
              type="button"
              disabled={isStreaming || isStartingChat}
              onClick={handleNewChat}
              title={tr("Start a new chat with the same build", "Nouvelle discussion avec le même build")}
              className="inline-flex shrink-0 items-center gap-1 rounded border border-[#543427] bg-[#1a0e10] px-2 py-1 text-[11px] font-medium text-[#dfba78] hover:border-[#dfba78] disabled:opacity-50"
            >
              {isStartingChat ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <MessageSquarePlus className="h-3 w-3" />
              )}
              {tr("New chat", "Nouvelle discussion")}
            </button>
          </div>
          <div ref={chatScrollRef} className="flex-1 space-y-2.5 overflow-y-auto p-3">
            {messages.length === 0 ? (
              <div className="space-y-2.5 pt-2">
                <p className="text-xs text-[#a69590]">
                  {tr(
                    "Ask the AI without Alt+Tabbing. Uses your active PoB2 build stats & Act resistance penalty automatically.",
                    "Pose ta question à l'IA sans quitter le jeu. Elle utilise les stats de ton build PoB2 et la pénalité de résistance de l'acte."
                  )}
                </p>
                <div className="grid gap-1.5">
                  {[
                    tr("What is my highest-impact gear upgrade right now?", "Quelle pièce d'équipement améliorer en priorité ?"),
                    tr(
                      "How should I cap my missing resistances without losing DPS?",
                      "Comment caper mes résistances manquantes sans perdre de DPS ?"
                    ),
                    tr(
                      "Which support gem swap gives the biggest damage boost?",
                      "Quelle gemme de soutien changer pour le plus gros gain de dégâts ?"
                    ),
                  ].map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => sendOverlayPrompt(q, false)}
                      className="rounded-md border border-[#331e20] bg-[#130a0b] px-2.5 py-2 text-left text-xs text-[#dfd3c8] transition hover:border-[#dfba78]/60 hover:bg-[#1a0e10]"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((m) => (
                <div
                  key={m.id}
                  className={`rounded-lg border px-3 py-2 text-xs ${
                    m.role === "user"
                      ? "ml-6 border-[#5c362a] bg-[#1d0f11] text-[#f5ece2]"
                      : "mr-2 border-[#2a1719] bg-[#110809] text-[#e6dfd7]"
                  }`}
                >
                  {m.role === "assistant" ? (
                    m.error ? (
                      <span className="text-rose-300">{m.error}</span>
                    ) : m.content ? (
                      <div className="prose prose-invert max-w-none text-xs leading-relaxed">
                        <MarkdownRenderer content={m.content} />
                      </div>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-[#a69590]">
                        <Loader2 className="h-3 w-3 animate-spin text-[#dfba78]" />
                        {tr("Thinking...", "Réflexion...")}
                      </span>
                    )
                  ) : (
                    <span>{m.content}</span>
                  )}
                </div>
              ))
            )}
          </div>

          <div className="border-t border-[#2a1719] bg-[#100809] p-2.5">
            {comparison && (
              <label className="mb-1.5 flex cursor-pointer items-center gap-1.5 text-[11px] text-[#b9a59e]">
                <input
                  type="checkbox"
                  checked={attachCompared}
                  onChange={(e) => setAttachCompared(e.target.checked)}
                  className="accent-[#dfba78]"
                />
                <span className="truncate">
                  {tr("Attach compared item:", "Joindre l'objet comparé :")}{" "}
                  <strong className="text-[#dfba78]">
                    {comparison.candidate.name || comparison.candidate.base_type}
                  </strong>
                </span>
              </label>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendOverlayPrompt(chatInput);
              }}
              className="flex items-center gap-1.5"
            >
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder={tr("Ask about your build, item, or passive...", "Une question sur ton build, un objet, un passif...")}
                className="min-w-0 flex-1 rounded-md border border-[#3a2224] bg-[#080405] px-2.5 py-2 text-xs text-[#efe6da] placeholder:text-[#705e59] focus:border-[#dfba78] focus:outline-none"
              />
              {isStreaming ? (
                <button
                  type="button"
                  onClick={() => {
                    if (turnIdRef.current) void stopChatTurn(turnIdRef.current);
                    abortRef.current?.abort();
                  }}
                  className="rounded-md border border-rose-500/50 bg-rose-600/20 p-2 text-rose-200 hover:bg-rose-600/30"
                  title={tr("Stop generation", "Arrêter")}
                >
                  <Square className="h-3.5 w-3.5" />
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!chatInput.trim()}
                  className="rounded-md border border-[#c94648] bg-[#9e2a2b] p-2 text-[#fff8f0] hover:bg-[#b83335] disabled:opacity-45"
                  title={tr("Send", "Envoyer")}
                >
                  <Send className="h-3.5 w-3.5" />
                </button>
              )}
            </form>
          </div>
        </div>
      )}

      {/* LOCAL PATCH: sale queue - TAB 4: VENTES */}
      {drawerTab === "sell" && (
        <div className="flex-1 space-y-3 overflow-y-auto p-3 text-xs">
          {renderPriceOff()}
          <div className="rounded-lg border border-[#4a3a22] bg-[#110809] p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-serif text-xs font-semibold text-[#dfba78]">Mode vente</span>
              <button
                type="button"
                disabled={sellBusy || !sellQueue}
                onClick={() => runSell(() => setSellMode(!sellQueue?.enabled))}
                className={`rounded-full border px-3 py-1 text-[11px] font-semibold transition disabled:opacity-50 ${
                  sellQueue?.enabled
                    ? "border-[#c9a646] bg-[#8a6a1f] text-[#fff8f0]"
                    : "border-[#3a2224] bg-[#160c0d] text-[#9d8a84] hover:text-[#efe6da]"
                }`}
              >
                {sellQueue?.enabled ? "Activé" : "Désactivé"}
              </button>
            </div>
            <p className="mt-2 text-[11px] leading-snug text-[#a89a85]">
              {sellQueue?.enabled
                ? "Chaque Ctrl+C en jeu ajoute l'objet ici et l'estime sur le marché, sans ouvrir la comparaison. Le raccourci de comparaison compare toujours."
                : "Active-le, puis survole chaque objet à vendre et fais Ctrl+C. Désactivé, Ctrl+C compare l'objet comme d'habitude."}
            </p>
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-[#c5b4ad]">
              {sellQueue?.items.length ?? 0} objet(s)
              {sellQueue && sellQueue.pending > 0 ? ` · ${sellQueue.pending} en cours d'estimation` : ""}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={sellBusy || !sellQueue?.items.length}
                onClick={() => runSell(refreshSellQueue)}
                className="flex items-center gap-1 rounded border border-[#3a2224] bg-[#160c0d] px-2 py-1 text-[11px] text-[#dfba78] hover:border-[#dfba78]/70 disabled:opacity-40"
                title="Relancer l'estimation de tous les objets"
              >
                <RefreshCw className="h-3 w-3" />
                Actualiser
              </button>
              <button
                type="button"
                disabled={sellBusy || !sellQueue?.items.length}
                onClick={() => runSell(clearSellQueue)}
                className="flex items-center gap-1 rounded border border-[#3a2224] bg-[#160c0d] px-2 py-1 text-[11px] text-[#9d8a84] hover:text-rose-200 disabled:opacity-40"
                title="Vider la liste"
              >
                <Trash2 className="h-3 w-3" />
                Vider
              </button>
            </div>
          </div>

          {sellError && (
            <div className="rounded-md border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-rose-200">{sellError}</div>
          )}

          {sellQueue && sellQueue.items.length === 0 && (
            <div className="rounded-md border border-dashed border-[#3a2224] px-3 py-4 text-center text-[11px] text-[#8a7066]">
              Aucun objet. Active le mode vente puis fais Ctrl+C sur les objets de ton inventaire.
            </div>
          )}

          <ul className="space-y-1.5">
            {sellQueue?.items.map((it) => {
              const r = it.result;
              const level = r?.verdict?.level;
              const levelClass =
                level === "high" || level === "sell"
                  ? "text-[#7fd17f]"
                  : level === "none"
                    ? "text-[#e07a7a]"
                    : "text-[#e8c66a]";
              const rarity = (it.rarity || "").toLowerCase();
              const nameClass = rarity.startsWith("uni")
                ? "text-[#d0884a]"
                : rarity.startsWith("rar")
                  ? "text-[#e8d36a]"
                  : rarity.startsWith("mag")
                    ? "text-[#8fa8ff]"
                    : "text-[#efe6da]";
              return (
                <li key={it.id} className="rounded-md border border-[#2c191b] bg-[#100809] px-2.5 py-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className={`truncate font-semibold ${nameClass}`}>{it.name}</div>
                      {it.base && <div className="truncate text-[10.5px] text-[#8a7066]">{it.base}</div>}
                    </div>
                    <button
                      type="button"
                      onClick={() => runSell(() => removeSellItem(it.id))}
                      className="shrink-0 rounded p-0.5 text-[#8a7066] hover:text-rose-300"
                      title="Retirer de la liste"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                  {it.status === "pending" && <div className="mt-1 text-[#8a7066]">En attente d'estimation…</div>}
                  {it.status === "pricing" && (
                    <div className="mt-1 flex items-center gap-1 text-[#c5b4ad]">
                      <Loader2 className="h-3 w-3 animate-spin" /> Estimation sur le marché…
                    </div>
                  )}
                  {it.status === "waiting" && <div className="mt-1 text-[#e8c66a]">{it.note}</div>}
                  {it.status === "error" && (
                    <div className="mt-1 text-[#e8c66a]">
                      {isPriceOffMessage(r?.message)
                        ? "Pas estimé : l'estimation des prix est coupée (voir en haut)."
                        : r?.message || "Prix impossible à estimer."}
                    </div>
                  )}
                  {it.status === "done" && r && (
                    <div className="mt-1 space-y-0.5">
                      <div className={`font-semibold ${levelClass}`}>{r.verdict?.label}</div>
                      {r.price ? (
                        <div className="text-[#efe6da]">
                          Typique : <strong>{r.price.median}</strong> {r.price.currency_fr || r.price.currency}
                          <span className="text-[#a89a85]"> · dès {r.price.min} · {r.total ?? 0} annonce(s)</span>
                        </div>
                      ) : (
                        r.verdict?.detail && <div className="text-[#a89a85]">{r.verdict.detail}</div>
                      )}
                      {r.url && (
                        <a
                          href={r.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-block text-[#dfba78] underline hover:text-[#f0d49a]"
                        >
                          Voir sur le site de trade
                        </a>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>

          <p className="text-[10.5px] leading-snug text-[#8a7066]">
            Prix demandés sur le site de trade (achat direct), pas des ventes conclues. La liste se vide quand
            l&apos;outil est fermé. Objets non identifiés : identifie-les puis refais Ctrl+C.
          </p>
        </div>
      )}

      {/* TAB 3: BUILD, CLIENT.TXT LOG & OVERLAY HUD SETTINGS */}
      {drawerTab === "build" && (
        <div className="flex-1 space-y-3 overflow-y-auto p-3 text-xs">
          {/* Active Build Session + 1-click PoB2 Sync */}
          <div className="rounded-lg border border-[#382123] bg-[#110809] p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="font-serif text-xs font-semibold text-[#dfba78]">
                {tr("Active Build Environment", "Build actif")}
              </span>
              <button
                type="button"
                disabled={isRefreshingPoB}
                onClick={handleRefreshPoB}
                className="inline-flex items-center gap-1 rounded border border-[#543427] bg-[#1a0e10] px-2 py-1 text-[11px] font-medium text-[#dfba78] hover:border-[#dfba78] disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${isRefreshingPoB ? "animate-spin" : ""}`} />
                {tr("Refresh PoB2", "Actualiser PoB2")}
              </button>
            </div>

            {confirmRefreshPoB && (
              <div className="mb-2 rounded border border-amber-500/40 bg-amber-500/10 p-2 text-[11px] leading-snug text-amber-200">
                {tr(
                  `This loads the build last saved in PoB2. If it is this character, it replaces ${localChanges.length} local change${
                    localChanges.length === 1 ? "" : "s"
                  }. Another character opens in its own chat.`,
                  `Charge le dernier build enregistré dans PoB2. Si c'est ce personnage, il remplace ${localChanges.length} modification${
                    localChanges.length === 1 ? " locale" : "s locales"
                  }. Un autre personnage s'ouvre dans sa propre discussion.`
                )}
                <div className="mt-1.5 flex gap-1.5">
                  <button
                    type="button"
                    onClick={runRefreshPoB}
                    className="rounded border border-amber-500/50 bg-amber-500/20 px-2 py-0.5 font-medium text-amber-100 hover:bg-amber-500/30"
                  >
                    {tr("Refresh", "Actualiser")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmRefreshPoB(false)}
                    className="rounded border border-[#3a2224] bg-[#140a0b] px-2 py-0.5 text-[#d6c9bf] hover:text-[#efe6da]"
                  >
                    {tr("Cancel", "Annuler")}
                  </button>
                </div>
              </div>
            )}

            {state?.sessions && state.sessions.length > 0 ? (
              <select
                value={selectedSessionId}
                onChange={(e) => handleSessionChange(e.target.value)}
                className="w-full rounded border border-[#362022] bg-[#090506] px-2 py-1.5 text-xs text-[#efe6da] focus:border-[#dfba78] focus:outline-none"
              >
                {state.sessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.env_title || s.title}
                  </option>
                ))}
              </select>
            ) : (
              <p className="text-[11px] text-[#9b8984]">
                {tr("Click", "Clique sur")} <strong>{tr("Refresh PoB2", "Actualiser PoB2")}</strong>{" "}
                {tr("or import a build in the main workspace.", "ou importe un build dans l'appli principale.")}
              </p>
            )}

            {state?.build?.keystones && state.build.keystones.length > 0 && (
              <div className="mt-2.5 flex flex-wrap gap-1">
                {state.build.keystones.map((k) => (
                  <span
                    key={k.name}
                    className="rounded border border-[#5c3d24] bg-[#1c130d] px-1.5 py-0.5 text-[10.5px] text-[#ecc681]"
                  >
                    {k.name}
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Client.txt Live Tracker */}
          <div className="rounded-lg border border-[#382123] bg-[#110809] p-3">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="flex items-center gap-1.5 font-serif text-xs font-semibold text-[#dfba78]">
                <MapPin className="h-3.5 w-3.5" />
                {tr("Live Client.txt Tracker", "Suivi Client.txt en direct")}
              </span>
              <span
                className={`rounded-full px-2 py-0.5 font-mono text-[10px] ${
                  clientLog?.found
                    ? "bg-emerald-500/15 text-emerald-300"
                    : "bg-zinc-700/30 text-zinc-400"
                }`}
              >
                {clientLog?.found ? tr("Connected", "Connecté") : tr("Not Found", "Introuvable")}
              </span>
            </div>

            {clientLog?.zone ? (
              <div className="mb-2 space-y-1 text-[11.5px]">
                <div className="flex items-center justify-between">
                  <span className="text-[#9e8a84]">{tr("Current Zone", "Zone actuelle")}</span>
                  <span className="font-medium text-[#efe6da]">
                    {clientLog.zone}
                    {clientLog.area_level ? tr(` (Area Lv ${clientLog.area_level})`, ` (niv. de zone ${clientLog.area_level})`) : ""}
                  </span>
                </div>
                {clientLog.character_level && (
                  <div className="flex items-center justify-between">
                    <span className="text-[#9e8a84]">{tr("Character", "Personnage")}</span>
                    <span className="font-medium text-[#dfba78]">
                      {clientLog.character_name} · {tr("Lv", "Niv.")} {clientLog.character_level}
                    </span>
                  </div>
                )}
              </div>
            ) : (
              <p className="mb-2 text-[11px] text-[#9b8984]">
                {tr("Reads PoE 2's", "Lit le fichier")} <code className="text-[#dfba78]">logs/Client.txt</code>{" "}
                {tr(
                  "in read-only mode to track your active zone & level-ups.",
                  "de PoE 2 en lecture seule pour suivre ta zone et tes montées de niveau."
                )}
              </p>
            )}

            <div className="flex gap-1.5">
              <input
                type="text"
                value={customLogPath}
                onChange={(e) => setCustomLogPath(e.target.value)}
                placeholder="C:\...\Path of Exile 2\logs\Client.txt"
                className="min-w-0 flex-1 rounded border border-[#321d1f] bg-[#080405] px-2 py-1 font-mono text-[10.5px] text-[#dcd1c7] placeholder:text-[#665651] focus:border-[#dfba78] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => updatePref({ client_txt_path: customLogPath })}
                className="shrink-0 rounded border border-[#4c2d23] bg-[#1a0e10] px-2 py-1 text-[11px] font-medium text-[#dfba78] hover:border-[#dfba78]"
              >
                {tr("Set", "Valider")}
              </button>
            </div>
          </div>

          {/* Overlay Behavior & Hotkeys */}
          <div className="space-y-2.5 rounded-lg border border-[#382123] bg-[#110809] p-3">
            <div className="font-serif text-xs font-semibold text-[#dfba78]">
              {tr("Overlay Controls", "Réglages de l'overlay")}
            </div>

            <label className="flex cursor-pointer items-center justify-between gap-2">
              <span className="text-[#d6c9bf]">{tr("Auto-Compare on PoE 2 Ctrl+C", "Comparer à chaque Ctrl+C dans PoE 2")}</span>
              <input
                type="checkbox"
                checked={prefs.auto_compare_clipboard}
                onChange={(e) => updatePref({ auto_compare_clipboard: e.target.checked })}
                className="accent-[#dfba78]"
              />
            </label>

            <label className="flex cursor-pointer items-center justify-between gap-2">
              <span className="text-[#d6c9bf]">{tr("Auto-Hide outside Path of Exile 2", "Masquer hors de Path of Exile 2")}</span>
              <input
                type="checkbox"
                checked={prefs.auto_hide_outside_poe2}
                onChange={(e) => updatePref({ auto_hide_outside_poe2: e.target.checked })}
                className="accent-[#dfba78]"
              />
            </label>

            <div>
              <div className="mb-1 flex items-center justify-between text-[11px] text-[#b4a19b]">
                <span>{tr("Overlay Opacity", "Opacité de l'overlay")}</span>
                <span className="font-mono text-[#dfba78]">
                  {Math.round(prefs.opacity * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.4}
                max={1}
                step={0.02}
                value={prefs.opacity}
                onChange={(e) => handleOpacityChange(parseFloat(e.target.value))}
                className="w-full cursor-pointer accent-[#dfba78]"
              />
            </div>

            {/* LOCAL PATCH: resizable panels */}
            {isNative && panelSizes && (
              <div className="space-y-2 rounded border border-[#3a2620] bg-black/20 p-2">
                {(
                  [
                    ["drawer", "Taille du volet"],
                    ["compare", "Taille de la comparaison"],
                  ] as [PanelMode, string][]
                ).map(([panel, title]) => (
                  <div key={panel} className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] text-[#b4a19b]">
                      <span>{title}</span>
                      <button
                        type="button"
                        onClick={() => handlePanelReset(panel)}
                        className="rounded border border-[#4c2d23] px-1.5 py-0.5 text-[10px] text-[#dfba78] hover:border-[#dfba78]"
                      >
                        Par défaut
                      </button>
                    </div>
                    {(["width", "height"] as const).map((dim) => {
                      const [min, max] = PANEL_LIMITS[panel][dim === "width" ? "w" : "h"];
                      return (
                        <div key={dim}>
                          <div className="flex items-center justify-between text-[10px] text-[#8f7e78]">
                            <span>{dim === "width" ? "Largeur" : "Hauteur"}</span>
                            <span className="font-mono text-[#dfba78]">{panelSizes[panel][dim]} px</span>
                          </div>
                          <input
                            type="range"
                            min={min}
                            max={max}
                            step={10}
                            value={panelSizes[panel][dim]}
                            onChange={(e) => handlePanelSize(panel, dim, parseInt(e.target.value, 10))}
                            className="w-full cursor-pointer accent-[#dfba78]"
                          />
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>
            )}

            {isNative && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#d6c9bf]">{tr("Drawer key", "Touche du panneau")}</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={isCapturingKey ? stopKeyCapture : startKeyCapture}
                    title={tr(
                      "Click, then press the key you want (Ctrl/Alt/Shift combos work). Esc cancels.",
                      "Clique, puis appuie sur la touche voulue (Ctrl/Alt/Maj acceptés). Échap annule."
                    )}
                    className={`min-w-[84px] rounded border px-2 py-1 font-mono text-[11px] font-semibold transition ${
                      isCapturingKey
                        ? "animate-pulse border-[#dfba78] bg-[#2a1a12] text-[#fff7ef]"
                        : "border-[#4c2d23] bg-[#1a0e10] text-[#dfba78] hover:border-[#dfba78]"
                    }`}
                  >
                    {isCapturingKey ? tr("Press a key…", "Appuie sur une touche…") : drawerKey}
                  </button>
                  {drawerKey !== '"' && !isCapturingKey && (
                    <button
                      type="button"
                      onClick={resetDrawerKey}
                      title={tr('Reset to the default " key', 'Revenir à la touche " par défaut')}
                      className="rounded border border-[#382123] px-1.5 py-1 text-[10.5px] text-[#8f7a74] hover:border-[#dfba78] hover:text-[#dfba78]"
                    >
                      {tr("Reset", "Par défaut")}
                    </button>
                  )}
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-1.5 pt-1 font-mono text-[10.5px] text-[#b29e98]">
              <div className="rounded border border-[#291719] bg-[#0b0607] px-2 py-1">
                <strong className="text-[#dfba78]">{drawerKey}</strong> {tr("Toggle Drawer", "Ouvrir/fermer le panneau")}
              </div>
              <div className="rounded border border-[#291719] bg-[#0b0607] px-2 py-1">
                <strong className="text-[#dfba78]">Ctrl+C</strong> {tr("Auto Compare", "Comparer")}
              </div>
              <div className="rounded border border-[#291719] bg-[#0b0607] px-2 py-1">
                <strong className="text-[#dfba78]">{tr("Esc", "Échap")}</strong> {tr("Mini HUD", "Mini HUD")}
              </div>
              <div className="rounded border border-[#291719] bg-[#0b0607] px-2 py-1">
                <strong className="text-[#dfba78]">×</strong> {tr("Quit Overlay", "Quitter l'overlay")}
              </div>
            </div>

            {isNative && (
              <div className="flex gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => updatePref({ click_through: true })}
                  className="flex flex-1 items-center justify-center gap-1 rounded border border-[#4c2d23] bg-[#190e10] py-1.5 text-[11px] font-medium text-[#dfba78] hover:border-[#dfba78]"
                >
                  <Lock className="h-3 w-3" />
                  {tr("Lock Mini HUD", "Verrouiller le mini HUD")}
                </button>
                <button
                  type="button"
                  onClick={() => getBridge()?.close_overlay?.()}
                  className="flex items-center justify-center gap-1 rounded border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-[11px] font-medium text-rose-200 hover:bg-rose-500/25"
                >
                  {prefs.auto_hide_outside_poe2 ? (
                    <EyeOff className="h-3 w-3" />
                  ) : (
                    <Eye className="h-3 w-3" />
                  )}
                  {tr("Quit Overlay", "Quitter l'overlay")}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Footer */}
      <div className="flex items-center justify-between gap-2 border-t border-[#2e1a1c] bg-[#100809] px-3 py-2">
        <span className="truncate font-mono text-[10px] text-[#8a7671]">
          {drawerKey} {tr("Drawer", "panneau")} · Ctrl+C {tr("Compare", "comparer")} · {tr("Esc Mini", "Échap mini")}
        </span>
      </div>
    </div>
  );
}
