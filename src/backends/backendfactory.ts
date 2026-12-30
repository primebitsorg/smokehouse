import type {
	BackendFactory,
	BackendFactoryContext,
	RunnerBackend,
} from './backend';
import {
	ContainerBackend,
	type BackendFactoryOptions,
} from '../container/containerbackend';
import type { BackendConfig } from '../config/config';
import { debugOf } from '../system/debug';
import { ConfigError } from '../system/errors';
import { HostBackend } from './hostbackend';
import {
	backendConfigKey,
	resolveBuiltinBackendConfig,
	type BuiltinBackendName,
	type EffectiveBackend,
} from './policy';

// Preference order for tasks without an explicit backend selection; reordering
// this list is the only change needed to prefer container over host.
export const DEFAULT_BACKEND_PREFERENCE: readonly BuiltinBackendName[] = [
	'host',
	'container',
];

export const builtinBackendEffective = (
	name: BuiltinBackendName,
	backends: Record<string, BackendConfig>,
): EffectiveBackend => {
	const config = resolveBuiltinBackendConfig(backends, name);
	return {
		name,
		config,
		configKey: backendConfigKey(name, config),
		implicit: false,
	};
};

export type DefaultBackendFailure = {
	name: string;
	reason: string;
	install: string;
};

export const formatNoUsableBackendError = (
	failures: readonly DefaultBackendFailure[],
): string => {
	const checked = failures.map((failure) => failure.name).join(', ');
	const blocks = failures.map(
		(failure) =>
			`${failure.name}:\n  ${failure.reason}\n  Install: ${failure.install}`,
	);
	return `no usable execution backend (checked: ${checked})\n\n${blocks.join('\n\n')}`;
};

export type DefaultBackendSelectionInput = {
	factory: BackendFactory;
	context: BackendFactoryContext;
	backends: Record<string, BackendConfig>;
	signal?: AbortSignal;
	preference?: readonly BuiltinBackendName[];
	/** Sink for selection info lines; defaults to `context.log.line`. */
	info?: (line: string) => void;
};

export type DefaultBackendSelection = {
	effective: EffectiveBackend;
	backend: RunnerBackend;
};

export async function selectDefaultBackend(
	input: DefaultBackendSelectionInput,
): Promise<DefaultBackendSelection> {
	const { factory, context, backends, signal } = input;
	const debug = debugOf(context.debug);
	const info = input.info ?? ((line: string) => context.log.line(line));
	const preference = input.preference ?? DEFAULT_BACKEND_PREFERENCE;
	const failures: DefaultBackendFailure[] = [];
	for (const name of preference) {
		const effective = builtinBackendEffective(name, backends);
		const backend = factory.create(effective, context);
		const availability = await debug.step(
			`backend availability probe: ${name}`,
			() => backend.checkAvailability(signal),
		);
		if (availability.available) {
			info(`backend: ${name} (auto-selected)`);
			return { effective, backend };
		}
		failures.push({
			name,
			reason: availability.reason,
			install: availability.install,
		});
		info(`backend: ${name} unavailable: ${availability.reason}`);
		await backend.dispose().catch(() => undefined);
		if (signal?.aborted) {
			break;
		}
	}
	throw new ConfigError(formatNoUsableBackendError(failures));
}

export function createBackendFactory(
	options: BackendFactoryOptions = {},
): BackendFactory {
	return {
		create(effective, context) {
			if (effective.config.type === 'host') {
				return new HostBackend(effective, context);
			}
			return new ContainerBackend(effective, context, options);
		},
	};
}
