import { describe, expect, it } from 'vitest';

import {
	ConfigError,
	loadConfig,
	type BackendConfig,
	type BackendOverride,
	type BackendPolicySpec,
} from '../config/config';
import {
	backendConfigKey,
	BUILTIN_HOST_CONFIG,
	builtinContainerBackendConfig,
	canonicalBackendConfig,
	resolveBuiltinBackendConfig,
	resolveEffectiveBackend,
} from './policy';

const resolveTask = (
	files: string,
	taskName: string,
): ReturnType<typeof resolveEffectiveBackend> => {
	const config = loadConfig(files);
	const task = config.tasks.find((entry) => entry.name === taskName);
	if (task === undefined) {
		throw new Error(`missing task ${taskName}`);
	}
	return resolveEffectiveBackend({
		backends: config.backends,
		policy: config.policy,
		task: {
			name: task.name,
			backend: task.backend,
			overrides: task.overrides,
		},
	});
};

describe('resolveEffectiveBackend', () => {
	it('defaults to the builtin host backend', () => {
		const effective = resolveTask(
			`tasks:
  - name: plain
    run: echo hi
`,
			'plain',
		);

		expect(effective.name).toBe('host');
		expect(effective.config).toEqual(BUILTIN_HOST_CONFIG);
		expect(effective.configKey).toBe(
			backendConfigKey('host', BUILTIN_HOST_CONFIG),
		);
	});

	it('applies the policy backend and overrides to tasks', () => {
		const files = `backends:
  local:
    type: host
  boxed:
    type: container
    runtime: docker
    concurrency: 2
policy:
  backend: boxed
  overrides:
    limits:
      memory: 2g
tasks:
  - name: inherited
    run: echo hi
  - name: overridden
    overrides:
      concurrency: 4
    run: echo hi
  - name: same-name
    backend: boxed
    run: echo hi
  - name: switched
    backend: local
    run: echo hi
`;
		const inherited = resolveTask(files, 'inherited');
		expect(inherited.name).toBe('boxed');
		expect(inherited.config).toMatchObject({
			type: 'container',
			runtime: 'docker',
			concurrency: 2,
			limits: { memory: '2g', cpus: null, pids: null },
		});

		const overridden = resolveTask(files, 'overridden');
		expect(overridden.config).toMatchObject({
			type: 'container',
			concurrency: 4,
			limits: { memory: '2g' },
		});

		const sameName = resolveTask(files, 'same-name');
		expect(sameName.name).toBe('boxed');
		expect(sameName.config).toMatchObject({
			type: 'container',
			concurrency: 2,
			limits: { memory: '2g' },
		});

		const switched = resolveTask(files, 'switched');
		expect(switched.name).toBe('local');
		expect(switched.config).toEqual({ type: 'host', concurrency: 1 });
	});

	it('replaces overridden top-level keys wholesale', () => {
		const files = `backends:
  boxed:
    type: container
    environment:
      containerfile: smoke/Containerfile
      context: smoke
      buildArgs:
        BROWSER: chromium
    cache:
      npm: /var/cache/npm
tasks:
  - name: image
    backend: boxed
    overrides:
      environment:
        image: registry.example/runner:1
    run: echo hi
  - name: fresh-cache
    backend: boxed
    overrides:
      cache:
        xdg: /var/cache/xdg
    run: echo hi
`;
		const image = resolveTask(files, 'image');
		expect(image.config).toMatchObject({
			environment: { kind: 'image', image: 'registry.example/runner:1' },
		});

		const freshCache = resolveTask(files, 'fresh-cache');
		expect(freshCache.config).toMatchObject({
			cache: {
				enabled: true,
				paths: {
					fnm: '/var/cache/smokehouse/fnm',
					npm: '/var/cache/smokehouse/npm',
					xdg: '/var/cache/xdg',
				},
			},
		});
	});

	it('resets overrides when a task switches backends', () => {
		const files = `backends:
  first:
    type: container
    runtime: podman
    concurrency: 1
  second:
    type: container
    runtime: docker
    concurrency: 3
policy:
  backend: first
  overrides:
    concurrency: 5
tasks:
  - name: switched
    backend: second
    run: echo hi
`;
		const effective = resolveTask(files, 'switched');

		expect(effective.name).toBe('second');
		expect(effective.config).toMatchObject({
			runtime: 'docker',
			concurrency: 3,
		});
	});

	it('produces stable keys by name and config', () => {
		const source = `backends:
  boxed:
    type: container
    concurrency: 2
tasks:
  - name: a
    backend: boxed
    run: echo hi
`;
		const first = resolveTask(source, 'a');
		const second = resolveTask(source, 'a');
		expect(first.configKey).toBe(second.configKey);

		const differentConcurrency = resolveTask(
			`backends:
  boxed:
    type: container
    concurrency: 3
tasks:
  - name: a
    backend: boxed
    run: echo hi
`,
			'a',
		);
		expect(differentConcurrency.configKey).not.toBe(first.configKey);

		const config: BackendConfig = { type: 'host', concurrency: 1 };
		expect(canonicalBackendConfig('one', config)).not.toBe(
			canonicalBackendConfig('two', config),
		);
	});

	it('validates the policy scope even when tasks switch away', () => {
		expect(() =>
			loadConfig(`backends:
  boxed:
    type: container
policy:
  overrides:
    concurrency: 2
tasks:
  - name: switched
    backend: boxed
    run: echo hi
`),
		).toThrow(ConfigError);
		expect(() =>
			loadConfig(`backends:
  boxed:
    type: container
policy:
  overrides:
    concurrency: 2
tasks:
  - name: switched
    backend: boxed
    run: echo hi
`),
		).toThrow('serial-only; concurrency must be 1');
	});

	it('validates merged configs after overrides', () => {
		expect(() =>
			loadConfig(`backends:
  boxed:
    type: container
tasks:
  - name: bad-network
    backend: boxed
    overrides:
      network: bridge
    run: echo hi
`),
		).toThrow('requires runtime "docker"');
		expect(() =>
			loadConfig(`backends:
  boxed:
    type: container
tasks:
  - name: bad-mount
    backend: boxed
    overrides:
      mounts:
        - volume: data
          path: /var/cache/smokehouse/npm
    run: echo hi
`),
		).toThrow('overlaps with');
	});

	it('allows direct resolver use with explicit inputs', () => {
		const backends: Record<string, BackendConfig> = {};
		const policy: BackendPolicySpec = { backend: null, overrides: null };
		const overrides: BackendOverride = { concurrency: 1 };
		const effective = resolveEffectiveBackend({
			backends,
			policy,
			task: { name: 'direct', backend: null, overrides },
		});
		expect(effective.name).toBe('host');
		expect(effective.config).toEqual(BUILTIN_HOST_CONFIG);
		expect(effective.implicit).toBe(false);
	});

	it('marks only the untouched built-in default as implicit', () => {
		const implicit = resolveTask(
			`tasks:
  - name: plain
    run: echo hi
`,
			'plain',
		);
		expect(implicit.implicit).toBe(true);

		const policySelected = resolveTask(
			`policy:
  backend: host
tasks:
  - name: plain
    run: echo hi
`,
			'plain',
		);
		expect(policySelected.implicit).toBe(false);

		const taskSelected = resolveTask(
			`tasks:
  - name: plain
    backend: host
    run: echo hi
`,
			'plain',
		);
		expect(taskSelected.implicit).toBe(false);

		const overridden = resolveTask(
			`tasks:
  - name: plain
    overrides:
      concurrency: 1
    run: echo hi
`,
			'plain',
		);
		expect(overridden.implicit).toBe(false);

		const policyOverridden = resolveTask(
			`policy:
  overrides:
    concurrency: 1
tasks:
  - name: plain
    run: echo hi
`,
			'plain',
		);
		expect(policyOverridden.implicit).toBe(false);
	});

	it('resolves the built-in container backend without a declaration', () => {
		const files = `policy:
  backend: container
tasks:
  - name: inherited
    run: echo hi
  - name: selected
    backend: container
    run: echo hi
`;
		const expected = builtinContainerBackendConfig();
		const inherited = resolveTask(files, 'inherited');
		expect(inherited.name).toBe('container');
		expect(inherited.config).toEqual(expected);
		expect(inherited.configKey).toBe(
			backendConfigKey('container', expected),
		);
		expect(inherited.implicit).toBe(false);

		const selected = resolveTask(files, 'selected');
		expect(selected.name).toBe('container');
		expect(selected.config).toEqual(expected);
	});

	it('lets a declared container backend override the built-in one', () => {
		const files = `backends:
  container:
    type: container
    runtime: docker
    concurrency: 3
    environment:
      image: registry.example/runner:1
policy:
  backend: container
tasks:
  - name: inherited
    run: echo hi
  - name: overridden
    overrides:
      concurrency: 4
    run: echo hi
`;
		const inherited = resolveTask(files, 'inherited');
		expect(inherited.name).toBe('container');
		expect(inherited.config).toMatchObject({
			type: 'container',
			runtime: 'docker',
			concurrency: 3,
			environment: { kind: 'image', image: 'registry.example/runner:1' },
		});

		const overridden = resolveTask(files, 'overridden');
		expect(overridden.config).toMatchObject({ concurrency: 4 });

		const config = loadConfig(files);
		expect(resolveBuiltinBackendConfig(config.backends, 'container')).toEqual(
			inherited.config,
		);
	});

	it('validates overrides applied to the built-in container backend', () => {
		expect(() =>
			loadConfig(`policy:
  backend: container
  overrides:
    runtime: podman
    network: bridge
tasks:
  - name: a
    run: echo hi
`),
		).toThrow('requires runtime "docker"');
	});

	it('lists both built-in backends in unknown-backend errors', () => {
		expect(() =>
			loadConfig(`policy:
  backend: missing
tasks:
  - name: a
    run: echo hi
`),
		).toThrow('declared: host, container');
	});
});