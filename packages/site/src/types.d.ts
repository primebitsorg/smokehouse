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
		readonly noFooter?: boolean;
		readonly noNavbar?: boolean;
		readonly wrapperClassName?: string;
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

declare module '@docusaurus/ErrorBoundary' {
	import type { ReactNode } from 'react';

	export interface FallbackParams {
		readonly error: Error;
		readonly tryAgain: () => void;
	}

	export interface Props {
		readonly children?: ReactNode;
		readonly fallback: (params: FallbackParams) => ReactNode;
	}

	export default function ErrorBoundary(props: Props): ReactNode;
}

declare module '@docusaurus/theme-common' {
	import type { ReactNode } from 'react';

	export function PageMetadata(props: {
		readonly title?: string;
		readonly description?: string;
	}): ReactNode;

	export const SkipToContentFallbackId: string;

	export const ThemeClassNames: {
		readonly layout: { readonly main: { readonly container: string } };
		readonly wrapper: { readonly main: string };
	};
}

// Theme components the swizzled `@theme/Layout` composes.
declare module '@theme/SkipToContent' {
	import type { ReactNode } from 'react';

	export default function SkipToContent(): ReactNode;
}

declare module '@theme/AnnouncementBar' {
	import type { ReactNode } from 'react';

	export default function AnnouncementBar(): ReactNode;
}

declare module '@theme/Navbar' {
	import type { ReactNode } from 'react';

	export default function Navbar(): ReactNode;
}

declare module '@theme/Footer' {
	import type { ReactNode } from 'react';

	export default function Footer(): ReactNode;
}

declare module '@theme/ErrorPageContent' {
	import type { ReactNode } from 'react';

	export interface Props {
		readonly error: Error;
		readonly tryAgain: () => void;
	}

	export default function ErrorPageContent(props: Props): ReactNode;
}

declare module '@theme/Layout/Provider' {
	import type { ReactNode } from 'react';

	export default function LayoutProvider(props: {
		readonly children?: ReactNode;
	}): ReactNode;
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
