"use client";

import { ArrowLeft, ArrowUp, BookOpen, Building2, CalendarDays, Clapperboard, Download, Home, KeyRound, Lightbulb, Maximize2, Menu as MenuIcon, Minimize2, Moon, Palette, Pause, Play, RefreshCw, Scan, ShieldAlert, SlidersHorizontal, Sun, Volume2, VolumeX, X, type LucideIcon } from "lucide-react";
import { Component, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { MENUS, PLACES } from "../../src/cli/live/menu.ts";
import { Scene } from "../scene/Scene.tsx";
import type { Thing } from "../scene/Room.tsx";
import type { Action } from "../server/actions.ts";
import type { FeedItem, OfficeState, SessionInfo } from "../server/types.ts";
import { boardOf, designOf, styleOf, type BoardId, type DesignId, type StyleId } from "../world/designs.ts";
import { hourIn, isDark, lightAt, MIDNIGHT, NOON } from "../world/light.ts";
import { Stage, type Replay, type Seen } from "../world/stage.ts";
import { readState, readStory, send, subscribeMomentum, type MomentumCue } from "./api.ts";
import { clock, day, minutes, Portrait, RoleIcon, usd, usdShort } from "./bits.tsx";
import { ROLE_COLORS } from "../world/look.ts";
import { OfficeProvider, useOffice, type OfficeTools, type View } from "./context.ts";
import { personNameEs, stepTextEs, t } from "./es.ts";
import { BoardHud } from "./BoardHud.tsx";
import { describeCurrentContext, HelpLens } from "./HelpLens.tsx";
import { MicButton } from "./Mic.tsx";
import { Opening } from "./Opening.tsx";
import { Panel, titleOf } from "./Panel.tsx";
import { PinBoardHud } from "./PinBoardHud.tsx";
import { PoEQuestTracker, StudioGuideNpc } from "./QuestHud.tsx";
import { isGuestBrowserSession, RemoteLoginModal, wipeGuestBrowserSession } from "./RemoteLogin.tsx";
import { SITE } from "./site.ts";
import { isSoundOn, playClick, playPurr, playQuestAdvance, playSave, setSoundOn } from "./sound.ts";

const ACTIVE_POLL_MS = 3_000;
const IDLE_POLL_MS = 8_000;
const OFFLINE_RETRY_MS = 2_500;
/** How much room the sheets at the sides take, with the space around them. */
const SIDE = 312;
const PANEL = 456;

/** The keyboard goes on where the owner looks. */
const takeFocus = (el: HTMLElement | null) => el?.focus({ preventScroll: true });

function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (changed) => {
      const m = matchMedia(query);
      m.addEventListener("change", changed);
      return () => m.removeEventListener("change", changed);
    },
    () => matchMedia(query).matches,
  );
}

/** The light follows the clock, unless the owner chose day or night. */
function useLight(replayAt: number | null, timeZone: string) {
  const [chosen, setChosen] = useState(() => localStorage.getItem("office light"));
  const [clockAt, setClockAt] = useState(() => Date.now());
  useEffect(() => {
    if (replayAt !== null) return;
    const t = setInterval(() => setClockAt(Date.now()), 60_000);
    return () => clearInterval(t);
  }, [replayAt]);
  const at = replayAt ?? clockAt;
  const step = replayAt !== null ? 20 : 4;
  const hour = chosen === "day" ? NOON : chosen === "night" ? MIDNIGHT : Math.floor(hourIn(timeZone, at) * step) / step;
  const light = useMemo(() => lightAt(hour), [hour]);
  const dark = isDark(light);
  useEffect(() => {
    document.documentElement.dataset.light = dark ? "night" : "day";
  }, [dark]);
  const turn = () => {
    const next = dark ? "day" : "night";
    // Back to the clock as soon as it says the same.
    const same = isDark(lightAt(hourIn(timeZone, at))) === (next === "night");
    if (same) localStorage.removeItem("office light");
    else localStorage.setItem("office light", next);
    setChosen(same ? null : next);
  };
  return { light, dark, turn };
}

