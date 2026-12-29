import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
	createFakeCommandRunner,
	createMemfsFs,
} from './__tests__/fakes.js';
import type {
	BackendFactoryContext,
	RunRequest,
} from './backend.js';
import type { ResolvedPackage } from './artifacts.js';
import type { CommandResult } from './command.js';
import {
	loadConfig,
	type Task,
} from './config.js';
import { ConfigError } from './errors.js';
import { createDebug } from './debug.js';
import {
	ContainerBackend,
	type BackendFactoryOptions,
} from './containerbackend.js';
import type {
	ContainerCreateSpec,
	ContainerExecOptions,
	ContainerRuntime,
	ContainerRuntimeFactory,
	ContainerRuntimeName,
	RuntimeProbe,
} from './containerruntime.js';
import { createLogger } from './log.js';
import {
	resolveNodeVersions,
	type NodeRelease,
} from './nodeversions.js';
import { createResolvedPackageManager } from './packagemanagers.js';
import {
	resolveEffectiveBackend,
	type EffectiveBackend,
} from './policy.js';
import type { ReaperFactory } from './reaper.js';
import { formatRunSlug } from './runlifecycle.js';
import {
	BOOT_LABEL,
	CACHE_ENV_LABEL,
	CACHE_LABEL,
	MANAGED_LABEL,
	OWNER_LABEL,
	RUN_LABEL,
	SESSION_LABEL,
} from './session.js';

type FakeRuntimeCalls = {
	probes: ContainerRuntimeName[];
	images: string[];
	builds: Array<{
		containerfile: string;
		context: string;
		buildArgs: Record<string, string>;
		tag: string;
	}>;
	volumes: Array<{ name: string; labels: Record<string, string> }>;
	removedVolumeFilters: Record<string, string>[];
	containers: ContainerCreateSpec[];
	starts: string[];
	execs: Array<{ id: string; argv: string[]; options: ContainerExecOptions }>;
	copiesIn: Array<{ id: string; hostPath: string; containerPath: string }>;
	copiesOut: Array<{ id: string; containerPath: string; hostPath: string }>;
	stops: string[];
	kills: string[];
	removes: string[];
	listFilters: Record<string, string>[];
};

type FakeRuntimeOptions = {
	kind: ContainerRuntimeName;
	probe?: (kind: ContainerRuntimeName) => RuntimeProbe;
	exec?: (
		argv: string[],
		id: string,
	) => CommandResult | Promise<CommandResult>;
	listIds?: () => string[];
	labels?: Record<string, Record<string, string>>;
	onCopyFrom?: (containerPath: string, hostPath: string) => void;
	imageError?: Error;
	buildError?: Error;
	imageOutput?: string;
	buildOutput?: string;
};

const createFakeRuntime = (options: FakeRuntimeOptions) => {
	const calls: FakeRuntimeCalls = {
		probes: [],
		images: [],
		builds: [],
		volumes: [],
		removedVolumeFilters: [],
		containers: [],
		starts: [],
		execs: [],
		copiesIn: [],
		copiesOut: [],
		stops: [],
		kills: [],
		removes: [],
		listFilters: [],
	};
	let next = 0;
	const runtime: ContainerRuntime = {
		kind: options.kind,
		probe: async () => {
			calls.probes.push(options.kind);
			return (
				options.probe?.(options.kind) ?? {
					usable: true,
					rootless: true,
					version: '5.0.0',
					reason: null,
				}
			);
		},
		ensureImage: async (ref, operationOptions) => {
			calls.images.push(ref);
			if (options.imageOutput !== undefined) {
				operationOptions?.onOutput?.(options.imageOutput, 'stderr');
			}
			if (options.imageError !== undefined) {
				throw options.imageError;
			}
			return {
				imageId: 'sha256:image',
				digest: 'sha256:digest',
				envPath: '/usr/bin:/bin',
			};
		},
		buildImage: async (spec, operationOptions) => {
			calls.builds.push(spec);
			if (options.buildOutput !== undefined) {
				operationOptions?.onOutput?.(options.buildOutput, 'stderr');
			}
			if (options.buildError !== undefined) {
				throw options.buildError;
			}
			return {
				imageId: 'sha256:built',
				digest: 'sha256:built-digest',
				envPath: '/usr/bin:/bin',
			};
		},
		ensureVolume: async (name, labels) => {
			calls.volumes.push({ name, labels });
		},
		removeVolumesByLabel: async (labels) => {
			calls.removedVolumeFilters.push(labels);
		},
		createContainer: async (spec) => {
			calls.containers.push(spec);
			next += 1;
			return `cid-${next}`;
		},
		startContainer: async (id) => {
			calls.starts.push(id);
		},
		execInContainer: async (id, argv, execOptions) => {
			calls.execs.push({ id, argv, options: execOptions });
			const scripted = options.exec?.(argv, id);
			return scripted === undefined
				? { exitCode: 0, stdout: '', stderr: '' }
				: await scripted;
		},
		copyIntoContainer: async (id, hostPath, containerPath) => {
			calls.copiesIn.push({ id, hostPath, containerPath });
		},
		copyFromContainer: async (id, containerPath, hostPath) => {
			calls.copiesOut.push({ id, containerPath, hostPath });
			options.onCopyFrom?.(containerPath, hostPath);
		},
		stopContainer: async (id) => {
			calls.stops.push(id);
		},
		killContainer: async (id) => {
			calls.kills.push(id);
		},
		removeContainer: async (id) => {
			calls.removes.push(id);
		},
		listContainerIdsByLabel: async (labels) => {
			calls.listFilters.push(labels);
			return options.listIds?.() ?? [];
		},
		inspectContainerLabels: async (id) => options.labels?.[id] ?? {},
	};
	return { runtime, calls };
};

