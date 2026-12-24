// Synthetic accounts and procedural pixels only. Uses the normal preview-server config.
import { test, expect, type Locator, type Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const server = 'https://upbdb.example.org';
const name = 'Alex Example';
const longName = `${name} ${'Example '.repeat(18)}`.trim();
type Mode = 'signed_out' | 'signed_in' | 'offline' | 'expired';
interface Options { signedOut?: boolean; hosted?: boolean; theme?: string; noServer?: boolean; hold?: boolean }
async function setup(page: Page, options: Options = {}) {
  let mode: Mode = options.signedOut ? 'signed_out' : 'signed_in';
  let displayName = name;
  const calls: { path: string; ms: number }[] = [];
  let release!: () => void;
  let held = !!options.hold;
  let gate = new Promise<void>(resolve => { release = resolve; });
  await page.addInitScript(({ server, options }) => {
    if (sessionStorage.getItem('account-test-started')) return;
    sessionStorage.setItem('account-test-started', '1');
    localStorage.setItem('grainatlas.upbdb', JSON.stringify({ server: options.noServer ? '' : server,
      syncOnSave: false, syncAutomatically: false, syncModeVersion: 1 }));
    localStorage.setItem('grainatlas.theme', options.theme ?? 'light');
    if (!options.signedOut) sessionStorage.setItem('grainatlas.upbdb.token', 'example-token');
    if (options.hosted) {
      const w = window as any;
      w.__LAB_SHELL__ = { module: 'grainatlas' };
      w.__TAURI_INTERNALS__ = { invoke: async (cmd: string) => cmd === 'bridge_token' ? 'example-token' : null };
    }
  }, { server, options });
  await page.route(`${server}/**`, async route => {
    const request = route.request(), url = new URL(request.url());
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*',
      'access-control-expose-headers': 'ETag, X-Total-Count', ETag: '"example-account"' };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const call = { path: url.pathname, ms: 0 }; calls.push(call); const start = performance.now();
    if (held && url.pathname === '/v1/accounts/me') await gate;
    try {
      if (mode === 'offline') return await route.abort('connectionrefused');
      if (url.pathname === '/v1/auth/exchange') return await route.fulfill({ json: { token: 'example-token', account: { display_name: displayName } }, headers });
      if (url.pathname === '/v1/accounts/me') return await route.fulfill(mode === 'expired'
        ? { status: 401, json: { detail: 'Expired example sign-in' }, headers }
        : { json: { id: 'example-account', username: 'example', display_name: displayName, can_manage_people: false }, headers });
      if (url.pathname === '/v1/server') return await route.fulfill({ json: { dataset_id: 'example-dataset' }, headers });
      if (request.method() === 'GET' && /^\/v1\/atlas\/projects\/[^/]+$/.test(url.pathname))
        return await route.fulfill({ status: 404, json: { detail: 'Example project is not registered' }, headers });
      if (['/v1/labs', '/v1/mounts', '/v1/atlas/projects'].includes(url.pathname)) return await route.fulfill({ json: [], headers });
      throw new Error(`Unexpected account-test request: ${request.method()} ${url.pathname}`);
    } finally { call.ms = performance.now() - start; }
  });
  return { calls, release() { held = false; release(); }, hold() { held = true; gate = new Promise<void>(resolve => { release = resolve; }); },
    setMode(value: Mode) { mode = value; }, setName(value: string) { displayName = value; } };
}
const button = (page: Page) => page.getByTestId('account-button');
async function dotUses(page: Page, token: string) {
  expect(await button(page).locator('.dot').evaluate((dot, token) => {
    const probe = document.createElement('span'); probe.style.color = `var(${token})`; dot.append(probe);
    const matches = getComputedStyle(dot).borderTopColor === getComputedStyle(probe).color; probe.remove(); return matches;
  }, token)).toBe(true);
}
async function openDialog(page: Page) {
  await button(page).click();
  const dialog = page.getByRole('dialog', { name: 'Account', exact: true });
  await expect(dialog).toBeVisible(); return dialog;
}
async function closeDialog(page: Page) {
  await page.getByRole('dialog', { name: 'Account', exact: true }).getByRole('button', { name: 'Close', exact: true }).click();
  await expect(button(page)).toBeFocused();
}
async function screenshot(page: Page, theme: string, state: string) {
  const folder = process.env.SIGNIN_SHOTS;
  if (!folder) return;
  await mkdir(folder, { recursive: true });
  await page.screenshot({ path: path.join(folder, `grainatlas-${theme}-${state}-1280x800.png`), scale: 'device' });
}
async function actionsShareRow(dialog: Locator, action: string) {
  const actionButton = dialog.getByTestId(action), close = dialog.getByRole('button', { name: 'Close', exact: true });
  expect(await actionButton.evaluate((el, close) => el.parentElement === close?.parentElement, await close.elementHandle())).toBe(true);
  expect((await actionButton.boundingBox())!.y).toBe((await close.boundingBox())!.y);
  await expect(actionButton).toHaveClass(action.endsWith('sign-in') ? 'primary' : '');
}
async function desktopSignIn(page: Page) {
  // Mount with the normal wasm core, then expose only the desktop sign-in transport.
  await page.evaluate(() => {
    (window as any).__TAURI_INTERNALS__ = { invoke: async (cmd: string) => {
      if (cmd === 'sign_in_browser') return 'example-code';
      if (cmd === 'sign_in_cancel') return;
      throw new Error(`Unexpected desktop sign-in command: ${cmd}`);
    } };
  });
}
async function headerFits(page: Page) {
  expect(await page.locator('.topbar').evaluate(header => {
    const visible = (e: Element) => (e as HTMLElement).checkVisibility() && e.getBoundingClientRect().width > 0;
    const controls = [...header.querySelectorAll('button')].filter(visible).map(e => e.getBoundingClientRect());
    const groups = [...header.children].filter(visible).map(e => e.getBoundingClientRect());
    const box = header.getBoundingClientRect();
    return box.height <= 52 && controls.every(r => r.left >= 0 && r.right <= innerWidth && r.top >= box.top && r.bottom <= box.bottom)
      && groups.every((r, i) => i === 0 || r.left >= groups[i - 1].right - 1)
      && controls.every((r, i) => controls.every((s, j) => i === j || r.right <= s.left + 1 || s.right <= r.left + 1))
      && document.documentElement.scrollWidth <= innerWidth;
  })).toBe(true);
}
async function headerKeepsText(page: Page) {
  const fit = await page.locator('.topbar').evaluate(header => {
    const account = document.querySelector<HTMLButtonElement>('[data-testid="account-button"]')!;
    const textWidths = () => {
      const walker = document.createTreeWalker(header, NodeFilter.SHOW_TEXT);
      const widths: { text: string; width: number }[] = [];
      while (walker.nextNode()) {
        const node = walker.currentNode, parent = node.parentElement!;
        if (account.contains(node) || !parent.checkVisibility({ visibilityProperty: true }) || !node.textContent?.trim()) continue;
        const range = document.createRange(); range.selectNodeContents(node);
        const bounds = range.getBoundingClientRect();
        let left = Math.max(0, bounds.left), right = Math.min(innerWidth, bounds.right);
        for (let ancestor: HTMLElement | null = parent; ancestor && ancestor !== header; ancestor = ancestor.parentElement) {
          if (['hidden', 'clip', 'auto', 'scroll'].includes(getComputedStyle(ancestor).overflowX) || ancestor.tagName === 'BUTTON') {
            const clip = ancestor.getBoundingClientRect();
            left = Math.max(left, clip.left); right = Math.min(right, clip.right);
          }
        }
        widths.push({ text: node.textContent.trim(), width: Math.max(0, right - left) });
      }
      return widths;
    };
    const withAccount = textWidths(), parent = account.parentElement!, next = account.nextSibling;
    // Measure the same live header with the account button removed from its row.
    account.remove();
    const withoutAccount = textWidths();
    parent.insertBefore(account, next);
    return { withAccount, withoutAccount };
  });
  expect(fit.withAccount.map(value => value.text)).toContain('Not synced');
  expect(fit.withAccount.map(value => value.text)).toEqual(fit.withoutAccount.map(value => value.text));
  for (let i = 0; i < fit.withAccount.length; i++) {
    expect(fit.withAccount[i].width, fit.withAccount[i].text).toBeGreaterThanOrEqual(fit.withoutAccount[i].width - 1);
  }
}
async function accountNameFits(page: Page, fullName = longName) {
  if (await button(page).evaluate(el => el.classList.contains('compact'))) {
    await expect(button(page)).toHaveText('AE'); await outlined(button(page));
    const bounds = (await button(page).boundingBox())!;
    expect(bounds.width).toBe(bounds.height);
  } else {
    const label = button(page).locator('.name');
    expect(await label.evaluate(el => el.clientWidth)).toBeGreaterThanOrEqual(Math.min(109, await label.evaluate(el => el.scrollWidth)));
    expect((await label.boundingBox())!.width).toBeLessThanOrEqual(170);
    expect(await label.evaluate(el => el.scrollWidth > el.clientWidth + 1)).toBe(fullName === longName);
  }
}
async function outlined(control: Locator) {
  await expect(control).toHaveCSS('border-top-width', '1px');
  await expect.poll(() => control.evaluate(el => {
    const style = getComputedStyle(el);
    return style.borderTopStyle !== 'none' && !['transparent', 'rgba(0, 0, 0, 0)'].includes(style.borderTopColor);
  })).toBe(true);
}
async function openSyntheticCanvas(page: Page) {
  // Generate a small image in the browser; no fixture, lab package or native build is needed.
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = 96; canvas.height = 64;
    const context = canvas.getContext('2d')!;
    const pixels = context.createImageData(96, 64);
    for (let i = 0; i < 96 * 64; i++) {
      const grey = 40 + (i * 17 % 180);
      pixels.data.set([grey, grey, grey, 255], i * 4);
    }
    context.putImageData(pixels, 0, 0); return canvas.toDataURL('image/png').split(',')[1];
  });
  await page.getByTestId('images-input').setInputFiles({ name: 'Example project with a long descriptive name.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await expect(page.getByTestId('scale-dialog')).toBeVisible();
  await page.getByTestId('scale-open').click();
  await expect(page.getByTestId('stitch')).toBeEnabled();
  await page.getByTestId('stitch').click();
  await expect(page.getByTestId('busy')).toHaveCount(0);
  await page.getByRole('navigation', { name: 'Screens' }).getByRole('button', { name: 'Canvas', exact: true }).click();
  await expect(page.getByTestId('canvas-um-space')).toBeAttached();
  await expect(page.getByTestId('sync-chip')).toBeVisible();
}

test('signed out, unconfigured, accessible description and web token sign-in', async ({ page }) => {
  const mock = await setup(page, { signedOut: true }); await page.goto('/');
  await expect(button(page)).toHaveAccessibleName('Sign in');
  await expect(button(page)).toHaveAccessibleDescription(`Sign in to ${server}`);
  await expect(button(page).locator('svg')).toBeVisible(); await dotUses(page, '--warning');
  expect(mock.calls).toHaveLength(0);
  const dialog = await openDialog(page);
  await expect(dialog.getByTestId('account-server')).toHaveValue(server);
  await expect(dialog.getByTestId('account-name')).toHaveText('Not signed in');
  await expect(dialog.getByText('Paste a token from your UPbDB account.')).toBeVisible();
  await expect(dialog.getByTestId('account-state')).toHaveText('Sign in to connect to this server.');
  await expect(dialog.getByText('Lab', { exact: true })).toHaveCount(0);
  await expect(dialog.getByRole('checkbox', { name: 'Remember sign-in on this computer', exact: true })).toBeVisible();
  await expect(dialog.getByTestId('account-sign-in')).toBeFocused();
  await actionsShareRow(dialog, 'account-sign-in');
  await dialog.getByRole('button', { name: 'Sign in…', exact: true }).click();
  await expect(dialog.getByTestId('account-token')).toBeFocused();
  await dialog.getByTestId('account-token').fill('example-token'); await dialog.getByTestId('account-token').blur();
  await expect(button(page)).toHaveAttribute('data-state', 'signed_in');
  await expect(button(page)).toHaveAccessibleName(name); await dotUses(page, '--ok');
  await expect(dialog.getByTestId('account-token')).toHaveCount(0);
  await expect(dialog.getByRole('checkbox')).toHaveCount(0);
  await expect(dialog.getByText('Paste a token from your UPbDB account.')).toHaveCount(0);
  await expect(dialog.getByTestId('account-state')).toHaveText('Signed in.');
  await expect(dialog.getByTestId('account-session')).toHaveText('This sign-in lasts until this tab closes.');
  await expect.poll(() => mock.calls.filter(c => c.path === '/v1/accounts/me').length).toBe(1);
  await closeDialog(page);
  await openDialog(page);
  await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeFocused();
});

for (const location of ['dialog', 'Settings']) {
  test(`typing 40 token characters in ${location} checks only the committed token`, async ({ page }) => {
    const mock = await setup(page, { signedOut: true }); await page.goto('/');
    const scope = location === 'dialog' ? await openDialog(page) : page;
    if (location === 'Settings') await page.getByRole('navigation', { name: 'Screens' }).getByRole('button', { name: 'Settings', exact: true }).click();
    const input = scope.getByTestId(location === 'dialog' ? 'account-token' : 'token');
    await input.pressSequentially('a'.repeat(40), { delay: 5 });
    // Beyond the allowed debounce interval: this implementation waits for change.
    await page.waitForTimeout(650);
    expect(mock.calls.filter(c => c.path === '/v1/accounts/me')).toHaveLength(0);
    await input.blur(); await expect(button(page)).toHaveAttribute('data-state', 'signed_in');
    expect(mock.calls.filter(c => c.path === '/v1/accounts/me')).toHaveLength(1);
    expect(await page.evaluate(() => sessionStorage.getItem('grainatlas.upbdb.token'))).toBe('a'.repeat(40));
    console.info(JSON.stringify({ tokenCharacters: 40, identityRequests: mock.calls.filter(c => c.path === '/v1/accounts/me').length,
      identityMs: mock.calls.filter(c => c.path === '/v1/accounts/me').reduce((total, c) => total + c.ms, 0) }));
  });
}

test('desktop dialog keeps token entry in Settings and shares one action row with Close', async ({ page }) => {
  await setup(page, { signedOut: true }); await page.goto('/'); await expect(button(page)).toBeVisible();
  await desktopSignIn(page);
  const dialog = await openDialog(page);
  await expect(dialog.locator('input')).toHaveCount(1);
  await expect(dialog.getByTestId('account-token')).toHaveCount(0);
  await expect(dialog.getByRole('checkbox')).toHaveCount(0);
  await expect(dialog.getByText(/Or paste a token below/)).toHaveCount(0);
  await expect(dialog.getByRole('status')).toHaveCount(1);
  await expect(dialog.getByRole('button')).toHaveCount(2);
  await actionsShareRow(dialog, 'account-sign-in');
  await dialog.getByTestId('account-sign-in').click();
  await expect(button(page)).toHaveAccessibleName(name);
  await actionsShareRow(dialog, 'account-sign-out');
  await expect(dialog.getByTestId('account-session')).toHaveCount(0);
  await expect(dialog.getByRole('button')).toHaveCount(2);
  await dialog.getByTestId('account-sign-out').click();
  await expect(button(page)).toHaveAttribute('data-state', 'signed_out');
  await actionsShareRow(dialog, 'account-sign-in'); await closeDialog(page);
  await page.getByRole('navigation', { name: 'Screens' }).getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByTestId('token')).toBeVisible();
  await expect(page.getByRole('checkbox', { name: /remember the token/ })).toBeVisible();
  await expect(page.getByText(/Or paste a token below/)).toBeVisible();
});

