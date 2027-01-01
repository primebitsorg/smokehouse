import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import {
	Plausible,
	enableAutoOutboundTracking,
	enableAutoPageviews,
	enableEngagementTracking,
	enableLinkClicksCapture,
	enableSessionScoring,
	skipForHosts,
	userId,
	type PlausibleInitOptions,
} from 'plausible-client';

export type AnalyticsProviderProps = {
	readonly plausible: PlausibleInitOptions;
	readonly children?: ReactNode;
};

/**
 * Wires Plausible analytics into the site: one `Plausible` client plus the
 * library's auto-tracking helpers, which listen to `history.pushState`, scroll
 * and click events while the app is mounted and detach on unmount.
 *
 * Hostnames listed in `skipForHosts` report nothing, so a local
 * `npm run start` never pollutes the stats, and `userId()` stamps the anonymous
 * `uid` prop the library persists in `localStorage` onto every event.
 *
 * Same setup as the Linguist docs site (`translate-tools/linguist`).
 */
export default function AnalyticsProvider({
	plausible: options,
	children,
}: AnalyticsProviderProps): ReactNode {
	const [plausible] = useState(
		() =>
			new Plausible({
				...options,
				filter: skipForHosts(['localhost']),
				transform: userId(),
			}),
	);

	useEffect(() => {
		const cleanups = [
			enableAutoPageviews(plausible),
			enableEngagementTracking(plausible),
			enableAutoOutboundTracking(plausible, { captureText: true }),
			enableLinkClicksCapture(plausible, { captureText: true }),
		];
		// Session scoring fires a single event, so there is nothing to detach.
		enableSessionScoring(plausible);

		return () => {
			for (const cleanup of cleanups) cleanup?.();
		};
	}, [plausible]);

	return <>{children}</>;
}
