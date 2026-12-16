const productionUrl = 'https://splitgrove.com/';
const stagingHost = 'mr-ads-codes.github.io';
const stagingPath = '/splitgrove/';
const opaque = /^[a-z0-9_-]{20,256}$/i;

export function productionLinkForLegacyUrl(rawUrl) {
  const current = new URL(rawUrl);
  if (current.hostname !== stagingHost || current.pathname !== stagingPath ||
      current.searchParams.get('channel') === 'testing') return null;
  const next = new URL(productionUrl);
  const fragment = new URLSearchParams(current.hash.slice(1));
  const view = current.searchParams.get('view');
  const token = fragment.get('token_hash');
  const viewCode = current.searchParams.get('code');
  const invite = fragment.get('invite');
  // Existing mobile builds use the old web address for public account tasks.
  if (['signup','forgot','resend'].includes(view)) {
    next.searchParams.set('view',view);
    return next.href;
  }
  if (['verify','recovery'].includes(view) && (opaque.test(token ?? '') || opaque.test(viewCode ?? ''))) {
    next.searchParams.set('view',view);
    if (opaque.test(token ?? '')) next.hash = new URLSearchParams({token_hash:token}).toString();
    else next.searchParams.set('code',viewCode);
    return next.href;
  }
  if (/^[a-f0-9]{64}$/i.test(invite ?? '')) {
    next.hash = new URLSearchParams({invite}).toString();
    return next.href;
  }
  return null;
}
