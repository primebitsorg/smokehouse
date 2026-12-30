import { describe, expect, it } from 'vitest';

import { ConfigError, loadConfig } from './config';

describe('loadConfig — manifest validation', () => {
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

	it('formats zod issue paths like manifest paths', () => {
		let caught: unknown = null;
		try {
			loadConfig(`tasks:
  - name: typo
    run: echo hi
    timeout: 1000
`);
		} catch (error) {
			caught = error;
		}
		expect(caught).toBeInstanceOf(ConfigError);
		const message = caught instanceof Error ? caught.message : '';
		expect(message).toContain('smoke.config.yml is invalid:');
		expect(message).toContain('tasks[0]: Unrecognized key: "timeout"');
	});

	it('labels env name errors with the config file and keeps the targeted message', () => {
		let caught: unknown = null;
		try {
			loadConfig(`env:
  "bad-name": value
tasks:
  - name: app
    run: echo hi
`);
		} catch (error) {
			caught = error;
		}
		expect(caught).toBeInstanceOf(ConfigError);
		const message = caught instanceof Error ? caught.message : '';
		expect(message).toContain('smoke.config.yml is invalid:');
		expect(message).toContain(
			'env: "bad-name": must be a valid environment variable name',
		);
	});

	it('keeps runtime-only rules as ConfigError (documented JSON Schema exceptions)', () => {
		// These rules need resolved context or cannot be expressed as JSON Schema,
		// so they stay runtime checks in `loadConfig` (see `src/cli/schema.ts`).
		const cases: Array<[string, string]> = [
			[
				`peers:
  ms: not-a-range
tasks:
  - name: a
    run: echo hi
`,
				'must be a semver range',
			],
			[
				`backends:
  boxed:
    type: container
    cache:
      fnm: /tmp/smokehouse/fnm
tasks:
  - name: a
    run: echo hi
`,
				'idiomatic container path',
			],
			[
				`policy:
  backend: missing
tasks:
  - name: a
    run: echo hi
`,
				'unknown backend "missing"',
			],
			[
				`backends:
  host:
    type: host
tasks:
  - name: a
    run: echo hi
`,
				'backend "host" is reserved',
			],
			[
				`tasks:
  - name: dup
    run: echo one
  - name: dup
    run: echo two
`,
				'Duplicate task name: dup',
			],
		];
		for (const [source, message] of cases) {
			expect(() => loadConfig(source)).toThrow(message);
		}
	});
});