test('no configured server makes no identity request', async ({ page }) => {
  const mock = await setup(page, { noServer: true }); await page.goto('/');
  await expect(button(page)).toHaveAccessibleName('Sign in');
  await expect(button(page)).toHaveAttribute('title', 'Sign in to UPbDB');
  const dialog = await openDialog(page); expect(mock.calls).toHaveLength(0);
  await expect(dialog.getByTestId('account-server')).toBeFocused();
});

test('initial checking never flashes Sign in and keeps the header height when resolved', async ({ page }) => {
  const mock = await setup(page, { hold: true }); await page.goto('/');
  await expect(button(page)).toHaveAttribute('data-state', 'checking');
  await expect(button(page)).toHaveAccessibleName('Checking…'); await dotUses(page, '--text-faint');
  const before = await page.locator('.topbar').boundingBox(), anchor = await button(page).boundingBox();
  mock.release();
  await expect(button(page)).toHaveAccessibleName(name);
  expect(await page.locator('.topbar').boundingBox()).toEqual(before);
  const resolved = (await button(page).boundingBox())!;
  expect(resolved.height).toBe(anchor!.height); expect(resolved.y).toBe(anchor!.y);
  expect(resolved.height).toBeGreaterThanOrEqual(28); expect(resolved.height).toBeLessThanOrEqual(32);
  expect(resolved.width).toBeLessThan(150);
  await expect(button(page)).toHaveAttribute('title', `${name}\nSigned in to ${server}`);
  await page.mouse.move(0, 0);
  await expect(button(page)).toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)');
  expect(mock.calls.filter(c => c.path === '/v1/accounts/me')).toHaveLength(1);
});

