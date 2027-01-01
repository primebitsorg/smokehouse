// @ts-check

const path = require('node:path');

const SITE_URL = 'https://primebitsorg.github.io';
const BASE_URL = '/';
const DESCRIPTION =
	'smokehouse installs the package you are about to publish into a clean example project and runs real scenarios across Node.js versions and package managers.';

/** @type {import('@docusaurus/types').Config} */
const config = {
	title: 'smokehouse',
	tagline: 'Clean-room smoke tests for npm packages before publish',
	url: SITE_URL,
	baseUrl: BASE_URL,
	favicon: 'img/favicon.svg',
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
		// Same head metadata on every page: per-page title and description come
		// from the page itself (Layout -> PageMetadata), these are the constants.
		metadata: [
			{
				name: 'keywords',
				content:
					'npm, npm package, smoke tests, pre-publish, release, node.js, package manager, pnpm, yarn, ci',
			},
			{ name: 'twitter:card', content: 'summary' },
		],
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
	headTags: [
		{
			tagName: 'meta',
			attributes: { property: 'og:site_name', content: 'smokehouse' },
		},
		{
			tagName: 'meta',
			attributes: { property: 'og:type', content: 'website' },
		},
		{
			tagName: 'script',
			attributes: { type: 'application/ld+json' },
			innerHTML: JSON.stringify({
				'@context': 'https://schema.org',
				'@type': 'SoftwareApplication',
				name: 'smokehouse',
				description: DESCRIPTION,
				applicationCategory: 'DeveloperApplication',
				license: 'https://www.apache.org/licenses/LICENSE-2.0',
				url: `${SITE_URL}${BASE_URL}`,
				downloadUrl: 'https://www.npmjs.com/package/smokehouse',
				sameAs: [
					'https://github.com/primebitsorg/smokehouse',
					'https://www.npmjs.com/package/smokehouse',
				],
				offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
			}),
		},
	],
};

module.exports = config;
