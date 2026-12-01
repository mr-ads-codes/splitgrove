export const usernamePattern = /^[a-z0-9_]{3,24}$/;
export function normalizeUsername(value) { return String(value).trim().toLowerCase(); }
export function loginIdentifier(value) {
  const input = String(value).trim();
  if (input.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input)) return { email: input.toLowerCase() };
  const username = normalizeUsername(input);
  return usernamePattern.test(username) ? { username } : null;
}
export function hasAuthConfig({ url, publishableKey }) {
  return /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(url) && /^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey);
}
export function isEmailAction(view) {
  return ['signup','forgot','resend'].includes(view);
}
export function authActionMode(view, clientReady, emailDeliveryEnabled) {
  if (isEmailAction(view) && emailDeliveryEnabled !== true) return 'email-unavailable';
  return clientReady ? 'live' : 'unavailable';
}
