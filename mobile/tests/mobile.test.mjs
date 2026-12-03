import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { publicAppUrl, shareMobilePdf } from '../../platform.mjs';

test('installed apps generate public Splitgrove links without exposing their local origin',()=>{
  for(const origin of ['https://splitgrove.localhost','capacitor://splitgrove.localhost']){
    assert.equal(publicAppUrl({pathname:'/',origin},true).href,'https://mr-ads-codes.github.io/splitgrove/');
  }
  assert.equal(publicAppUrl({pathname:'/other/',origin:'https://example.invalid'},false).href,'https://example.invalid/other/');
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
