import { describe, expect, it } from 'vitest';

import { ConfigError, loadConfig } from './config.js';
import { DEFAULT_COPY_EXCLUDE } from './globs.js';

describe('loadConfig — copy exclusions', () => {
	it('applies default copy exclusions and replaces them globally or per task', () => {
		const defaults = loadConfig(`tasks:
  - name: app
    run: echo hi
`);
		expect(defaults.copyExclude).toEqual(DEFAULT_COPY_EXCLUDE);
		expect(defaults.tasks[0]?.copyExclude).toEqual(DEFAULT_COPY_EXCLUDE);

		const custom = loadConfig(`copy:
  exclude: [dist, '*.log']
tasks:
  - name: inherited
    run: echo hi
  - name: cleared
    copy:
      exclude: []
    run: echo hi
`);
		expect(custom.copyExclude).toEqual(['dist', '*.log']);
		expect(custom.tasks[0]?.copyExclude).toEqual(['dist', '*.log']);
		expect(custom.tasks[1]?.copyExclude).toEqual([]);
	});

	it('rejects invalid copy exclude patterns', () => {
		for (const pattern of ['/abs', '../up', 'a//b', '']) {
			expect(() =>
				loadConfig(`copy:
  exclude: ['${pattern}']
tasks:
  - name: app
    run: echo hi
`),
			).toThrow(ConfigError);
		}
		expect(() =>
			loadConfig(`tasks:
  - name: app
    copy:
      exclude: [node_modules]
      unknown: true
    run: echo hi
`),
		).toThrow(ConfigError);
	});
});
