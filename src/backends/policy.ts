import { createHash } from 'node:crypto';

import type {
	BackendConfig,
	BackendOverride,
	BackendPolicySpec,
	ContainerBackendConfig,
	HostBackendConfig,
} from '../config/config';
import {
	DEFAULT_CONTAINER_CACHE_PATHS,
	DEFAULT_CONTAINER_IMAGE,
} from '../container/containerdefaults';
import { ConfigError } from '../system/errors';
import { containerPathsOverlap } from '../container/containerpaths';

export const DEFAULT_BACKEND_NAME = 'host';
export const DEFAULT_CONTAINER_BACKEND_NAME = 'container';

export const BUILTIN_BACKEND_NAMES = [
	DEFAULT_BACKEND_NAME,
	DEFAULT_CONTAINER_BACKEND_NAME,
] as const;
export type BuiltinBackendName = (typeof BUILTIN_BACKEND_NAMES)[number];

export const BUILTIN_HOST_CONFIG: HostBackendConfig = {
	type: 'host',
	concurrency: 1,
};

// Built-in `container` backend defaults: `runtime: auto` probes rootless podman
// first and falls back to docker, so a host with either runtime can run it
// without declaring a `backends:` entry. A manifest may override this built-in
// with its own `backends: { container: { ... } }` definition.
export const builtinContainerBackendConfig = (): ContainerBackendConfig => ({
	type: 'container',
	runtime: 'auto',
	concurrency: 1,
	environment: { kind: 'image', image: DEFAULT_CONTAINER_IMAGE },
	network: null,
	limits: { memory: null, cpus: null, pids: null },
	cache: {
		enabled: true,
		paths: { ...DEFAULT_CONTAINER_CACHE_PATHS },
	},
	mounts: [],
});

export const resolveBuiltinBackendConfig = (
	backends: Record<string, BackendConfig>,
	name: BuiltinBackendName,
): BackendConfig => {
	if (name === DEFAULT_BACKEND_NAME) {
		return BUILTIN_HOST_CONFIG;
	}
	return backends[name] ?? builtinContainerBackendConfig();
};

export type EffectiveBackend = {
	name: string;
	config: BackendConfig;
	configKey: string;
	/**
	 * True only when the resolution used the built-in default with no policy or
	 * task backend selection/overrides; such tasks participate in automatic
	 * default-backend selection by availability.
	 */
	implicit: boolean;
};

export type BackendResolutionInput = {
	backends: Record<string, BackendConfig>;
	policy: BackendPolicySpec;
	task: {
		name?: string;
		backend: string | null;
		overrides: BackendOverride | null;
	};
};

export function validateBackendConfig(
	config: BackendConfig,
	scope: string,
): void {
	if (config.type === 'host') {
		if (config.concurrency !== 1) {
			throw new ConfigError(
				`${scope}: host backend is serial-only; concurrency must be 1`,
			);
		}
		return;
	}
	const { runtime, network, cache, mounts } = config;
	if (runtime === 'podman' && network === 'bridge') {
		throw new ConfigError(
			`${scope}: network "bridge" requires runtime "docker" (podman supports "pasta" or "none")`,
		);
	}
	if (runtime === 'docker' && network === 'pasta') {
		throw new ConfigError(
			`${scope}: network "pasta" requires runtime "podman" (docker supports "bridge" or "none")`,
		);
	}
	const seenPaths: Array<{ label: string; path: string }> = [];
	const checkPath = (label: string, value: string): void => {
		const existing = seenPaths.find((entry) =>
			containerPathsOverlap(entry.path, value),
		);
		if (existing !== undefined) {
			throw new ConfigError(
				`${scope}: ${label} path "${value}" overlaps with "${existing.label}" path "${existing.path}"`,
			);
		}
		seenPaths.push({ label, path: value });
	};
	if (cache.enabled) {
		for (const [key, value] of Object.entries(cache.paths)) {
			checkPath(`cache.${key}`, value);
		}
	}
	for (const [index, mount] of mounts.entries()) {
		checkPath(`mounts[${index}]`, mount.path);
	}
}

