import type { ReactNode } from 'react';
import styles from './tiles.module.css';

export type TilesProps = {
	readonly children: ReactNode;
};

/**
 * A hairline lattice of tiles: children flow into as many columns as fit and
 * share one continuous rule, so a list reads as a matrix instead of a column.
 */
export default function Tiles({ children }: TilesProps) {
	return <div className={styles.tiles}>{children}</div>;
}
