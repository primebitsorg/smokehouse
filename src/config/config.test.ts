import { describe, expect, it } from 'vitest';

import { ConfigError, loadConfig } from './config';
import { DEFAULT_COPY_EXCLUDE } from './globs';

const DEFAULT_PACKAGE_MANAGER = {
	name: 'npm',
	version: null,
	label: 'npm',
	args: [],
	ignoreScripts: false,
	onIncompatible: 'error',
};

describe('loadConfig', () => {
	it('applies defaults to a minimal task', () => {
		const config = loadConfig(`tasks:
  - name: smoke
    run: echo hi
`);

		expect(config.nodeVersions).toEqual(['22']);
		expect(config.timeoutMs).toBe(120_000);
		expect(config.packages).toEqual([]);
		expect(config.packageManagers).toEqual([DEFAULT_PACKAGE_MANAGER]);
		expect(config.peers).toEqual([]);
		expect(config.matrix).toEqual([]);
		expect(config.tasks).toEqual([
			{
				name: 'smoke',
				dir: null,
				packages: [],
				packageManagers: [DEFAULT_PACKAGE_MANAGER],
				peers: [],
				matrix: [],
				expect: null,
				scripts: [],
				run: [
					{ kind: 'command', value: 'echo hi', expect: null, log: null },
				],
				artifacts: [],
				nodeVersions: ['22'],
				timeoutMs: 120_000,
				backend: null,
				overrides: null,
				envFiles: [],
				env: {},
				copyExclude: [...DEFAULT_COPY_EXCLUDE],
				log: null,
			},
		]);
	});

	it('accepts a single script or command string as a list', () => {
		const config = loadConfig(`tasks:
  - name: single
    scripts: build
    run: echo one
`);

		expect(config.tasks[0]?.scripts).toEqual([
			{ kind: 'script', value: 'build', expect: null, log: null },
		]);
		expect(config.tasks[0]?.run).toEqual([
			{ kind: 'command', value: 'echo one', expect: null, log: null },
		]);
	});

	it('rejects empty script/run lists and non-string steps', () => {
		expect(() =>
			loadConfig(`tasks:
  - name: empty-run
    run: []
`),
		).toThrow(ConfigError);
		expect(() =>
			loadConfig(`tasks:
  - name: empty-scripts
    scripts: []
`),
		).toThrow(ConfigError);
		expect(() =>
			loadConfig(`tasks:
  - name: bad-run
    run: [123]
`),
		).toThrow(ConfigError);
		expect(() =>
			loadConfig(`tasks:
  - name: bad-script
    scripts: [{}]
`),
		).toThrow(ConfigError);
		expect(() =>
			loadConfig(`tasks:
  - name: unknown-step-key
    run:
      - command: echo hi
        unexpected: true
`),
		).toThrow(ConfigError);
	});

	it('preserves the order of script and run lists and allows both', () => {
		const config = loadConfig(`tasks:
  - name: both
    scripts: [build, test]
    run:
      - echo one
      - echo two
`);

		expect(config.tasks[0]?.scripts).toEqual([
			{ kind: 'script', value: 'build', expect: null, log: null },
			{ kind: 'script', value: 'test', expect: null, log: null },
		]);
		expect(config.tasks[0]?.run).toEqual([
			{ kind: 'command', value: 'echo one', expect: null, log: null },
			{ kind: 'command', value: 'echo two', expect: null, log: null },
		]);
	});

	it('normalizes packages, node numbers and per-task overrides', () => {
		const config = loadConfig(`node: [20, 22]
timeoutMs: 5000
packages:
  - artifacts/a-1.0.0.tgz
  - file: artifacts/b-2.0.0.tgz
    install: global
tasks:
  - name: cli
    node: 18
    timeoutMs: 1000
    run:
      - echo one
      - echo two
  - name: project
    dir: smoke/project
    packages:
      - artifacts/c-3.0.0.tgz
    scripts: [build, test]
    run: echo after
    artifacts: [test-results, reports/coverage]
`);

		expect(config.nodeVersions).toEqual(['20', '22']);
		expect(config.packages).toEqual([
			{ file: 'artifacts/a-1.0.0.tgz', install: 'local' },
			{ file: 'artifacts/b-2.0.0.tgz', install: 'global' },
		]);

		const [cli, project] = config.tasks;
		expect(cli).toEqual({
			name: 'cli',
			dir: null,
			packages: [],
			packageManagers: [DEFAULT_PACKAGE_MANAGER],
			peers: [],
			matrix: [],
			expect: null,
			scripts: [],
			run: [
				{ kind: 'command', value: 'echo one', expect: null, log: null },
				{ kind: 'command', value: 'echo two', expect: null, log: null },
			],
			artifacts: [],
			nodeVersions: ['18'],
			timeoutMs: 1000,
			backend: null,
			overrides: null,
			envFiles: [],
			env: {},
			copyExclude: [...DEFAULT_COPY_EXCLUDE],
			log: null,
		});
		expect(project).toEqual({
			name: 'project',
			dir: 'smoke/project',
			packages: [{ file: 'artifacts/c-3.0.0.tgz', install: 'local' }],
			packageManagers: [DEFAULT_PACKAGE_MANAGER],
			peers: [],
			matrix: [],
			expect: null,
			scripts: [
				{ kind: 'script', value: 'build', expect: null, log: null },
				{ kind: 'script', value: 'test', expect: null, log: null },
			],
			run: [{ kind: 'command', value: 'echo after', expect: null, log: null }],
			artifacts: ['test-results', 'reports/coverage'],
			nodeVersions: ['20', '22'],
			timeoutMs: 5000,
			backend: null,
			overrides: null,
			envFiles: [],
			env: {},
			copyExclude: [...DEFAULT_COPY_EXCLUDE],
			log: null,
		});
	});
});