test('offline retains the display name and a hollow amber ring; 401 requires sign-in', async ({ page }) => {
  const mock = await setup(page); await page.goto('/'); await expect(button(page)).toHaveAccessibleName(name);
  mock.setMode('offline'); await openDialog(page);
  await expect(button(page)).toHaveAttribute('data-state', 'offline');
  await expect(button(page)).toHaveAccessibleName(name);
  await expect(button(page)).toHaveAccessibleDescription('Offline or server unavailable. You are still signed in.');
  await expect(page.getByTestId('account-state')).toHaveText('Offline or server unavailable. You are still signed in.');
  await expect(page.getByTestId('account-token')).toHaveCount(0);
  await expect(page.getByTestId('account-session')).toHaveText('This sign-in lasts until this tab closes.');
  await expect(button(page).locator('.dot')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  expect(await button(page).locator('.dot').evaluate(dot => {
    const probe = document.createElement('span'); probe.style.color = 'var(--warning)'; dot.append(probe);
    const matches = getComputedStyle(dot).borderTopColor === getComputedStyle(probe).color; probe.remove(); return matches;
  })).toBe(true);
  await closeDialog(page); mock.setMode('expired'); await openDialog(page);
  await expect(button(page)).toHaveAttribute('data-state', 'expired');
  await expect(button(page)).toHaveAccessibleName('Sign in');
  await expect(button(page)).toHaveAccessibleDescription('Your sign-in expired. Please sign in again.');
  await expect(page.getByTestId('account-name')).toHaveText('Not signed in');
  await expect(page.getByTestId('account-state')).toHaveText('Your sign-in expired. Please sign in again.');
  await expect(page.getByTestId('account-token')).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Remember sign-in on this computer', exact: true })).toBeVisible();
  await expect(page.getByTestId('account-session')).toHaveCount(0);
  await dotUses(page, '--warning'); await expect(button(page).locator('svg')).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('grainatlas.upbdb.token'))).toBe('example-token');
});

