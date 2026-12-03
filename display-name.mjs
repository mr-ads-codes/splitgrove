export const displayNameMax = 80;
export const displayNameError = 'Enter a name of 1 to 80 characters.';
export function normalizeDisplayName(value) {
  if (typeof value !== 'string' || Array.from(value).length > 240 ||
      /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/u.test(value)) return null;
  const name=value.replace(/[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]+/gu,' ').replace(/^ | $/g,'');
  return name && Array.from(name).length <= displayNameMax ? name : null;
}
