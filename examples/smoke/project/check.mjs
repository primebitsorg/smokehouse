import { Command } from 'commander';
import { defineConfig } from 'transly';

const program = new Command();
program.name('smokehouse-project-example');

const config = defineConfig({
	sourceLang: 'en',
	targetLangs: ['de'],
	localesDir: './locales',
});

if (typeof config !== 'object' || config === null) {
	throw new Error('unexpected transly config');
}

console.log(`project ok: ${program.name()} + transly ${typeof defineConfig}`);
