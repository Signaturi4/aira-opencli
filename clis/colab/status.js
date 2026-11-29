import { cli, Strategy } from '@jackwener/opencli/registry';
import { COLAB_DOMAIN, colabStateRow, colabStateScript, isColabUrl } from './utils.js';

export const statusCommand = cli({
    site: 'colab',
    name: 'status',
    access: 'read',
    description: 'Report the Colab tab: open?, signed in?, runtime connected?, runtime type, unit balance when shown, any Google warning. Reads only; clicks nothing.',
    domain: COLAB_DOMAIN,
    strategy: Strategy.COOKIE,
    browser: true,
    siteSession: 'persistent',
    navigateBefore: false,
    args: [],
    columns: ['Tab', 'SignedIn', 'Runtime', 'RuntimeType', 'Units', 'Bridge', 'Warning', 'Url'],
    func: async (page) => {
        const url = await page.evaluate('location.href').catch(() => '');
        if (!isColabUrl(url))
            return [colabStateRow(null)];
        return [colabStateRow(await page.evaluate(colabStateScript()).catch(() => null))];
    },
});
