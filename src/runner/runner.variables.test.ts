import { describe, expect, it } from 'vitest';

import { createHarness } from '../__tests__/runner';
import { loadConfig } from '../config/config';
import { runSmoke } from './runner';
import type { ConfigVariables } from '../config/variables';

describe('runSmoke — variables, templates and forwarded env', () => {
	it('renders vars, env and matrix templates and forwards only env values', async () => {
		const variables: ConfigVariables = new Map([
			[
				'templated',
				{
					vars: { NAME: 'demo', DOTENV_ONLY: 'hidden' },
					env: { API_URL: 'http://api' },
				},
			],
		]);
		const { deps, nodevm } = createHarness(
			{},
			{
				variables,
				output: (call) =>
					call.command === 'bash'
						? [
								{
									stream: 'stdout',
									text: 'vars=demo node=22.20.0 url=http://api alpha\n',
								},
							]
						: [],
			},
		);
		const config = loadConfig(`tasks:
  - name: templated
    matrix:
      flavor: [alpha]
    expect:
      contains: 'vars=demo node=22.20.0 url=http://api'
    run:
      - echo "vars=\${{ vars.NAME }} node=\${{ env.SMOKE_NODE_VERSION }} url=\${{ env.API_URL }}" \${{ matrix.flavor }}
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes.map((outcome) => outcome.ok)).toEqual([true]);
		const exec = nodevm.execs.find((entry) => entry.command === 'bash');
		expect(exec?.args).toEqual([
			'-c',
			'echo "vars=demo node=22.20.0 url=http://api" alpha',
		]);
		expect(exec?.options.env.API_URL).toBe('http://api');
		expect(exec?.options.env.DOTENV_ONLY).toBeUndefined();
	});

	it('renders templates in scripts steps with the run views', async () => {
		const variables: ConfigVariables = new Map([
			['scripted', { vars: { SCRIPT: 'build' }, env: {} }],
		]);
		const { deps, nodevm } = createHarness(
			{
				'/src/smoke/app/package.json': JSON.stringify({
					name: 'app',
					scripts: { build: 'echo ok' },
				}),
			},
			{ variables },
		);
		const config = loadConfig(`tasks:
  - name: scripted
    dir: smoke/app
    scripts:
      - '\${{ vars.SCRIPT }}'
`);
		await runSmoke(config, deps);
		const run = nodevm.execs.find((entry) => entry.args[0] === 'run');
		expect(run?.args).toEqual(['run', 'build']);
	});
});
