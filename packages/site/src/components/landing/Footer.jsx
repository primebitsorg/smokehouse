import TextLink from './TextLink';
import styles from './footer.module.css';

/** Slim sign-off strip; `link` is optional (`{ href, label }`). */
export default function Footer({ note, link }) {
	return (
		<footer className={styles.footer}>
			<p className={styles.footer__text}>
				{note}
				{link && (
					<>
						{' · '}
						<TextLink href={link.href}>{link.label}</TextLink>
					</>
				)}
			</p>
		</footer>
	);
}
