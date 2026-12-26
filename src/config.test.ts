import { describe, expect, it } from 'vitest';

import { ConfigError, loadConfig } from './config.js';

describe('loadConfig', () => {
	it('applies defaults to a minimal task', () => {
		const config = loadConfig(`tasks:
  - name: smoke
    run: echo hi
`);

		expect(config.nodeVersions).toEqual(['22']);
		expect(config.timeoutMs).toBe(120_000);
		expect(config.packages).toEqual([]);
		expect(config.tasks).toEqual([
			{
				name: 'smoke',
				dir: null,
				packages: [],
				scripts: [],
				run: ['echo hi'],
				artifacts: [],
				nodeVersions: ['22'],
				timeoutMs: 120_000,
			},
		]);
	});

	it('accepts a single script or command string as a list', () => {
		const config = loadConfig(`tasks:
  - name: single
    scripts: build
    run: echo one
`);

		expect(config.tasks[0]?.scripts).toEqual(['build']);
		expect(config.tasks[0]?.run).toEqual(['echo one']);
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
			scripts: [],
			run: ['echo one', 'echo two'],
			artifacts: [],
			nodeVersions: ['18'],
			timeoutMs: 1000,
		});
		expect(project).toEqual({
			name: 'project',
			dir: 'smoke/project',
			packages: [{ file: 'artifacts/c-3.0.0.tgz', install: 'local' }],
			scripts: ['build', 'test'],
			run: ['echo after'],
			artifacts: ['test-results', 'reports/coverage'],
			nodeVersions: ['20', '22'],
			timeoutMs: 5000,
		});
	});

	it('rejects a task with neither scripts nor run', () => {
		expect(() =>
			loadConfig(`tasks:
  - name: empty
    dir: smoke/empty
`),
		).toThrow(ConfigError);
	});

	it('rejects unknown keys', () => {
		expect(() =>
			loadConfig(`tasks:
  - name: typo
    run: echo hi
    timeout: 1000
`),
		).toThrow(ConfigError);
		expect(() =>
			loadConfig(`taskz:
  - name: typo
    run: echo hi
`),
		).toThrow(ConfigError);
		expect(() =>
			loadConfig(`packages:
  - file: artifacts/a.tgz
    installMode: global
tasks:
  - name: a
    run: echo hi
`),
		).toThrow(ConfigError);
	});

	it('rejects invalid paths', () => {
		expect(() =>
			loadConfig(`tasks:
  - name: a
    dir: /absolute
    run: echo hi
`),
		).toThrow(ConfigError);
		expect(() =>
			loadConfig(`tasks:
  - name: a
    dir: ../escape
    run: echo hi
`),
		).toThrow(ConfigError);
		expect(() =>
			loadConfig(`tasks:
  - name: a
    run: echo hi
    artifacts: [..]
`),
		).toThrow(ConfigError);
		expect(() =>
			loadConfig(`tasks:
  - name: a
    run: echo hi
    artifacts: ['.']
`),
		).toThrow(ConfigError);
	});

	it('rejects duplicate task names', () => {
		expect(() =>
			loadConfig(`tasks:
  - name: dup
    run: echo one
  - name: dup
    run: echo two
`),
		).toThrow(ConfigError);
	});

	it('rejects an empty task list', () => {
		expect(() => loadConfig('tasks: []')).toThrow(ConfigError);
	});

	it('accepts node specs: numbers, partial/full versions, lts and latest', () => {
		const config = loadConfig(`node: [lts, latest, 22, "22.12", "22.12.3", v24]
tasks:
  - name: specs
    run: echo hi
`);
		expect(config.nodeVersions).toEqual([
			'lts',
			'latest',
			'22',
			'22.12',
			'22.12.3',
			'v24',
		]);
		expect(config.tasks[0]?.nodeVersions).toEqual(config.nodeVersions);
	});

	it('rejects invalid node specs', () => {
		for (const value of ['lts/jod', 'jod', 'latest-ish', '22.x', '..', '  ']) {
			expect(() =>
				loadConfig(`node: ${JSON.stringify(value)}
tasks:
  - name: bad
    run: echo hi
`),
			).toThrow(ConfigError);
		}
	});
});

