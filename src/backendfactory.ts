import type { BackendFactory } from './backend.js';
import {
	ContainerBackend,
	type BackendFactoryOptions,
} from './containerbackend.js';
import { HostBackend } from './hostbackend.js';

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
