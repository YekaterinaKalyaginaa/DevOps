import { launch, limits } from '@cloudflare/playwright';
import { collectQuotes } from './collect-quotes.js';

// Local diagnostic only. The public jobs API will never launch a browser.
export default {
    async fetch(request, env, ctx) {
        if (request.method === 'GET' && new URL(request.url).pathname === '/limits') {
            try {
                return Response.json(await limits(env.BROWSER));
            } catch (error) {
                return Response.json({ error: error.name, status: error.status }, { status: 502 });
            }
        }
        if (request.method !== 'POST' || new URL(request.url).pathname !== '/probe') {
            return new Response('Not found', { status: 404 });
        }

        let stage = 'launch';
        let expired = false;
        let timer;
        const trace = step => {
            stage = step;
            console.log('[probe]', step);
        };
        trace(stage);
        const timeout = new Promise((_, reject) => {
            timer = setTimeout(() => {
                expired = true;
                reject(new Error('timeout'));
            }, 55000);
        });
        let active;
        try {
            const job = collectQuotes('https://quotes.toscrape.com/scroll', async () => {
                const browser = await launch(env.BROWSER);
                if (expired) {
                    await browser.close();
                    throw new Error('late launch');
                }
                active = browser;
                return browser;
            }, trace);
            const quotes = await Promise.race([job, timeout]);
            return Response.json({ count: quotes.length, first: quotes[0] });
        } catch (error) {
            const failedAt = stage;
            if (expired && active) ctx.waitUntil(active.close().catch(() => {}));
            const reason = expired ? 'timeout' : error.name;
            console.error('[probe]', failedAt, reason);
            return Response.json({ failedAt, reason }, { status: expired ? 504 : 502 });
        } finally {
            clearTimeout(timer);
        }
    }
};
