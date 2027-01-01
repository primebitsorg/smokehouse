import { cx } from './utils';
import styles from './points.module.css';

export type PointsProps = {
	readonly items: readonly string[];
	readonly className?: string;
};

/** The one bullet list: short dash-marked lines under a brief. */
export default function Points({ items, className }: PointsProps) {
	return (
		<ul className={cx(styles.points, className)}>
			{items.map((item) => (
				<li key={item} className={styles.points__item}>
					{item}
				</li>
			))}
		</ul>
	);
}
