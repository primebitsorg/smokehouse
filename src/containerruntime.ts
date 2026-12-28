import type { CommandResult, CommandRunner } from './command.js';
import type { ContainerLimits, ContainerNetwork } from './config.js';

export type ContainerRuntimeName = 'podman' | 'docker';

export type RuntimeProbe = {
	usable: boolean;
	rootless: boolean;
	version: string | null;
	reason: string | null;
};

export type ImageInfo = {
	imageId: string;
	digest: string | null;
	envPath: string | null;
};

export type ContainerMountSpec = {
	source: string;
	target: string;
	readOnly: boolean;
};

export type ContainerCreateSpec = {
	image: string;
	name: string;
	labels: Record<string, string>;
	mounts: ContainerMountSpec[];
	network: ContainerNetwork | null;
	limits: ContainerLimits;
	shmSize: string;
	entrypoint: string;
	command: string[];
};

export type ContainerOperationOptions = {
	timeoutMs: number;
	signal?: AbortSignal;
	onOutput?: (chunk: string) => void;
};

export type ContainerExecOptions = {
	cwd: string;
	env: Record<string, string | undefined>;
	timeoutMs: number;
	onOutput?: (chunk: string) => void;
	signal?: AbortSignal;
};

export type ContainerBuildSpec = {
	containerfile: string;
	context: string;
	buildArgs: Record<string, string>;
	tag: string;
};

export interface ContainerRuntime {
	readonly kind: ContainerRuntimeName;
	probe(options: ContainerOperationOptions): Promise<RuntimeProbe>;
	ensureImage(
		ref: string,
		options: ContainerOperationOptions,
	): Promise<ImageInfo>;
	buildImage(
		spec: ContainerBuildSpec,
		options: ContainerOperationOptions,
	): Promise<ImageInfo>;
	ensureVolume(
		name: string,
		labels: Record<string, string>,
		options: ContainerOperationOptions,
	): Promise<void>;
	removeVolumesByLabel(
		labels: Record<string, string>,
		options: ContainerOperationOptions,
	): Promise<void>;
	createContainer(
		spec: ContainerCreateSpec,
		options: ContainerOperationOptions,
	): Promise<string>;
	startContainer(
		id: string,
		options: ContainerOperationOptions,
	): Promise<void>;
	execInContainer(
		id: string,
		argv: string[],
		options: ContainerExecOptions,
	): Promise<CommandResult>;
	copyIntoContainer(
		id: string,
		hostPath: string,
		containerPath: string,
		options: ContainerOperationOptions,
	): Promise<void>;
	copyFromContainer(
		id: string,
		containerPath: string,
		hostPath: string,
		options: ContainerOperationOptions,
	): Promise<void>;
	stopContainer(
		id: string,
		options: ContainerOperationOptions,
	): Promise<void>;
	killContainer(
		id: string,
		options: ContainerOperationOptions,
	): Promise<void>;
	removeContainer(
		id: string,
		options: ContainerOperationOptions,
	): Promise<void>;
	listContainerIdsByLabel(
		labels: Record<string, string>,
		options: ContainerOperationOptions,
	): Promise<string[]>;
	inspectContainerLabels(
		id: string,
		options: ContainerOperationOptions,
	): Promise<Record<string, string>>;
}

export type ContainerRuntimeFactory = (
	name: ContainerRuntimeName,
	deps: {
		runner: CommandRunner;
		baseEnv: Record<string, string | undefined>;
	},
) => ContainerRuntime;

const labelArgs = (labels: Record<string, string>): string[] =>
	Object.entries(labels).flatMap(([key, value]) => [
		'--label',
		`${key}=${value}`,
	]);

const filterLabelArgs = (labels: Record<string, string>): string[] =>
	Object.entries(labels).flatMap(([key, value]) => [
		'--filter',
		`label=${key}=${value}`,
	]);

