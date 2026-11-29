import { describe, expect, it, vi } from 'vitest';
import {
    COLAB_SCRATCH_URL,
    cleanConnectText,
    colabStateRow,
    isColabUrl,
    parseMcpProxyFragment,
    resolveColabOpenUrl,
} from './utils.js';
import { openCommand } from './open.js';
import { statusCommand } from './status.js';
import { closeCommand } from './close.js';

const BRIDGE_URL = 'https://colab.research.google.com/notebooks/empty.ipynb#mcpProxyToken=abc_DEF-123&mcpProxyPort=49439';

function makePage(href, evalResult = null) {
    return {
        goto: vi.fn().mockResolvedValue(undefined),
        wait: vi.fn().mockResolvedValue(undefined),
        sleep: vi.fn().mockResolvedValue(undefined),
        closeTab: vi.fn().mockResolvedValue(undefined),
        evaluate: vi.fn(async (js) => (js === 'location.href' ? href : evalResult)),
    };
}

describe('colab url helpers', () => {
    it('accepts only https Colab hosts', () => {
        expect(isColabUrl('https://colab.research.google.com/drive/x')).toBe(true);
        expect(isColabUrl('https://colab.google.com/x')).toBe(true);
        expect(isColabUrl('http://colab.research.google.com/x')).toBe(false);
        expect(isColabUrl('https://evil.example/colab.research.google.com')).toBe(false);
    });

    it('resolves the open target', () => {
        expect(resolveColabOpenUrl('')).toBe(COLAB_SCRATCH_URL);
        expect(resolveColabOpenUrl(BRIDGE_URL)).toBe(BRIDGE_URL);
        expect(resolveColabOpenUrl('1rlyeP1IyVYqWpmg9PNFg37fzhVYM30Vv')).toBe('https://colab.research.google.com/drive/1rlyeP1IyVYqWpmg9PNFg37fzhVYM30Vv');
        expect(() => resolveColabOpenUrl('https://drive.google.com/x')).toThrow(/Not a Colab URL/);
    });

    it('reads the colab-mcp bridge fragment', () => {
        expect(parseMcpProxyFragment(BRIDGE_URL)).toEqual({ token: 'abc_DEF-123', port: 49439 });
        expect(parseMcpProxyFragment(COLAB_SCRATCH_URL)).toBeNull();
    });

    it('cleans icon names out of the connect label', () => {
        expect(cleanConnectText('done Connected arrow_drop_down')).toBe('Connected');
    });
});

describe('colabStateRow', () => {
    it('reports no tab', () => {
        expect(colabStateRow(null)).toMatchObject({ Tab: 'none', Runtime: '', Bridge: '' });
    });

    it('reports a connected runtime and the consent prompt', () => {
        const row = colabStateRow({ url: COLAB_SCRATCH_URL, signedIn: true, connected: true, connectText: 'done Connected arrow_drop_down', bridgePrompt: true });
        expect(row).toMatchObject({ Tab: 'open', SignedIn: 'yes', Runtime: 'connected', RuntimeType: 'Connected' });
        expect(row.Bridge).toMatch(/^WAITING/);
    });
});

describe('colab commands', () => {
    it('open navigates the adapter tab and reports the bridge token', async () => {
        const page = makePage('about:blank', { url: COLAB_SCRATCH_URL, signedIn: true, connected: false });
        const rows = await openCommand.func(page, { url: BRIDGE_URL });
        expect(page.goto).toHaveBeenCalledWith(BRIDGE_URL, expect.objectContaining({ waitUntil: 'load' }));
        expect(rows[0]).toMatchObject({ Tab: 'open', Bridge: 'colab-mcp token passed' });
    });

    it('open reloads when only the token changed', async () => {
        const page = makePage(`${COLAB_SCRATCH_URL}#mcpProxyToken=old&mcpProxyPort=1`, { url: COLAB_SCRATCH_URL });
        await openCommand.func(page, { url: BRIDGE_URL });
        expect(page.evaluate).toHaveBeenCalledWith('location.reload()');
    });

    it('open refuses non-Colab URLs', async () => {
        await expect(openCommand.func(makePage('about:blank'), { url: 'https://mail.google.com/' })).rejects.toThrow(/Not a Colab URL/);
    });

    it('status without a Colab tab clicks nothing', async () => {
        const page = makePage('about:blank');
        const rows = await statusCommand.func(page, {});
        expect(rows[0].Tab).toBe('none');
        expect(page.goto).not.toHaveBeenCalled();
    });

    it('close releases the runtime, then closes the tab', async () => {
        const page = makePage(COLAB_SCRATCH_URL, { ok: true, was: true, now: false, how: 'unassignCurrentVm + confirmed' });
        const rows = await closeCommand.func(page, {});
        expect(rows[0]).toEqual({ Runtime: 'released', How: 'unassignCurrentVm + confirmed', Tab: 'closed' });
        expect(page.closeTab).toHaveBeenCalled();
    });

    it('close says so when the release is not confirmed', async () => {
        const page = makePage(COLAB_SCRATCH_URL, { ok: false, was: true, now: true, how: 'unassignCurrentVm' });
        const rows = await closeCommand.func(page, {});
        expect(rows[0].Runtime).toMatch(/^NOT CONFIRMED/);
    });

    it('close --keep-runtime only closes the tab', async () => {
        const page = makePage(COLAB_SCRATCH_URL);
        const rows = await closeCommand.func(page, { 'keep-runtime': true });
        expect(rows[0]).toMatchObject({ Runtime: 'kept', Tab: 'closed' });
    });
});
