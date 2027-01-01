import Head from '@docusaurus/Head';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import Layout from '@theme/Layout';

import Button from '../components/landing/Button';
import CodeBlock, { type Line, type Token } from '../components/landing/CodeBlock';
import Entry, { type Cite } from '../components/landing/Entry';
import Footer from '../components/landing/Footer';
import Section, {
	SectionAccent,
	SectionLead,
	SectionRow,
	SectionTitle,
} from '../components/landing/Section';
import Split from '../components/landing/Split';
import Step from '../components/landing/Step';
import TextLink from '../components/landing/TextLink';
import Tiles from '../components/landing/Tiles';
import '../components/landing/landing.css';

const REPO = 'https://github.com/primebitsorg/smokehouse';

// The page's own metadata. Docusaurus appends the site title to the title
// ("… | smokehouse") and writes both to <title> and og:title/<meta
// name="description">/og:description through Layout -> PageMetadata.
const PAGE_TITLE = 'Smoke tests for npm packages before publish';
const PAGE_DESCRIPTION =
	'smokehouse installs the package you are about to publish into a clean example project and runs real scenarios across Node.js versions and package managers.';

// Token helpers keep the code samples readable at a glance.
const com = (t: string): Token => ({ t, k: 'comment' });
const key = (t: string): Token => ({ t, k: 'key' });
const val = (t: string): Token => ({ t, k: 'str' });
const txt = (t: string): Token => ({ t });

// A small example run, printed as-is: the backend is picked, the matrix
// expands, runs interleave, one PASS per combination, then the summary.
const exampleRun: Line[] = [
	'backend: host (auto-selected)',
	'',
	'==> modules @ node v26.15.1 (Lithium) · npm@11.21.3',
	'==> modules @ node v24.24.0 (Krypton) · npm@11.21.3',
	'==> cli @ node v22.24.0 (Jod) · npm@10.9.9',
	'',
	'[modules@node22.24.0] $ npm install',
	'[cli@node22.24.0]    $ npm run smoke',
	'[modules@node24.24.0] │ added 17 packages in 2s (+5 lines)',
	'[cli@node22.24.0]    │ anylang works (+2 lines)',
	'PASS cli @ node v22.24.0 (Jod) · npm@10.9.9 (3.2s)',
	'PASS modules @ node v24.24.0 (Krypton) · npm@11.21.3 (5.4s)',
	'PASS modules @ node v26.15.1 (Lithium) · npm@11.21.3 (6.1s)',
	'',
	'Summary: 3 passed, 0 failed (of 3) in 12.3s',
].map((line) => [txt(line)]);

const exampleTree: Line[] = [
	[txt('.')],
	[txt('├── smoke.config.yml')],
	[txt('└── smoke/')],
	[txt('    ├── artifacts/my-lib-1.2.3.tgz'.padEnd(36)), com('# what npm pack produced')],
	[txt('    └── project/'.padEnd(36)), com('# an ordinary npm project')],
	[txt('        ├── package.json')],
	[txt('        └── tests/')],
	[txt('            ├── esm.mjs'.padEnd(36)), com('# imports the installed package')],
	[txt('            └── legacy.cjs'.padEnd(36)), com('# require()s it')],
];

// The same checklist in two environments: your CI, against your checkout, and
// a user, against the package you published. Same rows, different answers —
// every line is a way the gap shows up.
const ourEnv: Line[] = [
	[txt('npm ci && npm test')],
	[txt('✓  '), val('deps     '), com('everything installed')],
	[txt('✓  '), val('runtime  '), com('the version you pinned')],
	[txt('✓  '), val('pm       '), com('npm — flat node_modules')],
	[txt('✓  '), val('peer     '), com('the range you tested')],
	[txt('✓  '), val('config   '), com('.env on your disk')],
	[txt('✓  '), val('scripts  '), com('postinstall ran')],
	[txt('✓  '), val('lockfile '), com('every version pinned')],
];

const theirEnv: Line[] = [
	[txt('npm install my-lib')],
	[key('✗  '), val('deps     '), com('cannot find module \'chalk\'')],
	[key('✗  '), val('runtime  '), com('withResolvers is not a function')],
	[key('✗  '), val('pm       '), com('strict layout — the import fails')],
	[key('✗  '), val('peer     '), com('a new major changed the API')],
	[key('✗  '), val('config   '), com('API_URL is not set')],
	[key('✗  '), val('scripts  '), com('--ignore-scripts skipped it')],
	[key('✗  '), val('lockfile '), com('today’s versions, resolved fresh')],
];

