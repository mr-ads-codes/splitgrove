export const nativeApp = globalThis.Capacitor?.isNativePlatform?.() === true;
const splitgroveSite = 'https://mr-ads-codes.github.io/splitgrove/';

// Email and invitation links must always be usable outside the installed app.
export function publicAppUrl(page = globalThis.location, installed = nativeApp) {
  return new URL(installed ? splitgroveSite : page.pathname,
    installed ? splitgroveSite : page.origin);
}
export async function shareMobilePdf(blob, filename) {
  if (!nativeApp) return false;
  const {sharePdf} = await import('./native-bridge.mjs');
  await sharePdf(blob, filename);
  return true;
}
export async function shareMobileInvite(url) {
  if (!nativeApp) return;
  const {shareInvite} = await import('./native-bridge.mjs');
  await shareInvite(url);
}