export function applyBackendOverride(
	config: BackendConfig,
	override: BackendOverride,
	scope: string,
): BackendConfig {
	const keys = Object.keys(override).filter(
		(key) => override[key as keyof BackendOverride] !== undefined,
	);
	if (keys.length === 0) {
		return config;
	}
	if (config.type === 'host') {
		for (const key of keys) {
			if (key !== 'concurrency') {
				throw new ConfigError(
					`${scope}: host backend does not support option "${key}"`,
				);
			}
		}
		if (override.concurrency !== undefined && override.concurrency !== 1) {
			throw new ConfigError(
				`${scope}: host backend is serial-only; concurrency must be 1`,
			);
		}
		return config;
	}
	const merged: ContainerBackendConfig = { ...config };
	if (override.runtime !== undefined) {
		merged.runtime = override.runtime;
	}
	if (override.concurrency !== undefined) {
		merged.concurrency = override.concurrency;
	}
	if (override.environment !== undefined) {
		merged.environment = override.environment;
	}
	if (override.network !== undefined) {
		merged.network = override.network;
	}
	if (override.limits !== undefined) {
		merged.limits = override.limits;
	}
	if (override.cache !== undefined) {
		merged.cache = override.cache;
	}
	if (override.mounts !== undefined) {
		merged.mounts = override.mounts;
	}
	validateBackendConfig(merged, scope);
	return merged;
}

const definitionFor = (
	backends: Record<string, BackendConfig>,
	name: string,
	scope: string,
): BackendConfig => {
	if (name === DEFAULT_BACKEND_NAME) {
		return BUILTIN_HOST_CONFIG;
	}
	if (name === DEFAULT_CONTAINER_BACKEND_NAME) {
		return resolveBuiltinBackendConfig(
			backends,
			DEFAULT_CONTAINER_BACKEND_NAME,
		);
	}
	const config = backends[name] as BackendConfig | undefined;
	if (config === undefined) {
		const available = new Set<string>([
			...BUILTIN_BACKEND_NAMES,
			...Object.keys(backends),
		]);
		throw new ConfigError(
			`${scope}: unknown backend "${name}" (declared: ${[...available].join(', ')})`,
		);
	}
	return config;
};

export function resolveEffectiveBackend(
	input: BackendResolutionInput,
): EffectiveBackend {
	const { backends, policy, task } = input;
	const taskScope =
		task.name === undefined ? 'task' : `task "${task.name}"`;
	const implicit =
		policy.backend === null &&
		policy.overrides === null &&
		task.backend === null &&
		task.overrides === null;
	let name = DEFAULT_BACKEND_NAME;
	let config: BackendConfig = BUILTIN_HOST_CONFIG;
	if (policy.backend !== null && policy.backend !== name) {
		name = policy.backend;
		config = definitionFor(backends, name, 'policy');
	}
	if (policy.overrides !== null) {
		config = applyBackendOverride(config, policy.overrides, 'policy');
	} else {
		validateBackendConfig(config, 'policy');
	}
	if (task.backend !== null && task.backend !== name) {
		name = task.backend;
		config = definitionFor(backends, name, taskScope);
	}
	if (task.overrides !== null) {
		config = applyBackendOverride(config, task.overrides, taskScope);
	} else {
		validateBackendConfig(config, taskScope);
	}
	return {
		name,
		config,
		configKey: backendConfigKey(name, config),
		implicit,
	};
}

const canonicalize = (value: unknown): unknown => {
	if (Array.isArray(value)) {
		return value.map(canonicalize);
	}
	if (value !== null && typeof value === 'object') {
		const record = value as Record<string, unknown>;
		const result: Record<string, unknown> = {};
		for (const key of Object.keys(record).sort()) {
			result[key] = canonicalize(record[key]);
		}
		return result;
	}
	return value;
};

export const canonicalBackendConfig = (
	name: string,
	config: BackendConfig,
): string => JSON.stringify({ name, config: canonicalize(config) });

export const backendConfigKey = (
	name: string,
	config: BackendConfig,
): string =>
	createHash('sha256')
		.update(canonicalBackendConfig(name, config))
		.digest('hex')
		.slice(0, 16);
