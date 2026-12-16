import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { authConfig } from '../auth-config.mjs';
import { productionLinkForLegacyUrl } from '../staging-routing.mjs';

const page = 'https://mr-ads-codes.github.io/splitgrove/';
const code = 'a'.repeat(64);
test('legacy invites and email links move to the fixed official domain', () => {
  assert.equal(productionLinkForLegacyUrl(page + '#invite=' + code),'https://splitgrove.com/#invite=' + code);
  for (const view of ['verify','recovery']) {
    const suffix = '?view=' + view + '#token_hash=' + code;
    assert.equal(productionLinkForLegacyUrl(page + suffix),'https://splitgrove.com/' + suffix);
  }
});
test('stage links stay on Github and unrecognized values are ignored', () => {
  for (const value of [page,page+'?channel=testing#invite='+code,page+'?channel=testing&view=recovery#token_hash='+code,page+'?view=verify#token_hash=invalid','https://wrong.example/?view=recovery#token_hash='+code]) {
    assert.equal(productionLinkForLegacyUrl(value),null);
  }
});
test('signup and reset links in older mobile apps still reach the live site', () => {
  for (const view of ['signup','forgot','resend']) {
    assert.equal(productionLinkForLegacyUrl(page+'?view='+view),'https://splitgrove.com/?view='+view);
    assert.equal(productionLinkForLegacyUrl(page+'?channel=testing&view='+view),null);
  }
});
test('GitHub’s production-independent config only connects to the test project', async () => {
  const index = await readFile(new URL('../index.html',import.meta.url),'utf8');
  assert.equal(authConfig.environment,'testing');
  assert.equal(authConfig.emailDeliveryEnabled,false);
  assert.equal(authConfig.url,'https://bdckpnqwlzndeoboggjm.supabase.co');
  assert.deepEqual([...index.matchAll(/https:\/\/[a-z0-9-]+\.supabase\.co/g)].map(m=>m[0]),[authConfig.url]);
  assert.match(index,/name="robots" content="noindex,nofollow"/);
});
