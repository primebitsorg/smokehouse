import Link from '@docusaurus/Link';
import type { ReactNode } from 'react';
import { cx } from './utils';
import styles from './textlink.module.css';

export type TextLinkProps = {
	readonly to?: string;
	readonly href?: string;
	readonly className?: string;
	readonly children: ReactNode;
};

/** The quiet link: ink text with a clay underline. `to` routes, `href` leaves. */
export default function TextLink({ to, href, className, children }: TextLinkProps) {
	return (
		<Link to={to} href={href} className={cx(styles.textlink, className)}>
			{children}
		</Link>
	);
}
