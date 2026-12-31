# smokehouse

Clean-room smoke tests for npm packages before publish: the runner installs the provided
packed tarballs into a fresh consumer workspace, then runs the manifest's tasks once per
Node.js version. No test framework API is provided: tests are ordinary shell commands,
node/tsx programs, fixture projects or HTML pages that use the installed package as a user would.

## Where knowledge lives (write it there, do not copy it here)

Product and contributor knowledge lives in `docs/` — add it to the owning page; never restate it in
this file.

- User docs: `docs/index.md`, `philosophy.md`, `concepts.md`, `getting-started.md`, `help.md`,
  `guides/` (npm packages, containers, Docker, HTTP servers, browsers, CI, editor schema),
  `reference/` (manifest, expect, environment, CLI, programmatic API).
- Contributor docs: `docs/contributing/index.md` (setup, make targets), `architecture/` (lifecycle,
  config/matrix, backends/containers, packaging/API), `module-map.md`, `testing.md` (unit rules,
  E2E stack, canonical `examples/` rules), `release.md` (CI, images, npm release).
- This file is injected into every session: keep it short, general rules only.

# Commands & tooling

- NEVER call `run_commands` for ANY purpose: not verification (the user
  runs all of it), not read-only exploration (`ls`, `find`, `grep`, `cat`
  included). It overrides any plan-mode or tool hint offering read-only
  shell inspection. Discover files via `search_codebase` / `read_files`;
  if the layout stays opaque, ask the user for a listing.
- Never read `node_modules`; use public types, docs, and first-party code.
- Definition of done (in order): `npm run typecheck` (tsc --noEmit) -> `npm test` (vitest run) ->
  `npm run build` (tsdown bundles `dist/`) -> `make e2e` -> `make e2e-features` and
  `make e2e-container-backend` -> `make cli-test` (`make pack` builds the tarball into
  `examples/artifacts/smokehouse.tgz`; the self-test runs `examples/e2e/cli/cli.yml` and asserts
  the installed binary).
- When presenting changes, attach the relevant verification subset and
  what to check; never declare done without it.
- Clean up after yourself in the same task: remove what a change makes stale — dead methods,
  interface members, helpers and fakes, superseded tests/assertions, outdated comments — and
  rewrite docs/rules that describe the old behavior; never leave cleanup for the user or a
  follow-up.
- CI and release rules (workflows, image tags, GHCR public guard, the buildx cache constraint,
  compose cache env vars): `docs/contributing/release.md`. Setup and make targets:
  `docs/contributing/index.md`.
- GitHub tracker workflow (dedup-first triage, issue/comment shapes, plan-vs-act mutations):
  see `.clinerules/github.md`.

# Communication

- Every response ends with a conclusion block: what was found/decided plus a
  concrete proposal. Reasoning goes above it; never bury the ask.
- Never present a guess as fact: label unproven claims as hypotheses until
  demonstrated by evidence or an experiment.

# API design principle

Injectable for everything, optional for the obvious, required for the
contextual. Prefer composition over inheritance: share behavior through factories and
small collaborators and delegate instead of subclassing.

# Signature convention

Required dependencies are positional constructor arguments; optional
configuration lives in an options bag. A required dependency never hides
inside an options object.

# Formatting

No formatter is configured in this repo. Match the surrounding file: tabs in
TS/JS/JSON, two-space indentation in YAML.

# Testing

- Tests are executable specifications: assert observable behavior and invariants through public
  APIs. Mock only system boundaries (fetchers, filesystem, clocks); never mock the unit under
  test. Real-resource integration/probe tests stay mock-free.
- Prefer hermetic, deterministic tests: inject fakes for external systems and isolate unavoidable
  live-network checks in a dedicated test. Do not depend on wall-clock timing, shared mutable
  module state, or test order; if order is inherently required, document it.
- One behavior per test with a descriptive name; keep assertions focused on outcomes; stress/perf
  tests state their workload and thresholds; use minimal fixtures that mirror real input shapes.
- Use `onTestFinished` for per-test cleanup (registered right after acquiring the resource) and
  reserve `afterAll` for file-/describe-scoped resources; never wrap test bodies in
  `try/finally`. Timeouts are failure caps, not sleeps; add a file-level budget only when shared
  setup is genuinely expensive and never add a large unexplained timeout.
- Unit tests live under `src/` and are type-checked by tsc; keep them clean and warning-free.
  Repo-specific test layout and harness rules (memfs, fakes, file splitting, E2E stack, canonical
  `examples/` rules): `docs/contributing/testing.md`.

# Documentation

- User docs live in `docs/`; contributor docs in `docs/contributing/`. Both are canonical — update
  them and link instead of duplicating. `.clinerules` holds process rules only.
- `ARCHITECTURE.md` and `ROADMAP.md` are superseded (banner + pointer in place) and await deletion
  (`git rm`); do not edit them.
- `README.md` is the short landing page (npm-visible): keep it a scannable one-screen overview that
  links to `docs/` with absolute GitHub URLs. Detailed knowledge goes into `docs/` pages, never
  into the README.
- Docs record only significant decisions with rationale and trade-offs; never restate code/config
  (API inventories, entity tables, workflow steps, config values). Prefer short single-domain pages;
  link to the owning page/heading instead of copying; delete superseded docs in the same task.
- Every package, project, or tool mention gets a link (npm, GitHub, or registry URL); claims about
  third-party projects need fetched evidence, never memory.

# Memory maintenance

At the end of every task, and whenever the user states or corrects a constraint,
check whether it is a durable rule: cross-task, general, not already captured
in code/config/docs, and true of the repo as it stands (never intentions):

- Repo-wide -> this file; area-specific -> that area's conditional rules
  file (`paths:` frontmatter).
- Merge and dedupe on append; rewrite rather than pile up.
- Never record task state, unlanded designs, machine/editor observations,
  or one-off specifics. When in doubt, leave it out.
- Fix or delete rules that stop matching reality, in the same task. Keep this
  file under ~100 lines; it is injected into every task.
- List memory edits separately from code changes so the user can reject them.
