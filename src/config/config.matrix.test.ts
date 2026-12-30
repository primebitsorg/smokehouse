import { describe, expect, it } from 'vitest';

import { ConfigError, loadConfig } from './config';

describe('loadConfig — matrix', () => {
	it('normalizes custom matrix dimensions and per-task overrides', () => {
		const config = loadConfig(`matrix:
  bundler: [vite, esbuild]
  db: sqlite
  retries: 2
  strict: true
tasks:
  - name: inherited
    run: 'npx \${{ matrix.bundler }} build'
  - name: overridden
    matrix:
      flavor: [alpha, beta]
    run: 'echo \${{ matrix.flavor }}'
  - name: scalar
    matrix:
      flavor: beta
    run: 'echo \${{ matrix.flavor }}'
  - name: cleared
    matrix: {}
    run: echo plain
`);

		expect(config.matrix).toEqual([
			{ name: 'bundler', values: ['vite', 'esbuild'] },
			{ name: 'db', values: ['sqlite'] },
			{ name: 'retries', values: ['2'] },
			{ name: 'strict', values: ['true'] },
		]);
		expect(config.tasks[0]?.matrix).toEqual(config.matrix);
		expect(config.tasks[1]?.matrix).toEqual([
			{ name: 'flavor', values: ['alpha', 'beta'] },
		]);
		expect(config.tasks[2]?.matrix).toEqual([
			{ name: 'flavor', values: ['beta'] },
		]);
		expect(config.tasks[3]?.matrix).toEqual([]);
	});

	it('rejects invalid matrix definitions', () => {
		const invalidSources = [
			`matrix:
  empty: []
tasks:
  - name: a
    run: echo hi
`,
			`matrix:
  nested:
    obj: 1
tasks:
  - name: a
    run: echo hi
`,
			`matrix:
  nested: [[a]]
tasks:
  - name: a
    run: echo hi
`,
			`matrix:
  bad-name: [a]
tasks:
  - name: a
    run: echo hi
`,
			`matrix:
  '1bad': [a]
tasks:
  - name: a
    run: echo hi
`,
			`matrix:
  dup: [a, a]
tasks:
  - name: a
    run: echo hi
`,
			`matrix:
  mixed: [1, '1']
tasks:
  - name: a
    run: echo hi
`,
			`matrix:
  empty: ['', a]
tasks:
  - name: a
    run: echo hi
`,
		];
		for (const source of invalidSources) {
			expect(() => loadConfig(source)).toThrow(ConfigError);
		}
	});

	it('validates matrix placeholders in scripts and run lines', () => {
		const config = loadConfig(`matrix:
  flavor: [alpha, beta]
tasks:
  - name: templated
    scripts: ['check-\${{ matrix.flavor }}']
    run:
      - 'echo \${{ matrix.flavor }}'
      - 'echo \$\${{ literal }}'
`);
		expect(config.tasks[0]?.scripts).toEqual([
			{
				kind: 'script',
				value: 'check-${{ matrix.flavor }}',
				expect: null,
				log: null,
			},
		]);
		expect(config.tasks[0]?.run).toEqual([
			{
				kind: 'command',
				value: 'echo ${{ matrix.flavor }}',
				expect: null,
				log: null,
			},
			{
				kind: 'command',
				value: 'echo $${{ literal }}',
				expect: null,
				log: null,
			},
		]);

		const invalidSources: Array<[string, string]> = [
			[
				`tasks:
  - name: none
    run: 'echo \${{ matrix.flavor }}'
`,
				'unknown matrix variable "flavor"',
			],
			[
				`matrix:
  flavor: [alpha]
tasks:
  - name: renamed
    matrix: {}
    run: 'echo \${{ matrix.flavor }}'
`,
				'unknown matrix variable "flavor"',
			],
			[
				`matrix:
  flavor: [alpha]
tasks:
  - name: typo
    scripts: ['check-\${{ matrix.flavr }}']
`,
				'unknown matrix variable "flavr"',
			],
			[
				`matrix:
  flavor: [alpha]
tasks:
  - name: other
    run: 'echo \${{ other.FOO }}'
`,
				'must use the form',
			],
			[
				`matrix:
  flavor: [alpha]
tasks:
  - name: section
    run: 'echo \${{#matrix.flavor}}x\${{/matrix.flavor}}'
`,
				'unsupported template tag',
			],
		];
		for (const [source, message] of invalidSources) {
			expect(() => loadConfig(source)).toThrow(message);
		}
	});

	it('does not treat path fields as matrix templates', () => {
		const config = loadConfig(`matrix:
  dir: [smoke/app]
tasks:
  - name: paths
    dir: '\${{ matrix.dir }}'
    run: echo hi
`);

		expect(config.tasks[0]?.dir).toBe('${{ matrix.dir }}');
	});
});
