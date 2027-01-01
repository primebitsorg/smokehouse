import Points from './Points';
import TextLink from './TextLink';
import styles from './entry.module.css';

export type Cite = {
	readonly to?: string;
	readonly href?: string;
	readonly label: string;
};

export type EntryProps = {
	readonly index?: number;
	readonly title: string;
	readonly note?: string;
	readonly points?: readonly string[];
	readonly cite?: Cite;
};

/**
 * One tile of a list: a serif header, the sentence under it, the short lines
 * that carry the detail and an optional link (`{ to | href, label }`).
 * `index` adds the small numeral a catalogue of items is read by.
 */
export default function Entry({ index, title, note, points = [], cite }: EntryProps) {
	return (
		<article className={styles.entry}>
			{index !== undefined && (
				<span className={styles.entry__index}>{String(index).padStart(2, '0')}</span>
			)}
			<h3 className={styles.entry__title}>{title}</h3>
			{note && <p className={styles.entry__note}>{note}</p>}
			{points.length > 0 && <Points items={points} className={styles.entry__points} />}
			{cite && (
				<p className={styles.entry__link}>
					<TextLink to={cite.to} href={cite.href}>
						{cite.label}
					</TextLink>
				</p>
			)}
		</article>
	);
}
