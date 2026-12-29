export default async (env) => ({
	node: 22,
	tasks: [
		{
			name: 'dynamic-config',
			run: [
				{
					command: `printf 'dynamic-marker=%s\\n' '${env.CONFIG_MARKER ?? '<unset>'}'`,
					expect: { contains: 'dynamic-marker=from-env' },
				},
			],
		},
	],
});
