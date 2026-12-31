import { cx } from './utils';
import styles from './codeblock.module.css';

/**
 * The only code surface: a hairline-bordered, light, quiet window.
 * `file` names it in the title bar; each line is an array of `{ t, k }`
 * tokens where `k` is 'key' | 'str' | 'comment' | 'prompt' (optional).
 */
export default function CodeBlock({ file, lines = [] }) {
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
