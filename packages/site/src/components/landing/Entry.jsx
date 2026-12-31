import Link from '@docusaurus/Link';
import { cx } from './utils';
import styles from './entry.module.css';

/**
 * One story item: a hairline top rule, a serif title, one sentence of text.
 * `link` makes the entry a Docusaurus Link (`to` for routes, `href` for
 * external URLs).
 */
export default function Entry({ link = false, title, note, to, href }) {
	const content = (
		<>
			<h3 className={styles.entry__title}>
				{title}
				{link && (
					<span aria-hidden="true" className={styles.entry__arrow}>
						{' →'}
					</span>
				)}
			</h3>
			{note && <p className={styles.entry__text}>{note}</p>}
		</>
	);

	const className = cx(styles.entry, link && styles['entry--link']);

	if (link) {
		return (
			<Link to={to} href={href} className={className}>
				{content}
			</Link>
		);
	}

	return <article className={className}>{content}</article>;
}
