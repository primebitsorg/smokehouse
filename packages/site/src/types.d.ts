// Ambient types for the Docusaurus client aliases and CSS modules the landing
// imports. The site does not pull in `@docusaurus/tsconfig`, so the handful of
// modules it touches are declared here.

declare module '*.module.css' {
	const classes: {readonly [key: string]: string};
	export default classes;
}

declare module '*.css' {
	const src: string;
	export default src;
}

declare module '@theme/Layout' {
	import type {ReactNode} from 'react';

	export interface Props {
		readonly title?: string;
		readonly description?: string;
		readonly children?: ReactNode;
	}

	export default function Layout(props: Props): ReactNode;
}

declare module '@docusaurus/Link' {
	import type {ReactNode} from 'react';

	export interface Props {
		readonly to?: string;
		readonly href?: string;
		readonly className?: string;
		readonly children?: ReactNode;
	}

	export default function Link(props: Props): ReactNode;
}

declare module '@docusaurus/Head' {
	import type {ReactNode} from 'react';

	export default function Head(props: {readonly children?: ReactNode}): ReactNode;
}

declare module '@docusaurus/useDocusaurusContext' {
	export interface SiteConfig {
		readonly title: string;
		readonly url: string;
		readonly baseUrl: string;
	}

	export interface Context {
		readonly siteConfig: SiteConfig;
	}

	export default function useDocusaurusContext(): Context;
}