const createRuntimeFactory = (
	options: Partial<Record<ContainerRuntimeName, FakeRuntimeOptions>>,
) => {
	const created = new Map<
		ContainerRuntimeName,
		ReturnType<typeof createFakeRuntime>
	>();
	const factory: ContainerRuntimeFactory = (name) => {
		let entry = created.get(name);
		if (entry === undefined) {
			const runtimeOptions = options[name];
			if (runtimeOptions === undefined) {
				throw new Error(`No fake runtime configured for ${name}`);
			}
			entry = createFakeRuntime(runtimeOptions);
			created.set(name, entry);
		}
		return entry.runtime;
	};
	return { factory, created };
};

const waitFor = async (predicate: () => boolean): Promise<void> => {
	for (let index = 0; index < 1000; index += 1) {
		if (predicate()) {
			return;
		}
		await Promise.resolve();
	}
	throw new Error('condition not reached');
};

const BASE_ENV = { PATH: '/usr/bin:/bin', XDG_RUNTIME_DIR: '/runtime' };
const RELEASE: NodeRelease = {
	version: '22.20.0',
	major: 22,
	codename: 'Jod',
	npmVersion: '10.9.2',
	activeLts: true,
};
const BASE_FILES = { '/proc/sys/kernel/random/boot_id': 'boot-1\n' };

const createHarness = (
	manifest: string,
	files: Record<string, string>,
	runtimeFactory: ContainerRuntimeFactory,
	extra: Partial<BackendFactoryOptions> & {
		keepRuns?: boolean;
		debugEnabled?: boolean;
	} = {},
) => {
	const memfs = createMemfsFs({ ...BASE_FILES, ...files });
	const config = loadConfig(manifest);
	const task = config.tasks[0];
	if (task === undefined) {
		throw new Error('missing task');
	}
	const effective = resolveEffectiveBackend({
		backends: config.backends,
		policy: config.policy,
		task: { name: task.name, backend: task.backend, overrides: task.overrides },
	});
	const lines: string[] = [];
	const log = createLogger((line) => lines.push(line));
	const context: BackendFactoryContext = {
		fs: memfs.fs,
		nodevm: {
			ensure: async () => undefined,
			exec: async () => ({ exitCode: 0, stdout: '', stderr: '' }),
		},
		paths: {
			srcDir: '/src',
			outDir: '/out',
			runsDir: '/runs',
			pmDir: '/pm',
		},
		baseEnv: BASE_ENV,
		log,
		keepRuns: extra.keepRuns ?? false,
		runner: createFakeCommandRunner(() => ({
			exitCode: 0,
			stdout: '',
			stderr: '',
		})),
		now: () => 1000,
		availableParallelism: () => 8,
		defaultTimeoutMs: 1000,
		...(extra.debugEnabled === true
			? { debug: createDebug(log, () => 1000, true) }
			: {}),
	};
	const reaper = { started: [] as unknown[], stopped: 0 };
	const reaperFactory: ReaperFactory = async (input) => {
		reaper.started.push(input);
		return {
			stop: async () => {
				reaper.stopped += 1;
			},
		};
	};
	const backend = new ContainerBackend(effective, context, {
		createContainerRuntime: runtimeFactory,
		reaperFactory,
		isProcessAlive: extra.isProcessAlive ?? (() => false),
		...(extra.noCache === undefined ? {} : { noCache: extra.noCache }),
		...(extra.flushCache === undefined
			? {}
			: { flushCache: extra.flushCache }),
	});
	return { backend, memfs, lines, effective, task, config, reaper, log };
};

const resolvedPackage = (
	overrides: Partial<ResolvedPackage> = {},
): ResolvedPackage => ({
	file: 'artifacts/demo-1.0.0.tgz',
	install: 'local',
	name: 'demo',
	version: '1.0.0',
	path: '/src/artifacts/demo-1.0.0.tgz',
	...overrides,
});

