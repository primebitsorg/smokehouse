import { describe, expect, it } from 'vitest';

import { ConfigError, loadConfig } from './config.js';

describe('loadConfig — peers', () => {
	it('normalizes peer ranges and per-task peer overrides', () => {
		const config = loadConfig(`peers:
  react: ['^18', '^19']
  react-dom: '^18'
tasks:
  - name: inherited
    run: echo one
  - name: overridden
    peers:
      ms: '>=2 <3'
    run: echo two
  - name: cleared
    peers: {}
    run: echo three
`);

		expect(config.peers).toEqual([
			{ name: 'react', ranges: ['^18', '^19'] },
			{ name: 'react-dom', ranges: ['^18'] },
		]);
		expect(config.tasks[0]?.peers).toEqual(config.peers);
		expect(config.tasks[1]?.peers).toEqual([
			{ name: 'ms', ranges: ['>=2 <3'] },
		]);
		expect(config.tasks[2]?.peers).toEqual([]);
	});

	it('rejects invalid peer package names and ranges', () => {
		expect(() =>
			loadConfig(`peers:
  react: latest
tasks:
  - name: a
    run: echo hi
`),
		).toThrow(ConfigError);
		expect(() =>
			loadConfig(`peers:
  react: []
tasks:
  - name: a
    run: echo hi
`),
		).toThrow(ConfigError);
		expect(() =>
			loadConfig(`peers:
  'not a name': '^1'
tasks:
  - name: a
    run: echo hi
`),
		).toThrow(ConfigError);
	});
});