export const buildCreateContainerArgs = (
	spec: ContainerCreateSpec,
): string[] => {
	const args = ['create', '--name', spec.name, ...labelArgs(spec.labels)];
	for (const mount of spec.mounts) {
		args.push(
			'-v',
			`${mount.source}:${mount.target}${mount.readOnly ? ':ro' : ''}`,
		);
	}
	if (spec.network !== null) {
		args.push('--network', spec.network);
	}
	if (spec.limits.memory !== null) {
		args.push('--memory', spec.limits.memory);
	}
	if (spec.limits.cpus !== null) {
		args.push('--cpus', String(spec.limits.cpus));
	}
	if (spec.limits.pids !== null) {
		args.push('--pids-limit', String(spec.limits.pids));
	}
	args.push(
		'--cap-drop=ALL',
		'--security-opt=no-new-privileges',
		`--shm-size=${spec.shmSize}`,
		'--entrypoint',
		spec.entrypoint,
		spec.image,
		...spec.command,
	);
	return args;
};

export const buildExecArgs = (
	id: string,
	argv: string[],
	options: Pick<ContainerExecOptions, 'cwd' | 'env'>,
): string[] => {
	const args = ['exec', '-w', options.cwd];
	for (const [key, value] of Object.entries(options.env)) {
		if (value !== undefined) {
			args.push('-e', `${key}=${value}`);
		}
	}
	args.push(id, ...argv);
	return args;
};

export function parseProbeResult(
	kind: ContainerRuntimeName,
	stdout: string,
): RuntimeProbe {
	let payload: unknown;
	try {
		payload = JSON.parse(stdout);
	} catch {
		return {
			usable: true,
			rootless: false,
			version: null,
			reason: null,
		};
	}
	const record =
		typeof payload === 'object' && payload !== null
			? (payload as Record<string, unknown>)
			: {};
	if (kind === 'podman') {
		const host = record.host as Record<string, unknown> | undefined;
		const security = host?.security as Record<string, unknown> | undefined;
		const version = record.version as Record<string, unknown> | undefined;
		const versionValue =
			typeof version?.Version === 'string'
				? version.Version
				: typeof version?.version === 'string'
					? version.version
					: null;
		return {
			usable: true,
			rootless: security?.rootless === true,
			version: versionValue,
			reason: null,
		};
	}
	const versionValue =
		typeof record.ServerVersion === 'string' ? record.ServerVersion : null;
	const securityOptions = Array.isArray(record.SecurityOptions)
		? record.SecurityOptions
		: [];
	const rootless = securityOptions.some((entry) =>
		String(entry).includes('rootless'),
	);
	return {
		usable: true,
		rootless,
		version: versionValue,
		reason: null,
	};
}

const parseEnvPath = (record: Record<string, unknown>): string | null => {
	const config = record.Config;
	if (typeof config !== 'object' || config === null) {
		return null;
	}
	const env = (config as Record<string, unknown>).Env;
	if (!Array.isArray(env)) {
		return null;
	}
	for (const entry of env) {
		if (typeof entry === 'string' && entry.startsWith('PATH=')) {
			const value = entry.slice('PATH='.length).trim();
			if (value.length > 0) {
				return value;
			}
		}
	}
	return null;
};

const parseImageInspect = (stdout: string, ref: string): ImageInfo => {
	let payload: unknown;
	try {
		payload = JSON.parse(stdout);
	} catch {
		throw new Error(`Unexpected image inspect output for ${ref}`);
	}
	const entry = Array.isArray(payload) ? payload[0] : payload;
	if (typeof entry !== 'object' || entry === null) {
		throw new Error(`Image not found: ${ref}`);
	}
	const record = entry as Record<string, unknown>;
	const id = typeof record.Id === 'string' ? record.Id : ref;
	let digest: string | null = null;
	if (typeof record.Digest === 'string') {
		digest = record.Digest;
	} else if (Array.isArray(record.RepoDigests)) {
		const first = record.RepoDigests.find(
			(entryValue) => typeof entryValue === 'string',
		);
		if (typeof first === 'string' && first.includes('@')) {
			digest = first.slice(first.indexOf('@') + 1);
		}
	}
	return { imageId: id, digest, envPath: parseEnvPath(record) };
};

