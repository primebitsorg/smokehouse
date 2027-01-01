import Link from '@docusaurus/Link';
import type { ReactNode } from 'react';
import TextLink from './TextLink';
import styles from './button.module.css';

export type ButtonProps = {
	readonly primary?: boolean;
	readonly to?: string;
	readonly href?: string;
	readonly children: ReactNode;
};

/**
 * The only CTA control. `primary` is the one clay-filled action on the page;
 * without it the button is the quiet link. `to` routes, `href` leaves.
 */
export default function Button({ primary = false, to, href, children }: ButtonProps) {
	if (primary) {
		return (
			<Link to={to} href={href} className={styles.button}>
				{children}
			</Link>
		);
	}

	return (
		<TextLink to={to} href={href}>
			{children}
		</TextLink>
	);
}
