import type {
  Conversation as HistoryConversation,
  ConversationTurn as HistoryConversationTurn,
} from "@oneharness-ui/conversation-history";

export const conversationLabelLimits = {
  maxCount: 20,
  maxLength: 64,
} as const;

export type {
  ConversationAgentEvent,
  ConversationToolEvent,
  ConversationUsage,
} from "@oneharness-ui/conversation-history";

/** One file of a change. The caller maps its own data onto this display type. */
export interface FileChange {
  added?: number | undefined;
  /** Why the file's content is not shown, in words. */
  omitted?: string | undefined;
  oldPath?: string | undefined;
  path: string;
  removed?: number | undefined;
  /** `added`, `removed`, `renamed` and `modified` have their own look; any other is shown as is. */
  status: string;
}

/** The files that changed at one moment of a turn. */
export interface FileChangeSummary {
  added: number;
  /** ISO time of the change. */
  at?: string | undefined;
  /** What ran at the time. */
  during?: string | undefined;
  files: FileChange[];
  /** How many files changed, which may be more than `files` lists. */
  filesTotal: number;
  id: string;
  removed: number;
  /** Why the change itself could not be read, in words. */
  unavailable?: string | undefined;
}

export interface ConversationTurn extends HistoryConversationTurn {
  fileChanges?: FileChangeSummary[] | undefined;
  /** The turn's name in the timeline, in place of the harness name. */
  label?: string | undefined;
}

export interface Conversation extends Omit<HistoryConversation, "turns"> {
  turns: ConversationTurn[];
}

export interface ConversationSummary {
  harnesses: string[];
  historyLabels?: Record<string, string> | undefined;
  id: string;
  labels?: string[] | undefined;
  name: string;
  project: string;
  running?: true | undefined;
  startedAt: string;
  turnCount: number;
}

/**
 * A location within one conversation. `toolCallId` takes precedence over `eventIndex`, which takes
 * precedence over `part`; with none of them, or one naming nothing in the turn, the turn is focused.
 */
export interface ConversationFocus {
  turnId: string;
  toolCallId?: string;
  eventIndex?: number;
  /** A part of the turn that is not an indexed item. */
  part?: "prompt" | "answer" | "end";
}
