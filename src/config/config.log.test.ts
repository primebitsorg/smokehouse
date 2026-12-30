import { describe, expect, it } from 'vitest';

import { ConfigError, loadConfig } from './config';

describe('manifest log levels', () => {
	it('defaults the global level to compact and leaves task/step overrides null', () => {
		const config = loadConfig(`tasks:
  - name: app
    run: echo hi
`);

		expect(config.log).toBe('compact');
		expect(config.tasks[0]?.log).toBeNull();
		expect(config.tasks[0]?.run[0]?.log).toBeNull();
	});

	it('normalizes log at global, task and step level', () => {
		const config = loadConfig(`log: quiet
tasks:
  - name: app
    log: verbose
    scripts:
      - script: build
        log: verbose
    run:
      - command: echo hi
        log: compact
      - command: echo check
        log: quiet
`);

		expect(config.log).toBe('quiet');
		expect(config.tasks[0]?.log).toBe('verbose');
		expect(config.tasks[0]?.scripts[0]?.log).toBe('verbose');
		expect(config.tasks[0]?.run[0]?.log).toBe('compact');
		expect(config.tasks[0]?.run[1]?.log).toBe('quiet');
	});

	it('rejects an invalid log level and unknown step keys', () => {
		expect(() =>
			loadConfig(`log: loud
tasks:
  - name: app
    run: echo hi
`),
		).toThrowError(ConfigError);
		expect(() =>
			loadConfig(`tasks:
  - name: app
    log: loud
    run: echo hi
`),
		).toThrowError(ConfigError);
		expect(() =>
			loadConfig(`tasks:
  - name: app
    run:
      - command: echo hi
        log: loud
`),
		).toThrowError(ConfigError);
		expect(() =>
			loadConfig(`tasks:
  - name: app
    run:
      - command: echo hi
        loglevel: quiet
`),
		).toThrowError(ConfigError);
	});
});
