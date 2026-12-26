# Conversation history rules

- This source ships inside the published `@oneharness/ui`: keep it free of runtime
  dependencies, Node APIs, `@oneharness/sdk` and the IPC validators.
- Declare only the record fields the mapping reads. The bridge's typecheck holds them, and
  the known-field list, against the pinned SDK's `HistoryRecord`.