test('focus never rechecks identity; online and the minute timer retry only offline accounts', async ({ page }) => {
  await page.clock.install();
  const mock = await setup(page); await page.goto('/');
  await expect(button(page)).toHaveAttribute('data-state', 'signed_in');
  const reads = () => mock.calls.filter(c => c.path === '/v1/accounts/me').length;
  expect(reads()).toBe(1);
  await page.clock.fastForward(61_000);
  await page.evaluate(() => { window.dispatchEvent(new Event('focus')); window.dispatchEvent(new Event('online')); });
  await page.clock.runFor(100);
  expect(reads()).toBe(1);

  await page.evaluate(() => window.dispatchEvent(new Event('offline')));
  await expect(button(page)).toHaveAttribute('data-state', 'offline');
  await expect(button(page)).toHaveAccessibleName(name);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(button(page)).toHaveAttribute('data-state', 'signed_in');
  expect(reads()).toBe(2);

  await page.evaluate(() => window.dispatchEvent(new Event('offline')));
  await expect(button(page)).toHaveAttribute('data-state', 'offline');
  await page.clock.fastForward(60_000);
  await expect(button(page)).toHaveAttribute('data-state', 'signed_in');
  expect(reads()).toBe(3);
  await page.clock.fastForward(60_000); await page.clock.runFor(100);
  expect(reads()).toBe(3);
});