const manifest: Line[] = [
	[key('node:'.padEnd(26)), com('# numeric, "lts" (every active LTS line) or "latest"')],
	[val('  - lts')],
	[val('  - 22')],
	[],
	[key('packages:'.padEnd(26)), com('# installed into every run')],
	[val('  - smoke/artifacts/my-lib-1.2.3.tgz')],
	[],
	[key('tasks:')],
	[key('  - name: '), val('modules')],
	[key('    dir: '), val('smoke/project'.padEnd(17)), com('# copied into a fresh workspace for every run')],
	[key('    scripts:'.padEnd(26)), com('# npm run <name> steps, in order')],
	[val('      - esm')],
	[val('      - cjs')],
	[key('    run:')],
	[key('      - command: '), val('node tests/esm.mjs')],
	[key('        expect:')],
	[key('          contains: '), val('"ok"')],
];

type CatchData = { title: string; note: string; points: string[] };

const catches: CatchData[] = [
	{
		title: 'A file missing from the package',
		note: 'A template, locale file or WASM binary loaded at runtime works from your repo but breaks in a clean install.',
		points: ['The example exercises it against the packed archive.'],
	},
	{
		title: 'An exports condition only bundlers forgive',
		note: 'Test runners resolve directories and extensionless imports more permissively than Node.',
		points: ['The example runs under the real Node binary.'],
	},
	{
		title: 'An undeclared dependency hidden by hoisting',
		note: 'Your repo’s flat node_modules supplies it silently.',
		points: ['The fresh workspace installs only what the example declares plus your package.'],
	},
	{
		title: 'An API newer than your engines claim',
		note: 'node: lts runs the scenario under every active LTS line.',
		points: ['A newer runtime API fails on the versions you claim to support.'],
	},
	{
		title: 'A bin that works only from the repo',
		note: 'The example installs your package and invokes the command the way a user does.',
		points: ['From a fresh workspace, not from your checkout.'],
	},
	{
		title: 'Hoisting pnpm and Yarn will not replicate',
		note: 'pm: [npm, pnpm] re-runs the same scenario under strict node_modules layouts.',
		points: ['The undeclared import fails.'],
	},
];

type ReadNextData = { title: string; note: string; cite: Cite };

const readNext: ReadNextData[] = [
	{
		title: 'Getting started',
		note: 'Install, first manifest, first example, first run.',
		cite: { to: '/docs/getting-started', label: 'open →' },
	},
	{
		title: 'Concepts',
		note: 'Stubs, runs, the matrix, backends and isolation.',
		cite: { to: '/docs/concepts', label: 'open →' },
	},
	{
		title: 'Manifest reference',
		note: 'Every field and its default.',
		cite: { to: '/docs/reference/manifest', label: 'open →' },
	},
	{
		title: 'Examples',
		note: 'Runnable scenarios in the repository.',
		cite: { href: `${REPO}/tree/main/examples`, label: 'open →' },
	},
];

type StepData = {
	title: string;
	note: string;
	points: string[];
	code?: { file: string; lines: Line[] };
};

// The story of one loop, in the order a user meets it: the package, the
// example that consumes it, the manifest that names both, then the run.
// Two steps carry the sample that belongs to them.
const steps: StepData[] = [
	{
		title: 'Build the package',
		note: 'npm pack builds the package users will install — the exact bytes npm publish will upload.',
		points: [
			'A run installs it into a copy of your example — your source tree is only read.',
			'The example resolves your package from that install, never from your checkout.',
		],
	},
	{
		title: 'Write an example',
		note: 'An example is an ordinary npm project that consumes your package the way a user would.',
		points: [
			'npm install && npm test works there without smokehouse — no task API, nothing injected.',
			'The same files are an end-to-end test and a usage showcase.',
		],
		code: { file: 'example project', lines: exampleTree },
	},
	{
		title: 'Declare it in the manifest',
		note: 'smoke.config.yml says where the example is, which packages to patch in, what to run and what to assert.',
		points: [
			'node: expands into a matrix of Node versions; tasks: lists example projects and their commands.',
			'How to build, test or serve stays in the example — the manifest only points at it.',
		],
		code: { file: 'smoke.config.yml', lines: manifest },
	},
	{
		title: 'Run it in a fresh workspace',
		note: 'One run is one combination of task, Node version, package manager and peer range.',
		points: [
			'Copy the example, patch its dependencies with your packages, install, run its commands, collect artifacts, clean up.',
			'Nothing leaks between runs or Node versions.',
		],
	},
];

