async function collectQuotes(url, launchBrowser, trace = () => {}) {
    const browser = await launchBrowser();

    try {
        trace('newPage');
        const page = await browser.newPage();

        trace('navigation');
        await page.goto(url, {
            waitUntil: 'domcontentloaded',
            timeout: 60000
        });

        trace('collect');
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

        trace('close');
        return quotes;
    } finally {
        await browser.close();
    }
}

module.exports = { collectQuotes };