test('cached identity is shown on an offline restart and sign-out clears its display', async ({ page }) => {
  const mock = await setup(page); await page.goto('/'); await expect(button(page)).toHaveAccessibleName(name);
  // The mount browser establishes the existing credential binding used for offline names.
  await expect(page.getByText('No mounts match these filters.')).toBeVisible();
  await page.waitForFunction(() => new Promise<boolean>(resolve => {
    const opening = indexedDB.open('grainatlas-mirror');
    opening.onerror = () => resolve(false);
    opening.onsuccess = () => {
      const db = opening.result;
      if (!db.objectStoreNames.contains('items')) { db.close(); resolve(false); return; }
      const read = db.transaction('items').objectStore('items').getAllKeys();
      read.onsuccess = () => { db.close(); resolve(read.result.some(key => String(key).startsWith('mirror-bindings/'))); };
      read.onerror = () => { db.close(); resolve(false); };
    };
  }));
  mock.hold(); await page.reload();
  await expect(button(page)).toHaveAttribute('data-state', 'checking');
  await expect(button(page)).toHaveAccessibleName(name);
  const checking = await button(page).boundingBox();
  await expect(button(page)).toHaveAttribute('title', `${name}\nChecking the connection to ${server}`);
  mock.release(); await expect(button(page)).toHaveAttribute('data-state', 'signed_in');
  expect(await button(page).boundingBox()).toEqual(checking);
  mock.setMode('offline'); await page.reload();
  await expect(button(page)).toHaveAttribute('data-state', 'offline');
  await expect(button(page)).toHaveAccessibleName(name);
  const dialog = await openDialog(page);
  await dialog.getByTestId('account-sign-out').click();
  await expect(button(page)).toHaveAttribute('data-state', 'signed_out');
  await expect(dialog.getByTestId('account-name')).toHaveText('Not signed in');
  await closeDialog(page);
});

