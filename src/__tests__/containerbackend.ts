import type { ResolvedPackage } from '../system/artifacts';
import type {
	BackendFactoryContext,
	RunRequest,
} from '../backends/backend';
import type { CommandResult } from '../system/command';
import {
	loadConfig,
	type Task,
} from '../config/config';
import {
	ContainerBackend,
	type BackendFactoryOptions,
} from '../container/containerbackend';
import type {
	ContainerCreateSpec,
	ContainerExecOptions,
	ContainerRuntime,
	ContainerRuntimeFactory,
	ContainerRuntimeName,
	RuntimeProbe,
} from '../container/containerruntime';
import { createDebug } from '../system/debug';
import { createLogger } from '../system/log';
import {
	resolveNodeVersions,
	type NodeRelease,
} from '../toolchain/nodeversions';
import { createResolvedPackageManager } from '../toolchain/packagemanagers';
import {
	resolveEffectiveBackend,
	type EffectiveBackend,
} from '../backends/policy';
import type { ReaperFactory } from '../session/reaper';
import { formatRunSlug } from '../runner/runlifecycle';
import {
	createFakeCommandRunner,
	createMemfsFs,
} from './fakes';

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

export const createRuntimeFactory = (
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

export const waitFor = async (predicate: () => boolean): Promise<void> => {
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

export const createHarness = (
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

export const resolvedPackage = (
	overrides: Partial<ResolvedPackage> = {},
): ResolvedPackage => ({
	file: 'artifacts/demo-1.0.0.tgz',
	install: 'local',
	name: 'demo',
	version: '1.0.0',
	path: '/src/artifacts/demo-1.0.0.tgz',
	...overrides,
});

export const createRequest = (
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

export const MANIFEST = `backends:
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
export const APP_FILES = {
	'/src/smoke/app/package.json': JSON.stringify({ name: 'app' }),
	'/src/smoke/app/report.txt': 'ok',
	'/src/artifacts/demo-1.0.0.tgz': '',
};
