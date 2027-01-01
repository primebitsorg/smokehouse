import type { ReactNode } from 'react';
import TextLink from './TextLink';
import styles from './footer.module.css';

export type FooterProps = {
	readonly note: ReactNode;
	readonly link?: { readonly href: string; readonly label: ReactNode };
};

/** Slim sign-off strip; `link` is optional (`{ href, label }`). */
export default function Footer({ note, link }: FooterProps) {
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
