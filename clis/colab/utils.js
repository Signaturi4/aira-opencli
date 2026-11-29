// Google Colab adapter helpers.
//
// The colab tab lives in opencli's owned *adapter* window, which is created
// with `focused: false`, so opening or reusing it never raises Chrome.
// Rules this adapter keeps (Colab FAQ, owner decision 2026-11-29):
// - one Google account: the profile opencli runs on; no second account;
// - no anti-idle tricks: nothing here clicks or pings to keep a runtime alive;
// - a job opens the notebook, runs, then `colab close` disconnects the runtime
//   and closes the tab, so compute units stop burning.

export const COLAB_DOMAIN = 'colab.research.google.com';
export const COLAB_HOSTS = ['colab.research.google.com', 'colab.google.com'];
// Same scratch notebook colab-mcp opens (src/colab_mcp/websocket_server.py).
export const COLAB_SCRATCH_URL = 'https://colab.research.google.com/notebooks/empty.ipynb';
// Pace between UI steps (owner rule: 300 ms or slower per action).
export const COLAB_STEP_MS = 400;

/** True when `url` is an https URL on a Colab host. */
export function isColabUrl(url) {
    try {
        const u = new URL(String(url));
        return u.protocol === 'https:' && COLAB_HOSTS.includes(u.hostname);
    }
    catch {
        return false;
    }
}

/**
 * Resolve the URL `colab open` navigates to. Accepts nothing (scratch notebook),
 * a Colab URL (kept as is, including colab-mcp's `#mcpProxyToken=…&mcpProxyPort=…`
 * fragment) or a Drive file id. Anything else is refused.
 */
export function resolveColabOpenUrl(value) {
    const raw = String(value ?? '').trim();
    if (!raw)
        return COLAB_SCRATCH_URL;
    if (isColabUrl(raw))
        return raw;
    if (/^[A-Za-z0-9_-]{20,}$/.test(raw))
        return `https://${COLAB_DOMAIN}/drive/${raw}`;
    throw new Error(`Not a Colab URL or Drive file id: ${raw.slice(0, 80)}`);
}

/** colab-mcp's bridge parameters from the URL fragment, or null. */
export function parseMcpProxyFragment(url) {
    try {
        const hash = new URL(String(url)).hash.replace(/^#/, '');
        const params = new URLSearchParams(hash);
        const token = params.get('mcpProxyToken');
        const port = params.get('mcpProxyPort');
        return token && port ? { token, port: Number(port) } : null;
    }
    catch {
        return null;
    }
}

/** Pick this session's Colab tab from `page.tabs()` output. */
export function pickColabTab(tabs) {
    if (!Array.isArray(tabs))
        return null;
    return tabs.find((tab) => isColabUrl(tab?.url)) ?? null;
}

/**
 * In-page script: reads the Colab page state without clicking anything.
 * Returns { url, title, signedIn, runtime, connected, ramDisk, units, warning }.
 */
export function colabStateScript() {
    return `(() => {
  const text = (el) => (el && (el.innerText || el.textContent) || '').trim();
  const shown = (el) => {
    if (typeof el.checkVisibility === 'function') return el.checkVisibility({ visibilityProperty: true, opacityProperty: true });
    const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0;
  };
  const body = text(document.body).slice(0, 20000);
  const connect = document.querySelector('colab-connect-button');
  const connectRoot = connect && connect.shadowRoot;
  const connectText = text(connectRoot || connect).replace(/\\s+/g, ' ');
  const connectTitle = (connectRoot && (connectRoot.querySelector('[title]') || {}).title) || (connect && connect.getAttribute('title')) || '';
  const tooltip = [connectText, connectTitle, (connectRoot && connectRoot.querySelector('[aria-label]') || {}).ariaLabel || ''].join(' ');
  const signInLink = [...document.querySelectorAll('a,button')].find((el) => /^sign in$/i.test(text(el)));
  const ramDisk = /RAM|Disk/i.test(connectText) && !/^Connect\\b/i.test(connectText);
  let runtime = '';
  const m = tooltip.match(/(Python 3[^.\\n]*?backend[^.\\n]*)/i);
  if (m) runtime = m[1].trim();
  const units = (body.match(/(\\d+(?:[.,]\\d+)?)\\s+(?:available\\s+)?compute units/i) || [])[0] || '';
  // Colab always carries an invisible reCAPTCHA badge; only a *shown* challenge
  // or dialog counts. On any warning the agent stops (no bypass) and reports.
  // Dialogs: in a background (hidden) document checkVisibility() is false, so
  // trust the [open] attribute. The colab-mcp consent dialog is reported apart.
  const dialogs = [...document.querySelectorAll('mwc-dialog[open], md-dialog[open], paper-dialog[opened]')]
    .map((el) => text(el).replace(/\\s+/g, ' ').slice(0, 200)).filter(Boolean);
  const bridgePrompt = dialogs.some((t) => /local Colab MCP server/i.test(t));
  const challenge = [...document.querySelectorAll('iframe[src*="recaptcha/api2/bframe"], iframe[src*="recaptcha/api2/anchor"]')]
    .some((el) => shown(el) && !el.closest('.grecaptcha-badge'));
  const warn = challenge ? 'recaptcha challenge shown' : (dialogs.find((t) => !/local Colab MCP server/i.test(t)) || '');
  const kernel = window.colab && colab.global && colab.global.notebook && colab.global.notebook.kernel;
  const kernelConnected = kernel && typeof kernel.isConnected === 'function' ? !!kernel.isConnected() : null;
  return {
    url: location.href.replace(/#.*$/, ''),
    title: document.title,
    signedIn: signInLink ? false : true,
    connectText: connectText.slice(0, 120),
    connected: kernelConnected !== null ? kernelConnected : ramDisk,
    runtime,
    units,
    warning: warn,
    bridgePrompt,
  };
})()`;
}

/** "done Connected arrow_drop_down" (icon names + label) -> "Connected". */
export function cleanConnectText(value) {
    return String(value ?? '')
        .replace(/\b(done|more_horiz|arrow_drop_down|warning|error)\b/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

/** Normalize the raw state object into the row the commands print. */
export function colabStateRow(state) {
    const s = state && typeof state === 'object' ? state : {};
    return {
        Tab: s.url ? 'open' : 'none',
        SignedIn: s.signedIn === false ? 'no' : s.url ? 'yes' : '',
        Runtime: s.connected ? 'connected' : s.url ? 'not connected' : '',
        RuntimeType: s.runtime || (s.connected ? cleanConnectText(s.connectText) : ''),
        Units: s.units || 'n/a (not shown on the page; hosted MCP get_subscription gives the tier)',
        Bridge: s.bridgePrompt
            ? 'WAITING: Colab asks "Connect to a local Colab MCP server"; the owner confirms it (not clicked by agents)'
            : '',
        Warning: s.warning || '',
        Url: s.url || '',
    };
}
