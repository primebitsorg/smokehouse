module.exports = {
	node: 22,
	tasks: [
		{
			name: 'discovery-cjs',
			run: [
				{
					command: 'echo discovery-cjs-ok',
					expect: { contains: 'discovery-cjs-ok' },
				},
			],
		},
	],
};
