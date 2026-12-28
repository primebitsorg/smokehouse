# smokehouse roadmap

Things deliberately left out of the PoC:

- **pnpm support** — install artifacts and fixtures with pnpm, cache its store in a dedicated
  volume (`/var/cache/smokehouse/xdg` covers corepack for now).
- **Parallel runs** — execute the `(task × node version)` matrix with a configurable concurrency.
- **GitHub Action** — a thin wrapper around `ghcr.io/primebitsorg/smokehouse` for CI.
- **Additional task kinds** — e.g. a `types` task (tsc / arethetypeswrong) if `command` turns out
  not to be enough.
- **More Node.js managers / preinstalled versions** — build-arg to preinstall versions into `/var/cache/smokehouse/fnm`.
- **Windows containers** — not planned.
