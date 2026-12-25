import { describe, expect, it } from 'vitest';

import { ConfigError, expandRuns, loadConfig } from './config.js';

describe('loadConfig', () => {
	it('applies defaults to a minimal command task', () => {
		const config = loadConfig(`tasks:
  - name: smoke
    type: command
    run: echo hi
`);

		expect(config.nodeVersions).toEqual(['22']);
		expect(config.timeoutMs).toBe(120_000);
		expect(config.packages).toEqual([]);
		expect(config.setup).toEqual([]);
		expect(config.tasks).toEqual([
			{
				name: 'smoke',
				type: 'command',
				nodeVersions: ['22'],
				timeoutMs: 120_000,
				run: ['echo hi'],
			},
		]);
	});

	it('normalizes packages, node numbers and per-task overrides', () => {
		const config = loadConfig(`node: [20, 22]
timeoutMs: 5000
packages:
  - artifacts/a-1.0.0.tgz
  - file: artifacts/b-2.0.0.tgz
    install: global
setup:
  - echo setup
tasks:
  - name: cli
    type: command
    node: 18
    timeoutMs: 1000
    run:
      - echo one
      - echo two
  - name: project
    type: project
    dir: smoke/project
    scripts: [check]
  - name: page
    type: page
    dir: smoke/page
    build: npm run build
    serve: dist
`);

		expect(config.nodeVersions).toEqual(['20', '22']);
		expect(config.packages).toEqual([
			{ file: 'artifacts/a-1.0.0.tgz', install: 'local' },
			{ file: 'artifacts/b-2.0.0.tgz', install: 'global' },
		]);
		expect(config.setup).toEqual(['echo setup']);

		const [cli, project, page] = config.tasks;
		expect(cli).toEqual({
			name: 'cli',
			type: 'command',
			nodeVersions: ['18'],
			timeoutMs: 1000,
			run: ['echo one', 'echo two'],
		});
		expect(project).toEqual({
			name: 'project',
			type: 'project',
			nodeVersions: ['20', '22'],
			timeoutMs: 5000,
			dir: 'smoke/project',
			scripts: ['check'],
			run: [],
		});
		expect(page).toEqual({
			name: 'page',
			type: 'page',
			nodeVersions: ['20', '22'],
			timeoutMs: 5000,
			dir: 'smoke/page',
			build: 'npm run build',
			serve: 'dist',
			entry: 'index.html',
		});
	});

	it('rejects duplicate task names', () => {
		expect(() =>
			loadConfig(`tasks:
  - name: dup
    type: command
    run: echo one
  - name: dup
    type: command
    run: echo two
`),
		).toThrow(ConfigError);
	});

	it('rejects an unknown task type', () => {
		expect(() =>
			loadConfig(`tasks:
  - name: weird
    type: unknown
`),
		).toThrow(ConfigError);
	});

	it('rejects an empty task list', () => {
		expect(() => loadConfig('tasks: []')).toThrow(ConfigError);
	});
});

describe('expandRuns', () => {
	it('expands tasks in order over their node versions', () => {
		const config = loadConfig(`node: [20, 22]
tasks:
  - name: first
    type: command
    run: echo first
  - name: second
    type: command
    node: 22
    run: echo second
`);
		const runs = expandRuns(config);
		expect(runs.map((run) => `${run.task.name}@${run.nodeVersion}`)).toEqual([
			'first@20',
			'first@22',
			'second@22',
		]);
	});
});