const createRequest = (
	task: Task,
	effective: EffectiveBackend,
	packages: ResolvedPackage[] = [],
): RunRequest => {
	const node = resolveNodeVersions(['22.20.0'], [RELEASE])[0];
	const pm = task.packageManagers[0];
	if (node === undefined || pm === undefined) {
		throw new Error('missing node or package manager');
	}
	return {
		runSlug: formatRunSlug(task.name, node.version, pm.label, [], []),
		task,
		matrix: [],
		scripts: task.scripts,
		run: task.run,
		node,
		packageManager: createResolvedPackageManager(pm, '10.9.2', '/pm'),
		peers: [],
		packages,
		timeoutMs: 1000,
		environmentKey: effective.configKey,
		variables: { vars: {}, env: {} },
	};
};

const MANIFEST = `backends:
  boxed:
    type: container
tasks:
  - name: app
    backend: boxed
    dir: smoke/app
    packages:
      - artifacts/demo-1.0.0.tgz
    run: echo hi
    artifacts: [report.txt]
`;
const APP_FILES = {
	'/src/smoke/app/package.json': JSON.stringify({ name: 'app' }),
	'/src/smoke/app/report.txt': 'ok',
	'/src/artifacts/demo-1.0.0.tgz': '',
};

describe('ContainerBackend — prepare', () => {
	it('resolves runtime/image, creates cache volumes and provisions toolchain', async () => {
		const podman = createRuntimeFactory({
			podman: { kind: 'podman' },
		});
		const harness = createHarness(MANIFEST, APP_FILES, podman.factory);
		const request = createRequest(
			harness.task,
			harness.effective,
			[resolvedPackage()],
		);

		await harness.backend.prepare([request], { log: harness.log });

		const calls = podman.created.get('podman')?.calls;
		expect(calls?.probes).toEqual(['podman']);
		expect(calls?.images).toEqual([
			'ghcr.io/primebitsorg/smokehouse-worker:latest',
		]);
		expect(calls?.volumes).toHaveLength(5);
		for (const volume of calls?.volumes ?? []) {
			expect(volume.name).toContain(harness.effective.configKey);
			expect(volume.labels[CACHE_ENV_LABEL]).toBe(
				harness.effective.configKey,
			);
			expect(volume.labels[CACHE_LABEL]).toBe('true');
			expect(volume.labels[MANAGED_LABEL]).toBe('true');
		}
		expect(calls?.containers).toHaveLength(1);
		const provisioning = calls?.containers[0];
		expect(provisioning).toMatchObject({
			image: 'ghcr.io/primebitsorg/smokehouse-worker:latest',
			network: 'pasta',
			entrypoint: '/bin/sleep',
			command: ['infinity'],
		});
		expect(provisioning?.labels[RUN_LABEL]).toBe('provision');
		expect(provisioning?.labels[SESSION_LABEL]).toEqual(
			expect.any(String),
		);
		expect(provisioning?.mounts.map((mount) => mount.target)).toEqual([
			'/var/cache/smokehouse/fnm',
			'/var/cache/smokehouse/pm',
			'/var/cache/smokehouse/npm',
			'/var/cache/smokehouse/xdg',
			'/var/cache/smokehouse/browsers',
		]);
		expect(
			calls?.execs.some(
				(exec) => exec.argv.join(' ') === 'fnm install 22.20.0',
			),
		).toBe(true);
		expect(calls?.starts).toEqual(['cid-1']);
		expect(calls?.removes).toContain('cid-1');

		const sessions = await harness.memfs.fs.listDir(
			'/runtime/smokehouse-sessions',
		);
		expect(sessions).toHaveLength(1);
		const journal = JSON.parse(
			harness.memfs.readText(
				`/runtime/smokehouse-sessions/${sessions[0]?.name}/journal.json`,
			),
		) as { containers: unknown[] };
		expect(journal.containers).toEqual([]);
		expect(harness.reaper.started).toHaveLength(1);
		expect(harness.backend.capabilities.runtime).toBe('podman');

		await harness.backend.dispose();
		expect(harness.reaper.stopped).toBe(1);
	});

	it('keeps the runtime default network for the provisioning container when tasks use network: none', async () => {
		const podman = createRuntimeFactory({ podman: { kind: 'podman' } });
		const manifest = `backends:
  boxed:
    type: container
    network: none
tasks:
  - name: app
    backend: boxed
    run: echo hi
`;
		const harness = createHarness(manifest, {}, podman.factory);
		const request = createRequest(harness.task, harness.effective);

		await harness.backend.prepare([request], { log: harness.log });
		await harness.backend.execute(request, { log: harness.log });

		const calls = podman.created.get('podman')?.calls;
		expect(calls?.containers).toHaveLength(2);
		expect(calls?.containers[0]).toMatchObject({ network: 'pasta' });
		expect(calls?.containers[1]).toMatchObject({ network: 'none' });
		await harness.backend.dispose();
	});

	it('uses the docker default bridge network for provisioning with network: none', async () => {
		const docker = createRuntimeFactory({
			podman: {
				kind: 'podman',
				probe: () => ({
					usable: false,
					rootless: false,
					version: null,
					reason: 'no podman',
				}),
			},
			docker: { kind: 'docker' },
		});
		const manifest = `backends:
  boxed:
    type: container
    runtime: docker
    network: none
tasks:
  - name: app
    backend: boxed
    run: echo hi
`;
		const harness = createHarness(manifest, {}, docker.factory);
		const request = createRequest(harness.task, harness.effective);

		await harness.backend.prepare([request], { log: harness.log });
		await harness.backend.execute(request, { log: harness.log });

		const calls = docker.created.get('docker')?.calls;
		expect(calls?.containers).toHaveLength(2);
		expect(calls?.containers[0]).toMatchObject({ network: 'bridge' });
		expect(calls?.containers[1]).toMatchObject({ network: 'none' });
		await harness.backend.dispose();
	});

	it('uses an explicit docker runtime and reports unusable runtimes', async () => {
		const dockerOnly = createRuntimeFactory({
			podman: {
				kind: 'podman',
				probe: () => ({
					usable: false,
					rootless: false,
					version: null,
					reason: 'no podman',
				}),
			},
			docker: {
				kind: 'docker',
				probe: () => ({
					usable: true,
					rootless: false,
					version: '27.0.0',
					reason: null,
				}),
			},
		});
		const manifest = `backends:
  boxed:
    type: container
    runtime: auto
tasks:
  - name: app
    backend: boxed
    run: echo hi
`;
		const harness = createHarness(manifest, {}, dockerOnly.factory);
		const request = createRequest(harness.task, harness.effective);

		await harness.backend.prepare([request], { log: harness.log });

		expect(
			dockerOnly.created.get('podman')?.calls.probes,
		).toEqual(['podman']);
		expect(
			dockerOnly.created.get('docker')?.calls.probes,
		).toEqual(['docker']);
		expect(harness.backend.capabilities.runtime).toBe('docker');
		expect(
			dockerOnly.created.get('docker')?.calls.containers[0]?.network,
		).toBe('bridge');
		await harness.backend.dispose();

		const rootful = createRuntimeFactory({
			podman: {
				kind: 'podman',
				probe: () => ({
					usable: true,
					rootless: false,
					version: '5.0.0',
					reason: null,
				}),
			},
		});
		const rootfulManifest = `backends:
  boxed:
    type: container
    runtime: podman
tasks:
  - name: app
    backend: boxed
    run: echo hi
`;
		const rootfulHarness = createHarness(
			rootfulManifest,
			{},
			rootful.factory,
		);
		await expect(
			rootfulHarness.backend.prepare([], { log: rootfulHarness.log }),
		).rejects.toThrow('rootless mode is required');

		const broken = createRuntimeFactory({
			podman: {
				kind: 'podman',
				probe: () => ({
					usable: false,
					rootless: false,
					version: null,
					reason: 'missing podman',
				}),
			},
			docker: {
				kind: 'docker',
				probe: () => ({
					usable: false,
					rootless: false,
					version: null,
					reason: 'missing docker',
				}),
			},
		});
		const brokenHarness = createHarness(manifest, {}, broken.factory);
		await expect(
			brokenHarness.backend.prepare([], { log: brokenHarness.log }),
		).rejects.toThrow(
			'podman is not usable: missing podman; docker is not usable: missing docker',
		);
	});
});

