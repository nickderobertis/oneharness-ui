set dotenv-load := false
set shell := ["bash", "-cu"]
set windows-shell := ["sh", "-cu"]

default:
    @echo "Run 'just --list' to see available commands."

bootstrap:
    @./scripts/run-quiet.sh "bootstrap" "Install the pinned tools in .tool-versions, then rerun 'just bootstrap'." -- ./scripts/bootstrap.sh

dev:
    @./scripts/run-quiet.sh "desktop development session" "Install the platform's Tauri prerequisites, fix the reported startup error, and rerun 'just dev'." -- bunx tauri dev --config apps/desktop-shell/tauri.conf.json

# Loopback is the safe default. Set ONEHARNESS_UI_HOST explicitly to expose the server on a private LAN.
serve:
    @./scripts/run-quiet.sh "web UI build" "Fix the reported static export error, then rerun 'just serve'." -- bun run --cwd apps/conversation-ui build
    @bun packages/oneharness-bridge/src/cli.ts web || { status=$?; echo "web server: the exact startup error is printed above. Choose an available port and a loopback or private LAN IPv4 bind address, then rerun 'just serve'." >&2; exit "$status"; }

check:
    @ONEHARNESS_QUIET=1 just format-check
    @ONEHARNESS_QUIET=1 just lint
    @ONEHARNESS_QUIET=1 just typecheck
    @ONEHARNESS_QUIET=1 just test
    @ONEHARNESS_QUIET=1 just build
    @if [ "${ONEHARNESS_QUIET:-}" != "1" ]; then echo "check: ok"; fi

gate:
    @if [ -n "${NX_BASE:-}" ]; then ONEHARNESS_QUIET=1 just check-affected; else ONEHARNESS_QUIET=1 just check; fi
    @if [ "${ONEHARNESS_QUIET:-}" != "1" ]; then echo "gate: ok"; fi

