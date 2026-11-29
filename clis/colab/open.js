import { cli, Strategy } from '@jackwener/opencli/registry';
import {
    COLAB_DOMAIN,
    COLAB_STEP_MS,
    colabStateRow,
    colabStateScript,
    parseMcpProxyFragment,
    resolveColabOpenUrl,
} from './utils.js';

export const openCommand = cli({
    site: 'colab',
    name: 'open',
    access: 'read',
    description: 'Open (or reuse) one Colab notebook tab in the background adapter window without raising Chrome. Pass the colab-mcp URL (with #mcpProxyToken=…) to attach the agent bridge.',
    domain: COLAB_DOMAIN,
    strategy: Strategy.COOKIE,
    browser: true,
    siteSession: 'persistent',
    navigateBefore: false,
    args: [
        { name: 'url', positional: true, required: false, help: 'Colab URL or Drive file id (default: the scratch notebook colab-mcp uses)' },
    ],
    columns: ['Tab', 'SignedIn', 'Runtime', 'RuntimeType', 'Bridge', 'Warning', 'Url'],
    func: async (page, kwargs) => {
        const target = resolveColabOpenUrl(kwargs.url);
        const current = await page.evaluate('location.href').catch(() => '');
        const sameDoc = typeof current === 'string'
            && current.replace(/#.*$/, '') === target.replace(/#.*$/, '');
        await page.goto(target, { waitUntil: 'load', settleMs: 2500 });
        // A new colab-mcp token only lands in the hash; a same-document hash
        // change does not reload Colab, so reload once to pick it up.
        if (sameDoc && current !== target && parseMcpProxyFragment(target)) {
            await page.evaluate('location.reload()').catch(() => {});
            await page.wait(3);
        }
        await page.sleep(COLAB_STEP_MS / 1000);
        await page.wait({ selector: 'colab-connect-button', timeout: 20 }).catch(() => {});
        const row = colabStateRow(await page.evaluate(colabStateScript()).catch(() => null));
        return [{ ...row, Bridge: row.Bridge || (parseMcpProxyFragment(target) ? 'colab-mcp token passed' : 'none') }];
    },
});
