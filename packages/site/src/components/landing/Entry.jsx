import Link from '@docusaurus/Link';
import styles from './entry.module.css';

/**
 * One point of a list: a serif header, the sentence under it, the few short
 * lines that carry the detail and an optional link (`{ to | href, label }`).
 * `index` adds the small numeral a catalogue of items is read by.
 */
export default function Entry({ index, title, note, points = [], cite }) {
	return (
		<article className={styles.entry}>
			{index !== undefined && (
				<span className={styles.entry__index}>{String(index).padStart(2, '0')}</span>
			)}
			<h3 className={styles.entry__title}>{title}</h3>
			{note && <p className={styles.entry__note}>{note}</p>}
			{points.length > 0 && (
				<ul className={styles.entry__points}>
					{points.map((point) => (
						<li key={point} className={styles.entry__point}>
							{point}
						</li>
					))}
				</ul>
			)}
			{cite && (
				<p className={styles.entry__link}>
					<Link className={styles.entry__cite} to={cite.to} href={cite.href}>
						{cite.label}
					</Link>
				</p>
			)}
		</article>
	);
}
