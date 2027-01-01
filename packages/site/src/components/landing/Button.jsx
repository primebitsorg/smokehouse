import Link from '@docusaurus/Link';
import TextLink from './TextLink';
import styles from './button.module.css';

/**
 * The only CTA control. `primary` is the one clay-filled action on the page;
 * without it the button is the quiet link. `to` routes, `href` leaves.
 */
export default function Button({ primary = false, to, href, children }) {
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
