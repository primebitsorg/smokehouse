import Link from '@docusaurus/Link';
import { cx } from './utils';
import styles from './section.module.css';

/**
 * The page rhythm block: every section of the landing goes through it, so
 * padding, container width, backgrounds and headers are defined once.
 * `muted` is the single tinted band; `divided` closes the header with a
 * hairline rule where the content below needs the separation. Everything is
 * left-aligned, fluid and static — the landing moves nothing, ever.
 */
export default function Section({
	muted = false,
	divided = false,
	titleAs = 'h2',
	title,
	lead,
	children,
}) {
	const Title = titleAs;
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
						{title && (
							<Title className={styles.section__title}>{title}</Title>
						)}
						{lead && <p className={styles.section__lead}>{lead}</p>}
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

/** Inline text link: ink text with a clay underline. */
export function SectionLink({ to, href, children }) {
	return (
		<Link className={styles.section__link} to={to} href={href}>
			{children}
		</Link>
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