export class CliContainerRuntime implements ContainerRuntime {
	public readonly kind: ContainerRuntimeName;

	constructor(
		kind: ContainerRuntimeName,
		private readonly runner: CommandRunner,
		private readonly baseEnv: Record<string, string | undefined>,
	) {
		this.kind = kind;
	}

	private cli(
		args: string[],
		options: ContainerOperationOptions,
	): Promise<CommandResult> {
		return this.runner.run(this.kind, args, {
			cwd: '/',
			env: this.baseEnv,
			timeoutMs: options.timeoutMs,
			signal: options.signal,
			onOutput: options.onOutput,
		});
	}

	private requireOk(result: CommandResult, label: string): void {
		if (result.exitCode !== 0) {
			const detail = result.stderr.trim() || result.stdout.trim();
			throw new Error(
				`${label} failed (exit code ${result.exitCode})${detail.length > 0 ? `: ${detail}` : ''}`,
			);
		}
	}

	public async probe(
		options: ContainerOperationOptions,
	): Promise<RuntimeProbe> {
		const result = await this.cli(['info', '--format', 'json'], {
			timeoutMs: options.timeoutMs,
			signal: options.signal,
		});
		if (result.exitCode !== 0) {
			return {
				usable: false,
				rootless: false,
				version: null,
				reason:
					result.stderr.trim() ||
					result.stdout.trim() ||
					`exit code ${result.exitCode}`,
			};
		}
		return parseProbeResult(this.kind, result.stdout);
	}

	private async inspectImage(
		ref: string,
		options: Pick<ContainerOperationOptions, 'timeoutMs' | 'signal'>,
	): Promise<ImageInfo> {
		const result = await this.cli(['image', 'inspect', ref], {
			timeoutMs: options.timeoutMs,
			signal: options.signal,
		});
		this.requireOk(result, `Image inspect ${ref}`);
		return parseImageInspect(result.stdout, ref);
	}

	public async ensureImage(
		ref: string,
		options: ContainerOperationOptions,
	): Promise<ImageInfo> {
		try {
			return await this.inspectImage(ref, options);
		} catch {
			// Image is not present locally; pull it and inspect again.
		}
		const pull = await this.cli(['pull', ref], options);
		this.requireOk(pull, `Image pull ${ref}`);
		return this.inspectImage(ref, options);
	}

	public async buildImage(
		spec: ContainerBuildSpec,
		options: ContainerOperationOptions,
	): Promise<ImageInfo> {
		const args = ['build', '-f', spec.containerfile, '-t', spec.tag];
		for (const [key, value] of Object.entries(spec.buildArgs)) {
			args.push('--build-arg', `${key}=${value}`);
		}
		args.push(spec.context);
		const result = await this.cli(args, options);
		this.requireOk(result, `Image build ${spec.tag}`);
		return this.inspectImage(spec.tag, options);
	}

	public async ensureVolume(
		name: string,
		labels: Record<string, string>,
		options: ContainerOperationOptions,
	): Promise<void> {
		const inspect = await this.cli(['volume', 'inspect', name], {
			timeoutMs: options.timeoutMs,
			signal: options.signal,
		});
		if (inspect.exitCode === 0) {
			return;
		}
		const create = await this.cli(
			['volume', 'create', ...labelArgs(labels), name],
			options,
		);
		this.requireOk(create, `Volume create ${name}`);
	}

	public async removeVolumesByLabel(
		labels: Record<string, string>,
		options: ContainerOperationOptions,
	): Promise<void> {
		const list = await this.cli(
			['volume', 'ls', ...filterLabelArgs(labels), '-q'],
			options,
		);
		this.requireOk(list, 'Volume list');
		const names = list.stdout
			.split('\n')
			.map((line) => line.trim())
			.filter((line) => line.length > 0);
		if (names.length === 0) {
			return;
		}
		const remove = await this.cli(['volume', 'rm', '-f', ...names], options);
		this.requireOk(remove, 'Volume remove');
	}

