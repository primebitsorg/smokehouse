import { describe, expect, it } from 'vitest';

import { ConfigError, loadConfig } from './config.js';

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
});
