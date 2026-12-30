import { describe, expect, it } from 'vitest';

import {
	DEFAULT_CONTAINER_IMAGE,
	loadConfig,
	type ContainerBackendConfig,
} from './config';

describe('loadConfig — backends', () => {
	it('defaults to no declared backends and an empty policy', () => {
		const config = loadConfig(`tasks:
  - name: plain
    run: echo hi
`);

		expect(config.backends).toEqual({});
		expect(config.policy).toEqual({ backend: null, overrides: null });
		expect(config.tasks[0]?.backend).toBeNull();
		expect(config.tasks[0]?.overrides).toBeNull();
	});

	it('normalizes backend definitions with defaults', () => {
		const config = loadConfig(`backends:
  local:
    type: host
  boxed:
    type: container
tasks:
  - name: host-task
    backend: local
    run: echo host
  - name: container-task
    backend: boxed
    run: echo boxed
`);

		expect(config.backends.local).toEqual({ type: 'host', concurrency: 1 });
		expect(config.backends.boxed).toEqual({
			type: 'container',
			runtime: 'podman',
			concurrency: 1,
			environment: { kind: 'image', image: DEFAULT_CONTAINER_IMAGE },
			network: null,
			limits: { memory: null, cpus: null, pids: null },
			cache: {
				enabled: true,
				paths: {
					fnm: '/var/cache/smokehouse/fnm',
					pm: '/var/cache/smokehouse/pm',
					npm: '/var/cache/smokehouse/npm',
					xdg: '/var/cache/smokehouse/xdg',
					browsers: '/var/cache/smokehouse/browsers',
				},
			},
			mounts: [],
		});
		expect(config.tasks[0]?.backend).toBe('local');
		expect(config.tasks[1]?.backend).toBe('boxed');
	});

	it('allows a declared container backend to override the built-in container backend', () => {
		const config = loadConfig(`backends:
  container:
    type: container
    runtime: docker
    concurrency: 3
tasks:
  - name: app
    backend: container
    run: echo hi
`);

		expect(config.backends.container).toMatchObject({
			type: 'container',
			runtime: 'docker',
			concurrency: 3,
		});
		expect(config.tasks[0]?.backend).toBe('container');
	});

	it('normalizes container options, environments, caches and mounts', () => {
		const config = loadConfig(`backends:
  custom:
    type: container
    runtime: docker
    concurrency: 4
    environment:
      containerfile: smoke/Containerfile
      context: smoke
      buildArgs:
        BROWSER: chromium
    network: bridge
    limits:
      memory: 4g
      cpus: 2
      pids: 512
    cache:
      npm: /var/cache/npm
    mounts:
      - volume: fixtures
        path: /srv/fixtures
        readOnly: true
      - host: smoke/data
        path: /srv/data
tasks:
  - name: app
    backend: custom
    run: echo hi
`);

		expect(config.backends.custom).toEqual({
			type: 'container',
			runtime: 'docker',
			concurrency: 4,
			environment: {
				kind: 'containerfile',
				containerfile: 'smoke/Containerfile',
				context: 'smoke',
				buildArgs: { BROWSER: 'chromium' },
			},
			network: 'bridge',
			limits: { memory: '4g', cpus: 2, pids: 512 },
			cache: {
				enabled: true,
				paths: {
					fnm: '/var/cache/smokehouse/fnm',
					pm: '/var/cache/smokehouse/pm',
					npm: '/var/cache/npm',
					xdg: '/var/cache/smokehouse/xdg',
					browsers: '/var/cache/smokehouse/browsers',
				},
			},
			mounts: [
				{
					kind: 'volume',
					volume: 'fixtures',
					path: '/srv/fixtures',
					readOnly: true,
				},
				{
					kind: 'host',
					host: 'smoke/data',
					path: '/srv/data',
					readOnly: false,
				},
			],
		});
	});

	it('rejects invalid backend definitions and references', () => {
		const invalidSources: Array<[string, string]> = [
			[
				`backends:
  host:
    type: host
tasks:
  - name: a
    run: echo hi
`,
				'backend "host" is reserved',
			],
			[
				`backends:
  container:
    type: host
tasks:
  - name: a
    run: echo hi
`,
				'backend "container": must be a container backend',
			],
			[
				`backends:
  bad:
    type: host
    concurrency: 2
tasks:
  - name: a
    run: echo hi
`,
				'serial-only; concurrency must be 1',
			],
			[
				`backends:
  bad:
    type: unknown
tasks:
  - name: a
    run: echo hi
`,
				'smoke.config.yml is invalid',
			],
			[
				`policy:
  backend: missing
tasks:
  - name: a
    run: echo hi
`,
				'unknown backend "missing"',
			],
			[
				`tasks:
  - name: a
    backend: missing
    run: echo hi
`,
				'task "a": unknown backend "missing"',
			],
			[
				`tasks:
  - name: a
    overrides:
      concurrency: 2
    run: echo hi
`,
				'serial-only; concurrency must be 1',
			],
			[
				`tasks:
  - name: a
    overrides:
      runtime: docker
    run: echo hi
`,
				'host backend does not support option "runtime"',
			],
			[
				`backends:
  boxed:
    type: container
    runtime: podman
    network: bridge
tasks:
  - name: a
    run: echo hi
`,
				'requires runtime "docker"',
			],
			[
				`backends:
  boxed:
    type: container
    runtime: docker
    network: pasta
tasks:
  - name: a
    run: echo hi
`,
				'requires runtime "podman"',
			],
			[
				`backends:
  boxed:
    type: container
    cache:
      npm: /var/cache/xdg
      xdg: /var/cache/xdg
tasks:
  - name: a
    run: echo hi
`,
				'overlaps with',
			],
			[
				`backends:
  boxed:
    type: container
    mounts:
      - volume: data
        path: /var/cache/smokehouse/npm
tasks:
  - name: a
    run: echo hi
`,
				'overlaps with',
			],
			[
				`backends:
  boxed:
    type: container
    cache:
      npm: /my-cache/npm
tasks:
  - name: a
    run: echo hi
`,
				'idiomatic container path',
			],
			[
				`backends:
  boxed:
    type: container
    mounts:
      - volume: data
        path: /tmp/smokehouse/work
tasks:
  - name: a
    run: echo hi
`,
				'idiomatic container path',
			],
			[
				`backends:
  boxed:
    type: container
    cache:
      npm: cache/npm
tasks:
  - name: a
    run: echo hi
`,
				'absolute container path',
			],
			[
				`backends:
  boxed:
    type: container
    environment: {}
tasks:
  - name: a
    run: echo hi
`,
				'smoke.config.yml is invalid',
			],
			[
				`backends:
  boxed:
    type: container
    environment:
      containerfile: smoke/Containerfile
tasks:
  - name: a
    run: echo hi
`,
				'smoke.config.yml is invalid',
			],
			[
				`backends:
  boxed:
    type: container
    unexpected: true
tasks:
  - name: a
    run: echo hi
`,
				'smoke.config.yml is invalid',
			],
			[
				`tasks:
  - name: a
    overrides:
      type: host
    run: echo hi
`,
				'smoke.config.yml is invalid',
			],
		];
		for (const [source, message] of invalidSources) {
			expect(() => loadConfig(source)).toThrow(message);
		}
	});

	it('supports cache: false, concurrency: auto and task overrides', () => {
		const config = loadConfig(`backends:
  boxed:
    type: container
    concurrency: auto
    cache: false
tasks:
  - name: app
    backend: boxed
    overrides:
      concurrency: 2
    run: echo hi
`);

		expect(config.policy).toEqual({ backend: null, overrides: null });
		const boxed = config.backends.boxed as ContainerBackendConfig;
		expect(boxed.concurrency).toBe('auto');
		expect(boxed.cache.enabled).toBe(false);
		expect(config.tasks[0]?.overrides).toEqual({ concurrency: 2 });
	});
});
