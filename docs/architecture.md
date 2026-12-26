# Architecture decisions

## Contract ownership

oneharness owns its run and history contracts. The local bridge imports
`HistoryRecord`, `RunOptions`, and runtime validation through
`@oneharness/sdk`; this repository does not generate or hand-maintain those
types. A small Zod protocol represents only UI needs and is independently
validated at HTTP/Tauri IPC ingress and egress.

SDK validation intentionally happens after the real CLI reads JSONL. Unknown
properties allowed by the upstream schema are retained as structured data;
known optional reasoning/thinking is shown only when present. Status strings
have a forward-compatible default, structured detail is serialized as text,
and usage properties preserve three distinct states: absent, `null`
(unreported), and measured zero.

## Privilege boundary

The static webview has no filesystem or shell capability. It can call one fixed
Tauri command, which size-limits opaque JSON and launches the bundled
`oneharness-ui-bridge`; Rust owns no oneharness contract. The bridge validates
one newline-delimited request, then invokes processes with argv arrays and
`shell: false`. It returns normalized, sanitized errors and does not log
prompts, answers, reasoning, or environment values.

Desktop production uses that process-local, scoped sidecar transport. Browser
development and web mode use HTTP adapters backed by the same `BridgeService`.
Web mode serves the static export and bridge routes from one origin, binds only
to loopback unless the operator explicitly selects a private LAN address, and
rejects missing, non-private, or cross-origin browser mutation requests. Its
ephemeral HTTP access token gates both UI and bridge routes, while its separate
bridge capability remains only in server memory. The development
adapter establishes its capability in a short-lived
`HttpOnly`/`SameSite=Strict` cookie and checks it again at the service layer.
Both adapters bound the bytes read from the request stream; no bridge secret is
present in browser JavaScript.

The bridge first uses an explicit `ONEHARNESS_BIN`, then the SDK's packaged CLI
binary bundled beside it, then the SDK's package-resolved CLI. Config/history
resolution is otherwise delegated to oneharness. Continuation forces parallel run mode
because a native resume ID belongs to one harness and cannot use a fallback
selection; every other discovered setting remains available.

## Monorepo direction

- `packages/browser-test-env`: the browser preload every DOM test suite loads.
- `packages/conversation-history`: the one mapping from oneharness history records to the
  conversation the UI shows, dependency-free. The bridge calls it and `packages/ui` publishes it.
- `packages/ipc-contract`: shared application protocol, no product imports.
- `packages/oneharness-bridge`: local privilege/SDK boundary.
- `apps/conversation-ui`: static UI, imports feature public surfaces only.
- `apps/desktop-shell`: Tauri capability and packaging, no contracts.
- `apps/conversation-ui-e2e`: browser journeys against the built static export,
  run in Chromium and WebKit (Chromium alone on Windows).
- `apps/desktop-shell-e2e`: native journeys against the packaged desktop build.
- `apps/conversation-ui-visual`: the screencomp visual-docs capture; its inputs
  are what the captures render, so CI captures only when it is affected.

Nx owns the project graph and delegates targets to Bun, Biome, Next, and Cargo.
A deterministic boundary checker prevents feature/package dependency reversal.