describe('ContainerBackend — availability', () => {
	it('reports available when a rootless podman is usable', async () => {
		const podman = createRuntimeFactory({ podman: { kind: 'podman' } });
		const harness = createHarness(MANIFEST, APP_FILES, podman.factory);

		await expect(harness.backend.checkAvailability()).resolves.toEqual({
			available: true,
		});
		expect(podman.created.get('podman')?.calls.probes).toEqual(['podman']);
	});

	it('reports rootless guidance when podman runs rootful', async () => {
		const rootful = createRuntimeFactory({
			podman: {
				kind: 'podman',
				probe: () => ({
					usable: true,
					rootless: false,
					version: '5.0.0',
					reason: null,
				}),
			},
		});
		const manifest = `backends:
  boxed:
    type: container
    runtime: podman
tasks:
  - name: app
    backend: boxed
    run: echo hi
`;
		const harness = createHarness(manifest, {}, rootful.factory);

		await expect(harness.backend.checkAvailability()).resolves.toEqual({
			available: false,
			reason: 'podman is not usable: rootless mode is required',
			install:
				'rootless Podman (podman, passt, fuse-overlayfs, uidmap) or Docker and rerun.',
		});
	});

	it('selects docker under runtime auto when podman is unusable', async () => {
		const auto = createRuntimeFactory({
			podman: {
				kind: 'podman',
				probe: () => ({
					usable: false,
					rootless: false,
					version: null,
					reason: 'Error: spawn podman ENOENT',
				}),
			},
			docker: {
				kind: 'docker',
				probe: () => ({
					usable: true,
					rootless: false,
					version: '27.0.0',
					reason: null,
				}),
			},
		});
		const manifest = `backends:
  boxed:
    type: container
    runtime: auto
tasks:
  - name: app
    backend: boxed
    run: echo hi
`;
		const harness = createHarness(manifest, {}, auto.factory);

		await expect(harness.backend.checkAvailability()).resolves.toEqual({
			available: true,
		});
		expect(auto.created.get('podman')?.calls.probes).toEqual(['podman']);
		expect(auto.created.get('docker')?.calls.probes).toEqual(['docker']);
	});

	it('reports every runtime failure under runtime auto', async () => {
		const broken = createRuntimeFactory({
			podman: {
				kind: 'podman',
				probe: () => ({
					usable: true,
					rootless: false,
					version: '5.0.0',
					reason: null,
				}),
			},
			docker: {
				kind: 'docker',
				probe: () => ({
					usable: false,
					rootless: false,
					version: null,
					reason: 'Error: spawn docker ENOENT',
				}),
			},
		});
		const manifest = `backends:
  boxed:
    type: container
    runtime: auto
tasks:
  - name: app
    backend: boxed
    run: echo hi
`;
		const harness = createHarness(manifest, {}, broken.factory);

		await expect(harness.backend.checkAvailability()).resolves.toEqual({
			available: false,
			reason:
				'podman is not usable: rootless mode is required; docker is not available',
			install:
				'rootless Podman (podman, passt, fuse-overlayfs, uidmap) or Docker and rerun.',
		});
	});

	it('reuses the availability probe in prepare', async () => {
		const podman = createRuntimeFactory({ podman: { kind: 'podman' } });
		const harness = createHarness(MANIFEST, APP_FILES, podman.factory);

		await harness.backend.checkAvailability();
		await harness.backend.prepare([], { log: harness.log });

		expect(podman.created.get('podman')?.calls.probes).toEqual(['podman']);
		await harness.backend.dispose();
	});

	it('wraps image pull authentication failures with actionable hints', async () => {
		const streamed =
			'Trying to pull ghcr.io/primebitsorg/smokehouse-worker:latest...\nError: unauthorized';
		const podman = createRuntimeFactory({
			podman: {
				kind: 'podman',
				imageOutput: `${streamed}\n`,
				imageError: new Error(
					`Image pull ghcr.io/primebitsorg/smokehouse-worker:latest failed (exit code 125): ${streamed}`,
				),
			},
		});
		const harness = createHarness(MANIFEST, APP_FILES, podman.factory);
		const request = createRequest(harness.task, harness.effective, [
			resolvedPackage(),
		]);

		const caught = await harness.backend
			.prepare([request], { log: harness.log })
			.catch((error: unknown) => error);

		expect(caught).toBeInstanceOf(ConfigError);
		const message = caught instanceof Error ? caught.message : '';
		expect(message).toContain(
			'failed to pull environment image ghcr.io/primebitsorg/smokehouse-worker:latest',
		);
		expect(message).toContain('podman login ghcr.io');
		expect(message).toContain('docker login ghcr.io');
		expect(message).toContain('backends.container.environment.image');
		expect(message).toContain('install fnm');
		// The streamed pull output is logged once, not repeated in the error detail.
		expect(message).not.toContain('Trying to pull');
		expect(harness.lines.join('')).toContain('Trying to pull');
	});

	it('wraps other image pull failures with a generic registry hint', async () => {
		const podman = createRuntimeFactory({
			podman: {
				kind: 'podman',
				imageError: new Error(
					'Image pull registry.example/runner:1 failed (exit code 125): connection refused',
				),
			},
		});
		const manifest = `backends:
  boxed:
    type: container
    environment:
      image: registry.example/runner:1
tasks:
  - name: app
    backend: boxed
    run: echo hi
`;
		const harness = createHarness(manifest, {}, podman.factory);
		const request = createRequest(harness.task, harness.effective);

		const caught = await harness.backend
			.prepare([request], { log: harness.log })
			.catch((error: unknown) => error);

		expect(caught).toBeInstanceOf(ConfigError);
		const message = caught instanceof Error ? caught.message : '';
		expect(message).toContain(
			'failed to pull environment image registry.example/runner:1:',
		);
		expect(message).toContain('connection refused');
		expect(message).toContain('Check the image reference');
		expect(message).not.toContain('podman login');
	});

	it('logs per-step debug timings including individual teardown steps', async () => {
		const podman = createRuntimeFactory({ podman: { kind: 'podman' } });
		const harness = createHarness(MANIFEST, APP_FILES, podman.factory, {
			debugEnabled: true,
		});
		const request = createRequest(harness.task, harness.effective, [
			resolvedPackage(),
		]);

		await harness.backend.prepare([request], { log: harness.log });
		await harness.backend.execute(request, { log: harness.log });

		expect(harness.lines).toContain(
			'debug: container: ensure image ghcr.io/primebitsorg/smokehouse-worker:latest (0ms)',
		);
		const teardown = [
			'debug: run app@node22.20.0-npm: container stop (0ms)',
			'debug: run app@node22.20.0-npm: container kill (0ms)',
			'debug: run app@node22.20.0-npm: container remove (0ms)',
		];
		for (const line of teardown) {
			expect(harness.lines).toContain(line);
		}
		await harness.backend.dispose();
	});

	it('wraps environment image build failures with a containerfile hint', async () => {
		const podman = createRuntimeFactory({
			podman: {
				kind: 'podman',
				buildError: new Error(
					'Image build localhost/smokehouse-env:abc failed (exit code 1): boom',
				),
			},
		});
		const manifest = `backends:
  boxed:
    type: container
    environment:
      containerfile: environment/Containerfile
      context: environment
tasks:
  - name: app
    backend: boxed
    run: echo hi
`;
		const harness = createHarness(manifest, {}, podman.factory);
		const request = createRequest(harness.task, harness.effective);

		const caught = await harness.backend
			.prepare([request], { log: harness.log })
			.catch((error: unknown) => error);

		expect(caught).toBeInstanceOf(ConfigError);
		const message = caught instanceof Error ? caught.message : '';
		expect(message).toContain(
			'failed to build environment image localhost/smokehouse-env:',
		);
		expect(message).toContain('containerfile, context and buildArgs');
	});
});

