import Link from '@docusaurus/Link';
import { cx } from './utils';
import styles from './textlink.module.css';

/** The quiet link: ink text with a clay underline. `to` routes, `href` leaves. */
export default function TextLink({ to, href, className, children }) {
	return (
		<Link to={to} href={href} className={cx(styles.textlink, className)}>
			{children}
		</Link>
	);
}
