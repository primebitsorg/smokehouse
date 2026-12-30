import { describe, expect, it } from 'vitest';

import { loadConfig } from './config';

describe('loadConfig — matrix values are literal strings', () => {
	it('accepts plain scalar and list values', () => {
		const config = loadConfig(`matrix:
  context:
    - 'banking: accounts, cards'
    - 'costs $5 and {braces}'
  strict: true
tasks:
  - name: app
    run: echo hi
`);
		expect(config.matrix).toEqual([
			{
				name: 'context',
				values: ['banking: accounts, cards', 'costs $5 and {braces}'],
			},
			{ name: 'strict', values: ['true'] },
		]);
	});

	it('rejects template tags in top-level and task matrix values', () => {
		expect(() =>
			loadConfig(`matrix:
  flavor: ['\${{ matrix.other }}']
tasks:
  - name: app
    run: echo hi
`),
		).toThrow(
			'matrix.flavor: value "${{ matrix.other }}" may not use templates; matrix values are literal strings',
		);
		expect(() =>
			loadConfig(`env:
  BASE: base
tasks:
  - name: app
    matrix:
      flavor: 'x-\${{ vars.BASE }}'
    run: echo hi
`),
		).toThrow(
			'matrix.flavor: value "x-${{ vars.BASE }}" may not use templates; matrix values are literal strings',
		);
	});
});