type CaseData = {
	title: string;
	note: string;
	points: string[];
	cite?: Cite;
};

const exampleCases: CaseData[] = [
	{
		title: 'Libraries — ESM & CJS',
		note: 'Two scripts import and require the installed package under real Node resolution.',
		points: ['Users see the correct import for both module worlds.'],
		cite: { href: `${REPO}/tree/main/examples/smoke/modules`, label: 'modules example →' },
	},
	{
		title: 'CLIs and dev tools',
		note: 'The package installs globally and the bin runs from PATH, with expectations asserting its output and exit codes.',
		points: ['Users see the exact install-and-run recipe.'],
		cite: { href: `${REPO}/tree/main/examples/smoke/cli`, label: 'cli example →' },
	},
	{
		title: 'Build and lint plugins',
		note: 'The example integrates the plugin into a real build or lint run and asserts the emitted output.',
		points: ['Users see a known-good configuration.'],
	},
	{
		title: 'TypeScript packages',
		note: 'A consumer project runs tsc --noEmit against the installed package, then exercises the runtime with tsx.',
		points: ['Users see a setup that works under a realistic tsconfig.'],
		cite: { href: `${REPO}/tree/main/examples/smoke/typescript`, label: 'typescript example →' },
	},
	{
		title: 'Servers and API clients',
		note: 'A server boots from the installed package; a second step probes it with fetch.',
		points: ['Users see a minimal integration that starts and answers.'],
		cite: { href: `${REPO}/tree/main/examples/smoke/express`, label: 'express example →' },
	},
	{
		title: 'UI libraries and design systems',
		note: 'A page built with the package opens in Chromium; Playwright asserts the rendered DOM.',
		points: ['Users see a demo that really builds and renders.'],
		cite: { href: `${REPO}/tree/main/examples/smoke/react`, label: 'react example →' },
	},
	{
		title: 'WASM modules',
		note: 'Image codecs, SVG renderers and crypto primitives compiled to WebAssembly.',
		points: [
			'The example instantiates the module on fixture input and asserts the result.',
			'Runs across the Node matrix, and in Chromium for the browser path.',
		],
	},
	{
		title: 'Compiler binaries and native addons',
		note: 'Packages whose product is an executable.',
		points: [
			'The example runs the installed bin against a fixture and asserts the output.',
			'Native addons are exercised on every Node version in the matrix.',
		],
	},
	{
		title: 'AI runtimes and tokenizers',
		note: 'The example loads a fixture model, runs one inference and asserts the output.',
		points: [
			'Env templates supply keys for API-backed SDKs.',
			'Missing model assets fail in the clean install, not in the wild.',
		],
	},
	{
		title: 'Browser extensions',
		note: 'The example builds the extension from the installed package and loads it into a real Chromium.',
		points: [
			'Its own Playwright config drives it on a fixture page.',
			'Asserts the content script and the background worker.',
		],
	},
];

type AlternativeData = { title: string; note: string; points?: string[] };

const alternatives: AlternativeData[] = [
	{
		title: 'Your CI suite',
		note: 'Tests the source tree with devDependencies and a permissive test-runner resolver.',
		points: ['The packed artifact is never installed or executed.'],
	},
	{
		title: 'npm link, workspaces, file: dependencies',
		note: 'Point at the source directory, not the published package.',
		points: ['Files filtering and package layout are never applied.'],
	},
	{
		title: 'Publishing a prerelease',
		note: 'Tests the real thing — after it is already in the registry.',
		points: ['Needs auth, a slow round-trip, an unpublish.'],
	},
	{
		title: 'publint, arethetypeswrong',
		note: 'Check static metadata; nothing is installed, imported or run.',
		points: ['Keep them — run them as a run: step.'],
	},
	{
		title: 'A local registry',
		note: 'The real package, plus a daemon and configuration you now own.',
	},
	{
		title: 'A hand-rolled Makefile',
		note: 'Nothing here is impossible by hand.',
		points: [
			'The difference is where in the pipeline it runs and what it can see — and that you keep a harness instead of maintaining one.',
		],
	},
];

