import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import type { ReactNode } from 'react';
import AnalyticsProvider from '../components/analytics/AnalyticsProvider';

/**
 * Self-hosted Plausible instance that receives this site's events
 * (the same one the Linguist docs site reports to).
 */
const PLAUSIBLE_API_HOST = 'https://uxt.vitonsky.net';

export type RootProps = {
	readonly children?: ReactNode;
};

/**
 * Swizzled `@theme/Root` (Docusaurus 3.10.2): rendered once around the whole
 * app, which makes it the place for site-wide, non-visual providers.
 *
 * The analytics domain comes from the Docusaurus `url`, so the site URL stays
 * the single source of truth for the hostname.
 */
export default function Root({ children }: RootProps): ReactNode {
	const { siteConfig } = useDocusaurusContext();

	return (
		<AnalyticsProvider
			plausible={{
				domain: new URL(siteConfig.url).hostname,
				apiHost: PLAUSIBLE_API_HOST,
			}}
		>
			{children}
		</AnalyticsProvider>
	);
}