	public async createContainer(
		spec: ContainerCreateSpec,
		options: ContainerOperationOptions,
	): Promise<string> {
		const result = await this.cli(buildCreateContainerArgs(spec), options);
		this.requireOk(result, `Container create ${spec.name}`);
		const id = result.stdout.trim();
		if (id.length === 0) {
			throw new Error(`Container create ${spec.name} returned no id`);
		}
		return id;
	}

	public async startContainer(
		id: string,
		options: ContainerOperationOptions,
	): Promise<void> {
		const result = await this.cli(['start', id], options);
		this.requireOk(result, `Container start ${id}`);
	}

	public execInContainer(
		id: string,
		argv: string[],
		options: ContainerExecOptions,
	): Promise<CommandResult> {
		return this.cli(buildExecArgs(id, argv, options), {
			timeoutMs: options.timeoutMs,
			signal: options.signal,
			onOutput: options.onOutput,
		});
	}

	public async copyIntoContainer(
		id: string,
		hostPath: string,
		containerPath: string,
		options: ContainerOperationOptions,
	): Promise<void> {
		const result = await this.cli(
			['cp', hostPath, `${id}:${containerPath}`],
			options,
		);
		this.requireOk(result, `Container copy in ${containerPath}`);
	}

	public async copyFromContainer(
		id: string,
		containerPath: string,
		hostPath: string,
		options: ContainerOperationOptions,
	): Promise<void> {
		const result = await this.cli(
			['cp', `${id}:${containerPath}`, hostPath],
			options,
		);
		this.requireOk(result, `Container copy out ${containerPath}`);
	}

	public async stopContainer(
		id: string,
		options: ContainerOperationOptions,
	): Promise<void> {
		const result = await this.cli(['stop', '--time', '5', id], options);
		this.requireOk(result, `Container stop ${id}`);
	}

	public async killContainer(
		id: string,
		options: ContainerOperationOptions,
	): Promise<void> {
		const result = await this.cli(['kill', id], options);
		this.requireOk(result, `Container kill ${id}`);
	}

	public async removeContainer(
		id: string,
		options: ContainerOperationOptions,
	): Promise<void> {
		const result = await this.cli(['rm', '-f', id], options);
		this.requireOk(result, `Container remove ${id}`);
	}

	public async listContainerIdsByLabel(
		labels: Record<string, string>,
		options: ContainerOperationOptions,
	): Promise<string[]> {
		const result = await this.cli(
			['ps', '-a', ...filterLabelArgs(labels), '--format', '{{.ID}}'],
			options,
		);
		this.requireOk(result, 'Container list');
		return result.stdout
			.split('\n')
			.map((line) => line.trim())
			.filter((line) => line.length > 0);
	}

	public async inspectContainerLabels(
		id: string,
		options: ContainerOperationOptions,
	): Promise<Record<string, string>> {
		const result = await this.cli(
			['inspect', '--format', '{{json .Config.Labels}}', id],
			options,
		);
		this.requireOk(result, `Container inspect ${id}`);
		let payload: unknown;
		try {
			payload = JSON.parse(result.stdout);
		} catch {
			return {};
		}
		if (
			typeof payload !== 'object' ||
			payload === null ||
			Array.isArray(payload)
		) {
			return {};
		}
		const labels: Record<string, string> = {};
		for (const [key, value] of Object.entries(
			payload as Record<string, unknown>,
		)) {
			if (typeof value === 'string') {
				labels[key] = value;
			}
		}
		return labels;
	}
}

export const createCliContainerRuntime: ContainerRuntimeFactory = (
	name,
	deps,
) => new CliContainerRuntime(name, deps.runner, deps.baseEnv);
