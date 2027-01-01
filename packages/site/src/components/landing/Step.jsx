import CodeBlock from './CodeBlock';
import Points from './Points';
import styles from './step.module.css';

/**
 * One step of the linear story: a header, the sentence that frames it, the
 * short points that carry the detail and — where the step has something to
 * show — the sample that belongs to it.
 */
export default function Step({ title, note, points = [], code }) {
	return (
		<div className={styles.step}>
			<h3 className={styles.step__title}>{title}</h3>
			{note && <p className={styles.step__note}>{note}</p>}
			{points.length > 0 && <Points items={points} />}
			{code && (
				<div className={styles.step__sample}>
					<CodeBlock file={code.file} lines={code.lines} />
				</div>
			)}
		</div>
	);
}
