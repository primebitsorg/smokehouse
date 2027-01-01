import Points from './Points';
import { cx } from './utils';
import styles from './section.module.css';

/**
 * Section prose: a lead is either one sentence or a short sequence of
 * paragraphs and bullet groups, spaced by one rhythm.
 */
function Lead({ blocks }) {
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
}) {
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
						{lead && <Lead blocks={lead} />}
					</header>
				)}
				{children}
			</div>
		</section>
	);
}

/** Flex row for actions and trailing links inside a section. */
export function SectionRow({ trailing = false, children }) {
	return (
		<div className={cx(styles.section__row, trailing && styles['section__row--trailing'])}>
			{children}
		</div>
	);
}

/** Underlined word inside a section title. */
export function SectionAccent({ children }) {
	return <span className={styles.section__accent}>{children}</span>;
}

/** Standalone title, for splits where the header block is not used. */
export function SectionTitle({ as: Title = 'h2', hero = false, children }) {
	return (
		<Title className={cx(styles.section__title, hero && styles['section__title--hero'])}>
			{children}
		</Title>
	);
}

/** Standalone lead paragraph, for splits where the header block is not used. */
export function SectionLead({ children }) {
	return <p className={styles.section__lead}>{children}</p>;
}
