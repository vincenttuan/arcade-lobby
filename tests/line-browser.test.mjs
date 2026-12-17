import {test} from 'node:test';
import assert from 'node:assert/strict';
import {externalBrowserUrl,chromeBrowserUrl,openChromeFromLine,isLineBrowser,mountLineHandoff} from '../shared/line-browser.js';
const android='Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/130.0 Mobile Line/15.0';
const ios='Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Line/15.0';
const plain='https://vincenttuan.github.io/arcade-lobby/';
test('all three new entry paths stay on their own game and preserve query/hash',()=>{
  for(const game of ['arcade-lobby','golden-poker-5pk','golden-poker-7pk']){
    const url=new URL(externalBrowserUrl(`https://vincenttuan.github.io/${game}/?v=2#games`));
    assert.equal(url.pathname,`/${game}/`);assert.equal(url.searchParams.get('v'),'2');assert.equal(url.hash,'#games');assert.equal(url.searchParams.get('openExternalBrowser'),'1');
  }
});
test('Android requests Chrome with an encoded default-browser fallback',()=>{
  const url=chromeBrowserUrl(plain,android);assert.match(url,/^intent:\/\/vincenttuan.github.io\/arcade-lobby\/\?openExternalBrowser=1#Intent;/);assert.match(url,/package=com.android.chrome/);assert.ok(url.includes('S.browser_fallback_url='+encodeURIComponent(externalBrowserUrl(plain))));
});
test('iPhone uses Chrome HTTPS scheme',()=>assert.equal(chromeBrowserUrl(plain,ios),'googlechromes://vincenttuan.github.io/arcade-lobby/?openExternalBrowser=1'));
test('plain LINE URL attempts app handoff then marked HTTPS exactly once',()=>{
  const calls=[],timers=[];assert.equal(openChromeFromLine({userAgent:android,href:plain,navigate:u=>calls.push(u),schedule:(fn,ms)=>timers.push({fn,ms})}),true);
  assert.equal(calls.length,1);assert.equal(timers[0].ms,1500);timers[0].fn();assert.equal(calls[1],externalBrowserUrl(plain));
});
test('successful app switch suppresses fallback',()=>{let timer;const calls=[];openChromeFromLine({userAgent:ios,href:plain,navigate:u=>calls.push(u),schedule:fn=>timer=fn,isHidden:()=>true});timer();assert.equal(calls.length,1);});
test('existing marker prevents loops even if LINE remains open',()=>{assert.equal(openChromeFromLine({userAgent:android,href:externalBrowserUrl(plain),navigate:()=>assert.fail(),schedule:()=>assert.fail()}),false);});
test('normal browsers never redirect',()=>{for(const ua of ['Chrome/130','Safari/605.1','Firefox/130'])assert.equal(openChromeFromLine({userAgent:ua,href:plain,navigate:()=>assert.fail()}),false);assert.equal(mountLineHandoff({window:{navigator:{userAgent:'Safari/605.1'}},document:{}}),false);});
test('LINE desktop uses a single HTTPS handoff',()=>{const calls=[];openChromeFromLine({userAgent:'Line/9.0 Desktop',href:plain,navigate:u=>calls.push(u),schedule:()=>assert.fail()});assert.deepEqual(calls,[externalBrowserUrl(plain)]);});
test('blocked scheme still reaches HTTPS fallback',()=>{let timer;let attempts=0;openChromeFromLine({userAgent:ios,href:plain,navigate:()=>{attempts++;throw new Error('blocked');},schedule:fn=>timer=fn});assert.doesNotThrow(()=>timer());assert.equal(attempts,2);});
test('detect only actual LINE token and reject non-web handoff URLs',()=>{assert.equal(isLineBrowser('Line/15'),true);assert.equal(isLineBrowser('Offline/15'),false);assert.throws(()=>externalBrowserUrl('javascript:alert(1)'));});
