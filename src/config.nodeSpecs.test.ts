import { describe, expect, it } from 'vitest';

import { ConfigError, loadConfig } from './config.js';

describe('loadConfig — node specs', () => {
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