describe('ContainerBackend — execute', () => {
	it('copies staged files into a container, runs steps, collects artifacts and removes it', async () => {
		const podman = createRuntimeFactory({
			podman: {
				kind: 'podman',
				exec: (argv) => {
					if (argv[0] === 'test' && argv[1] === '-e') {
						return {
							exitCode:
								argv[2] === '/tmp/smokehouse/work/report.txt' ? 0 : 1,
							stdout: '',
							stderr: '',
						};
					}
					return { exitCode: 0, stdout: '', stderr: '' };
				},
			},
		});
		const harness = createHarness(MANIFEST, APP_FILES, podman.factory);
		const request = createRequest(harness.task, harness.effective, [
			resolvedPackage(),
		]);
		await harness.backend.prepare([request], { log: harness.log });
		const calls = podman.created.get('podman')?.calls;
		const createdBefore = calls?.containers.length ?? 0;

		const result = await harness.backend.execute(request, {
			log: harness.log,
		});

		expect(result).toMatchObject({
			ok: true,
			error: null,
			provenance: {
				backend: 'boxed',
				kind: 'container',
				runtime: 'podman',
				configKey: harness.effective.configKey,
				image: 'sha256:image',
				imageDigest: 'sha256:digest',
			},
		});
		const runContainer = calls?.containers[createdBefore];
		expect(runContainer?.name).toMatch(/^smokehouse-[0-9a-f]{8}-/);
		expect(runContainer?.labels[RUN_LABEL]).toBe(request.runSlug);
		expect(runContainer?.labels[SESSION_LABEL]).toEqual(expect.any(String));
		expect(runContainer?.mounts[0]).toEqual({
			source: path.resolve(`/out/${request.runSlug}`),
			target: '/tmp/smokehouse/out',
			readOnly: false,
		});
		expect(runContainer?.mounts.map((mount) => mount.target)).toEqual([
			'/tmp/smokehouse/out',
			'/tmp/smokehouse/global',
			'/tmp/smokehouse/home',
			'/var/cache/smokehouse/fnm',
			'/var/cache/smokehouse/pm',
			'/var/cache/smokehouse/npm',
			'/var/cache/smokehouse/xdg',
			'/var/cache/smokehouse/browsers',
		]);
		expect(runContainer?.network).toBe('pasta');
		expect(
			calls?.execs.find((exec) => exec.argv.includes('echo hi'))?.argv,
		).toEqual([
			'fnm',
			'exec',
			'--using=22.20.0',
			'--',
			'bash',
			'-c',
			'echo hi',
		]);
		expect(calls?.copiesIn).toEqual([
			{
				id: 'cid-2',
				hostPath: path.resolve(`/runs/${request.runSlug}/container`),
				containerPath: '/tmp/smokehouse',
			},
		]);
		expect(calls?.copiesOut).toContainEqual({
			id: 'cid-2',
			containerPath: '/tmp/smokehouse/work/report.txt',
			hostPath: path.resolve(`/out/${request.runSlug}/report.txt`),
		});
		expect(calls?.removes).toContain('cid-2');
		expect(calls?.stops).toContain('cid-2');
		expect(harness.memfs.exists(`/runs/${request.runSlug}`)).toBe(false);
		expect(harness.memfs.exists(`/out/${request.runSlug}`)).toBe(true);
		await harness.backend.dispose();
	});

	it('fails the run when a step exits non-zero and saves the transcript', async () => {
		const podman = createRuntimeFactory({
			podman: {
				kind: 'podman',
				exec: (argv) =>
					argv.includes('echo fail')
						? { exitCode: 2, stdout: '', stderr: 'bad' }
						: { exitCode: 0, stdout: '', stderr: '' },
			},
		});
		const manifest = `backends:
  boxed:
    type: container
tasks:
  - name: app
    backend: boxed
    dir: smoke/app
    run: echo fail
`;
		const harness = createHarness(
			manifest,
			APP_FILES,
			podman.factory,
			{ keepRuns: true },
		);
		const request = createRequest(harness.task, harness.effective);
		await harness.backend.prepare([request], { log: harness.log });

		const result = await harness.backend.execute(request, {
			log: harness.log,
		});

		expect(result.ok).toBe(false);
		expect(result.error).toBe('Command failed (exit code 2): echo fail');
		expect(
			harness.memfs.exists(`/runs/${request.runSlug}/logs/smokehouse.log`),
		).toBe(true);
		expect(
			harness.memfs.exists(`/out/${request.runSlug}/smokehouse.log`),
		).toBe(true);
		expect(podman.created.get('podman')?.calls.removes).toContain('cid-2');
		await harness.backend.dispose();
	});
});

