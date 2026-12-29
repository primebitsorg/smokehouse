import { describe, expect, it } from 'vitest';

import * as api from './index.js';

describe('programmatic API exports', () => {
	it('exposes the curated runtime surface', () => {
		const expected = [
			'ConfigError',
			'DEFAULT_BACKEND_PREFERENCE',
			'DEFAULT_CONTAINER_IMAGE',
			'DEFAULT_NODE_VERSION',
			'DEFAULT_TIMEOUT_MS',
			'FnmNodeVersionManager',
			'HttpNodeReleaseIndex',
			'HttpPackageManagerVersionIndex',
			'HttpPeerVersionIndex',
			'SpawnCommandRunner',
			'createBackendFactory',
			'createLogger',
			'createNodeFs',
			'createTranscript',
			'defineConfig',
			'evaluateExpect',
			'formatSummary',
			'loadConfig',
			'mergeStubs',
			'normalizeOutput',
			'readPackageIdentity',
			'renderConfigSchema',
			'resolvePackages',
			'runSmoke',
			'runSmokehouse',
		];
		for (const name of expected) {
			expect(
				typeof (api as Record<string, unknown>)[name],
				name,
			).not.toBe('undefined');
		}
		expect(api.DEFAULT_NODE_VERSION).toBe('22');
		expect(api.DEFAULT_TIMEOUT_MS).toBe(120_000);
		expect(api.DEFAULT_CONTAINER_IMAGE).toContain('smokehouse-worker');
	});

	it('keeps workspace, session, reaper and CLI internals private', () => {
		const internal = [
			'ContainerSession',
			'createContainerRunPaths',
			'createRunContext',
			'launchReaper',
			'parseCliArgs',
			'runLifecycle',
			'runStep',
			'runSteps',
		];
		for (const name of internal) {
			expect(name in api, name).toBe(false);
		}
	});
});
