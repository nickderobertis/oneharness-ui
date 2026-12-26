export const conversationLabelLimits = {
  maxCount: 20,
  maxLength: 64,
} as const;

export type {
  Conversation,
  ConversationAgentEvent,
  ConversationToolEvent,
  ConversationTurn,
  ConversationUsage,
} from "@oneharness-ui/conversation-history";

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
