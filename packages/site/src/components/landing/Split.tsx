import type { ReactNode } from 'react';
import styles from './split.module.css';

export type SplitProps = {
	readonly children: ReactNode;
};

/**
 * The one fluid pairing: equal columns that the browser collapses on its
 * own when the viewport is narrow — no fixed tracks, no variants. Children
 * fill the columns in order; plain wrapper elements belong to the caller.
 */
export default function Split({ children }: SplitProps) {
	return <div className={styles.split}>{children}</div>;
}
