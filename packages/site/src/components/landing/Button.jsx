import Link from '@docusaurus/Link';
import { cx } from './utils';
import styles from './button.module.css';

/**
 * The only CTA control. One look variant — `primary` (clay fill) — because a
 * calm page needs exactly one loud action; without it the button is a quiet
 * underlined text link. `to` targets Docusaurus routes, `href` external URLs.
 */
export default function Button({ primary = false, to, href, children }) {
	return (
		<Link
			to={to}
			href={href}
			className={cx(styles.button, primary && styles['button--primary'])}
		>
			{children}
		</Link>
	);
}
