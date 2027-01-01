// @ts-check

/** @type {import('@docusaurus/plugin-content-docs').SidebarsConfig} */
const sidebars = {
	docs: [
		{ type: 'doc', id: 'index' },
		{ type: 'doc', id: 'philosophy' },
		{ type: 'doc', id: 'concepts' },
		{ type: 'doc', id: 'getting-started' },
		{
			type: 'category',
			label: 'Guides',
			collapsible: true,
			collapsed: false,
			items: [
				'guides/npm-packages',
				'guides/containers',
				'guides/docker',
				'guides/http-servers',
				'guides/browser-tests',
				'guides/ci',
				'guides/editor-schema',
			],
		},
		{
			type: 'category',
			label: 'Reference',
			collapsible: true,
			collapsed: false,
			items: [
				'reference/manifest',
				'reference/expect',
				'reference/environment',
				'reference/cli',
				'reference/api',
			],
		},
		{ type: 'doc', id: 'help' },
		{
			type: 'category',
			label: 'Contributing',
			link: { type: 'doc', id: 'contributing/index' },
			collapsible: true,
			collapsed: true,
			items: [
				{
					type: 'category',
					label: 'Architecture',
					link: { type: 'doc', id: 'contributing/architecture/index' },
					collapsible: true,
					collapsed: true,
					items: [
						'contributing/architecture/run-lifecycle',
						'contributing/architecture/config-and-matrix',
						'contributing/architecture/backends-and-containers',
						'contributing/architecture/packaging-and-api',
					],
				},
				'contributing/testing',
				'contributing/module-map',
				'contributing/release',
			],
		},
	],
};

module.exports = sidebars;
