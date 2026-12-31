import styles from './grid.module.css';

/**
 * The only column layout: two editorial columns with a wide gutter and no
 * row gap — `Entry` owns its own spacing via hairline rules.
 */
export default function Grid({ children }) {
	return <div className={styles.grid}>{children}</div>;
}