export function Office() {
  const [stage] = useState(() => Object.assign(new Stage(), { shut: true }));
  const [, changed] = useState(0);
  const redraw = useCallback(() => changed((n) => n + 1), []);
  const [views, setViews] = useState<View[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [design, setDesignState] = useState<DesignId>(() => designOf(localStorage.getItem("office design")));
  const setDesign = useCallback((next: DesignId) => {
    localStorage.setItem("office design", next);
    setDesignState(next);
  }, []);
  const [style, setStyleState] = useState<StyleId>(() => styleOf(localStorage.getItem("office style")));
  const setStyle = useCallback((next: StyleId) => {
    localStorage.setItem("office style", next);
    setStyleState(next);
  }, []);
  const [boardLook, setBoardLookState] = useState<BoardId>(() => boardOf(localStorage.getItem("office board")));
  const setBoardLook = useCallback((next: BoardId) => {
    localStorage.setItem("office board", next);
    setBoardLookState(next);
  }, []);
  const [showStreetInside, setShowStreetInsideState] = useState<boolean>(() => localStorage.getItem("office street inside") !== "0");
  const setShowStreetInside = useCallback((next: boolean) => {
    localStorage.setItem("office street inside", next ? "1" : "0");
    setShowStreetInsideState(next);
  }, []);
  const [sound, setSound] = useState(() => isSoundOn());
  const toggleSound = () => {
    const next = !sound;
    setSoundOn(next);
    setSound(next);
    if (next) playClick();
  };
  const [notice, setNotice] = useState<{ text: string; wrong: boolean; momentum?: MomentumCue } | null>(null);
  const lastMomentum = useRef<MomentumCue | null>(null);
  const [offline, setOffline] = useState<string | null>(null);
  const [browserOnline, setBrowserOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine));
  const [busy, setBusy] = useState(false);
  const [moved, setMoved] = useState(false);
  const [retroFocus, setRetroFocus] = useState(false);
  const [boardFocus, setBoardFocus] = useState(false);
  const [ideasFocus, setIdeasFocus] = useState(false);
  const [boardMessageId, setBoardMessageId] = useState<string | null>(null);
  const [boardDossierOpen, setBoardDossierOpen] = useState(false);
  const [helpLens, setHelpLens] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [manualKeysRequested, setManualKeysRequested] = useState(false);
  const [seenMsgId, setSeenMsgId] = useState<string | null>(() => localStorage.getItem("office seen msg"));
  const markMessageSeen = useCallback((id: string | undefined | null) => {
    if (!id) return;
    localStorage.setItem("office seen msg", id);
    setSeenMsgId(id);
  }, []);
  const [home, setHome] = useState(0);
  const small = useMedia("(max-width: 820px)");
  const narrow = useMedia("(max-width: 1180px)");
  const still = useMedia("(prefers-reduced-motion: reduce)");
  const [entrance, setEntrance] = useState(true);
  const [drawn, setDrawn] = useState(false);
  const near = useRef(0);
  const autoPromptedVault = useRef(false);
  const ready = useCallback(() => setDrawn(true), []);
  const enter = useCallback(() => stage.open(), [stage]);
  const entered = useCallback(() => setEntrance(false), []);
  const ask = useRef<() => Promise<void>>(async () => {});

  // Detect browser/network connectivity drops immediately (essential both locally and when hosted on Vercel).
  useEffect(() => {
    const onOnline = () => {
      setBrowserOnline(true);
      void ask.current();
    };
    const onOffline = () => setBrowserOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  // Keep a 0-traffic presence connection open so `--auto-close` shuts down `node.exe` cleanly 12s after the window closes (never while minimized),
  // and immediately trigger a state check if the server disconnects or comes back online.
  useEffect(() => {
    if (SITE || typeof EventSource === "undefined") return;
    const es = new EventSource("/api/presence");
    es.onopen = () => void ask.current();
    es.onerror = () => void ask.current();
    return () => es.close();
  }, []);

  useEffect(
    () =>
      subscribeMomentum((cue) => {
        lastMomentum.current = cue;
        stage.nudgeAgent(cue.role, cue.text);
      }),
    [stage],
  );

  // Ask what is new, faster while a jornada runs and gentler while resting.
  useEffect(() => {
    const stop = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last: Promise<void> = Promise.resolve();
    let hadOffline = false;
    const once = async () => {
      const prevVersion = stage.version;
      try {
        const state = await readState(stage.state?.session?.id ?? null, stage.seq, stage.seen, stop.signal);
        if (stop.signal.aborted) return;
        stage.receive(state);
        if (hadOffline) {
          hadOffline = false;
          setOffline(null);
        }
        if (stage.version !== prevVersion) redraw();
      } catch (e) {
        if (stop.signal.aborted) return;
        hadOffline = true;
        setOffline((e as Error).message);
        redraw();
      }
    };
    const now = () => (last = last.then(once));
    const again = () => {
      clearTimeout(timer);
      if (document.hidden) return;
      void now().then(() => {
        if (stop.signal.aborted) return;
        const delay = hadOffline ? OFFLINE_RETRY_MS : stage.session?.running ? ACTIVE_POLL_MS : IDLE_POLL_MS;
        timer = setTimeout(again, delay);
      });
    };
    ask.current = now;
    again();
    document.addEventListener("visibilitychange", again);
    return () => {
      stop.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", again);
    };
  }, [stage, redraw]);

  useEffect(() => {
    if (!notice || notice.wrong) return;
    const t = setTimeout(() => setNotice(null), 9_000);
    return () => clearTimeout(t);
  }, [notice]);

  const { state } = stage;
  const back = useCallback(() => (playClick(), setViews((v) => v.slice(0, -1))), []);
  const open = useCallback((view: View) => (playClick(), setRetroFocus(false), setBoardFocus(false), setIdeasFocus(false), setBoardDossierOpen(false), setViews([view])), []);

  // On a freshly formatted/cloned local PC without channels or GitHub token, open the GitHub permission & restore panel automatically once.
  useEffect(() => {
    if (SITE || autoPromptedVault.current) return;
    if (state?.vault?.needsRestore && !state.vault.hasToken) {
      autoPromptedVault.current = true;
      setViews([{ at: "keys" }]);
    }
  }, [state?.vault?.needsRestore, state?.vault?.hasToken]);
  const swap = useCallback((next: View) => setViews((all) => [...all.slice(0, -1), next]), []);
  const toggle = useCallback((next: View) => {
    playClick();
    setRetroFocus(false);
    setBoardFocus(false);
    setIdeasFocus(false);
    setBoardDossierOpen(false);
    setViews((prev) => {
      const matches = (v: View | undefined): boolean => {
        if (!v) return false;
        if (next.at === "person") {
          return (v.at === "person" || v.at === "screen") && v.name === next.name;
        }
        if (v.at !== next.at) return false;
        if (next.at === "screen") return (v as { name: string }).name === next.name;
        if (next.at === "message") return (v as { id: string }).id === next.id;
        if (next.at === "notes") return (v as { topic: string }).topic === next.topic;
        return true;
      };
      const current = prev.at(-1);
      const first = prev[0];
      return matches(current) || (prev.length === 1 && matches(first)) ? [] : [next];
    });
  }, []);

  const zoomToPostIts = useCallback(() => {
    playClick();
    setRetroFocus(false);
    setBoardFocus(false);
    setBoardDossierOpen(false);
    setViews([]);
    if (stage.outside) stage.setOutside(false);
    setIdeasFocus(true);
    setHome((n) => n + 1);
  }, [stage]);

  const zoomToBoard = useCallback(() => {
    playClick();
    setRetroFocus(false);
    setIdeasFocus(false);
    setViews([]);
    if (stage.outside) stage.setOutside(false);
    setBoardMessageId(null);
    setBoardDossierOpen(false);
    setBoardFocus(true);
    setHome((n) => n + 1);
    const lastOwnerMsg = stage.history.findLast((f) => Boolean(f.headline) && !f.to && f.who !== "You");
    if (lastOwnerMsg) markMessageSeen(lastOwnerMsg.id);
  }, [stage, markMessageSeen]);

  const act = useCallback(async (action: Action, after: "close" | "stay" | "back" = "close"): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    setNotice(null);
    try {
      lastMomentum.current = null;
      const said = await send(action);
      const cue = lastMomentum.current as MomentumCue | null;
      lastMomentum.current = null;
      await ask.current();
      if (cue?.advance) playQuestAdvance();
      else playSave();
      setNotice({ text: said, wrong: false, ...(cue ? { momentum: cue } : {}) });
      if (after === "close") setViews([]);
      if (after === "back") back();
      return true;
    } catch (e) {
      setNotice({ text: (e as Error).message, wrong: true });
      return false;
    } finally {
      setBusy(false);
    }
  }, [busy, back]);

  const actOptimistic = useCallback(async (action: Action): Promise<boolean> => {
    try {
      lastMomentum.current = null;
      const said = await send(action);
      const cue = lastMomentum.current as MomentumCue | null;
      lastMomentum.current = null;
      void ask.current();
      if (cue?.advance) playQuestAdvance();
      else playSave();
      setNotice({ text: said, wrong: false, ...(cue ? { momentum: cue } : {}) });
      return true;
    } catch (e) {
      setNotice({ text: (e as Error).message, wrong: true });
      return false;
    }
  }, []);

  const switchChannel = (topicId: string) => {
    if (state?.topic?.name === topicId) return;
    setRetroFocus(false);
    setBoardFocus(false);
    setIdeasFocus(false);
    setBoardDossierOpen(false);
    setBoardMessageId(null);
    stage.previewTopic(topicId);
    redraw();
    void send({ action: "switch-topic", topic: topicId })
      .then(() => ask.current())
      .catch((e) => setNotice({ text: (e as Error).message, wrong: true }));
  };

  const watch = useCallback(async (id: string) => {
    setBusy(true);
    setNotice(null);
    try {
      stage.watch(await readStory(id));
      setViews([]);
    } catch (e) {
      setNotice({ text: (e as Error).message, wrong: true });
    } finally {
      setBusy(false);
      redraw();
    }
  }, [stage, redraw]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (helpLens) {
          playClick();
          setHelpLens(false);
          return;
        }
        if (guideOpen) {
          playClick();
          setGuideOpen(false);
          return;
        }
        if (boardDossierOpen) {
          playClick();
          setBoardDossierOpen(false);
          return;
        }
        if (views.length > 0) return back();
        if (boardFocus || ideasFocus || retroFocus) {
          playClick();
          setBoardFocus(false);
          setIdeasFocus(false);
          setRetroFocus(false);
          setBoardMessageId(null);
          setHome((n) => n + 1);
        }
        return;
      }
      if (e.key === "F1") {
        e.preventDefault();
        playClick();
        setGuideOpen(false);
        setHelpLens((v) => !v);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest?.("input, textarea, select, [contenteditable]")) return;
      if (e.key === "1") {
        e.preventDefault();
        if (ideasFocus) {
          playClick();
          setIdeasFocus(false);
          setHome((n) => n + 1);
        } else {
          zoomToPostIts();
        }
      }
      else if (e.key === "2") (e.preventDefault(), toggle({ at: "pipeline" }));
      else if (e.key === "3") (e.preventDefault(), toggle({ at: "read" }));
      else if (e.key === "4") (e.preventDefault(), toggle({ at: "research" }));
      else if (e.key === "5") (e.preventDefault(), toggle({ at: "team" }));
      else if (e.key === " ") (e.preventDefault(), setRetroFocus(false), setBoardFocus(false), setIdeasFocus(false), setBoardDossierOpen(false), setBoardMessageId(null), setHome((n) => n + 1));
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [back, toggle, zoomToPostIts, views.length, boardFocus, ideasFocus, boardDossierOpen, retroFocus, helpLens, guideOpen]);

  const view = views.at(-1) ?? null;
  const studioWide = view?.at === "idea-bank" || view?.at === "pipeline";
  const screenWide = view?.at === "screen";
  const readerWide =
    view?.at === "message" ||
    view?.at === "updates" ||
    view?.at === "read" ||
    view?.at === "notes" ||
    view?.at === "creator-bible" ||
    (view?.at === "page" && ["note", "brief", "report", "instructions", "direction"].includes(view.query.name ?? ""));
  const formWide =
    view?.at === "start" ||
    view?.at === "start-on" ||
    view?.at === "continue-one" ||
    view?.at === "raise" ||
    view?.at === "direction";
  const widePanel = studioWide || readerWide || screenWide;
  const screenOrPrePanel = screenWide || (view?.at === "page" && !readerWide);
  const panelWidth = studioWide
    ? expanded
      ? 1040
      : 740
    : screenWide
      ? expanded
        ? 1120
        : Math.min(760, Math.round(innerWidth * 0.48))
      : readerWide
        ? expanded
          ? 980
          : 660
        : screenOrPrePanel
          ? 860
          : formWide
            ? 560
            : PANEL;
  const [dock, setDock] = useState(130);
  const composer = useRef<HTMLTextAreaElement>(null);
  const { light, dark, turn } = useLight(stage.replay?.at ?? null, state?.timeZone ?? "UTC");
  // Evening golden-hour light outside during the day so the building windows and street look warm and alive.
  const daylight = useMemo(() => (light.night > 0.4 ? light : lightAt(17.1)), [light]);
  const measure = useCallback((el: HTMLElement | null) => {
    if (!el) return;
    const sizes = new ResizeObserver(() => setDock(el.offsetHeight));
    sizes.observe(el);
    return () => sizes.disconnect();
  }, []);
  const insets = useMemo(
    () => (small ? { top: 150, right: 0, bottom: view ? innerHeight * 0.6 : dock + 70, left: 0 } : { top: 26, right: view ? Math.min(panelWidth, innerWidth * 0.55) : 14, bottom: dock + 28, left: view && narrow ? 14 : SIDE }),
    [small, narrow, view !== null, panelWidth, dock],
  );

  const session = state?.session ?? null;
  const running = session?.running ?? false;
  const go = useCallback((v: View) => setViews((all) => [...all, v]), []);
  const compose = useCallback(() => {
    setViews([]);
    composer.current?.focus();
  }, []);
  const things = useMemo<Record<Thing, string>>(
    () => ({
      door: running ? t(MENUS.session) : t(MENUS.start),
      board: "Tablero del estudio",
      shelf: "Memoria y notas del equipo",
      ideas: "Muro de Post-its (Ideas)",
      safe: "Gastos y límites",
      phone: running ? t(PLACES.tell.label) : t(MENUS.read),
      retro: "Rincón gamer CRT",
      ori: "Ori",
      teepee: "Tipi de Ori",
      scratcher: "Rascador de Ori",
      perch: "Stand de pared de Ori",
    }),
    [running],
  );

  const tools = useMemo<OfficeTools | null>(
    () =>
      state
        ? {
            stage,
            state,
            session,
            go,
            swap,
            back,
            act,
            actOptimistic,
            busy,
            watch,
            compose,
            zoomPostIts: zoomToPostIts,
            design,
            setDesign,
            style,
            setStyle,
            boardLook,
            setBoardLook,
            showStreetInside,
            setShowStreetInside,
          }
        : null,
    [
      stage,
      state,
      session,
      go,
      swap,
      back,
      act,
      actOptimistic,
      busy,
      watch,
      compose,
      zoomToPostIts,
      design,
      setDesign,
      style,
      setStyle,
      boardLook,
      setBoardLook,
      showStreetInside,
      setShowStreetInside,
    ],
  );

  // At the same place in both, so that it goes on when the office appears behind it.
  const door = entrance && <Opening known={state !== null} drawn={drawn} still={still} problem={state ? null : offline} near={near} onOpen={enter} onDone={entered} />;
  if (!state || !tools) {
    return (
      <>
        {null}
        {door}
      </>
    );
  }
  const onThing = (thing: Thing) => {
    const notes = session?.topic ?? state.topic?.name;
    if (thing === "ori") {
      playPurr();
      setNotice({ text: stage.world.ori.pet(), wrong: false });
      return;
    }
    if (thing === "teepee") {
      playPurr();
      setNotice({ text: stage.world.ori.goTo("teepee"), wrong: false });
      return;
    }
    if (thing === "scratcher") {
      playPurr();
      setNotice({ text: stage.world.ori.goTo("scratch"), wrong: false });
      return;
    }
    if (thing === "perch") {
      playPurr();
      setNotice({ text: stage.world.ori.goTo("perch"), wrong: false });
      return;
    }
    if (thing === "retro") {
      playClick();
      setViews([]);
      setBoardFocus(false);
      setIdeasFocus(false);
      setBoardDossierOpen(false);
      if (retroFocus) {
        setRetroFocus(false);
        setHome((n) => n + 1);
      } else {
        setRetroFocus(true);
        setHome((n) => n + 1);
      }
      return;
    }
    if (thing === "door") toggle({ at: running ? "session" : "start" });
    else if (thing === "board") {
      playClick();
      if (boardFocus) {
        setBoardFocus(false);
        setBoardDossierOpen(false);
        setBoardMessageId(null);
        setViews([]);
        setHome((n) => n + 1);
      } else {
        setRetroFocus(false);
        setIdeasFocus(false);
        setViews([]);
        setBoardMessageId(null);
        setBoardDossierOpen(false);
        setBoardFocus(true);
        setHome((n) => n + 1);
      }
    }
    else if (thing === "shelf") notes && toggle({ at: "notes", topic: notes });
    else if (thing === "ideas") {
      if (ideasFocus) {
        playClick();
        setIdeasFocus(false);
        setViews([]);
        setHome((n) => n + 1);
      } else {
        zoomToPostIts();
      }
    }
    else if (thing === "safe") toggle({ at: "costs" });
    else if (running) compose();
    else toggle({ at: "read" });
  };
  const onEmptyClick = () => {
    if (boardDossierOpen) {
      playClick();
      setBoardDossierOpen(false);
      return;
    }
    if (views.length > 0) {
      if (state.vault?.needsRestore && !state.vault.hasToken && views[0]?.at === "keys") return;
      playClick();
      setViews([]);
      return;
    }
    if (boardFocus || ideasFocus || retroFocus) {
      playClick();
      setBoardFocus(false);
      setIdeasFocus(false);
      setRetroFocus(false);
      setBoardMessageId(null);
      setHome((n) => n + 1);
    }
  };
  const chosen = view?.at === "person" || view?.at === "screen" ? view.name : null;
  // The camera goes to a person who was chosen, and stays there while their computer is open.
  const visited = chosen !== null && views.some((v) => v.at === "person" && v.name === chosen) ? chosen : null;
  const atBoard = boardFocus && !view && !stage.outside;
  const atIdeas = ideasFocus && !view && !stage.outside;
  const facing = atBoard || view?.at === "board" || views.some((v) => v.at === "updates" && v.onBoard);
  const powerOut = Boolean(offline) || !browserOnline;
  const outageText = !browserOnline
    ? "⚡ Sin conexión a internet — el estudio quedó en pausa y a oscuras hasta recuperar señal."
    : offline
      ? "⚡ Sin conexión con el servidor — el estudio quedó en pausa y a oscuras hasta reconectar."
      : null;

  return (
    <>
      <OfficeProvider value={tools}>
        <main className="office" data-panel={view !== null} data-help-lens={helpLens} data-power-out={powerOut} style={{ "--dock": `${dock}px`, "--panel-w": view ? `${panelWidth + 18}px` : "0px" } as CSSProperties}>
          <NoPicture>
            <Scene
              stage={stage}
              insets={insets}
              light={light}
              daylight={daylight}
              design={design}
              style={style}
              boardLook={boardLook}
              showStreetInside={showStreetInside}
              floorId={state.topic?.name ?? "oiga-esto"}
              floorTitle={state.topic?.title ?? "EverLoop Studio"}
              timeZone={state.timeZone}
              chosen={visited}
              openScreen={view?.at === "screen" ? view.name : null}
              facing={facing}
              atBoard={atBoard}
              atIdeas={atIdeas}
              boardDossierOpen={boardDossierOpen}
              boardSelectedId={boardMessageId}
              atRetro={retroFocus && !view}
              still={still}
              powerOut={powerOut}
              things={things}
              home={home}
              onMoved={setMoved}
              onChoose={(name) => toggle({ at: "person", name })}
              onFloor={(floorId) => {
                playClick();
                switchChannel(floorId);
                stage.setOutside(false);
                redraw();
              }}
              onThing={onThing}
              onInspectBoard={() => (playClick(), setBoardDossierOpen(true))}
              onComputer={(name) => toggle({ at: "screen", name })}
              onMessage={(id) => toggle({ at: "message", id })}
              onEmptyClick={onEmptyClick}
              onChange={redraw}
              onReady={ready}
            />
          </NoPicture>
          {narrow && !small && view && (
            <button
              type="button"
              className="menu-peek"
              title="Mostrar menú lateral (Esc)"
              onClick={() => (playClick(), setViews([]))}
            >
              <MenuIcon size={16} strokeWidth={1.9} aria-hidden />
              Menú del estudio
            </button>
          )}
          <div className="top-tools">
            {(moved || retroFocus || boardFocus || ideasFocus) && !widePanel && !screenOrPrePanel && (
              <button
                type="button"
                className="whole"
                title="Atajo: barra espaciadora (o clic de nuevo en el tablero)"
                onClick={() => {
                  playClick();
                  setRetroFocus(false);
                  setBoardFocus(false);
                  setIdeasFocus(false);
                  setBoardDossierOpen(false);
                  setBoardMessageId(null);
                  setHome((n) => n + 1);
                }}
              >
                <Scan size={16} strokeWidth={1.8} aria-hidden />
                {stage.outside ? "Centrar edificio" : boardFocus ? "Alejar del tablero" : ideasFocus ? "Alejar de post-its" : retroFocus ? "Alejar del rincón gamer" : "Mostrar toda la oficina"}
              </button>
            )}
            {!view && (
              <div className="skyline-zone">
                <div className="skyline-bar" data-outside={stage.outside} role="toolbar" aria-label="Vista exterior y estética">
                  <button
                    type="button"
                    aria-pressed={stage.outside}
                    title={stage.outside ? "Entrar al estudio" : "Edificio y calle"}
                    onClick={() => {
                      playClick();
                      setRetroFocus(false);
                      setBoardFocus(false);
                      setIdeasFocus(false);
                      setBoardDossierOpen(false);
                      stage.setOutside(!stage.outside);
                      setMoved(false);
                      redraw();
                    }}
                  >
                    {stage.outside ? <Home size={14} strokeWidth={1.85} aria-hidden /> : <Building2 size={14} strokeWidth={1.85} aria-hidden />}
                    <span>{stage.outside ? "Entrar al estudio" : "Edificio y calle"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => open({ at: "appearance", tab: stage.outside ? "building" : "team" })}
                    title="Cambiar edificio exterior, personajes y tablero"
                  >
                    <Palette size={14} strokeWidth={1.85} aria-hidden />
                    <span>Estética</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          <aside className="side" aria-label="El equipo y su trabajo">
            <header>
              <div>
                {state.channels && state.channels.length >= 2 ? (
                  <div className="channel-switcher" role="group" aria-label="Cambiar canal activo en 1 clic">
                    {state.channels.map((ch) => {
                      const active = state.topic?.name === ch.id;
                      return (
                        <button
                          type="button"
                          key={ch.id}
                          data-ch={ch.id}
                          aria-pressed={active}
                          disabled={active}
                          title={active ? `Canal activo: ${ch.label}` : `Cambiar a ${ch.label}`}
                          onClick={() => (playClick(), switchChannel(ch.id))}
                        >
                          <i aria-hidden />
                          {ch.label.toUpperCase()}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <span className="brand-mark">
                    <b>OIGA ESTO</b> · <i>ZORAKD</i>
                  </span>
                )}
                <h1>{stage.session ? stage.session.title : (state.topic?.title ?? "EverLoop")}</h1>
                <Status stage={stage} state={state} powerOut={powerOut} />
              </div>
              <div className="head-actions">
                <button type="button" className="plain" aria-label={sound ? "Silenciar sonidos" : "Activar sonidos"} title={sound ? "Silenciar sonidos" : "Activar sonidos"} onClick={toggleSound}>
                  {sound ? <Volume2 size={17} strokeWidth={1.7} aria-hidden /> : <VolumeX size={17} strokeWidth={1.7} aria-hidden />}
                </button>
                <button type="button" className="plain" aria-label={dark ? "Cambiar a modo día" : "Cambiar a modo noche"} title={dark ? "Cambiar a modo día" : "Cambiar a modo noche"} onClick={turn}>
                  {dark ? <Sun size={18} strokeWidth={1.7} aria-hidden /> : <Moon size={18} strokeWidth={1.7} aria-hidden />}
                </button>
              </div>
            </header>
            {SITE && isGuestBrowserSession() && (
              <div style={{ padding: "0 14px 8px" }}>
                <button
                  type="button"
                  className="wide"
                  style={{
                    background: "rgba(224, 138, 60, 0.16)",
                    border: "1px solid rgba(224, 138, 60, 0.45)",
                    color: "#f4b36c",
                    fontSize: 12.5,
                    fontWeight: 620,
                    padding: "8px 10px",
                  }}
                  title="Borra todas tus llaves, canales e ideas guardadas en este navegador"
                  onClick={() => void wipeGuestBrowserSession()}
                >
                  <ShieldAlert size={14} aria-hidden />
                  Equipo prestado · Cerrar y limpiar
                </button>
              </div>
            )}
            <Attention
              state={state}
              replay={stage.replay}
              busy={busy}
              onSetupTeam={(topic) => void act({ action: "update-team", topic }, "stay")}
              onAnswer={(name) => open({ at: "build", name })}
              onOpenKeys={() => {
                if (SITE && state.vault?.needsRestore && !state.vault.hasToken) {
                  setManualKeysRequested(false);
                  setViews([]);
                } else {
                  open({ at: "keys" });
                }
              }}
              onRestoreVault={() => void act({ action: "restore-vault" }, "stay")}
            />
            <Team people={stage.people} chosen={chosen} powerOut={powerOut} onChoose={(name) => toggle({ at: "person", name })} />
            <nav aria-label="Menú">
              <Item
                icon={Lightbulb}
                label="Muro de ideas"
                shortcut="1"
                on={atIdeas || views[0]?.at === "idea-bank"}
                onClick={() => {
                  if (atIdeas) {
                    playClick();
                    setIdeasFocus(false);
                    setHome((n) => n + 1);
                  } else if (views[0]?.at === "idea-bank") {
                    playClick();
                    setViews([]);
                  } else {
                    zoomToPostIts();
                  }
                }}
              />
              <Item icon={CalendarDays} label="Pipeline y calendario" shortcut="2" on={views[0]?.at === "pipeline"} onClick={() => toggle({ at: "pipeline" })} />
              <Item icon={BookOpen} label={t(MENUS.read)} shortcut="3" on={views[0]?.at === "read"} onClick={() => toggle({ at: "read" })} />
              <Item icon={Clapperboard} label="Canales" shortcut="4" on={views[0]?.at === "research"} onClick={() => toggle({ at: "research" })} />
              <Item icon={SlidersHorizontal} label={t(MENUS.team)} shortcut="5" on={views[0]?.at === "team"} badge={state.waiting.length} onClick={() => toggle({ at: "team" })} />
            </nav>
            <Money state={state} watched={stage.replay?.session ?? null} onOpen={() => toggle({ at: "costs" })} />
          </aside>

          {!view && !atBoard && !atIdeas && !stage.replay && !stage.outside && (
            <PoEQuestTracker
              stage={stage}
              state={state}
              onZoomPostIts={zoomToPostIts}
              onZoomBoard={zoomToBoard}
              onOpenView={open}
            />
          )}

          {!entrance && !stage.replay && (
            <>
              <StudioGuideNpc
                stage={stage}
                state={state}
                open={guideOpen}
                onOpenChange={(next) => {
                  if (next) setHelpLens(false);
                  setGuideOpen(next);
                }}
                hideTrigger
                hasRightPanel={view !== null}
                currentScreen={describeCurrentContext({
                  view,
                  atIdeas,
                  atBoard,
                  atRetro: retroFocus && !view,
                  outside: stage.outside,
                  state,
                })}
                onZoomPostIts={zoomToPostIts}
                onZoomBoard={zoomToBoard}
                onOpenView={open}
              />
              <HelpLens
                active={helpLens}
                onToggle={() => {
                  setGuideOpen(false);
                  setHelpLens((v) => !v);
                }}
                view={view}
                atIdeas={atIdeas}
                atBoard={atBoard}
                atRetro={retroFocus && !view}
                outside={stage.outside}
                state={state}
                onOpenGuide={() => {
                  setHelpLens(false);
                  setGuideOpen((g) => !g);
                }}
              />
            </>
          )}

          {atIdeas ? (
            <PinBoardHud
              topic={state.topic?.name ?? "oiga-esto"}
              onZoomOut={() => {
                playClick();
                setIdeasFocus(false);
                setHome((n) => n + 1);
              }}
              onOpenView={open}
            />
          ) : atBoard ? (
            <BoardHud
              stage={stage}
              topic={state.topic?.name}
              running={running}
              timeZone={state.timeZone}
              boardLook={boardLook}
              selectedId={boardMessageId}
              dossierOpen={boardDossierOpen}
              onDossierOpen={setBoardDossierOpen}
              onSelectId={setBoardMessageId}
              onBoardLook={setBoardLook}
              onZoomOut={() => {
                playClick();
                setBoardDossierOpen(false);
                setBoardFocus(false);
                setBoardMessageId(null);
                setHome((n) => n + 1);
              }}
              onReplyInComposer={() => {
                playClick();
                setBoardDossierOpen(false);
                setBoardFocus(false);
                setTimeout(() => composer.current?.focus(), 40);
              }}
              onStartWithNote={(targetTopic, headlineTitle) =>
                open({ at: "start-on", topic: targetTopic, preset: "choose-path", presetTitle: headlineTitle })
              }
              onOpenPipeline={() => open({ at: "pipeline" })}
              onOpenIdeaBank={() => open({ at: "idea-bank" })}
              onStartSession={() => open({ at: "start" })}
              measureRef={measure}
            />
          ) : (
            <section className="console" data-live={running || stage.replay !== null} ref={measure} aria-label="Hablar con el equipo">
              <Latest
                stage={stage}
                timeZone={state.timeZone}
                seenId={seenMsgId}
                onMessage={(id) => {
                  markMessageSeen(id);
                  open({ at: "message", id });
                }}
                onAll={() => {
                  const lastOwnerMsg = stage.history.findLast((f) => Boolean(f.headline) && !f.to && f.who !== "You");
                  if (lastOwnerMsg) markMessageSeen(lastOwnerMsg.id);
                  open({ at: "updates" });
                }}
              />
              {stage.replay ? (
                <Player stage={stage} replay={stage.replay} timeZone={state.timeZone} redraw={redraw} />
              ) : running ? (
                <Composer key={session!.id} field={composer} onSession={() => open({ at: "session" })} />
              ) : (
                <SmartStarts
                  state={state}
                  onOpen={open}
                  onAct={act}
                  onMarkLatestSeen={() => {
                    const lastOwnerMsg = stage.history.findLast((f) => Boolean(f.headline) && !f.to && f.who !== "You");
                    if (lastOwnerMsg) markMessageSeen(lastOwnerMsg.id);
                  }}
                />
              )}
            </section>
          )}

          {(notice || outageText || state.problem) && (
            <div
              className="notice"
              data-wrong={notice ? notice.wrong : true}
              data-power-out={!notice && Boolean(outageText)}
              data-has-momentum={Boolean(notice?.momentum)}
              role="status"
            >
              <div className="notice-stack">
                <p>{notice?.text ?? outageText ?? state.problem}</p>
                {notice?.momentum && (
                  <p className="notice-momentum" style={{ "--role": ROLE_COLORS[notice.momentum.role] } as CSSProperties}>
                    <span className="notice-role-dot" aria-hidden>
                      <RoleIcon role={notice.momentum.role} size={11} />
                    </span>
                    <b>
                      {notice.momentum.role === "manager"
                        ? "Showrunner"
                        : notice.momentum.role === "researcher"
                          ? "Investigador"
                          : notice.momentum.role === "designer"
                            ? "Guionista"
                            : "Director Creativo"}
                      :
                    </b>{" "}
                    {notice.momentum.text}
                  </p>
                )}
              </div>
              {notice && (
                <button type="button" className="plain" aria-label="Cerrar este mensaje" onClick={() => setNotice(null)}>
                  <X size={18} aria-hidden />
                </button>
              )}
            </div>
          )}

          {view && (
            <aside className="panel" data-wide={widePanel} data-form={formWide} data-reader={readerWide} data-expanded={widePanel && expanded} aria-label={titleOf(view, tools)}>
              <header>
                {views.length > 1 && (
                  <button type="button" className="plain" aria-label="Volver" onClick={back}>
                    <ArrowLeft size={19} strokeWidth={1.8} aria-hidden />
                  </button>
                )}
                <h2>{titleOf(view, tools)}</h2>
                {widePanel && (
                  <button type="button" className="plain" aria-label={expanded ? "Vista normal" : "Expandir panel"} title={expanded ? "Vista normal" : "Expandir panel"} onClick={() => (playClick(), setExpanded((e) => !e))}>
                    {expanded ? <Minimize2 size={17} strokeWidth={1.8} aria-hidden /> : <Maximize2 size={17} strokeWidth={1.8} aria-hidden />}
                  </button>
                )}
                <button type="button" className="plain" aria-label="Cerrar" onClick={() => (playClick(), setViews([]))}>
                  <X size={19} strokeWidth={1.8} aria-hidden />
                </button>
              </header>
              {/* A new view starts at its top, with empty fields. */}
              <div className="body" key={`${views.length} ${JSON.stringify(view)}`} tabIndex={-1} ref={takeFocus}>
                <Panel view={view} />
              </div>
            </aside>
          )}
          {SITE && !entrance && state.vault?.needsRestore && !state.vault.hasToken && !manualKeysRequested && (
            <RemoteLoginModal
              onUnlocked={() => ask.current()}
              onManualKeys={() => {
                setManualKeysRequested(true);
                setViews([{ at: "keys" }]);
              }}
            />
          )}
        </main>
      </OfficeProvider>
      {door}
    </>
  );
}

function Item({ icon: Icon, label, shortcut, on, badge, onClick }: { icon: LucideIcon; label: string; shortcut?: string; on: boolean; badge?: number; onClick(): void }) {
  return (
    <button type="button" aria-pressed={on} title={shortcut ? `${label} (tecla ${shortcut})` : label} onClick={onClick}>
      <Icon size={18} strokeWidth={1.7} aria-hidden />
      <span>{label}</span>
      {badge ? <b aria-label={`${badge} pendientes`}>{badge}</b> : shortcut ? <kbd className="nav-kbd" aria-hidden>{shortcut}</kbd> : null}
    </button>
  );
}

function Status({ stage: { session: s, replay }, state: { timeZone }, powerOut }: { stage: Stage; state: OfficeState; powerOut?: boolean }) {
  if (powerOut) return <p data-power-out>Sin servicio · Estudio en pausa</p>;
  if (replay) return <p>Viendo de nuevo la jornada del {day(replay.from, timeZone)}</p>;
  if (!s) return <p>El equipo aún no ha arrancado</p>;
  if (s.running) return <p data-running>Trabajando hace {minutes(s.workedMs)}</p>;
  return (
    <p>
      {s.ending.charAt(0).toUpperCase()}
      {s.ending.slice(1)}, {day(s.createdAt, timeZone)}
    </p>
  );
}

function Attention({
  state,
  replay,
  busy,
  onSetupTeam,
  onAnswer,
  onOpenKeys,
  onRestoreVault,
}: {
  state: OfficeState;
  replay: Replay | null;
  busy: boolean;
  onSetupTeam(topic: string): void;
  onAnswer(name: string): void;
  onOpenKeys(): void;
  onRestoreVault(): void;
}) {
  if (replay || (!state.waiting.length && !state.attention)) return null;
  const canQuickProvision = Boolean(state.topic && state.attention && /Anthropic|actualizará gratis/i.test(state.attention));
  const needsVault = Boolean(state.vault?.needsRestore);
  return (
    <div className="attention">
      {state.waiting.map((name) => (
        <button type="button" key={name} onClick={() => onAnswer(name)}>
          El plan de {name} espera tu respuesta
        </button>
      ))}
      {state.attention && <p>{state.attention}</p>}
      {needsVault && (
        state.vault?.hasToken ? (
          <button type="button" className="attention-cta" disabled={busy} onClick={onRestoreVault}>
            <Download size={13} aria-hidden />
            {busy ? "Restaurando estudio..." : "Restaurar estudio privado ahora"}
          </button>
        ) : (
          <button type="button" className="attention-cta" disabled={busy} onClick={onOpenKeys}>
            <KeyRound size={13} aria-hidden />
            Conectar GitHub y restaurar estudio
          </button>
        )
      )}
      {canQuickProvision && state.topic && (
        <button type="button" className="attention-cta" disabled={busy} onClick={() => onSetupTeam(state.topic!.name)}>
          <RefreshCw size={13} aria-hidden />
          {busy ? "Subiendo equipo..." : "Dejar equipo listo ahora (gratis, $0)"}
        </button>
      )}
    </div>
  );
}

function shortTitle(raw: string, max = 32): string {
  const clean = raw.trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const sp = cut.lastIndexOf(" ");
  return `${(sp > max * 0.55 ? cut.slice(0, sp) : cut).trimEnd()}…`;
}

/** Contextual primary action ("Botón A") tied directly to the creator's #1 active mission, plus clean secondary actions. */
function SmartStarts({
  state,
  onOpen,
  onAct,
  onMarkLatestSeen,
}: {
  state: OfficeState;
  onOpen(view: View): void;
  onAct(action: Action, after?: "close" | "stay" | "back"): Promise<boolean>;
  onMarkLatestSeen(): void;
}) {
  const topic = state.topic?.name;
  const topQuest = state.quests?.find((q) => Boolean(q.ideaId) && (q.tier === "main" || q.tier === "secondary"));

  if (!topic || !topQuest?.ideaId) {
    return (
      <div className="starts">
        <button type="button" className="primary" onClick={() => onOpen({ at: "start" })}>
          {t(MENUS.start)}
        </button>
        {state.canContinue && (
          <button type="button" onClick={() => onOpen({ at: "continue" })}>
            {t(PLACES.continue.label)}
          </button>
        )}
      </div>
    );
  }

  const piece = shortTitle(topQuest.title, 30);
  const stage = topQuest.stage ?? "idea";

  const primaryLabel =
    stage === "premise"
      ? `✦ Elegir camino · ${piece}`
      : stage === "script"
        ? `🎬 Escaleta · ${piece}`
        : stage === "rundown"
          ? `🎥 Ya grabé · ${piece}`
          : stage === "edit"
            ? `✨ Kit + Portada · ${piece}`
            : `▶ Trabajar en · ${piece}`;

  const runPrimary = () => {
    onMarkLatestSeen();
    if (stage === "rundown") {
      void onAct({ action: "update-idea", topic, id: topQuest.ideaId!, status: "filmed", stage: "edit", promoteFirst: true }, "stay");
      return;
    }
    if (stage === "edit") {
      onOpen({ at: "start-on", topic, ideaId: topQuest.ideaId, preset: "publish-kit" });
      return;
    }
    onOpen({ at: "start-on", topic, ideaId: topQuest.ideaId, defaultMode: "paths" });
  };

  return (
    <div className="starts">
      <button type="button" className="primary" title={`${topQuest.objective} — ${topQuest.title}`} onClick={runPrimary}>
        {primaryLabel}
      </button>
      <button type="button" onClick={() => onOpen({ at: "start" })}>
        Otra jornada…
      </button>
      {state.canContinue && (
        <button type="button" onClick={() => onOpen({ at: "continue" })}>
          {t(PLACES.continue.label)}
        </button>
      )}
    </div>
  );
}

/** What was said last (prioritizing messages addressed directly to the creator). */
function Latest({
  stage,
  timeZone,
  seenId,
  onMessage,
  onAll,
}: {
  stage: Stage;
  timeZone: string;
  seenId: string | null;
  onMessage(id: string): void;
  onAll(): void;
}) {
  const last =
    stage.history.findLast((f): f is FeedItem & { headline: string } => Boolean(f.headline) && (!f.to || f.who === "You")) ??
    stage.history.findLast((f): f is FeedItem & { headline: string } => Boolean(f.headline));
  if (!last) return null;
  const cleanHeadline = last.headline.replace(/\/mnt\/memory\/[a-z0-9_-]+\//gi, "/");
  const isForOwner = !last.to && last.who !== "You";
  const unread = isForOwner && seenId !== last.id;
  return (
    <div className="latest" data-unread={unread}>
      <button type="button" onClick={() => onMessage(last.id)}>
        <span>
          {unread && <i className="latest-unread-dot" aria-label="Entrega nueva sin leer" />}
          <b>{last.to ? `${personNameEs(last.who)} → ${personNameEs(last.to)}` : personNameEs(last.who)}</b>
          {isForOwner && <em className="latest-pill">{unread ? "Nueva entrega" : "Para ti"}</em>}
          <time>{clock(last.at, timeZone)}</time>
        </span>
        {cleanHeadline}
      </button>
      <button type="button" className="all" onClick={onAll}>
        Conversación
      </button>
    </div>
  );
}

/** A message to the manager, typed right here. */
function Composer({ field, onSession }: { field: React.RefObject<HTMLTextAreaElement | null>; onSession(): void }) {
  const { session, act, busy } = useOffice();
  const [text, setText] = useState("");
  const [now, setNow] = useState(false);
  const ready = text.trim() !== "" && !busy;
  const say = async () => {
    if (!ready || !session) return;
    if (await act({ action: "tell", session: session.id, text, now }, "stay")) {
      setText("");
      setNow(false);
    }
  };
  return (
    <form className="composer" onSubmit={(e) => (e.preventDefault(), void say())}>
      <div>
        <textarea
          ref={field}
          rows={1}
          aria-label={t(PLACES.tell.label)}
          placeholder={t(PLACES.tell.label)}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            void say();
          }}
        />
        <MicButton compact label="Dictar mensaje al equipo" onText={(spoken) => setText((prev) => (prev.trim() ? `${prev.trim()} ${spoken}` : spoken))} />
        <button type="submit" className="send" aria-label="Enviar" aria-disabled={!ready}>
          <ArrowUp size={18} strokeWidth={2.2} aria-hidden />
        </button>
      </div>
      <footer>
        <label>
          <input type="checkbox" checked={now} onChange={(e) => setNow(e.target.checked)} />
          <span>Interrumpir al equipo para que lo lea ya</span>
        </label>
        <button type="button" onClick={onSession}>
          {t(MENUS.session)}
        </button>
      </footer>
    </form>
  );
}

function Money({ state: { session, money }, watched, onOpen }: { state: OfficeState; watched: SessionInfo | null; onOpen(): void }) {
  if (!money) return null;
  const cost = !watched && session?.running && session.costUsd !== null && session.capUsd ? { spent: session.costUsd, cap: session.capUsd } : null;
  return (
    <button type="button" className="money" onClick={onOpen} aria-label="Gastos y límites">
      <span className="money-kicker">Gastos y límites</span>
      {watched && watched.costUsd !== null && (
        <span className="spent">
          <b>{usd(watched.costUsd)}</b> en esta jornada
        </span>
      )}
      {cost && (
        <>
          <span className="spent">
            <b>{usd(cost.spent)}</b> de {usdShort(cost.cap)}
          </span>
          <span className="bar" data-high={cost.spent / cost.cap > 0.8}>
            <i style={{ width: `${Math.min(100, (cost.spent / cost.cap) * 100)}%` }} />
          </span>
          {session!.lastsMs !== null && <span className="lasts">Alcanza para ~{minutes(session!.lastsMs)} más</span>}
        </>
      )}
      <span className="limit" data-over={money.todayUsd > money.dailyUsd}>
        <span>Hoy</span>
        <span>
          <b>{usd(money.todayUsd)}</b> de {usdShort(money.dailyUsd)}
        </span>
      </span>
      <span className="limit">
        <span>Este mes</span>
        <span>
          <b>{usd(money.monthUsd)}</b> de {usdShort(money.monthlyUsd)}
        </span>
      </span>
    </button>
  );
}

const STATE_TEXT = { working: "Trabajando", waiting: "Esperando al equipo", done: "Descansando" };
export const doingOf = (p: Seen) => {
  if (p.stopped) return "Detenido en el tope";
  if (p.state === "working" && p.doing) {
    const es = stepTextEs(p.doing);
    return es.charAt(0).toUpperCase() + es.slice(1);
  }
  return STATE_TEXT[p.state];
};

function Team({ people, chosen, powerOut, onChoose }: { people: Seen[]; chosen: string | null; powerOut?: boolean; onChoose(name: string): void }) {
  // Who is at work comes first. Everyone else keeps their order.
  const sorted = people.toSorted((a, b) => Number(b.role === "manager") - Number(a.role === "manager") || Number(a.state === "done") - Number(b.state === "done"));
  return (
    <ul className="team" aria-label="El equipo">
      {sorted.map((p) => (
        <li key={p.name}>
          <button
            type="button"
            aria-pressed={p.name === chosen}
            data-state={powerOut ? "asleep" : p.state}
            style={{ "--role": ROLE_COLORS[p.role] } as CSSProperties}
            onClick={() => onChoose(p.name)}
          >
            <Portrait name={p.name} role={p.role} state={powerOut ? "asleep" : p.state} size={38} />
            <span className="team-copy">
              <b>{personNameEs(p.name)}</b>
              <small>{powerOut ? "En pausa · Sin servicio" : doingOf(p)}</small>
            </span>
            <span className="team-role-icon" aria-hidden>
              <RoleIcon role={p.role} size={15} />
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** For a session that is watched again. */
function Player({ stage, replay, timeZone, redraw }: { stage: Stage; replay: Replay; timeZone: string; redraw(): void }) {
  // The time runs on without anything happening, so the slider asks for it.
  useEffect(() => {
    const t = setInterval(redraw, 250);
    return () => clearInterval(t);
  }, [redraw]);
  const { at, from, to, playing, speed } = replay;
  return (
    <section className="player" aria-label="Ver de nuevo">
      <button type="button" className="send" aria-label={playing ? "Pausar" : "Reproducir"} onClick={() => (stage.play(!playing), redraw())}>
        {playing ? <Pause size={17} fill="currentColor" strokeWidth={0} aria-hidden /> : <Play size={17} fill="currentColor" strokeWidth={0} aria-hidden />}
      </button>
      <time>{clock(at, timeZone)}</time>
      <input type="range" aria-label="Momento de la jornada" min={from} max={to} step={1000} value={at} style={{ "--done": `${((at - from) / Math.max(1, to - from)) * 100}%` } as CSSProperties} onChange={(e) => (stage.seek(Number(e.target.value)), redraw())} />
      <div className="speeds" role="group" aria-label="Velocidad">
        {[1, 2, 4].map((n) => (
          <button type="button" key={n} aria-pressed={speed === n} onClick={() => (stage.speed(n), redraw())}>
            {n}x
          </button>
        ))}
      </div>
      <button type="button" onClick={() => (stage.backToNow(), redraw())}>
        Volver al presente
      </button>
    </section>
  );
}

/** Without 3D graphics everything else still works. */
class NoPicture extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? <p className="unseen">Este navegador no pudo dibujar la oficina en 3D. El equipo y los menús siguen funcionando normal.</p> : this.props.children;
  }
}
