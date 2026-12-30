import { describe, expect, it } from 'vitest';

import { ConfigError, loadConfig } from './config.js';

const DEFAULT_PACKAGE_MANAGER = {
	name: 'npm',
	version: null,
	label: 'npm',
	args: [],
	ignoreScripts: false,
	onIncompatible: 'error',
};

describe('loadConfig — package managers', () => {
	it('normalizes package manager targets and per-task overrides', () => {
		const config = loadConfig(`pm:
  - npm
  - { name: pnpm, version: '12', label: pnpm-12, args: ['--prefer-offline'], ignoreScripts: true, onIncompatible: skip }
  - yarn
tasks:
  - name: inherited
    run: echo one
  - name: overridden
    pm: [pnpm]
    run: echo two
`);

		expect(config.packageManagers).toEqual([
			DEFAULT_PACKAGE_MANAGER,
			{
				name: 'pnpm',
				version: '12',
				label: 'pnpm-12',
				args: ['--prefer-offline'],
				ignoreScripts: true,
				onIncompatible: 'skip',
			},
			{
				name: 'yarn',
				version: null,
				label: 'yarn',
				args: [],
				ignoreScripts: false,
				onIncompatible: 'error',
			},
		]);
		expect(config.tasks[0]?.packageManagers).toEqual(config.packageManagers);
		expect(config.tasks[1]?.packageManagers).toEqual([
			{
				name: 'pnpm',
				version: null,
				label: 'pnpm',
				args: [],
				ignoreScripts: false,
				onIncompatible: 'error',
			},
		]);
	});

	it('rejects npm versions, duplicate labels and invalid pm entries', () => {
		expect(() =>
			loadConfig(`pm:
  - { name: npm, version: '11' }
tasks:
  - name: a
    run: echo hi
`),
		).toThrow('npm version follows the selected Node.js version');
		expect(() =>
			loadConfig(`pm:
  - { name: pnpm }
  - { name: pnpm }
tasks:
  - name: a
    run: echo hi
`),
		).toThrow('Duplicate package manager label: pnpm');
		expect(() =>
			loadConfig(`pm: []
tasks:
  - name: a
    run: echo hi
`),
		).toThrow(ConfigError);
		expect(() =>
			loadConfig(`pm:
  - { name: pnpm, version: 'not a version' }
tasks:
  - name: a
    run: echo hi
`),
		).toThrow(ConfigError);
		expect(() =>
			loadConfig(`pm:
  - { name: pnpm, label: '../escape' }
tasks:
  - name: a
    run: echo hi
`),
		).toThrow(ConfigError);
		expect(() =>
			loadConfig(`pm:
  - { name: pnpm, onIncompatible: force }
tasks:
  - name: a
    run: echo hi
`),
		).toThrow(ConfigError);
	});
});
