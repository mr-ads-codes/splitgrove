import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { publicAppUrl, shareMobilePdf } from '../../platform.mjs';
import { productionInviteUrl } from '../../public-links.mjs';

test('installed apps generate public Splitgrove links without exposing their local origin',()=>{
  for(const origin of ['https://splitgrove.localhost','capacitor://splitgrove.localhost']){
    assert.equal(publicAppUrl({pathname:'/',origin},true).href,'https://splitgrove.com/');
  }
  assert.equal(publicAppUrl({pathname:'/other/',origin:'https://example.invalid'},false).href,'https://example.invalid/other/');
});

test('native sharing accepts only a valid invitation on the production origin',()=>{
  const invite = 'invite='+'a03f'.repeat(16);
  assert.equal(productionInviteUrl(`https://splitgrove.com/#${invite}`),`https://splitgrove.com/#${invite}`);
  for(const url of [
    `https://mr-ads-codes.github.io/splitgrove/#${invite}`, `http://splitgrove.com/#${invite}`,
    `https://splitgrove.com.example.test/#${invite}`, `https://splitgrove.com/other#${invite}`,
    `https://splitgrove.com/?query=1#${invite}`, `https://user@splitgrove.com/#${invite}`,
    'https://splitgrove.com/#invite=bad'
  ]) assert.throws(()=>productionInviteUrl(url),/Invalid group invitation/);
});

test('release links to self-contained account and privacy request pages',async()=>{
  const html = await readFile(new URL('../../index.html',import.meta.url),'utf8');
  assert.equal(html.match(/href="account-deletion\.html"/g)?.length,3);
  assert.equal(html.match(/href="privacy\.html"/g)?.length,3);
  const deletion = await readFile(new URL('../play/web/account-deletion.html',import.meta.url),'utf8');
  assert.match(deletion,/mailto:info@vylmora\.com\?subject=Splitgrove%20account%20deletion%20request/);
  assert.match(deletion,/email address you use for Splitgrove/);
  assert.doesNotMatch(deletion,/<script|<form/);
});

test('the web browser never calls the native PDF plugin',async()=>{
  assert.equal(await shareMobilePdf(new Blob(), 'statement.pdf'),false);
});

test('native project uses the local bundle, no unrestricted origin or cleartext transport',async()=>{
  const dir=new URL('../',import.meta.url), read=file=>readFile(new URL(file,dir),'utf8');
  const config=JSON.parse(await read('capacitor.config.json'));
  assert.equal(config.webDir,'www');
  assert.equal(config.server.hostname,'splitgrove.localhost');
  assert.equal(config.server.cleartext,false);
  assert.equal(config.server.url,undefined);
  assert.equal(config.server.allowNavigation,undefined);
  assert.match(await read('android/variables.gradle'), /targetSdkVersion = 36/);
  assert.match(await read('android/app/src/main/AndroidManifest.xml'), /<uses-permission android:name="android.permission.INTERNET"/);
  assert.match(await read('ios/App/App/PrivacyInfo.xcprivacy'), /C617\.1/);
  assert.match(fileURLToPath(new URL('ios/App/App.xcodeproj/project.pbxproj',dir)),/\.pbxproj$/);
});