function Hero() {
	return (
		<Section>
			<Split>
				<div>
					<SectionTitle as="h1" hero>
						Test what you <SectionAccent>publish</SectionAccent>, before your users do.
					</SectionTitle>
					<SectionLead>
						smokehouse installs the package npm pack produces into a clean example project,
						the way a user would, then runs real install, import and CLI scenarios on every
						Node.js version and package manager you claim to support.
					</SectionLead>
					<SectionRow>
						<Button primary to="/docs/getting-started">
							Get started
						</Button>
						<Button to="/docs/">Read the docs</Button>
						<Button href={REPO}>GitHub</Button>
					</SectionRow>
				</div>
				<CodeBlock file="npx smokehouse" lines={exampleRun} />
			</Split>
		</Section>
	);
}

function TheGap() {
	return (
		<Section
			muted
			title="The gap"
			lead={[
				'It works on your machine. It works on your CI. It ships — and breaks on someone else’s machine.',
				'CI is still your environment: your checkout, your dependencies, the versions you pinned. A user gets none of it.',
				'You tested your environment. They run theirs — the same checklist, both sides:',
			]}
		>
			<Split>
				<CodeBlock file="your CI" lines={ourEnv} />
				<CodeBlock file="a user’s machine" lines={theirEnv} />
			</Split>
			<SectionRow trailing>
				<TextLink to="/docs/philosophy">Why smokehouse exists →</TextLink>
			</SectionRow>
		</Section>
	);
}

function HowItWorks() {
	return (
		<Section
			divided
			title="How it works"
			lead="Four steps, no task API: the package you are about to publish, an example that consumes it, a manifest that points at both, and a fresh workspace for every combination."
		>
			{steps.map((step) => (
				<Step
					key={step.title}
					title={step.title}
					note={step.note}
					points={step.points}
					code={step.code}
				/>
			))}
		</Section>
	);
}

function WhatAnExampleCanBe() {
	return (
		<Section
			title="What an example can be"
			lead="An example is an ordinary project that consumes your package the way a user would. The same files do three jobs at once: an end-to-end test of the published package, a usage scenario others can copy, and documentation that stays current because it runs before every release."
		>
			<Tiles>
				{exampleCases.map((example) => (
					<Entry
						key={example.title}
						title={example.title}
						note={example.note}
						points={example.points}
						cite={example.cite}
					/>
				))}
			</Tiles>
		</Section>
	);
}

function WhatItCatches() {
	return (
		<Section title="What it catches">
			<Tiles>
				{catches.map((item, index) => (
					<Entry
						key={item.title}
						index={index + 1}
						title={item.title}
						note={item.note}
						points={item.points}
					/>
				))}
			</Tiles>
		</Section>
	);
}

function WhyNotJust() {
	return (
		<Section
			divided
			title="Why not just…"
			lead="Every alternative below is worth running — and each has a structural blind spot."
		>
			{alternatives.map((item) => (
				<Step key={item.title} title={item.title} note={item.note} points={item.points} />
			))}
		</Section>
	);
}

function ReadNext() {
	return (
		<Section title="Read next">
			<Tiles>
				{readNext.map((page) => (
					<Entry key={page.title} title={page.title} note={page.note} cite={page.cite} />
				))}
			</Tiles>
		</Section>
	);
}

export default function Home() {
	const { siteConfig } = useDocusaurusContext();
	const pageUrl = `${siteConfig.url}${siteConfig.baseUrl}`;

	return (
		<Layout noNavbar title={PAGE_TITLE} description={PAGE_DESCRIPTION}>
			<Head>
				<meta property="og:url" content={pageUrl} />
			</Head>
			<div className="landing">
				<main>
					<Hero />
					<TheGap />
					<HowItWorks />
					<WhatAnExampleCanBe />
					<WhatItCatches />
					<WhyNotJust />
					<ReadNext />
				</main>
				<Footer
					note="smokehouse · Apache-2.0"
					link={{ href: REPO, label: 'github.com/primebitsorg/smokehouse' }}
				/>
			</div>
		</Layout>
	);
}



