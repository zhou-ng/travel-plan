import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, statSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const dist=new URL('../dist/',import.meta.url);
function worker(){
  const events={},location=new URL('https://test.invalid/plan/sw.js');
  const keys=new Set();
  const cache={
    addAll:async requests=>requests.forEach(req=>keys.add(req.path)),
    match:async key=>keys.has(key)?key:null
  };
  const scope={
    self:{addEventListener:(name,fn)=>events[name]=fn,location,skipWaiting(){}},
    Request:class {constructor(path){this.path=path}},
    caches:{open:async()=>cache},fetch:async()=>{throw Error('offline')},
    URL,AbortController,Response,setTimeout,clearTimeout
  };
  runInNewContext(readFileSync(new URL('sw.js',dist),'utf8'),scope);
  return {
    keys,
    install(){let done;events.install({waitUntil(p){done=p}});return done},
    request(path,mode='cors',method='GET'){
      let result;
      events.fetch({request:{method,mode,url:new URL(path,location).href},respondWith(p){result=p}});
      return result;
    }
  };
}

test('the offline installation contains every local dependency, manifest icon and no missing files',async()=>{
  const sw=worker();
  await sw.install();
  for(const path of sw.keys){
    const file=new URL(path==='./'?'index.html':path,dist);
    assert.ok(statSync(file).size>0,path);
    if(path.endsWith('.js'))new Function(readFileSync(file,'utf8'));
  }
  const html=readFileSync(new URL('index.html',dist),'utf8');
  const assets=[...html.matchAll(/<(?:script|link)\s[^>]*?(?:src|href)="([^"]+)"/g)].map(m=>m[1]);
  const manifest=JSON.parse(readFileSync(new URL('manifest.webmanifest',dist)));
  for(const path of [...assets,...manifest.icons.map(icon=>icon.src)]){
    assert.ok(sw.keys.has('./'+path.replace(/^\.\//,'')),path);
  }
});
test('offline refresh uses the shell for shared links and excludes API calls and third-party maps',async()=>{
  const sw=worker();
  await sw.install();
  assert.equal(await sw.request('./?trip=test1234abcd','navigate'),'./index.html');
  assert.equal(await sw.request('./place-search.js'),'./place-search.js');
  assert.equal(sw.request('/.netlify/functions/trips?id=test1234abcd'),undefined);
  assert.equal(sw.request('https://tile.openstreetmap.org/0/0/0.png'),undefined);
  assert.equal(sw.request('./index.html','cors','POST'),undefined);
});
