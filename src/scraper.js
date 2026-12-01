
const { chromium } = require('playwright');
const Redis = require('ioredis');
const fs = require('fs');
const path = require('path');
const os = require('os');

const redis = new Redis(process.env.REDIS_URL || 'redis://redis:6379');

const STREAM = 'jobs';
const GROUP = 'scrapers';
const CONSUMER = `${os.hostname()}-${process.pid}`;
const RESULTS_DIR = process.env.RESULTS_DIR || '/app/results';
const PENDING_IDLE_MS = Number(process.env.PENDING_IDLE_MS || 5000);

async function collectQuotes(url) {
    const browser = await chromium.launch({ headless: true });

    try {
        const page = await browser.newPage();

        await page.goto(url, {
            waitUntil: 'domcontentloaded',
            timeout: 60000
        });

        const allQuotes = new Map();
        let previousCount = 0;
        let stableRounds = 0;

        while (stableRounds < 3) {
            const currentQuotes = await page.locator('.quote').evaluateAll(elements =>
                elements.map(element => ({
                    text: element.querySelector('.text')?.innerText.trim() ?? '',
                    author: element.querySelector('.author')?.innerText.trim() ?? '',
                    tags: Array.from(element.querySelectorAll('.tags .tag'))
                        .map(tag => tag.innerText.trim())
                }))
            );

            for (const quote of currentQuotes) {
                if (quote.text) {
                    allQuotes.set(quote.text, quote);
                }
            }

            if (allQuotes.size === previousCount) {
                stableRounds++;
            } else {
                stableRounds = 0;
            }

            previousCount = allQuotes.size;

            await page.evaluate(() => {
                window.scrollTo(0, document.body.scrollHeight);
            });

            await page.waitForTimeout(1200);
        }

        const quotes = Array.from(allQuotes.values());

        if (quotes.length === 0) {
            throw new Error('No quotes collected');
        }

        return quotes;
    } finally {
        await browser.close();
    }
}

function validateResult(filePath) {
    const content = fs.readFileSync(filePath, 'utf8');
    const result = JSON.parse(content);

    if (!Array.isArray(result) || result.length === 0) {
        throw new Error('Result must be a non-empty JSON array');
    }

    return result;
}

async function saveResult(jobId, quotes) {
    if (!/^[a-zA-Z0-9_-]+$/.test(jobId)) {
        throw new Error('Invalid job_id');
    }

    fs.mkdirSync(RESULTS_DIR, { recursive: true });

    const finalPath = path.join(RESULTS_DIR, `${jobId}.json`);
    const tempPath = path.join(
        RESULTS_DIR,
        `.${jobId}.${process.pid}.tmp`
    );

    if (fs.existsSync(finalPath)) {
        validateResult(finalPath);
        console.log(`Valid result already exists for ${jobId}`);
        return;
    }

    try {
        fs.writeFileSync(tempPath, JSON.stringify(quotes, null, 2), 'utf8');
        validateResult(tempPath);
        fs.renameSync(tempPath, finalPath);
    } finally {
        if (fs.existsSync(tempPath)) {
            fs.unlinkSync(tempPath);
        }
    }

    validateResult(finalPath);
}

async function processJob(messageId, fields) {
    const data = {};

    for (let i = 0; i < fields.length; i += 2) {
        data[fields[i]] = fields[i + 1];
    }

    const { job_id: jobId, url } = data;

    if (!jobId || !url) {
        throw new Error('Job must contain job_id and url');
    }

    if (!/^[a-zA-Z0-9_-]+$/.test(jobId)) {
        throw new Error('Invalid job_id');
    }

    console.log(`Processing job ${jobId}: ${url}`);

    const finalPath = path.join(RESULTS_DIR, `${jobId}.json`);

    if (fs.existsSync(finalPath)) {
        validateResult(finalPath);
        console.log(`Using existing valid result for ${jobId}`);
    } else {
        const quotes = await collectQuotes(url);
        await saveResult(jobId, quotes);
    }

    if (process.env.CRASH_BEFORE_ACK === '1') {
        console.error('Simulated crash before XACK');
        process.exit(1);
    }

    await redis.xack(STREAM, GROUP, messageId);

    console.log(`Job ${jobId} completed and acknowledged`);
}

async function main() {
    fs.mkdirSync(RESULTS_DIR, { recursive: true });

    try {
        await redis.xgroup('CREATE', STREAM, GROUP, '0', 'MKSTREAM');
        console.log('Consumer group created');
    } catch (error) {
        if (!error.message.includes('BUSYGROUP')) {
            throw error;
        }
    }

    console.log(`Scraper started: ${CONSUMER}`);

    while (true) {
        try {
            const pending = await redis.xautoclaim(
                STREAM,
                GROUP,
                CONSUMER,
                PENDING_IDLE_MS,
                '0-0',
                'COUNT',
                1
            );

            const recovered = pending[1] || [];

            if (recovered.length > 0) {
                const [messageId, fields] = recovered[0];

                try {
                    await processJob(messageId, fields);
                } catch (error) {
                    console.error('Recovered job failed:', error.message);
                    await new Promise(resolve => setTimeout(resolve, 3000));
                }

                continue;
            }

            const response = await redis.xreadgroup(
                'GROUP', GROUP, CONSUMER,
                'COUNT', 1,
                'BLOCK', 5000,
                'STREAMS', STREAM, '>'
            );

            if (!response) {
                continue;
            }

            for (const [, messages] of response) {
                for (const [messageId, fields] of messages) {
                    try {
                        await processJob(messageId, fields);
                    } catch (error) {
                        console.error('Job failed:', error.message);
                        await new Promise(resolve => setTimeout(resolve, 3000));
                    }
                }
            }
        } catch (error) {
            console.error('Redis error:', error.message);
            await new Promise(resolve => setTimeout(resolve, 3000));
        }
    }
}

main().catch(error => {
    console.error(error);
    process.exit(1);
});

process.on('SIGTERM', async () => {
    await redis.quit();
    process.exit(0);
});