describe('ContainerBackend — cache, flags and workspace export', () => {
	it('skips cache volumes and provisions inside the run container when caching is off', async () => {
		const podman = createRuntimeFactory({ podman: { kind: 'podman' } });
		const manifest = `backends:
  boxed:
    type: container
    cache: false
tasks:
  - name: app
    backend: boxed
    dir: smoke/app
    run: echo hi
`;
		const harness = createHarness(manifest, APP_FILES, podman.factory);
		const request = createRequest(harness.task, harness.effective);
		await harness.backend.prepare([request], { log: harness.log });
		const calls = podman.created.get('podman')?.calls;
		expect(calls?.volumes).toEqual([]);
		expect(calls?.containers).toHaveLength(0);

		const result = await harness.backend.execute(request, {
			log: harness.log,
		});

		expect(result.ok).toBe(true);
		expect(calls?.containers[0]?.mounts).toEqual([
			{
				source: path.resolve(`/out/${request.runSlug}`),
				target: '/tmp/smokehouse/out',
				readOnly: false,
			},
			{
				source: path.resolve(`/runs/${request.runSlug}/global`),
				target: '/tmp/smokehouse/global',
				readOnly: false,
			},
			{
				source: path.resolve(`/runs/${request.runSlug}/home`),
				target: '/tmp/smokehouse/home',
				readOnly: false,
			},
		]);
		const runExecs =
			calls?.execs.filter((exec) => exec.id === 'cid-1') ?? [];
		expect(runExecs[0]?.argv).toEqual(['fnm', 'install', '22.20.0']);
		await harness.backend.dispose();
	});

	it('flushes labeled cache volumes only when flushCache is requested', async () => {
		const podman = createRuntimeFactory({ podman: { kind: 'podman' } });
		const harness = createHarness(MANIFEST, APP_FILES, podman.factory, {
			flushCache: true,
		});

		await harness.backend.prepare([], { log: harness.log });

		const calls = podman.created.get('podman')?.calls;
		expect(calls?.removedVolumeFilters).toEqual([
			{ [CACHE_ENV_LABEL]: harness.effective.configKey },
		]);
		expect(calls?.volumes).toHaveLength(5);
		await harness.backend.dispose();
	});

	it('skips cache volumes with noCache and does not flush', async () => {
		const podman = createRuntimeFactory({ podman: { kind: 'podman' } });
		const harness = createHarness(MANIFEST, APP_FILES, podman.factory, {
			noCache: true,
			flushCache: true,
		});

		await harness.backend.prepare([], { log: harness.log });

		const calls = podman.created.get('podman')?.calls;
		expect(calls?.volumes).toEqual([]);
		expect(calls?.removedVolumeFilters).toEqual([]);
		await harness.backend.dispose();
	});

	it('exports the container workdir to the host when keepRuns is set', async () => {
		const podman = createRuntimeFactory({ podman: { kind: 'podman' } });
		const harness = createHarness(MANIFEST, APP_FILES, podman.factory, {
			keepRuns: true,
		});
		const request = createRequest(harness.task, harness.effective, [
			resolvedPackage(),
		]);
		await harness.backend.prepare([request], { log: harness.log });

		await harness.backend.execute(request, { log: harness.log });

		const calls = podman.created.get('podman')?.calls;
		expect(calls?.copiesOut).toContainEqual({
			id: 'cid-2',
			containerPath: '/tmp/smokehouse/work',
			hostPath: path.resolve(`/runs/${request.runSlug}/container/work`),
		});
		expect(harness.memfs.exists(`/runs/${request.runSlug}`)).toBe(true);
		expect(calls?.removes).toContain('cid-2');
		await harness.backend.dispose();
	});
});

