export type PageRequest = {
	url: string;
	timeoutMs: number;
	screenshotPath: string;
	onLog: (line: string) => void;
};

export type PageResult =
	| { ok: true }
	| { ok: false; message: string };

export interface PageDriver {
	openPage(request: PageRequest): Promise<PageResult>;
}

export class PlaywrightPageDriver implements PageDriver {
	public async openPage(request: PageRequest): Promise<PageResult> {
		const { chromium } = await import('playwright');
		const browser = await chromium.launch({ headless: true });
		try {
			const page = await browser.newPage();

			let settle: (result: PageResult) => void = () => undefined;
			const outcome = new Promise<PageResult>((resolve) => {
				settle = resolve;
			});

			await page.exposeFunction(
				'__smokeReport',
				(ok: boolean, message?: string) => {
					settle(
						ok
							? { ok: true }
							: {
									ok: false,
									message:
										message && message.length > 0
											? message
											: 'smoke.fail() was called',
								},
					);
				},
			);

			await page.addInitScript(() => {
				const globals = globalThis as unknown as {
					__smokeReport?: (ok: boolean, message?: string) => void;
					smoke?: { done: () => void; fail: (message?: string) => void };
				};
				globals.smoke = {
					done: () => globals.__smokeReport?.(true),
					fail: (message?: string) => globals.__smokeReport?.(false, message),
				};
			});

			page.on('pageerror', (error) => {
				const message = error instanceof Error ? error.message : String(error);
				settle({ ok: false, message: `pageerror: ${message}` });
			});

			page.on('console', (message) => {
				const text = message.text();
				request.onLog(`console.${message.type()}: ${text}`);
				if (message.type() === 'error') {
					settle({ ok: false, message: `console.error: ${text}` });
				}
			});

			page.on('requestfailed', (failedRequest) => {
				const failure = failedRequest.failure();
				const message = `${failedRequest.url()} (${failure?.errorText ?? 'request failed'})`;
				request.onLog(`requestfailed: ${message}`);
				if (!failedRequest.url().endsWith('/favicon.ico')) {
					settle({ ok: false, message: `requestfailed: ${message}` });
				}
			});

			await page.goto(request.url, { waitUntil: 'load' });

			let timer: NodeJS.Timeout | undefined;
			const timeout = new Promise<PageResult>((resolve) => {
				timer = setTimeout(
					() =>
						resolve({
							ok: false,
							message: `Timed out after ${request.timeoutMs}ms waiting for smoke.done()`,
						}),
					request.timeoutMs,
				);
			});

			try {
				const result = await Promise.race([outcome, timeout]);
				if (!result.ok) {
					await page
						.screenshot({ path: request.screenshotPath, fullPage: true })
						.catch(() => undefined);
					request.onLog(`Screenshot saved to ${request.screenshotPath}`);
				}
				return result;
			} finally {
				if (timer !== undefined) {
					clearTimeout(timer);
				}
			}
		} finally {
			await browser.close();
		}
	}
}
