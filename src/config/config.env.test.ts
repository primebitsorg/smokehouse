import { describe, expect, it } from 'vitest';

import { loadConfig } from './config';

describe('loadConfig — env', () => {
	it('normalizes env files and literal env entries', () => {
		const config = loadConfig(`envFile: smoke.env
env:
  API_URL: http://127.0.0.1:3000
  TOKEN: '\${{ vars.CI_TOKEN }}'
tasks:
  - name: inherited
    run: echo hi
  - name: overridden
    envFile: [task.env]
    env:
      API_URL: http://127.0.0.1:4000
    run: echo hi
`);

		expect(config.envFiles).toEqual(['smoke.env']);
		expect(config.env).toEqual({
			API_URL: 'http://127.0.0.1:3000',
			TOKEN: '${{ vars.CI_TOKEN }}',
		});
		const inherited = config.tasks[0];
		expect(inherited?.envFiles).toEqual(['smoke.env']);
		expect(inherited?.env).toEqual({
			API_URL: 'http://127.0.0.1:3000',
			TOKEN: '${{ vars.CI_TOKEN }}',
		});
		const overridden = config.tasks[1];
		expect(overridden?.envFiles).toEqual(['smoke.env', 'task.env']);
		expect(overridden?.env).toEqual({
			API_URL: 'http://127.0.0.1:4000',
			TOKEN: '${{ vars.CI_TOKEN }}',
		});
	});

	it('accepts lists of env files and defaults them to empty', () => {
		const withList = loadConfig(`envFile: [a.env, b.env]
tasks:
  - name: app
    run: echo hi
`);
		expect(withList.envFiles).toEqual(['a.env', 'b.env']);

		const plain = loadConfig(`tasks:
  - name: app
    run: echo hi
`);
		expect(plain.envFiles).toEqual([]);
		expect(plain.env).toEqual({});
		expect(plain.tasks[0]?.envFiles).toEqual([]);
		expect(plain.tasks[0]?.env).toEqual({});
	});

	it('allows matrix, env and vars templates in every template slot', () => {
		const config = loadConfig(`env:
  GLOBAL: '\${{ matrix.flavor }}'
tasks:
  - name: templated
    matrix:
      flavor: [alpha]
    env:
      TASK: '\${{ matrix.flavor }}-\${{ env.SMOKE_NODE_VERSION }}'
    expect:
      contains: '\${{ vars.EXPECTED }} \${{ env.API_URL }} \${{ matrix.flavor }}'
    scripts:
      - check-\${{ vars.SCRIPT_NAME }}
    run:
      - echo \${{ env.API_URL }} \${{ vars.NAME }} \${{ matrix.flavor }}
`);
		expect(config.tasks[0]?.env).toEqual({
			GLOBAL: '${{ matrix.flavor }}',
			TASK: '${{ matrix.flavor }}-${{ env.SMOKE_NODE_VERSION }}',
		});
		expect(config.tasks[0]?.run[0]?.value).toBe(
			'echo ${{ env.API_URL }} ${{ vars.NAME }} ${{ matrix.flavor }}',
		);
		expect(() =>
			loadConfig(`env:
  BAD: '\${{ other.VALUE }}'
tasks:
  - name: app
    run: echo hi
`),
		).toThrow('must use the form');
		expect(() =>
			loadConfig(`tasks:
  - name: bad-matrix-name
    matrix:
      flavor: [alpha]
    env:
      BAD: '\${{ matrix.missing }}'
    run: echo hi
`),
		).toThrow('task "bad-matrix-name": env: BAD: unknown matrix variable');
	});

	it('accepts user declarations of SMOKE_ names as run-env overrides', () => {
		const config = loadConfig(`env:
  SMOKE_SRC: /custom
tasks:
  - name: app
    env:
      SMOKE_PM: npm
    run: echo hi
`);

		expect(config.env).toEqual({ SMOKE_SRC: '/custom' });
		expect(config.tasks[0]?.env).toEqual({
			SMOKE_SRC: '/custom',
			SMOKE_PM: 'npm',
		});
	});

	it('accepts null env entries as unset markers and merges them per name', () => {
		const config = loadConfig(`env:
  API_URL: http://127.0.0.1:3000
  REMOVE_ME: null
tasks:
  - name: app
    env:
      API_URL: null
    run: echo hi
`);

		expect(config.env).toEqual({
			API_URL: 'http://127.0.0.1:3000',
			REMOVE_ME: null,
		});
		expect(config.tasks[0]?.env).toEqual({
			API_URL: null,
			REMOVE_ME: null,
		});
	});

	it('rejects invalid env declarations', () => {
		const invalidSources: Array<[string, string]> = [
			[
				`env:
  "bad-name": value
tasks:
  - name: app
    run: echo hi
`,
				'env: "bad-name": must be a valid environment variable name',
			],
			[
				`env:
  PORT: 3000
tasks:
  - name: app
    run: echo hi
`,
				'smoke.config.yml is invalid',
			],
			[
				`envFile: ../outside.env
tasks:
  - name: app
    run: echo hi
`,
				'must be a relative path',
			],
			[
				`env:
  BAD: '\${{ other.VALUE }}'
tasks:
  - name: app
    run: echo hi
`,
				'must use the form',
			],
		];
		for (const [source, message] of invalidSources) {
			expect(() => loadConfig(source)).toThrow(message);
		}
	});
});
