import { createContext, useContext } from "react";
import type { Action } from "../server/actions.ts";
import type { OfficeState, SessionInfo } from "../server/types.ts";
import type { BoardId, DesignId, StyleId } from "../world/designs.ts";
import type { Stage } from "../world/stage.ts";

export type AppearanceTab = "building" | "team" | "board" | "floors";
export type SessionPreset = "psychologist-batch" | "profile-bank" | "choose-path" | "publish-kit";

/** What the panel on the right can show. */
export type View =
  | { at: "person"; name: string }
  | { at: "screen"; name: string }
  | { at: "message"; id: string }
  | { at: "updates"; onBoard?: true }
  | { at: "board" }
  | { at: "appearance"; tab?: AppearanceTab }
  | { at: "start" | "new-build" | "continue" | "read" | "log" | "sessions" | "session" | "raise" | "wrap-up" | "stop" }
  | { at: "builds" | "research" | "ideas" | "pipeline" | "gcal" | "youtube" | "account-teams" | "creator-bible" | "topics" | "new-topic" | "team" | "team-config" | "keys" | "costs" | "rules" | "automatic" | "tools" | "instructions" }
  | { at: "idea-bank"; ideaId?: string }
  | {
      at: "start-on";
      topic: string;
      initialNote?: string;
      ideaId?: string;
      defaultMode?: "paths" | "questions";
      preset?: SessionPreset;
      presetTitle?: string;
      suggestedUsd?: number;
    }
  | { at: "continue-one"; session: string }
  | { at: "notes" | "experiments" | "direction" | "schedule-on"; topic: string }
  | { at: "build" | "preview"; name: string }
  | { at: "answer"; name: string; kind: "approve" | "change" | "more"; approved: boolean }
  | { at: "rules-of"; role: string }
  | { at: "page"; title: string; query: Record<string, string> };

export interface OfficeTools {
  stage: Stage;
  state: OfficeState;
  /** The session of now, also while an older one is watched. */
  session: SessionInfo | null;
  go(view: View): void;
  swap(view: View): void;
  back(): void;
  /** Send an action and show what happened. Resolves to false when it failed. */
  act(action: Action, after?: "close" | "stay" | "back"): Promise<boolean>;
  /** Non-blocking background save for instant optimistic drag-and-drop UI (returns false and shows error notice if save fails). */
  actOptimistic(action: Action): Promise<boolean>;
  busy: boolean;
  watch(session: string): Promise<void>;
  /** Puts the cursor where messages to the team are written. */
  compose(): void;
  /** Flies the 3D camera straight to the interactive left-wall Post-it Corkboard. */
  zoomPostIts?(): void;
  design: DesignId;
  setDesign(design: DesignId): void;
  style: StyleId;
  setStyle(style: StyleId): void;
  boardLook: BoardId;
  setBoardLook(look: BoardId): void;
  showStreetInside: boolean;
  setShowStreetInside(show: boolean): void;
}

const Context = createContext<OfficeTools | null>(null);
export const OfficeProvider = Context.Provider;

export function useOffice(): OfficeTools {
  const tools = useContext(Context);
  if (!tools) throw new Error("used outside the office");
  return tools;
}

export function useOptionalOffice(): OfficeTools | null {
  return useContext(Context);
}
