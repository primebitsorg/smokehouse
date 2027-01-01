import CodeBlock from './CodeBlock';
import styles from './step.module.css';

/**
 * One step of the linear story: a header, the sentence that frames it, the
 * few short points that carry the detail and — where the step has something
 * to show — the sample that belongs to it.
 */
export default function Step({ title, note, points = [], code }) {
	return (
		<div className={styles.step}>
			<h3 className={styles.step__title}>{title}</h3>
			{note && <p className={styles.step__note}>{note}</p>}
			{points.length > 0 && (
				<ul className={styles.step__points}>
					{points.map((point) => (
						<li key={point} className={styles.step__point}>
							{point}
						</li>
					))}
				</ul>
			)}
			{code && (
				<div className={styles.step__sample}>
					<CodeBlock file={code.file} lines={code.lines} />
				</div>
			)}
		</div>
	);
}
