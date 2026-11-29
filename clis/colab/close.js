import { cli, Strategy } from '@jackwener/opencli/registry';
import { COLAB_DOMAIN, COLAB_STEP_MS, isColabUrl } from './utils.js';

/**
 * In-page script: release the runtime the way Runtime > "Disconnect and delete
 * runtime" does (unassign the VM, so compute units stop burning), then report
 * whether the kernel still says it is connected.
 */
export function colabDisconnectScript() {
    return `(async () => {
  const kernel = window.colab && colab.global && colab.global.notebook && colab.global.notebook.kernel;
  if (!kernel) return { ok: false, how: 'no kernel object' };
  const was = typeof kernel.isConnected === 'function' ? !!kernel.isConnected() : null;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  if (was === false) return { ok: true, was, now: false, how: 'no runtime connected' };
  if (typeof kernel.unassignCurrentVm !== 'function') return { ok: false, was, how: 'unassignCurrentVm missing (Colab changed)' };
  // Do not await: the call waits on Colab's own "Disconnect and delete runtime?"
  // confirm dialog, which this command answers itself (it is our own request).
  let failed = '';
  Promise.resolve().then(() => kernel.unassignCurrentVm()).catch((e) => { failed = String(e && e.message || e).slice(0, 120); });
  let how = 'unassignCurrentVm';
  for (let i = 0; i < 20; i++) {
    await sleep(400);
    const dlg = [...document.querySelectorAll('md-dialog[open], mwc-dialog[open]')]
      .find((d) => /Disconnect and delete runtime/i.test(d.innerText || ''));
    const ok = dlg && [...dlg.querySelectorAll('[dialog-action=ok], [dialogaction=ok], md-text-button, button')]
      .find((b) => b.getAttribute('dialog-action') === 'ok' || b.getAttribute('dialogaction') === 'ok' || /^yes$/i.test((b.innerText || '').trim()));
    if (ok) { ok.click(); how += ' + confirmed'; break; }
    if (!kernel.isConnected()) break;
  }
  for (let i = 0; i < 25 && kernel.isConnected(); i++) await sleep(400);
  const now = !!kernel.isConnected();
  return { ok: now === false, was, now, how: failed ? how + ' (error: ' + failed + ')' : how };
})()`;
}

export const closeCommand = cli({
    site: 'colab',
    name: 'close',
    access: 'write',
    description: 'End a Colab job: disconnect and delete the runtime (stops compute units), then close the Colab tab. Run it after every job.',
    domain: COLAB_DOMAIN,
    strategy: Strategy.COOKIE,
    browser: true,
    siteSession: 'persistent',
    navigateBefore: false,
    args: [
        { name: 'keep-runtime', type: 'boolean', required: false, help: 'Only close the tab; leave the runtime assigned (it keeps burning units until Colab times it out)' },
    ],
    columns: ['Runtime', 'How', 'Tab'],
    func: async (page, kwargs) => {
        const url = await page.evaluate('location.href').catch(() => '');
        if (!isColabUrl(url))
            return [{ Runtime: 'no Colab tab', How: '', Tab: 'none' }];
        let runtime = 'kept';
        let how = 'keep-runtime';
        if (!kwargs['keep-runtime']) {
            const res = await page.evaluate(colabDisconnectScript()).catch((e) => ({ ok: false, how: String(e?.message || e).slice(0, 120) }));
            runtime = res?.ok ? 'released' : 'NOT CONFIRMED: use Runtime > Disconnect and delete runtime';
            how = res?.how || '';
        }
        await page.sleep(COLAB_STEP_MS / 1000);
        // Leave the page first so Colab's "leave site?" prompt cannot block the close.
        await page.goto('about:blank', { waitUntil: 'none' }).catch(() => {});
        let tab = 'closed';
        if (typeof page.closeTab === 'function')
            await page.closeTab().catch(() => { tab = 'blanked (close failed)'; });
        else
            tab = 'blanked';
        return [{ Runtime: runtime, How: how, Tab: tab }];
    },
});