describe('ContainerBackend — abort, stale cleanup and Containerfile environments', () => {
	it('kills and removes active containers when aborted', async () => {
		const pending: {
			resolve: ((result: CommandResult) => void) | null;
		} = { resolve: null };
		let started = false;
		const podman = createRuntimeFactory({
			podman: {
				kind: 'podman',
				exec: (argv) => {
					if (argv.includes('echo hi')) {
						started = true;
						return new Promise<CommandResult>((resolve) => {
							pending.resolve = resolve;
						});
					}
					return { exitCode: 0, stdout: '', stderr: '' };
				},
			},
		});
		const manifest = `backends:
  boxed:
    type: container
tasks:
  - name: app
    backend: boxed
    run: echo hi
`;
		const harness = createHarness(manifest, {}, podman.factory);
		const request = createRequest(harness.task, harness.effective);
		await harness.backend.prepare([request], { log: harness.log });
		const calls = podman.created.get('podman')?.calls;

		const runPromise = harness.backend.execute(request, {
			log: harness.log,
		});
		await waitFor(() => started);
		await harness.backend.abort();
		expect(calls?.kills).toContain('cid-2');
		expect(calls?.removes).toContain('cid-2');
		pending.resolve?.({ exitCode: 130, stdout: '', stderr: 'Cancelled' });

		const result = await runPromise;
		expect(result.ok).toBe(false);
		expect(result.error).toBe('cancelled');
		await harness.backend.dispose();
		expect(harness.reaper.stopped).toBe(1);
	});

	it('removes stale sessions during prepare and keeps live ones', async () => {
		const podman = createRuntimeFactory({
			podman: {
				kind: 'podman',
				listIds: () => ['c-stale', 'c-live'],
				labels: {
					'c-stale': {
						[MANAGED_LABEL]: 'true',
						[SESSION_LABEL]: 'stale',
						[OWNER_LABEL]: '999',
						[BOOT_LABEL]: 'boot-1',
					},
					'c-live': {
						[MANAGED_LABEL]: 'true',
						[SESSION_LABEL]: 'live',
						[OWNER_LABEL]: '123',
						[BOOT_LABEL]: 'boot-1',
					},
				},
			},
		});
		const harness = createHarness(
			MANIFEST,
			{ '/runtime/smokehouse-sessions/live/lock': '{}' },
			podman.factory,
			{ isProcessAlive: (pid) => pid === 123 },
		);

		await harness.backend.prepare([], { log: harness.log });

		const calls = podman.created.get('podman')?.calls;
		expect(calls?.listFilters).toEqual([{ [MANAGED_LABEL]: 'true' }]);
		expect(calls?.kills.sort()).toEqual(['c-stale']);
		expect(calls?.removes.sort()).toEqual(['c-stale']);
		expect(harness.lines).toContain(
			'stale cleanup: removed session stale (1 container(s))',
		);
		await harness.backend.dispose();
	});

	it('builds the environment from a Containerfile and uses the built tag', async () => {
		const podman = createRuntimeFactory({ podman: { kind: 'podman' } });
		const manifest = `backends:
  boxed:
    type: container
    environment:
      containerfile: smoke/Containerfile
      context: smoke
      buildArgs:
        BROWSER: chromium
tasks:
  - name: app
    backend: boxed
    run: echo hi
`;
		const harness = createHarness(
			manifest,
			{ '/src/smoke/Containerfile': 'FROM scratch\n' },
			podman.factory,
		);

		await harness.backend.prepare([], { log: harness.log });

		const calls = podman.created.get('podman')?.calls;
		expect(calls?.images).toEqual([]);
		expect(calls?.builds).toEqual([
			{
				containerfile: path.resolve('/src/smoke/Containerfile'),
				context: path.resolve('/src/smoke'),
				buildArgs: { BROWSER: 'chromium' },
				tag: `localhost/smokehouse-env:${harness.effective.configKey}`,
			},
		]);
		await harness.backend.dispose();
	});

	it('keys containerfile cache volumes by build inputs, not the built image id', async () => {
		const manifest = `backends:
  boxed:
    type: container
    environment:
      containerfile: smoke/Containerfile
      context: smoke
tasks:
  - name: app
    backend: boxed
    run: echo hi
`;
		const volumeNames = async (
			containerfile: string,
		): Promise<string[]> => {
			const podman = createRuntimeFactory({ podman: { kind: 'podman' } });
			const harness = createHarness(
				manifest,
				{ '/src/smoke/Containerfile': containerfile },
				podman.factory,
			);
			await harness.backend.prepare([], { log: harness.log });
			const names = (podman.created.get('podman')?.calls.volumes ?? []).map(
				(volume) => volume.name,
			);
			await harness.backend.dispose();
			return names;
		};

		const first = await volumeNames('FROM one\n');
		const repeated = await volumeNames('FROM one\n');
		const changed = await volumeNames('FROM two\n');

		expect(first).toHaveLength(5);
		expect(repeated).toEqual(first);
		expect(changed).not.toEqual(first);
	});
});
