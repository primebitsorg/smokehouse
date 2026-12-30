import { defineConfig } from 'smokehouse';

export default defineConfig({
	node: 22,
	tasks: [
		{
			name: 'config-typecheck',
			run: [
				{
					command: 'node --version',
					expect: { contains: 'v' },
				},
			],
		},
	],
});
