// @ts-check

const path = require('node:path');

/** @type {import('@docusaurus/types').Config} */
const config = {
	title: 'smokehouse',
	tagline: 'Clean-room smoke tests for npm packages before publish',
	url: 'https://primebitsorg.github.io',
	baseUrl: '/',
	onBrokenLinks: 'warn',
	onBrokenAnchors: 'warn',
	onBrokenMarkdownLinks: 'warn',
	markdown: {
		// `docs/` stays GitHub-flavoured Markdown: `.md` files are parsed as CommonMark,
		// only `.mdx` files would use MDX.
		format: 'detect',
	},
	presets: [
		[
			'@docusaurus/preset-classic',
			/** @type {import('@docusaurus/preset-classic').Options} */
			({
				docs: {
					// Docs live at the repo root; the sidebar defines the reading order.
					path: path.resolve(__dirname, '../../docs'),
					routeBasePath: '/docs',
					sidebarPath: path.resolve(__dirname, 'sidebars.js'),
				},
				blog: false,
				// theme: {
				// 	customCss: [path.resolve(__dirname, 'src/css/custom.css')],
				// },
			}),
		],
	],
	themeConfig: {
		navbar: {
			title: 'smokehouse',
			items: [
				{
					to: '/docs/',
					label: 'Docs',
					position: 'left',
				},
				{
					href: 'https://github.com/primebitsorg/smokehouse',
					label: 'GitHub',
					position: 'right',
				},
			],
		},
	},
};

module.exports = config;