check-affected:
    @[[ "${NX_BASE:-}" =~ ^[0-9a-f]{40}$ && "${NX_HEAD:-}" =~ ^([0-9a-f]{40}|HEAD)$ ]] || { echo "affected checks: NX_BASE must be a commit SHA and NX_HEAD must be a commit SHA or HEAD" >&2; exit 2; }
    @ONEHARNESS_QUIET=1 ./scripts/run-quiet.sh "affected checks" "Fix the reported affected-project findings, then rerun the shared gate with the same NX_BASE and NX_HEAD." -- env RUSTFLAGS="-D warnings" bunx nx affected -t format-check lint typecheck test fixture-integration build budgets --base="$NX_BASE" --head="$NX_HEAD" --outputStyle=static
    @files=(coverage/*/lcov.info); if [ -e "${files[0]}" ]; then ONEHARNESS_QUIET=1 ./scripts/run-quiet.sh "affected coverage" "Add user-facing tests for the uncovered authored code, then rerun the affected gate." -- node scripts/check-coverage.mjs "${files[@]}"; fi
    @ONEHARNESS_QUIET=1 ./scripts/run-quiet.sh "import boundaries" "Restore the documented package import direction, then rerun 'just lint'." -- node scripts/check-boundaries.mjs
    @ONEHARNESS_QUIET=1 ./scripts/run-quiet.sh "shell lint" "Fix the reported shell diagnostics, then rerun 'just lint'." -- uvx --from shellcheck-py==0.11.0.1 shellcheck scripts/*.sh
    @ONEHARNESS_QUIET=1 ./scripts/run-quiet.sh "workflow lint" "Fix the reported workflow diagnostics, then rerun 'just lint'." -- uvx --from actionlint-py==1.7.12.24 actionlint .github/workflows/*.yml
    @if [ "${ONEHARNESS_QUIET:-}" != "1" ]; then echo "affected gate: ok"; fi

format:
    @./scripts/run-quiet.sh "format" "Resolve the formatter error, then rerun 'just format'." -- bunx nx run-many -t format --all --parallel=1 --outputStyle=static

format-check:
    @./scripts/run-quiet.sh "format check" "Run 'just format', review the changes, and rerun 'just format-check'." -- bunx nx run-many -t format-check --all --outputStyle=static

lint:
    @ONEHARNESS_QUIET=1 ./scripts/run-quiet.sh "workspace lint" "Fix the reported lint findings, then rerun 'just lint'." -- bunx nx run-many -t lint --all --outputStyle=static
    @ONEHARNESS_QUIET=1 ./scripts/run-quiet.sh "shell lint" "Fix the reported shell diagnostics, then rerun 'just lint'." -- uvx --from shellcheck-py==0.11.0.1 shellcheck scripts/*.sh
    @ONEHARNESS_QUIET=1 ./scripts/run-quiet.sh "workflow lint" "Fix the reported workflow diagnostics, then rerun 'just lint'." -- uvx --from actionlint-py==1.7.12.24 actionlint .github/workflows/*.yml
    @if [ "${ONEHARNESS_QUIET:-}" != "1" ]; then echo "lint: ok"; fi

# Nx uses cmd on Windows; let just's configured shell expand workflow paths.
lint-workflows:
    @./scripts/run-quiet.sh "workflow lint" "Fix the reported workflow diagnostics, then rerun 'just lint-workflows'." -- uvx --from actionlint-py==1.7.12.24 actionlint .github/workflows/*.yml

typecheck:
    @./scripts/run-quiet.sh "typecheck" "Fix the reported TypeScript or Rust diagnostics, then rerun 'just typecheck'." -- env RUSTFLAGS="-D warnings" bunx nx run-many -t typecheck --all --outputStyle=static

# Nx project tests enforce Bun coverage thresholds and cargo llvm-cov --fail-under-lines 95.
test:
    @ONEHARNESS_QUIET=1 ./scripts/run-quiet.sh "tests" "Fix the reported test failure, then rerun 'just test'." -- env RUSTFLAGS="-D warnings" bunx nx run-many -t test fixture-integration --all --outputStyle=static
    @ONEHARNESS_QUIET=1 ./scripts/run-quiet.sh "authored coverage" "Add user-facing tests for uncovered authored code, then rerun 'just test'." -- node scripts/check-coverage.mjs coverage/ipc-contract/lcov.info coverage/oneharness-bridge/lcov.info coverage/conversation-ui/lcov.info
    @if [ "${ONEHARNESS_QUIET:-}" != "1" ]; then echo "test: ok"; fi

test-e2e:
    @./scripts/run-quiet.sh "browser journeys" "Inspect the Playwright artifact, fix the user journey, and rerun 'just test-e2e'." -- bunx nx run conversation-ui-e2e:test --outputStyle=static

# Pixel capture is intentionally separate from the cross-OS check matrix.
visual:
    @./scripts/run-quiet.sh "visual docs" "Inspect the screencomp classification, update the image-free manifest for intentional changes, then rerun 'just visual'." -- bunx nx run conversation-ui-visual:visual --outputStyle=static

# Packages and drives the real desktop binary with official tauri-driver. Upstream supports Linux and Windows only.
test-desktop-e2e:
    @./scripts/run-quiet.sh "native desktop journey" "Install the documented WebDriver prerequisite, inspect test-results/desktop-e2e, and rerun 'just test-desktop-e2e'." -- env RUSTFLAGS="-D warnings" bunx nx run desktop-shell-e2e:desktop-e2e --outputStyle=static

# Installs only the locked JavaScript workspace (no browsers, Rust tools or builds), enough for Nx and the repo scripts.
install-workspace:
    @./scripts/run-quiet.sh "workspace install" "Restore bun.lock or registry access, then rerun 'just install-workspace'." -- bun install --frozen-lockfile --ignore-scripts

# CI calls this to gate an expensive suite: prints run=true or run=false for whether the change between NX_BASE and NX_HEAD reaches the project.
# The selector validates the project name itself, so the recipe only quotes it.
select-affected project:
    @[ -d node_modules/nx ] && [ -d node_modules/zod ] || { echo "affected selection: workspace dependencies are missing; run 'just install-workspace', then rerun 'just select-affected'" >&2; exit 1; }
    @bun packages/affected-selection/src/select-affected.mjs {{quote(project)}}

build:
    @./scripts/run-quiet.sh "build" "Fix the reported static-export or native build error, then rerun 'just build'." -- env RUSTFLAGS="-D warnings" bunx nx run-many -t build --all --outputStyle=static

build-ui:
    @ONEHARNESS_QUIET=1 ./scripts/run-quiet.sh "UI package build" "Fix the reported package build error, then rerun 'just build-ui'." -- bunx nx run ui:build --skip-nx-cache --outputStyle=static

publish-ui-dry-run:
    @bun scripts/publish-ui.mjs --dry-run

bundle:
    @[[ "${BUNDLE_FORMATS:-}" =~ ^(deb|appimage|app|dmg|msi|nsis)(,(deb|appimage|app|dmg|msi|nsis))*$ ]] || { echo "native bundle: set BUNDLE_FORMATS to a comma-separated platform bundle list" >&2; exit 2; }
    @./scripts/run-quiet.sh "native bundle" "Install the platform's Tauri prerequisites, fix the reported packaging error, and rerun 'just bundle'." -- env RUSTFLAGS="-D warnings" bun scripts/build-native.mjs "$BUNDLE_FORMATS"

checksums:
    @./scripts/run-quiet.sh "release checksums" "Set BUNDLE_DIRECTORY and CHECKSUM_OUTPUT after building the platform bundles, then rerun 'just checksums'." -- bun scripts/checksums.mjs "${BUNDLE_DIRECTORY:-}" "${CHECKSUM_OUTPUT:-}"

prepare-release-assets:
    @[[ "${RELEASE_PLATFORM:-}" =~ ^(linux-(x86_64|aarch64)|macos-aarch64|windows-x86_64)$ ]] || { echo "release assets: set RELEASE_PLATFORM to a platform from the release matrix" >&2; exit 2; }
    @[[ "${RELEASE_TAG:-}" =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]] || { echo "release assets: set RELEASE_TAG to a v-prefixed semantic version" >&2; exit 2; }
    @[[ "${RELEASE_ASSET_FORMATS:-}" =~ ^(appimage|deb|dmg|msi|nsis)(,(appimage|deb|dmg|msi|nsis))*$ ]] || { echo "release assets: set RELEASE_ASSET_FORMATS to the platform formats from the release matrix" >&2; exit 2; }
    @./scripts/run-quiet.sh "release assets" "Build every format in the native release matrix, then rerun 'just prepare-release-assets'." -- bun scripts/release-assets.mjs "${BUNDLE_DIRECTORY:-}" "${RELEASE_ASSET_DIRECTORY:-}" "$RELEASE_PLATFORM" "$RELEASE_TAG" "$RELEASE_ASSET_FORMATS"

set-version:
    @./scripts/run-quiet.sh "version manifests" "Set RELEASE_VERSION to a valid semver, fix any reported manifest error, and rerun 'just set-version'." -- bun scripts/set-version.mjs "${RELEASE_VERSION:-}"

publish-release:
    @./scripts/run-quiet.sh "semantic release" "Verify the protected-main history and built-in GitHub token permissions, then rerun 'just publish-release'." -- bunx semantic-release

seed-release:
    @./scripts/run-quiet.sh "initial release seed" "Verify GITHUB_SHA and built-in GitHub token permissions, then rerun 'just seed-release'." -- ./scripts/seed-release.sh

dispatch-release:
    @./scripts/run-quiet.sh "release dispatch" "Verify RELEASE_TAG and built-in GitHub token permissions, then rerun 'just dispatch-release'." -- ./scripts/dispatch-release.sh

upload-release:
    @./scripts/run-quiet.sh "native release upload" "Prepare the canonical checksummed assets and verify the built-in GH_TOKEN, then rerun 'just upload-release'." -- ./scripts/upload-release.sh

# Host-labelled budgets read this host's clock and really build or prune the tree, so neither
# `check` nor `check-affected` selects them; run them here, on the host they describe.
budgets:
    @./scripts/run-quiet.sh "host budgets" "Inspect the failed budget's verdict or measurement error above, fix it, then rerun 'just budgets'." -- bunx nx run-many -t budgets-host --outputStyle=static

# GHSA-vfj7-8cjw-p6xm (braces <=3.0.3) has no patched release; braces is reached only through dev tooling
# (semantic-release's commit-analyzer > micromatch, @wdio/cli and mocha-framework) on repo-authored glob patterns.
# Remove the bun audit ignore once a fixed braces release exists.
# GHSA-fc5q-39xc-vjpf (picomatch <=4.0.7 ReDoS) has no patched release; picomatch is reached only through
# build and test tools (tsdown, semantic-release, @wdio). Drop its bun audit ignore once a fixed picomatch ships.
# The node-tar GHSAs below need tar >=8.0.0, but tar is reached only through npm's bundled copy that
# semantic-release (@semantic-release/npm > npm) runs at release time on this repository's own packed tarballs,
# and no npm release bundles tar 8. Remove these bun audit ignores once npm bundles tar >= 8.
# GHSA-fc4x-77cm-c82f (promzard <=4.0.0) has no patched release; promzard is reached only through npm's bundled
# init-package-json, which this repository's release never runs. Drop its bun audit ignore once a fixed promzard ships.
# GHSA-42h4-gpjh-8xhf and GHSA-67qx-9g9r-35qr (domutils <=4.0.2) and GHSA-wp8c-jm64-5g84 (parse5 <8.1.1) are reached
# only through cheerio, which webdriverio uses in the desktop e2e driver to read this app's own HTML. Every cheerio
# release pins domutils 3 and parse5 7, and the fixed majors change their node types, so no override is compatible.
# Drop these three ignores once a cheerio release accepts domutils >= 4.1 and parse5 >= 8.1.1.
# Dependency policy and audit run once per commit in CI's Linux-only supply-chain job, not in check or check-affected.
supply-chain:
    @ONEHARNESS_QUIET=1 ./scripts/run-quiet.sh "Rust dependency policy" "Resolve the reported license, advisory, source, or ban finding, then rerun 'just supply-chain'." -- cargo deny check --hide-inclusion-graph
    @ONEHARNESS_QUIET=1 ./scripts/run-quiet.sh "Rust dependency usage" "Remove or correctly declare the reported dependency, then rerun 'just supply-chain'." -- cargo machete
    @ONEHARNESS_QUIET=1 just audit-javascript
    @if [ "${ONEHARNESS_QUIET:-}" != "1" ]; then echo "supply-chain: ok"; fi

audit-javascript:
    @ONEHARNESS_QUIET=1 ./scripts/run-quiet.sh "JavaScript dependency audit" "Upgrade or replace the vulnerable dependency, then rerun 'just supply-chain'." -- bun audit --audit-level=high --ignore=GHSA-vfj7-8cjw-p6xm --ignore=GHSA-fc5q-39xc-vjpf --ignore=GHSA-25mm-r35j-6hgm --ignore=GHSA-3wwj-8j6r-q339 --ignore=GHSA-4pf9-5fpx-xmr6 --ignore=GHSA-6wwr-g865-f46r --ignore=GHSA-72fp-85cc-g945 --ignore=GHSA-7c32-79xj-j3jp --ignore=GHSA-98v3-7xjr-fg83 --ignore=GHSA-ffhw-4r4q-5cwv --ignore=GHSA-gvrf-jx37-rjv5 --ignore=GHSA-hqgx-p3r3-2cfg --ignore=GHSA-jmj2-9c5q-vw73 --ignore=GHSA-mhqm-9wj8-w7r4 --ignore=GHSA-mpg7-vg3p-wc3m --ignore=GHSA-ph3c-p786-j4rp --ignore=GHSA-qv2w-fc3h-pm27 --ignore=GHSA-rgjp-p5j7-w36x --ignore=GHSA-wpwg-r92p-fjjh --ignore=GHSA-xm6h-2993-3ch9 --ignore=GHSA-9hmx-4f52-v64x --ignore=GHSA-5qxq-cgm8-6j7r --ignore=GHSA-343g-5v7x-x325 --ignore=GHSA-9239-v992-p74f --ignore=GHSA-fc4x-77cm-c82f --ignore=GHSA-42h4-gpjh-8xhf --ignore=GHSA-67qx-9g9r-35qr --ignore=GHSA-wp8c-jm64-5g84

upgrade:
    @ONEHARNESS_QUIET=1 ./scripts/run-quiet.sh "JavaScript dependency upgrade" "Resolve the package conflict, then rerun 'just upgrade'." -- bun update
    @ONEHARNESS_QUIET=1 ./scripts/run-quiet.sh "Rust dependency upgrade" "Resolve the Cargo dependency conflict, then rerun 'just upgrade'." -- cargo update
    @ONEHARNESS_QUIET=1 just gate
    @ONEHARNESS_QUIET=1 just supply-chain
    @if [ "${ONEHARNESS_QUIET:-}" != "1" ]; then echo "upgrade: ok"; fi

setup-llmlint:
    @./scripts/run-quiet.sh "llmlint setup" "Install uv and authenticate a configured harness, then rerun 'just setup-llmlint'." -- ./scripts/setup-llmlint.sh

session-setup:
    @./scripts/run-quiet.sh "agent session setup" "Install the missing pinned tool reported above, then rerun 'just session-setup'." -- ./scripts/session-setup.sh

lint-llm:
    @command -v llmlint >/dev/null 2>&1 || { echo "llmlint missing; run just setup-llmlint" >&2; exit 1; }
    @./scripts/run-quiet.sh "semantic lint" "Inspect 'llmlint history latest', fix every finding, then rerun 'just lint-llm'." -- llmlint

lint-llm-diff base="origin/main":
    @command -v llmlint >/dev/null 2>&1 || { echo "llmlint missing; run just setup-llmlint" >&2; exit 1; }
    @base={{quote(base)}}; [[ "$base" =~ ^[A-Za-z0-9][A-Za-z0-9._/-]{0,239}$ ]] || { echo "semantic diff lint: base must be a branch, tag, or commit without shell metacharacters" >&2; exit 2; }
    @./scripts/run-quiet.sh "semantic diff lint" "Inspect 'llmlint history latest', fix every finding, then rerun 'just lint-llm-diff'." -- llmlint --diff --diff-base {{quote(base)}}

lint-llm-copilot:
    @./scripts/run-llmlint-copilot.sh

[positional-arguments]
lint-llm-validate *args:
    @command -v llmlint >/dev/null 2>&1 || { echo "llmlint missing; run just setup-llmlint" >&2; exit 1; }
    @./scripts/run-quiet.sh "semantic lint configuration" "Correct llmlint.yml or its rule references, then rerun 'just lint-llm-validate'." -- llmlint validate "$@"
    @./scripts/run-quiet.sh "llmlint override scope" "Copy the plugin's include list into the llmlint.yml override, then rerun 'just lint-llm-validate'." -- node scripts/check-llmlint-overrides.mjs

# CI supplies the immutable event document and writes only the classifier's routing flag.
classify-macos-coverage:
    @ONEHARNESS_QUIET=1 ./scripts/run-quiet.sh "Mac coverage classification" "Supply the PR event path, base/head refs and writable runner temp/output paths, then rerun just classify-macos-coverage." -- bash -c 'node .github/macos-policy.mjs classify --event "${GITHUB_EVENT_PATH:?}" --base "${BASE_SHA:?}" --head "${HEAD_SHA:?}" > "${RUNNER_TEMP:?}/macos-policy.json"'
    @ONEHARNESS_QUIET=1 ./scripts/run-quiet.sh "Mac coverage output recording" "Restore the classifier JSON and writable GITHUB_OUTPUT path, then rerun just classify-macos-coverage." -- node .github/record-policy-output.mjs "${RUNNER_TEMP:-}/macos-policy.json"

macos-proof-result:
    @node .github/macos-policy.mjs carrier --policy "${POLICY_RESULT:-}" --mac "${MAC_RESULT:-}" --required "${MAC_REQUIRED:-}"

verify-macos-artifact:
    @bash "{{justfile_directory()}}/scripts/verify-macos-artifact.sh"

# onevcs runs this in idle warm-pool slots (onevcs.toml). It removes each unit's superseded
# cargo builds older than 2 days and keeps its newest build; `target` is the one target-dir
# .cargo/config.toml sets. `just bootstrap` installs the pinned pruner.
pool-maintenance:
    @command -v cargo-prune-superseded >/dev/null 2>&1 || { echo "pool maintenance: cargo-prune-superseded is missing; run 'just bootstrap', then rerun 'just pool-maintenance'" >&2; exit 1; }
    @cargo-prune-superseded --keep-within 2d target || { status=$?; echo "pool maintenance: the pruner's error is printed above; fix it, then rerun 'just pool-maintenance'" >&2; exit "$status"; }

checkout-release:
    @./scripts/run-quiet.sh "release source checkout" "Repair the verified release tag or token as reported above, then rerun just checkout-release." -- ./scripts/checkout-release.sh