test('dialog traps Tab in both directions, Escape restores focus, and Settings retains controls and ids', async ({ page }) => {
  await setup(page, { signedOut: true }); await page.goto('/');
  await page.getByRole('navigation', { name: 'Screens' }).getByRole('button', { name: 'Settings', exact: true }).click();
  for (const id of ['server', 'token', 'quality', 'open-project-id', 'open-from-server', 'sync-automatically', 'sync-on-save']) await expect(page.getByTestId(id)).toHaveCount(1);
  await expect(page.getByTestId('server')).toHaveValue(server);
  await expect(page.getByTestId('token')).toHaveAttribute('type', 'password');
  const dialog = await openDialog(page), close = dialog.getByRole('button', { name: 'Close', exact: true });
  await expect(dialog.getByTestId('account-sign-in')).toBeFocused();
  await page.keyboard.press('Tab'); await expect(close).toBeFocused();
  await page.keyboard.press('Tab'); await expect(dialog.getByTestId('account-server')).toBeFocused();
  await page.keyboard.press('Shift+Tab'); await expect(close).toBeFocused();
  for (let i = 0; i < 10; i++) {
    await page.keyboard.press('Tab');
    expect(await dialog.evaluate(dialog => dialog.contains(document.activeElement))).toBe(true);
  }
  expect(await page.locator('[data-testid]').evaluateAll(elements => {
    const ids = elements.map(e => e.getAttribute('data-testid')!).filter(id => id.startsWith('account-') || ['server', 'token', 'sign-in', 'sign-out', 'sign-in-cancel'].includes(id));
    return new Set(ids).size === ids.length;
  })).toBe(true);
  await dialog.getByTestId('account-server').fill('https://upbdb.example.org/alternate'); await dialog.getByTestId('account-server').blur();
  await page.keyboard.press('Tab'); await expect(dialog.getByTestId('account-server')).toBeFocused();
  await dialog.getByTestId('account-server').blur();
  await page.keyboard.press('Shift+Tab'); await expect(close).toBeFocused();
  await close.blur();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0); await expect(button(page)).toBeFocused();
  await expect(page.getByTestId('server')).toHaveValue('https://upbdb.example.org/alternate');
  await expect(page.getByTestId('quality')).toBeVisible();
});

test('account Escape wins when opened by keyboard above a header popover', async ({ page }) => {
  await setup(page, { signedOut: true }); await page.goto('/');
  for (const trigger of ['check-updates', 'header-overflow']) {
    await page.getByTestId(trigger).click();
    const popover = page.getByTestId(trigger === 'check-updates' ? 'check-updates-popover' : 'header-overflow-panel');
    await expect(popover).toBeVisible();
    await button(page).focus(); await page.keyboard.press('Enter');
    await expect(page.getByTestId('account-dialog')).toBeVisible();
    await page.getByTestId('account-server').focus(); await page.getByTestId('account-server').blur();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('account-dialog')).toHaveCount(0); await expect(button(page)).toBeFocused();
    await expect(popover).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(popover).toHaveCount(0);
  }
});

test('hosted uses the shell account and shows no module button or dialog', async ({ page }) => {
  await setup(page, { hosted: true }); await page.goto('/');
  await expect(page.getByRole('navigation', { name: 'Screens' })).toBeVisible();
  await expect(button(page)).toHaveCount(0); await expect(page.getByTestId('account-dialog')).toHaveCount(0);
  await page.getByRole('navigation', { name: 'Screens' }).getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByText("In UPb Lab the shell's sign-in is used (no token needed here).")).toBeVisible();
  await expect(page.getByTestId('token')).toHaveCount(0);
});

