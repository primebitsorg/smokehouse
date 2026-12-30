import { defineConfig, type SmokeConfigInput } from 'smokehouse';

// Deliberately invalid `expect:` types: `contain` is a typo next to the valid
// `contains` key. `tsc` rejects it through the installed package's
// declarations before smokehouse ever loads the config.
const config: SmokeConfigInput = {
	node: 22,
	tasks: [
		{
			name: 'typo-output-key',
			run: [
				{
					command: 'echo ok',
					expect: {
						contains: 'ok',
						contain: 'ok',
					},
				},
			],
		},
	],
};

export default defineConfig(config);
