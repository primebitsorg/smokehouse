import type { ReactNode } from 'react';
import Points from './Points';
import { cx } from './utils';
import styles from './section.module.css';

export type LeadBlock = string | string[];
export type Lead = string | LeadBlock[];

/**
 * Section prose: a lead is either one sentence or a short sequence of
 * paragraphs and bullet groups, spaced by one rhythm.
 */
function LeadContent({ blocks }: { readonly blocks: Lead }) {
	if (!Array.isArray(blocks)) {
		return <p className={styles.section__lead}>{blocks}</p>;
	}

	return (
		<div className={styles.section__prose}>
			{blocks.map((block) =>
				Array.isArray(block) ? (
					<Points key={block[0]} items={block} />
				) : (
					<p key={block} className={styles.section__lead}>
						{block}
					</p>
				),
			)}
		</div>
	);
}

export type SectionProps = {
	readonly muted?: boolean;
	readonly divided?: boolean;
	readonly title?: string;
	readonly lead?: Lead;
	readonly children?: ReactNode;
};

/**
 * The page rhythm block: every section of the landing goes through it, so
 * padding, container width, backgrounds and headers are defined once.
 * `muted` is the single tinted band; `divided` closes the header with a
 * hairline rule where the content below needs the separation. `lead` takes a
 * sentence or a block sequence (strings and bullet arrays). Everything is
 * left-aligned, fluid and static — the landing moves nothing, ever.
 */
export default function Section({
	muted = false,
	divided = false,
	title,
	lead,
	children,
}: SectionProps) {
	const hasHeader = Boolean(title || lead);

	return (
		<section className={cx(styles.section, muted && styles['section--muted'])}>
			<div className={styles.section__inner}>
				{hasHeader && (
					<header
						className={cx(
							styles.section__header,
							divided && styles['section__header--divided'],
						)}
					>
						{title && <h2 className={styles.section__title}>{title}</h2>}
						{lead && <LeadContent blocks={lead} />}
					</header>
				)}
				{children}
			</div>
		</section>
	);
}

export type SectionRowProps = {
	readonly trailing?: boolean;
	readonly children: ReactNode;
};

/** Flex row for actions and trailing links inside a section. */
export function SectionRow({ trailing = false, children }: SectionRowProps) {
	return (
		<div className={cx(styles.section__row, trailing && styles['section__row--trailing'])}>
			{children}
		</div>
	);
}

export type SectionAccentProps = {
	readonly children: ReactNode;
};

/** Underlined word inside a section title. */
export function SectionAccent({ children }: SectionAccentProps) {
	return <span className={styles.section__accent}>{children}</span>;
}

export type SectionTitleProps = {
	readonly as?: 'h1' | 'h2' | 'h3';
	readonly hero?: boolean;
	readonly children: ReactNode;
};

/** Standalone title, for splits where the header block is not used. */
export function SectionTitle({ as: Title = 'h2', hero = false, children }: SectionTitleProps) {
	return (
		<Title className={cx(styles.section__title, hero && styles['section__title--hero'])}>
			{children}
		</Title>
	);
}

export type SectionLeadProps = {
	readonly children: ReactNode;
};

/** Standalone lead paragraph, for splits where the header block is not used. */
export function SectionLead({ children }: SectionLeadProps) {
	return <p className={styles.section__lead}>{children}</p>;
}