async function unclipped(control: Locator) {
  await expect(control).toBeInViewport({ ratio: 1 });
  expect(await control.evaluate(element => {
    const box = element.getBoundingClientRect();
    // Check clipping ancestors and painted hit targets, including overlapping rows.
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      const style = getComputedStyle(parent), clip = parent.getBoundingClientRect();
      if (['hidden', 'clip', 'auto', 'scroll'].includes(style.overflowX)
        && (box.left < clip.left - 1 || box.right > clip.right + 1)) return false;
      if (['hidden', 'clip', 'auto', 'scroll'].includes(style.overflowY)
        && (box.top < clip.top - 1 || box.bottom > clip.bottom + 1)) return false;
    }
    return [[box.left + 3, box.top + box.height / 2], [box.right - 3, box.top + box.height / 2],
      [box.left + box.width / 2, box.top + 3], [box.left + box.width / 2, box.bottom - 3]]
      .every(([x, y]) => element.contains(document.elementFromPoint(x, y)));
  })).toBe(true);
}
async function pairFits(page: Page, collapsed = false) {
  await expect(button(page)).toHaveCount(1);
  await expect(page.getByTestId('check-updates')).toHaveCount(1);
  const group = page.locator(collapsed ? '.topbar .right' : '.project-account');
  await expect(group.getByTestId('account-button')).toHaveCount(1);
  await expect(group.getByTestId('check-updates')).toHaveCount(1);
  await unclipped(button(page)); await unclipped(page.getByTestId('check-updates'));
  const account = (await button(page).boundingBox())!, updates = (await page.getByTestId('check-updates').boundingBox())!;
  expect(updates.x + updates.width).toBeLessThanOrEqual(account.x);
  expect(Math.abs(updates.y + updates.height / 2 - account.y - account.height / 2)).toBeLessThanOrEqual(1);
  if (!collapsed) {
    const layout = await group.evaluate(group => {
      const header = document.querySelector<HTMLElement>('.topbar')!;
      const card = document.querySelector('.header-region')!.getBoundingClientRect();
      const row = group.parentElement!, tabs = row.querySelector('[data-testid="tabbar"]')!;
      const before = tabs.getBoundingClientRect().height;
      const element = group as HTMLElement; element.style.display = 'none';
      const after = tabs.getBoundingClientRect().height;
      element.style.removeProperty('display');
      return { before, after, right: group.getBoundingClientRect().right,
        edge: card.right - parseFloat(getComputedStyle(header).paddingLeft) - 1 };
    });
    expect(layout.before).toEqual(layout.after);
    expect(Math.abs(layout.right - layout.edge)).toBeLessThanOrEqual(0.5);
  }
}

