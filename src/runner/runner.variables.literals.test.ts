import { describe, expect, it } from 'vitest';

import { createHarness } from '../__tests__/runner';
import { loadConfig } from '../config/config';
import type { ConfigVariables } from '../config/variables';
import { runSmoke } from './runner';

describe('runSmoke — deferred env: literals render per run', () => {
	it('renders matrix and env templates in env: literals for each combination', async () => {
		const variables: ConfigVariables = new Map([
			[
				'labelled',
				{
					vars: { NAME: 'demo' },
					env: {},
					literals: {
						LABEL: 'v-${{ matrix.flavor }}-${{ env.SMOKE_NODE_VERSION }}',
						TAG: 't-${{ matrix.flavor }}',
					},
				},
			],
		]);
		const { deps, nodevm } = createHarness(
			{},
			{
				variables,
				output: (call) =>
					call.command === 'bash'
						? [{ stream: 'stdout', text: `${call.args[1] ?? ''}\n` }]
						: [],
			},
		);
		const config = loadConfig(`tasks:
  - name: labelled
    matrix:
      flavor: [alpha, beta]
    expect:
      contains: 'flavor=\${{ matrix.flavor }}'
    run:
      - echo "flavor=\${{ matrix.flavor }} label=\${{ env.LABEL }} tag=\${{ vars.TAG }}"
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes.map((outcome) => outcome.ok)).toEqual([true, true]);
		const execs = nodevm.execs.filter((entry) => entry.command === 'bash');
		expect(execs.map((entry) => entry.options.env.LABEL)).toEqual([
			'v-alpha-22.20.0',
			'v-beta-22.20.0',
		]);
		expect(execs.map((entry) => entry.options.env.TAG)).toEqual([
			't-alpha',
			't-beta',
		]);
		expect(execs.map((entry) => entry.args[1])).toEqual([
			'echo "flavor=alpha label=v-alpha-22.20.0 tag=t-alpha"',
			'echo "flavor=beta label=v-beta-22.20.0 tag=t-beta"',
		]);
	});
});
