import { cx } from './utils';
import styles from './codeblock.module.css';

export type Token = { readonly t: string; readonly k?: 'key' | 'str' | 'comment' };
export type Line = readonly Token[];

export type CodeBlockProps = {
	readonly file: string;
	readonly lines?: readonly Line[];
};

/**
 * The only code surface: a hairline-bordered, light, quiet window.
 * `file` names it in the title bar; each line is an array of `{ t, k }`
 * tokens where `k` is 'key' | 'str' | 'comment' (optional).
 */
export default function CodeBlock({ file, lines = [] }: CodeBlockProps) {
	return (
		<div className={styles.codeblock}>
			<div className={styles.codeblock__bar}>{file}</div>
			<div className={styles.codeblock__body}>
				{lines.map((line, lineIndex) => (
					<div key={lineIndex} className={styles.codeblock__line}>
						{line.map((token, tokenIndex) => (
							<span
								key={tokenIndex}
								className={cx(
									styles.codeblock__token,
									token.k && styles[`codeblock__token--${token.k}`],
								)}
							>
								{token.t}
							</span>
						))}
					</div>
				))}
			</div>
		</div>
	);
}
