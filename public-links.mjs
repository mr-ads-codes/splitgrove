export const productionSite = 'https://splitgrove.com/';

export function productionInviteUrl(value) {
  const url = new URL(value);
  if (url.origin !== new URL(productionSite).origin || url.pathname !== '/' ||
      !/^#invite=[0-9a-f]{64}$/.test(url.hash) || url.search || url.username || url.password) {
    throw new Error('Invalid group invitation.');
  }
  return url.href;
}
