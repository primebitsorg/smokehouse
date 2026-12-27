import type { BackendFactory } from './backend.js';
import { ConfigError } from './errors.js';
import { HostBackend } from './hostbackend.js';

export function createBackendFactory(): BackendFactory {
	return {
		create(effective, context) {
			if (effective.config.type === 'host') {
				return new HostBackend(effective, context);
			}
			throw new ConfigError(
				`backend "${effective.name}": container backend execution is not available yet`,
			);
		},
	};
}
