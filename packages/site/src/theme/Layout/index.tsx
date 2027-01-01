import ErrorBoundary from '@docusaurus/ErrorBoundary';
import {
	PageMetadata,
	SkipToContentFallbackId,
	ThemeClassNames,
} from '@docusaurus/theme-common';
import type { ReactNode } from 'react';
import AnnouncementBar from '@theme/AnnouncementBar';
import ErrorPageContent from '@theme/ErrorPageContent';
import Footer from '@theme/Footer';
import LayoutProvider from '@theme/Layout/Provider';
import Navbar from '@theme/Navbar';
import SkipToContent from '@theme/SkipToContent';
import styles from './styles.module.css';

export type LayoutProps = {
	readonly children?: ReactNode;
	readonly title?: string;
	readonly description?: string;
	readonly noFooter?: boolean;
	readonly noNavbar?: boolean;
	readonly wrapperClassName?: string;
};

/**
 * Swizzled copy of `@theme/Layout` (Docusaurus 3.10.2) with one addition:
 * `noNavbar` skips rendering the site navbar, so a page can own its header
 * (the landing does). Everything else is upstream behaviour.
 */
export default function Layout({
	children,
	title,
	description,
	noFooter,
	noNavbar,
	wrapperClassName,
}: LayoutProps): ReactNode {
	const wrapperClass = [
		ThemeClassNames.layout.main.container,
		ThemeClassNames.wrapper.main,
		styles.mainWrapper,
		wrapperClassName,
	]
		.filter(Boolean)
		.join(' ');

	return (
		<LayoutProvider>
			<PageMetadata title={title} description={description} />
			<SkipToContent />
			<AnnouncementBar />
			{!noNavbar && <Navbar />}
			<div id={SkipToContentFallbackId} className={wrapperClass}>
				<ErrorBoundary fallback={(params) => <ErrorPageContent {...params} />}>
					{children}
				</ErrorBoundary>
			</div>
			{!noFooter && <Footer />}
		</LayoutProvider>
	);
}