for (const theme of ['light', 'dark']) {
  for (const viewport of [{ width: 1024, height: 640 }, { width: 1280, height: 800 }, { width: 1440, height: 900 }, { width: 1728, height: 1080 }]) {
    test(`tab-strip account and header fit in ${theme} at ${viewport.width}x${viewport.height}`, async ({ page }, testInfo) => {
      const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
      await page.setViewportSize(viewport);
      const mock = await setup(page, { theme }); await page.goto('/'); await expect(button(page)).toHaveAccessibleName(name);
      // The same strip also carries the pair when no project is open.
      await pairFits(page);
      await openSyntheticCanvas(page);
      const projectTab = await page.getByTestId('tab').first().getAttribute('data-tab');
      await headerKeepsText(page); await accountNameFits(page, name);
      mock.setName(longName); await openDialog(page); await closeDialog(page);
      await expect(button(page)).toHaveAccessibleName(longName);
      await expect(button(page)).toHaveAttribute('title', `${longName}\nSigned in to ${server}`);
      await expect(page.locator('.topbar .mark')).toBeVisible({ visible: viewport.width > 1100 });
      await expect(page.locator('.topbar .brand-label')).toBeVisible({ visible: viewport.width > 1300 });
      for (const count of [1, 12]) {
        if (count === 12) {
          const accountHandle = await button(page).elementHandle(), updateHandle = await page.getByTestId('check-updates').elementHandle();
          for (let i = 1; i < count; i++) await page.getByTestId('tab-add').click();
          await page.locator(`[data-testid="tab"][data-tab="${projectTab}"]`).click();
          expect(await accountHandle!.evaluate(element => element.isConnected)).toBe(true);
          expect(await updateHandle!.evaluate(element => element.isConnected)).toBe(true);
          expect(await page.getByTestId('tabbar').evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
        }
        await expect(page.getByTestId('tab')).toHaveCount(count);
        await expect(button(page)).not.toHaveClass(/compact/);
        await pairFits(page); await headerFits(page); await headerKeepsText(page); await accountNameFits(page);
        // The update menu must paint past the strip and remain interactive.
        await page.getByTestId('check-updates').click();
        await expect(page.getByTestId('check-updates-popover')).toBeVisible();
        await unclipped(page.getByTestId('check-updates-popover'));
        await page.getByRole('link', { name: "What's new", exact: true }).click();
        await expect(page.getByTestId('whats-new')).toBeVisible(); await unclipped(page.getByTestId('whats-new'));
        await page.getByRole('button', { name: "Dismiss what's new", exact: true }).click();
        await page.setViewportSize({ width: 1728, height: 1080 }); await page.setViewportSize(viewport);
        await pairFits(page); await headerFits(page); await headerKeepsText(page);
        const header = await page.locator('.topbar').boundingBox();
        mock.setMode('offline'); await openDialog(page); await closeDialog(page);
        await expect(button(page)).toHaveAttribute('data-state', 'offline');
        expect(await page.locator('.topbar').boundingBox()).toEqual(header);
        await page.getByRole('button', { name: 'Collapse GrainAtlas menu', exact: true }).click();
        if (viewport.width <= 1280) {
          await expect(button(page)).toHaveText('AE'); await outlined(button(page));
          const bounds = (await button(page).boundingBox())!; expect(bounds.width).toBe(bounds.height);
          await expect(button(page).locator('.dot')).toHaveCSS('width', '8px');
          expect(await button(page).locator('.dot').evaluate(dot => getComputedStyle(dot).boxShadow)).not.toBe('none');
        } else {
          await expect(button(page)).not.toHaveClass(/compact/); await accountNameFits(page);
        }
        await pairFits(page, true); await headerFits(page);
        await openDialog(page); await page.keyboard.press('Escape'); await expect(button(page)).toBeFocused();
        await page.getByRole('button', { name: 'Expand GrainAtlas menu', exact: true }).click();
        mock.setMode('signed_in'); await openDialog(page); await closeDialog(page);
      }
      expect(errors).toEqual([]);
      // The signed-out collapsed form retains its person outline and status dot.
      await page.getByRole('button', { name: 'Collapse GrainAtlas menu', exact: true }).click();
      await openDialog(page); await page.getByTestId('account-sign-out').click(); await closeDialog(page);
      await expect(button(page)).toHaveAccessibleName('Sign in'); await expect(button(page).locator('svg')).toBeVisible();
      await pairFits(page, true); await headerFits(page);
      console.info(JSON.stringify({ test: testInfo.title, identityRequests: mock.calls.filter(c => c.path === '/v1/accounts/me').length,
        identityMs: mock.calls.filter(c => c.path === '/v1/accounts/me').reduce((total, c) => total + c.ms, 0) }));
    });
  }
}

// Set SIGNIN_SHOTS to a review folder to save twenty 2× images, including desktop and Canvas.
for (const theme of ['light', 'dark']) {
  test.describe(`account screenshots ${theme}`, () => {
    test.use({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
    test('all account states and signed-out/signed-in dialogs', async ({ page }) => {
      const mock = await setup(page, { signedOut: true, theme }); await page.goto('/');
      const shot = (state: string) => screenshot(page, theme, state);
      await expect(button(page)).toHaveAttribute('data-state', 'signed_out'); await shot('signed-out');
      let dialog = await openDialog(page); await outlined(dialog.getByRole('button', { name: 'Close', exact: true })); await shot('dialog-signed-out');
      await dialog.getByTestId('account-token').fill('example-token'); await dialog.getByTestId('account-token').blur();
      await expect(button(page)).toHaveAttribute('data-state', 'signed_in'); await closeDialog(page); await shot('signed-in');
      dialog = await openDialog(page); await expect(dialog.getByTestId('account-name')).toHaveText(name);
      await outlined(dialog.getByTestId('account-sign-out')); await outlined(dialog.getByRole('button', { name: 'Close', exact: true })); await shot('dialog-signed-in');
      await closeDialog(page);
      await openSyntheticCanvas(page); await headerFits(page); await shot('canvas-header');
      await page.getByRole('button', { name: 'Collapse GrainAtlas menu', exact: true }).click();
      await expect(button(page)).toHaveText('AE'); await outlined(button(page)); await headerFits(page); await shot('canvas-header-collapsed');
      mock.setMode('offline'); await openDialog(page);
      await expect(button(page)).toHaveAttribute('data-state', 'offline'); await closeDialog(page); await shot('offline');
      mock.setMode('expired'); await openDialog(page);
      await expect(button(page)).toHaveAttribute('data-state', 'expired'); await closeDialog(page); await shot('expired');
    });
    test('mocked desktop signed-out and signed-in dialogs', async ({ page }) => {
      await setup(page, { signedOut: true, theme }); await page.goto('/');
      await expect(button(page)).toBeVisible(); await desktopSignIn(page);
      const dialog = await openDialog(page);
      await expect(dialog.getByTestId('account-sign-in')).toBeFocused();
      await expect(dialog.getByTestId('account-token')).toHaveCount(0);
      await expect(dialog.getByRole('checkbox')).toHaveCount(0);
      await screenshot(page, theme, 'desktop-dialog-signed-out');
      await dialog.getByTestId('account-sign-in').click();
      await expect(button(page)).toHaveAttribute('data-state', 'signed_in');
      await expect(dialog.getByTestId('account-name')).toHaveText(name);
      await closeDialog(page); await openDialog(page);
      await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeFocused();
      await expect(dialog.getByTestId('account-state')).toHaveText('Signed in.');
      await expect(dialog.getByTestId('account-session')).toHaveCount(0);
      await expect(dialog.getByTestId('account-token')).toHaveCount(0);
      await expect(dialog.getByRole('checkbox')).toHaveCount(0);
      await screenshot(page, theme, 'desktop-dialog-signed-in');
    });
  });
}
