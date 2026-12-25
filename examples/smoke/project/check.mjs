import { Command } from 'commander';
import { GoogleTranslator } from 'anylang/esm/translators/index.js';

const program = new Command();

program
	.name('translate-cli')
	.description('Translate a message with anylang')
	.argument('<text>', 'text to translate')
	.option('-f, --from <lang>', 'source language', 'en')
	.option('-t, --to <lang>', 'target language', 'de')
	.option('--json', 'print the result as JSON')
	.action(async (text, options) => {
		const translator = new GoogleTranslator();
		const translation = await translator.translate(
			text,
			options.from,
			options.to,
		);

		if (typeof translation !== 'string' || translation.trim().length === 0) {
			throw new Error('GoogleTranslator returned an empty translation');
		}

		const result = {
			text,
			from: options.from,
			to: options.to,
			translation,
		};

		console.log(
			options.json
				? JSON.stringify(result)
				: `${result.from} → ${result.to}: "${text}" → "${translation}"`,
		);
	});

await program.parseAsync();
