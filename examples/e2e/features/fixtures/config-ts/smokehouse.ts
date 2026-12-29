import { defineConfig, type SmokeConfigInput } from 'smokehouse';

import { TASK_NAME } from './helper.js';

const configInput = {
	node: 22,
	tasks: [
		{
			name: TASK_NAME,
			run: [
				{
					command: 'echo config-ts-ok',
					expect: { contains: 'config-ts-ok' },
				},
			],
		},
	],
} satisfies SmokeConfigInput;

export default defineConfig(configInput);
