import { createHash, type Hash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type {
	BackendAvailability,
	BackendCapabilities,
	BackendExecuteOptions,
	BackendFactoryContext,
	BackendPrepareOptions,
	BackendProvenance,
	RunRequest,
	RunResult,
	RunnerBackend,
} from '../backends/backend';
import type { ContainerBackendConfig } from '../config/config';
import { debugOf, type Debug } from '../system/debug';
import { ConfigError } from '../system/errors';
import {
	CONTAINER_GLOBAL_DIR,
	CONTAINER_HOME_DIR,
	CONTAINER_OUT_DIR,
	CONTAINER_PATH_FALLBACK,
	CONTAINER_SRC_DIR,
	CONTAINER_STUBS_DIR,
	CONTAINER_TMP_DIR,
	CONTAINER_WORK_DIR,
	CONTAINER_WORKSPACE_ROOT,
	isReservedContainerPath,
} from './containerpaths';
import type { RunContext, RunDeps, RunPaths, RunnerPaths } from '../runner/context';
import {
	createCliContainerRuntime,
	type ContainerCreateSpec,
	type ContainerMountSpec,
	type ContainerOperationOptions,
	type ContainerRuntime,
	type ContainerRuntimeFactory,
	type ContainerRuntimeName,
	type ImageInfo,
	type RuntimeProbe,
} from './containerruntime';
import type { NodeVersionManager } from '../toolchain/nodevm';
import {
	packageManagerRegistrySpec,
	type PackageManagerRegistryName,
} from '../toolchain/packagemanagers';
import type { EffectiveBackend } from '../backends/policy';
import { launchReaper, type ReaperFactory, type ReaperHandle } from '../session/reaper';
import {
	cleanupRunWorkspace,
	createHostRunPaths,
	createRunContext,
	prepareRunWorkspace,
	runSteps,
	stageRunFiles,
} from '../runner/runlifecycle';
import {
	CACHE_ENV_LABEL,
	CACHE_KIND_LABEL,
	CACHE_LABEL,
	ContainerSession,
	MANAGED_LABEL,
	RUN_LABEL,
	cleanupStaleContainers,
	defaultIsProcessAlive,
} from '../session/session';
import { saveFailureLog, slugify } from '../runner/workspace';
import { describeRunFailure } from '../runner/failure';

export type BackendFactoryOptions = {
	createContainerRuntime?: ContainerRuntimeFactory;
	reaperFactory?: ReaperFactory;
	isProcessAlive?: (pid: number) => boolean;
	noCache?: boolean;
	flushCache?: boolean;
};

const CONTAINER_SHM_SIZE = '1g';
const PROVISION_TIMEOUT_MS = 600_000;
const IMAGE_PULL_TIMEOUT_MS = 600_000;
const IMAGE_BUILD_TIMEOUT_MS = 900_000;
const CACHE_KINDS = ['fnm', 'pm', 'npm', 'xdg', 'browsers'] as const;
type CacheKind = (typeof CACHE_KINDS)[number];

const CONTAINER_INSTALL_GUIDE =
	'rootless Podman (podman, passt, fuse-overlayfs, uidmap) or Docker and rerun.';

const IMAGE_AUTH_ERROR_PATTERN =
	/unauthorized|authentication required|denied|invalid username\/password|\b401\b|\b403\b/i;

const imageRegistryHost = (ref: string): string | null => {
	const slash = ref.indexOf('/');
	if (slash === -1) {
		return null;
	}
	const host = ref.slice(0, slash);
	return host.includes('.') || host.includes(':') || host === 'localhost'
		? host
		: null;
};

const summarizeImageError = (error: unknown): string => {
	const text = (error instanceof Error ? error.message : String(error)).trim();
	return text.length <= 400 ? text : `${text.slice(0, 397)}...`;
};

/**
 * Runtime pull/build errors usually repeat the output that was already streamed
 * to the log. Drop that repeated block so the ConfigError stays readable.
 */
const stripStreamedOutput = (detail: string, streamed: string): string => {
	const streamedText = streamed.trim();
	if (streamedText.length === 0 || !detail.includes(streamedText)) {
		return detail;
	}
	const remainder = detail
		.replace(streamedText, '')
		.replace(/:\s*$/, '')
		.trim();
	return remainder.length > 0 ? remainder : 'see output above';
};

type RuntimeAvailability =
	| { available: true; runtime: ContainerRuntime; name: ContainerRuntimeName }
	| { available: false; reason: string };

const createContainerRunPaths = (
	paths: RunnerPaths,
	runSlug: string,
): RunPaths => {
	const host = createHostRunPaths(paths, runSlug);
	// Host staging mirrors the container workspace so it can be copied into the
	// container with a single `cp` of `<runDir>/container` to `/tmp/smokehouse`.
	const containerRoot = path.posix.join(host.runDir, 'container');
	return {
		...host,
		workDir: path.posix.join(containerRoot, 'work'),
		stubsDir: path.posix.join(containerRoot, 'stubs'),
		exec: {
			workDir: CONTAINER_WORK_DIR,
			stubsDir: CONTAINER_STUBS_DIR,
			globalDir: CONTAINER_GLOBAL_DIR,
			outDir: CONTAINER_OUT_DIR,
			srcDir: CONTAINER_SRC_DIR,
		},
	};
};

const hostRunDir = (runPaths: RunPaths, name: string): string =>
	path.posix.join(runPaths.runDir, name);

const imageKeyFor = (info: ImageInfo): string =>
	createHash('sha256')
		.update(`${info.imageId}|${info.digest ?? ''}`)
		.digest('hex')
		.slice(0, 8);

const createContainerNodeVersionManager = (
	getContainerId: () => string | null,
	runtime: ContainerRuntime,
	baseEnv: Record<string, string | undefined>,
	defaultTimeoutMs: number,
): NodeVersionManager => ({
	ensure: async (version, options) => {
		const id = getContainerId();
		if (id === null) {
			throw new Error('Container is not running');
		}
		const result = await runtime.execInContainer(
			id,
			['fnm', 'install', version],
			{
				cwd: CONTAINER_TMP_DIR,
				env: baseEnv,
				timeoutMs: PROVISION_TIMEOUT_MS,
				signal: options?.signal,
			},
		);
		if (result.exitCode !== 0) {
			throw new Error(
				`fnm install ${version} failed in container (exit code ${result.exitCode}): ${result.stderr.trim()}`,
			);
		}
	},
	exec: async (version, command, args, options) => {
		const id = getContainerId();
		if (id === null) {
			throw new Error('Container is not running');
		}
		return runtime.execInContainer(
			id,
			['fnm', 'exec', `--using=${version}`, '--', command, ...args],
			{
				cwd: options.cwd,
				env: options.env,
				timeoutMs: options.timeoutMs ?? defaultTimeoutMs,
				onOutput: options.onOutput,
				signal: options.signal,
			},
		);
	},
});

export class ContainerBackend implements RunnerBackend {
	public capabilities: BackendCapabilities;

	private readonly debug: Debug;

	private provenance: BackendProvenance;

	private readonly config: ContainerBackendConfig;

	private readonly options: BackendFactoryOptions;

	private readonly sessionRoot: string;

	private runtime: ContainerRuntime | null = null;

	private runtimeName: ContainerRuntimeName | null = null;

	private runtimeAvailability: RuntimeAvailability | null = null;

	private imageRef: string | null = null;

	private imageInfo: ImageInfo | null = null;

	private imagePath: string | null = null;

	private imageCacheKey: string | null = null;

	private cacheVolumeNames: Record<CacheKind, string> | null = null;

	private session: ContainerSession | null = null;

	private reaper: ReaperHandle | null = null;

	private readonly activeContainers = new Set<string>();

	private prepared = false;

	private readonly runtimeFactory: ContainerRuntimeFactory;

	private readonly reaperFactory: ReaperFactory;

	private readonly isProcessAlive: (pid: number) => boolean;

	constructor(
		private readonly effective: EffectiveBackend,
		private readonly context: BackendFactoryContext,
		options: BackendFactoryOptions = {},
	) {
		const config = effective.config;
		if (config.type !== 'container') {
			throw new Error(
				`Container backend requires a container config (got ${config.type})`,
			);
		}
		this.config = config;
		this.options = options;
		this.debug = debugOf(context.debug);
		this.runtimeFactory =
			options.createContainerRuntime ?? createCliContainerRuntime;
		this.reaperFactory = options.reaperFactory ?? launchReaper;
		this.isProcessAlive = options.isProcessAlive ?? defaultIsProcessAlive;
		const initialRuntime: ContainerRuntimeName =
			this.config.runtime === 'docker' ? 'docker' : 'podman';
		this.capabilities = {
			kind: 'container',
			runtime: initialRuntime,
			isolatesNetwork: true,
			isolatesFilesystem: true,
			isolatesProcesses: true,
			safeConcurrency: true,
			supportsCustomEnvironment: true,
			supportsResourceLimits: true,
		};
		this.provenance = {
			backend: effective.name,
			kind: 'container',
			runtime: initialRuntime,
			configKey: effective.configKey,
		};
		const runtimeDir = context.baseEnv.XDG_RUNTIME_DIR ?? tmpdir();
		this.sessionRoot = path.posix.join(runtimeDir, 'smokehouse-sessions');
	}

	private requireRuntime(): ContainerRuntime {
		if (this.runtime === null) {
			throw new Error('Container backend is not prepared');
		}
		return this.runtime;
	}

	private requireSession(): ContainerSession {
		if (this.session === null) {
			throw new Error('Container session is not started');
		}
		return this.session;
	}

	private requireImageRef(): string {
		if (this.imageRef === null) {
			throw new Error('Container environment image is not resolved');
		}
		return this.imageRef;
	}

	private operationOptions(signal?: AbortSignal): ContainerOperationOptions {
		return { timeoutMs: this.context.defaultTimeoutMs, signal };
	}

	private cacheEnabled(): boolean {
		return this.config.cache.enabled && this.options.noCache !== true;
	}

	private containerPath(): string {
		return this.imagePath ?? CONTAINER_PATH_FALLBACK;
	}

	private containerBaseEnv(): Record<string, string | undefined> {
		const paths = this.config.cache.paths;
		return {
			HOME: CONTAINER_TMP_DIR,
			PATH: this.containerPath(),
			LANG: 'C.UTF-8',
			FNM_DIR: paths.fnm,
			FNM_LOGLEVEL: 'error',
			XDG_CACHE_HOME: paths.xdg,
			npm_config_cache: paths.npm,
			PLAYWRIGHT_BROWSERS_PATH: paths.browsers,
		};
	}

	private validateContainerPaths(): void {
		if (this.config.cache.enabled) {
			for (const [kind, target] of Object.entries(this.config.cache.paths)) {
				if (isReservedContainerPath(target)) {
					throw new Error(
						`cache.${kind} path "${target}" conflicts with the container workspace`,
					);
				}
			}
		}
		for (const [index, mount] of this.config.mounts.entries()) {
			if (isReservedContainerPath(mount.path)) {
				throw new Error(
					`mounts[${index}].path "${mount.path}" conflicts with the container workspace`,
				);
			}
		}
	}

	public async checkAvailability(
		signal?: AbortSignal,
	): Promise<BackendAvailability> {
		const resolution = await this.resolveRuntimeAvailability(signal);
		if (resolution.available) {
			return { available: true };
		}
		return {
			available: false,
			reason: resolution.reason,
			install: CONTAINER_INSTALL_GUIDE,
		};
	}

	private async resolveRuntimeAvailability(
		signal?: AbortSignal,
	): Promise<RuntimeAvailability> {
		if (this.runtimeAvailability !== null) {
			return this.runtimeAvailability;
		}
		const resolution = await this.detectRuntimeAvailability(signal);
		if (signal?.aborted) {
			return resolution;
		}
		this.runtimeAvailability = resolution;
		return resolution;
	}

	private async detectRuntimeAvailability(
		signal?: AbortSignal,
	): Promise<RuntimeAvailability> {
		const attempt = async (name: ContainerRuntimeName) => {
			const runtime = this.runtimeFactory(name, {
				runner: this.context.runner,
				baseEnv: this.context.baseEnv,
			});
			const probe = await this.debug.step(`container probe ${name}`, () =>
				runtime.probe(this.operationOptions(signal)),
			);
			return { runtime, probe };
		};
		const describeFailure = (
			name: ContainerRuntimeName,
			reason: string | null,
		): string => {
			if (reason !== null && reason.includes('ENOENT')) {
				return `${name} is not available`;
			}
			return `${name} is not usable: ${reason ?? 'not usable'}`;
		};
		const podmanFailure = (probe: RuntimeProbe): string | null => {
			if (!probe.usable) {
				return describeFailure('podman', probe.reason);
			}
			if (!probe.rootless) {
				return 'podman is not usable: rootless mode is required';
			}
			return null;
		};
		if (this.config.runtime === 'podman') {
			const { runtime, probe } = await attempt('podman');
			const failure = podmanFailure(probe);
			if (failure !== null) {
				return { available: false, reason: failure };
			}
			return { available: true, runtime, name: 'podman' };
		}
		if (this.config.runtime === 'docker') {
			const { runtime, probe } = await attempt('docker');
			if (!probe.usable) {
				return {
					available: false,
					reason: describeFailure('docker', probe.reason),
				};
			}
			return { available: true, runtime, name: 'docker' };
		}
		const podman = await attempt('podman');
		const podmanReason = podmanFailure(podman.probe);
		if (podmanReason === null) {
			return { available: true, runtime: podman.runtime, name: 'podman' };
		}
		const docker = await attempt('docker');
		if (docker.probe.usable) {
			return { available: true, runtime: docker.runtime, name: 'docker' };
		}
		return {
			available: false,
			reason: `${podmanReason}; ${describeFailure('docker', docker.probe.reason)}`,
		};
	}

	private resolvedNetwork(): 'pasta' | 'bridge' | 'none' {
		const name = this.runtimeName;
		if (name === null) {
			throw new Error('Container runtime is not prepared');
		}
		const configured = this.config.network;
		if (configured === null) {
			return name === 'podman' ? 'pasta' : 'bridge';
		}
		if (configured === 'pasta' && name !== 'podman') {
			throw new Error(
				'network "pasta" is not supported by the docker runtime',
			);
		}
		if (configured === 'bridge' && name !== 'docker') {
			throw new Error(
				'network "bridge" is not supported by the podman runtime',
			);
		}
		return configured;
	}

	// Task containers honor `network: none`, but the cache provisioning
	// container still needs outbound access to install Node.js and package
	// managers, so it falls back to the runtime default network.
	private provisioningNetwork(): 'pasta' | 'bridge' {
		const network = this.resolvedNetwork();
		if (network !== 'none') {
			return network;
		}
		return this.runtimeName === 'podman' ? 'pasta' : 'bridge';
	}

	private async readBootId(): Promise<string> {
		try {
			const value = (
				await this.context.fs.readText('/proc/sys/kernel/random/boot_id')
			).trim();
			return value.length > 0 ? value : 'unknown';
		} catch {
			return 'unknown';
		}
	}

	private async resolveImage(
		signal: AbortSignal | undefined,
		log: { line(text: string): void },
	): Promise<{ ref: string; info: ImageInfo }> {
		const runtime = this.requireRuntime();
		const environment = this.config.environment;
		if (environment.kind === 'image') {
			const ref = environment.image;
			let streamed = '';
			const onOutput = (chunk: string): void => {
				streamed += chunk;
				log.line(chunk);
			};
			try {
				const info = await this.debug.step(
					`container: ensure image ${ref}`,
					() =>
						runtime.ensureImage(ref, {
							timeoutMs: IMAGE_PULL_TIMEOUT_MS,
							signal,
							onOutput,
						}),
				);
				return { ref, info };
			} catch (error) {
				throw this.imageFailure('pull', ref, error, signal, streamed);
			}
		}
		const containerfile = path.resolve(
			path.posix.join(this.context.paths.srcDir, environment.containerfile),
		);
		const context = path.resolve(
			path.posix.join(this.context.paths.srcDir, environment.context),
		);
		const tag = `localhost/smokehouse-env:${this.effective.configKey}`;
		let streamed = '';
		const onOutput = (chunk: string): void => {
			streamed += chunk;
			log.line(chunk);
		};
		try {
			const info = await this.debug.step(
				`container: build image ${tag}`,
				() =>
					runtime.buildImage(
						{
							containerfile,
							context,
							buildArgs: environment.buildArgs,
							tag,
						},
						{
							timeoutMs: IMAGE_BUILD_TIMEOUT_MS,
							signal,
							onOutput,
						},
					),
			);
			return { ref: tag, info };
		} catch (error) {
			throw this.imageFailure('build', tag, error, signal, streamed);
		}
	}

	private imageFailure(
		action: 'pull' | 'build',
		ref: string,
		error: unknown,
		signal: AbortSignal | undefined,
		streamed: string,
	): unknown {
		if (signal?.aborted) {
			return error;
		}
		const rawDetail = (
			error instanceof Error ? error.message : String(error)
		).trim();
		const detail = summarizeImageError(
			stripStreamedOutput(rawDetail, streamed),
		);
		if (action === 'build') {
			return new ConfigError(
				`container: failed to build environment image ${ref}: ${detail}\nCheck the environment containerfile, context and buildArgs.`,
			);
		}
		const host = imageRegistryHost(ref);
		const login =
			host === null
				? '`podman login <registry>` / `docker login <registry>`'
				: `\`podman login ${host}\` / \`docker login ${host}\``;
		const hint = IMAGE_AUTH_ERROR_PATTERN.test(rawDetail)
			? `The image may be private or missing. Log in (${login}), set \`backends.container.environment.image\` (or use a \`containerfile\` environment), or install fnm to use the host backend.`
			: 'Check the image reference, registry access and network, or set `backends.container.environment.image`.';
		return new ConfigError(
			`container: failed to pull environment image ${ref}: ${detail}\n${hint}`,
		);
	}

	private volumeNames(): Record<CacheKind, string> {
		if (this.imageInfo === null) {
			throw new Error('Container image is not resolved');
		}
		const imageKey = this.imageCacheKey ?? imageKeyFor(this.imageInfo);
		const names = {} as Record<CacheKind, string>;
		for (const kind of CACHE_KINDS) {
			names[kind] = `smokehouse-${this.effective.configKey}-${imageKey}-${kind}`;
		}
		return names;
	}

	private async hashContextDirectory(
		dir: string,
		relative: string,
		hash: Hash,
	): Promise<void> {
		const entries = [...(await this.context.fs.listDir(dir))].sort((left, right) =>
			left.name.localeCompare(right.name),
		);
		for (const entry of entries) {
			const childRelative =
				relative.length === 0 ? entry.name : `${relative}/${entry.name}`;
			const childPath = path.posix.join(dir, entry.name);
			hash.update(`${entry.directory ? 'd' : 'f'}:${childRelative}\0`);
			if (entry.directory) {
				await this.hashContextDirectory(childPath, childRelative, hash);
			} else {
				hash.update(await this.context.fs.readBytes(childPath));
			}
			hash.update('\0');
		}
	}

	// Cache volumes are keyed by the image identity. Locally built images get a
	// new image id on every build, so for `containerfile` environments the key is
	// derived from the build inputs instead: identical inputs keep the same cache
	// volumes across runs.
	private async resolveImageCacheKey(): Promise<string> {
		if (this.imageInfo === null) {
			throw new Error('Container image is not resolved');
		}
		const environment = this.config.environment;
		if (environment.kind === 'image') {
			return imageKeyFor(this.imageInfo);
		}
		const containerfile = path.posix.join(
			this.context.paths.srcDir,
			environment.containerfile,
		);
		const contextDir = path.posix.join(
			this.context.paths.srcDir,
			environment.context,
		);
		const hash = createHash('sha256');
		hash.update('containerfile\0');
		hash.update(await this.context.fs.readBytes(containerfile));
		hash.update('\0buildArgs\0');
		for (const key of Object.keys(environment.buildArgs).sort()) {
			hash.update(`${key}=${environment.buildArgs[key]}\0`);
		}
		hash.update('context\0');
		await this.hashContextDirectory(contextDir, '', hash);
		return hash.digest('hex').slice(0, 8);
	}

	private cacheMounts(): ContainerMountSpec[] {
		const names = this.cacheVolumeNames;
		if (names === null) {
			throw new Error('Cache volumes are not prepared');
		}
		return CACHE_KINDS.map((kind) => ({
			source: names[kind],
			target: this.config.cache.paths[kind],
			readOnly: false,
		}));
	}

	private async ensureUserVolumes(
		signal: AbortSignal | undefined,
	): Promise<void> {
		const runtime = this.requireRuntime();
		for (const mount of this.config.mounts) {
			if (mount.kind !== 'volume') {
				continue;
			}
			await this.debug.step(
				`container: ensure user volume ${mount.volume}`,
				() =>
					runtime.ensureVolume(
						mount.volume,
						{},
						this.operationOptions(signal),
					),
			);
		}
	}

	private async ensureToolchainInContainer(
		containerId: string,
		runs: readonly RunRequest[],
		options: { signal?: AbortSignal },
	): Promise<void> {
		const runtime = this.requireRuntime();
		const versions: string[] = [];
		const managers = new Map<
			string,
			{ name: PackageManagerRegistryName; version: string }
		>();
		for (const run of runs) {
			if (!versions.includes(run.node.version)) {
				versions.push(run.node.version);
			}
			const pm = run.packageManager;
			if (pm.name === 'npm') {
				continue;
			}
			const key = `${pm.name}@${pm.version}`;
			if (!managers.has(key)) {
				managers.set(key, { name: pm.name, version: pm.version });
			}
		}
		const env = this.containerBaseEnv();
		for (const version of versions) {
			const result = await this.debug.step(
				`container: fnm install ${version}`,
				() =>
					runtime.execInContainer(
						containerId,
						['fnm', 'install', version],
						{
							cwd: CONTAINER_TMP_DIR,
							env,
							timeoutMs: PROVISION_TIMEOUT_MS,
							signal: options.signal,
						},
					),
			);
			if (result.exitCode !== 0) {
				throw new Error(
					`Failed to install Node.js ${version} in container (exit code ${result.exitCode}): ${result.stderr.trim()}`,
				);
			}
		}
		const pmCache = this.config.cache.paths.pm;
		for (const manager of managers.values()) {
			const pmDir = path.posix.join(pmCache, manager.name, manager.version);
			const binPath = path.posix.join(
				pmDir,
				'node_modules',
				'.bin',
				manager.name,
			);
			const check = await this.debug.step(
				`container: check package manager ${manager.name}@${manager.version}`,
				() =>
					runtime.execInContainer(
						containerId,
						['test', '-x', binPath],
						{
							cwd: CONTAINER_TMP_DIR,
							env: { PATH: this.containerPath() },
							timeoutMs: this.context.defaultTimeoutMs,
							signal: options.signal,
						},
					),
			);
			if (check.exitCode === 0) {
				continue;
			}
			const nodeVersion = versions[0];
			if (nodeVersion === undefined) {
				throw new Error(
					'No Node.js version available to install package managers',
				);
			}
			const result = await this.debug.step(
				`container: install package manager ${manager.name}@${manager.version}`,
				() =>
					runtime.execInContainer(
						containerId,
						[
							'fnm',
							'exec',
							`--using=${nodeVersion}`,
							'--',
							'npm',
							'install',
							'--prefix',
							pmDir,
							packageManagerRegistrySpec(manager.name, manager.version),
							'--no-audit',
							'--no-fund',
						],
						{
							cwd: CONTAINER_TMP_DIR,
							env,
							timeoutMs: PROVISION_TIMEOUT_MS,
							signal: options.signal,
						},
					),
			);
			if (result.exitCode !== 0) {
				throw new Error(
					`Failed to install ${manager.name}@${manager.version} in container (exit code ${result.exitCode}): ${result.stderr.trim()}`,
				);
			}
		}
	}

	public async prepare(
		runs: readonly RunRequest[],
		options: BackendPrepareOptions,
	): Promise<void> {
		if (this.prepared) {
			return;
		}
		const { signal, log } = options;
		this.validateContainerPaths();
		const availability = await this.resolveRuntimeAvailability(signal);
		if (!availability.available) {
			throw new Error(
				`container: ${availability.reason}\nInstall: ${CONTAINER_INSTALL_GUIDE}`,
			);
		}
		const { runtime, name } = availability;
		this.runtime = runtime;
		this.runtimeName = name;
		this.resolvedNetwork();
		this.capabilities = { ...this.capabilities, runtime: name };
		const image = await this.resolveImage(signal, log);
		this.imageRef = image.ref;
		this.imageInfo = image.info;
		this.imagePath = image.info.envPath;
		this.imageCacheKey = await this.resolveImageCacheKey();
		this.provenance = {
			...this.provenance,
			runtime: name,
			image: image.info.imageId,
			...(image.info.digest === null
				? {}
				: { imageDigest: image.info.digest }),
		};
		const bootId = await this.readBootId();
		await this.debug.step('container: cleanup stale containers', () =>
			cleanupStaleContainers({
				fs: this.context.fs,
				runtime,
				sessionRoot: this.sessionRoot,
				bootId,
				isProcessAlive: this.isProcessAlive,
				log,
				timeoutMs: this.context.defaultTimeoutMs,
				signal,
			}),
		);
		const session = new ContainerSession(this.context.fs, {
			rootDir: this.sessionRoot,
			bootId,
			pid: process.pid,
			now: this.context.now,
		});
		await this.debug.step('container: start session', () => session.start());
		this.session = session;
		this.reaper = await this.debug.step(
			'container: start reaper',
			() =>
				this.reaperFactory({
					runtimeName: name,
					sessionDir: session.dir,
					sessionId: session.id,
					baseEnv: this.context.baseEnv,
				}),
		);
		await this.ensureUserVolumes(signal);
		if (this.cacheEnabled()) {
			if (this.options.flushCache === true) {
				await this.debug.step('container: flush cache volumes', () =>
					runtime.removeVolumesByLabel(
						{ [CACHE_ENV_LABEL]: this.effective.configKey },
						this.operationOptions(signal),
					),
				);
			}
			const names = this.volumeNames();
			for (const kind of CACHE_KINDS) {
				await this.debug.step(
					`container: ensure cache volume ${kind}`,
					() =>
						runtime.ensureVolume(
							names[kind],
							{
								[MANAGED_LABEL]: 'true',
								[CACHE_LABEL]: 'true',
								[CACHE_ENV_LABEL]: this.effective.configKey,
								[CACHE_KIND_LABEL]: kind,
							},
							this.operationOptions(signal),
						),
				);
			}
			this.cacheVolumeNames = names;
			if (runs.length > 0) {
				await this.provisionToolchain(runs, { signal, log });
			}
		} else {
			this.cacheVolumeNames = null;
		}
		this.prepared = true;
	}

	private async provisionToolchain(
		runs: readonly RunRequest[],
		options: {
			signal?: AbortSignal;
			log: { line(text: string): void };
		},
	): Promise<void> {
		const runtime = this.requireRuntime();
		const session = this.requireSession();
		const labels = session.labels({ [RUN_LABEL]: 'provision' });
		const name = `smokehouse-${session.id.slice(0, 8)}-provision`;
		const spec: ContainerCreateSpec = {
			image: this.requireImageRef(),
			name,
			labels,
			mounts: this.cacheMounts(),
			network: this.provisioningNetwork(),
			limits: this.config.limits,
			shmSize: CONTAINER_SHM_SIZE,
			entrypoint: '/bin/sleep',
			command: ['infinity'],
		};
		const id = await this.debug.step('container: provisioning create', () =>
			runtime.createContainer(spec, this.operationOptions(options.signal)),
		);
		this.activeContainers.add(id);
		await session.recordContainer({ id, name, runSlug: 'provision' });
		try {
			await this.debug.step('container: provisioning start', () =>
				runtime.startContainer(id, this.operationOptions(options.signal)),
			);
			await this.ensureToolchainInContainer(id, runs, {
				signal: options.signal,
			});
		} finally {
			await this.teardownContainer(id, options.log, 'provision');
			this.activeContainers.delete(id);
			try {
				await session.removeContainer(id);
			} catch {
				// Journal cleanup is best effort.
			}
		}
	}

	public async execute(
		request: RunRequest,
		options: BackendExecuteOptions,
	): Promise<RunResult> {
		const runtime = this.requireRuntime();
		const imageRef = this.requireImageRef();
		const session = this.requireSession();
		const runPaths = createContainerRunPaths(
			this.context.paths,
			request.runSlug,
		);
		const containerRequest = this.containerRequest(request);
		const baseEnv = {
			...this.containerBaseEnv(),
			HOME: CONTAINER_HOME_DIR,
		};
		let containerId: string | null = null;
		const nodevm = createContainerNodeVersionManager(
			() => containerId,
			runtime,
			baseEnv,
			this.context.defaultTimeoutMs,
		);
		const runDeps: RunDeps = {
			fs: this.context.fs,
			nodevm,
			paths: this.context.paths,
			baseEnv,
			log: options.log,
			keepRuns: this.context.keepRuns,
			signal: options.signal,
			debug: this.context.debug,
			configPath: this.context.configPath ?? null,
			logLevel: this.context.logLevel ?? null,
			configLogLevel: this.context.configLogLevel ?? 'compact',
		};
		const ctx = createRunContext(
			runDeps,
			{
				log: options.log,
				reporter: options.reporter,
				runTag: options.runTag ?? null,
			},
			containerRequest,
			runPaths,
		);
		const operationOptions = this.operationOptions(options.signal);
		const runDebug = `run ${request.runSlug}`;
		let failure: unknown = null;
		let transcriptPath: string | null = null;
		try {
			await prepareRunWorkspace(ctx);
			await this.debug.step(`${runDebug}: prepare run dirs`, async () => {
				await ctx.deps.fs.mkdirp(runPaths.artifactRoot);
				await ctx.deps.fs.mkdirp(hostRunDir(runPaths, 'global'));
				await ctx.deps.fs.mkdirp(hostRunDir(runPaths, 'home'));
			});
			await stageRunFiles(ctx);
			const name = this.containerName(request.runSlug);
			const labels = session.labels({ [RUN_LABEL]: request.runSlug });
			const spec: ContainerCreateSpec = {
				image: imageRef,
				name,
				labels,
				mounts: this.runMounts(runPaths),
				network: this.resolvedNetwork(),
				limits: this.config.limits,
				shmSize: CONTAINER_SHM_SIZE,
				entrypoint: '/bin/sleep',
				command: ['infinity'],
			};
			const id = await this.debug.step(
				`${runDebug}: container create`,
				() => runtime.createContainer(spec, operationOptions),
			);
			containerId = id;
			this.activeContainers.add(id);
			await session.recordContainer({
				id,
				name,
				runSlug: request.runSlug,
			});
			await this.debug.step(`${runDebug}: container copy in`, () =>
				runtime.copyIntoContainer(
					id,
					path.resolve(path.posix.join(runPaths.runDir, 'container')),
					CONTAINER_WORKSPACE_ROOT,
					operationOptions,
				),
			);
			await this.debug.step(`${runDebug}: container start`, () =>
				runtime.startContainer(id, operationOptions),
			);
			if (!this.cacheEnabled()) {
				await this.ensureToolchainInContainer(id, [containerRequest], {
					signal: options.signal,
				});
			}
			let lifecycleFailure: unknown = null;
			try {
				await runSteps(ctx, containerRequest);
			} catch (caught) {
				lifecycleFailure = caught;
			}
			if (lifecycleFailure !== null) {
				failure = lifecycleFailure;
				transcriptPath = await saveFailureLog(ctx);
			}
			await this.collectArtifacts(ctx, id);
			if (this.context.keepRuns) {
				await this.exportWorkdir(ctx, id, options.log);
			}
		} catch (caught) {
			if (failure === null) {
				failure = caught;
			}
		} finally {
			if (containerId !== null) {
				const id = containerId;
				await this.teardownContainer(id, options.log, runDebug);
				this.activeContainers.delete(id);
				try {
					await session.removeContainer(id);
				} catch {
					// Journal cleanup is best effort.
				}
			}
			try {
				await cleanupRunWorkspace(ctx);
			} catch (caught) {
				options.log.line(
					`cleanup failed: ${caught instanceof Error ? caught.message : String(caught)}`,
				);
			}
		}
		const error =
			failure === null
				? null
				: failure instanceof Error
					? failure.message
					: String(failure);
		return {
			ok: error === null,
			error,
			failure:
				failure === null
					? null
					: describeRunFailure(failure, {
							configPath: ctx.deps.configPath ?? null,
							taskName: ctx.task.name,
							transcriptPath,
						}),
			provenance: this.provenance,
		};
	}

	private containerName(runSlug: string): string {
		const session = this.requireSession();
		return `smokehouse-${session.id.slice(0, 8)}-${slugify(runSlug)}`.slice(
			0,
			63,
		);
	}

	private containerRequest(request: RunRequest): RunRequest {
		const pm = request.packageManager;
		if (pm.name === 'npm') {
			return request;
		}
		const binDir = path.posix.join(
			this.config.cache.paths.pm,
			pm.name,
			pm.version,
			'node_modules',
			'.bin',
		);
		return {
			...request,
			packageManager: {
				...pm,
				binDir,
				bin: path.posix.join(binDir, pm.name),
			},
		};
	}

	private runMounts(runPaths: RunPaths): ContainerMountSpec[] {
		const mounts: ContainerMountSpec[] = [
			{
				source: path.resolve(runPaths.artifactRoot),
				target: CONTAINER_OUT_DIR,
				readOnly: false,
			},
			{
				source: path.resolve(hostRunDir(runPaths, 'global')),
				target: CONTAINER_GLOBAL_DIR,
				readOnly: false,
			},
			{
				source: path.resolve(hostRunDir(runPaths, 'home')),
				target: CONTAINER_HOME_DIR,
				readOnly: false,
			},
		];
		if (this.cacheEnabled()) {
			mounts.push(...this.cacheMounts());
		}
		for (const mount of this.config.mounts) {
			if (mount.kind === 'volume') {
				mounts.push({
					source: mount.volume,
					target: mount.path,
					readOnly: mount.readOnly,
				});
			} else {
				mounts.push({
					source: path.resolve(
						path.posix.join(this.context.paths.srcDir, mount.host),
					),
					target: mount.path,
					readOnly: mount.readOnly,
				});
			}
		}
		return mounts;
	}

	private async collectArtifacts(
		ctx: RunContext,
		containerId: string,
	): Promise<void> {
		if (ctx.paths.outputDisabled) {
			if (ctx.task.artifacts.length > 0) {
				ctx.log.line('artifacts: output disabled, skipped');
			}
			return;
		}
		const runtime = this.requireRuntime();
		await this.debug.step(
			`run ${path.posix.basename(ctx.paths.runDir)}: collect artifacts`,
			async () => {
				for (const relative of ctx.task.artifacts) {
					const source = path.posix.join(CONTAINER_WORK_DIR, relative);
					try {
						const check = await runtime.execInContainer(
							containerId,
							['test', '-e', source],
							{
								cwd: CONTAINER_TMP_DIR,
								env: { PATH: this.containerPath() },
								timeoutMs: this.context.defaultTimeoutMs,
							},
						);
						if (check.exitCode !== 0) {
							ctx.log.line(`artifacts: ${relative} not found, skipped`);
							continue;
						}
						const destination = path.posix.join(
							ctx.paths.artifactRoot,
							relative,
						);
						await ctx.deps.fs.rmrf(destination);
						await ctx.deps.fs.mkdirp(path.posix.dirname(destination));
						await runtime.copyFromContainer(
							containerId,
							source,
							path.resolve(destination),
							this.operationOptions(),
						);
						ctx.log.line(`artifacts: ${relative} saved to ${destination}`);
					} catch (error) {
						ctx.log.line(
							`artifacts: failed to copy ${relative}: ${error instanceof Error ? error.message : String(error)}`,
						);
					}
				}
			},
		);
	}

	private async exportWorkdir(
		ctx: RunContext,
		containerId: string,
		log: { line(text: string): void },
	): Promise<void> {
		try {
			await this.debug.step(
				`run ${path.posix.basename(ctx.paths.runDir)}: export workdir`,
				async () => {
					await ctx.deps.fs.rmrf(ctx.paths.workDir);
					await this.requireRuntime().copyFromContainer(
						containerId,
						CONTAINER_WORK_DIR,
						path.resolve(ctx.paths.workDir),
						this.operationOptions(),
					);
				},
			);
		} catch (error) {
			log.line(
				`keep: failed to export container workdir: ${error instanceof Error ? error.message : String(error)}`,
			);
		}
	}

	private async teardownContainer(
		id: string,
		log: { line(text: string): void },
		label = `container ${id.slice(0, 12)}`,
	): Promise<void> {
		const runtime = this.runtime;
		if (runtime === null) {
			return;
		}
		const options = this.operationOptions();
		// Task and provisioning containers run `/bin/sleep infinity` as PID 1,
		// which ignores SIGTERM, so `stop --time 5` always burns the full grace
		// period. They have nothing to flush — kill immediately, then remove.
		try {
			await this.debug.step(`${label}: container kill`, () =>
				runtime.killContainer(id, options),
			);
		} catch {
			// Container may already be gone.
		}
		try {
			await this.debug.step(`${label}: container remove`, () =>
				runtime.removeContainer(id, options),
			);
		} catch (error) {
			log.line(
				`container cleanup failed for ${id}: ${error instanceof Error ? error.message : String(error)}`,
			);
		}
	}

	public async abort(): Promise<void> {
		const runtime = this.runtime;
		if (runtime === null) {
			return;
		}
		const ids = [...this.activeContainers];
		await Promise.allSettled(
			ids.map(async (id) => {
				const options = this.operationOptions();
				try {
					await runtime.killContainer(id, options);
				} catch {
					// Container may already be gone.
				}
				try {
					await runtime.removeContainer(id, options);
				} catch {
					// Container may already be gone.
				}
			}),
		);
	}

	public async dispose(): Promise<void> {
		if (this.runtime !== null) {
			for (const id of [...this.activeContainers]) {
				await this.teardownContainer(id, this.context.log);
				this.activeContainers.delete(id);
			}
		}
		if (this.reaper !== null) {
			await this.debug.step('container: stop reaper', () =>
				this.reaper?.stop(),
			);
			this.reaper = null;
		}
		if (this.session !== null) {
			await this.debug.step('container: stop session', () =>
				this.session?.stop(),
			);
			this.session = null;
		}
	}

	public async cleanupStale(): Promise<void> {
		const runtime = this.requireRuntime();
		const bootId = await this.readBootId();
		await cleanupStaleContainers({
			fs: this.context.fs,
			runtime,
			sessionRoot: this.sessionRoot,
			bootId,
			isProcessAlive: this.isProcessAlive,
			log: this.context.log,
			timeoutMs: this.context.defaultTimeoutMs,
		});
	}
}
