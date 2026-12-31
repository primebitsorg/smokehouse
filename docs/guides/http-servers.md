# HTTP servers

To test a server, run it for real and hit it from a separate client over real HTTP — never import
the app into the test process and never manage processes with shell glue (`&`, `trap`, `sleep`,
polling loops). Orchestrate with the standard npm tool
[start-server-and-test](https://github.com/bahmutov/start-server-and-test) as the example's `test`
script.

This pattern catches server-side regressions in the installed tarball and works exactly the same
in the host and container backends.

## Example project

`examples/smoke/express` is the reference; the shape is:

```json
{
  "private": true,
  "type": "module",
  "scripts": {
    "start": "node server.mjs",
    "test:fetch": "node fetch.mjs",
    "test": "start-server-and-test start http://127.0.0.1:3000/health test:fetch"
  },
  "dependencies": { "express": "^5.3.0", "nanoid": "^6.0.2" },
  "devDependencies": { "start-server-and-test": "^3.0.13" }
}
```

- `server.mjs` imports the stub package (`nanoid`) and exposes real routes (`/health`, `/id`);
  bind `127.0.0.1` explicitly and read the port from an env var with a default.
- `fetch.mjs` is a separate process that asserts responses with `fetch` and exits non-zero on
  failure.
- `start` must answer the ready URL — use a route the server actually serves.

## Manifest task

```yaml
tasks:
  - name: express
    dir: smoke/express
    packages:
      - artifacts/nanoid-6.0.2.tgz
    scripts: [test]
    expect:
      contains: "express ok: id=req_"
```

- `scripts: [test]` runs `npm run test`; the example's script owns the server lifecycle. Every
  command's process group is killed when it exits, so nothing survives into the next step.
- Add an `expect` on step output when you want to assert what the client printed, e.g.
  `- script: test` with `expect: { contains: "express ok" }`, or the task-level `expect` above.
  Grammar: [Expect reference](../reference/expect.md).
- Fixed loopback ports are fine: steps are sequential, and concurrent container-backend runs each
  get their own network namespace ([Concepts → Isolation](../concepts.md#isolation-what-a-run-can-actually-see)).

## Checks worth making

- status codes and JSON bodies, not just process exit;
- error paths (`400`, `404`) and that the server logs what you expect;
- artifacts such as server logs or test reports via `artifacts: [logs]`.

Full project: [examples/smoke/express](https://github.com/primebitsorg/smokehouse/tree/main/examples/smoke/express).
