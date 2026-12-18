import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createHandler } from '../netlify/functions/trips.mjs';

const sample = () => ({ version: 1, trip: { title: '南岛旅行计划' }, flights: [], days: [], expenses: [], tasks: [], notices: [], places: [] });
const request = (method, data, id) => new Request(`https://example.net/.netlify/functions/trips${id ? `?id=${id}` : ''}`, {
  method,
  headers: data ? { 'Content-Type': 'application/json' } : {},
  body: data ? JSON.stringify(data) : undefined
});

test('share links read the trip but never expose the edit token', async () => {
  const records = new Map();
  const handler = createHandler(() => ({
    getWithMetadata: async id => records.has(id) ? { data: records.get(id).data, etag: records.get(id).etag } : null,
    setJSON: async (id, value, options = {}) => {
      const prior = records.get(id);
      if ((options.onlyIfNew && prior) || (options.onlyIfMatch && prior?.etag !== options.onlyIfMatch)) return { modified: false };
      const etag = `"${(Number(prior?.etag?.replaceAll('"', '') || 0) + 1)}"`;
      records.set(id, { data: value, etag });
      return { modified: true, etag };
    }
  }));
  const initial = { ...sample(), sectionOrder: ['days','map','notices','flights','tasks'] };
  const created = await handler(request('POST', { trip: initial }));
  assert.equal(created.status, 201);
  const { id, token } = await created.json();
  assert.match(id, /^[A-Za-z0-9_-]{12}$/);
  assert.match(token, /^[a-f0-9]{64}$/);
  assert.notEqual(records.get(id).data.ownerHash, token);

  const viewed = await handler(request('GET', null, id));
  assert.equal(viewed.status, 200);
  const viewedData = await viewed.json();
  assert.deepEqual(viewedData.trip, initial);
  assert.match(viewedData.revision, /^[a-f0-9]{32}$/);

  const denied = await handler(request('PUT', { id, token: '0'.repeat(64), trip: { ...sample(), trip: { title: '篡改' } } }));
  assert.equal(denied.status, 403);
  assert.equal(records.get(id).data.trip.trip.title, '南岛旅行计划');

  const flights = [{ id: 'outbound', completed: true, completedOrder: 2 }, { id: 'return' }, { id: 'rail', transportMode: 'train', flightNo: 'G123', completed: true, completedOrder: 1 }];
  const updated = await handler(request('PUT', { id, token, revision: viewedData.revision, trip: { ...sample(), trip: { title: '已更新' }, flights } }));
  assert.equal(updated.status, 200);
  const reopened = await handler(request('GET', null, id));
  const savedTrip = (await reopened.json()).trip;
  assert.equal(savedTrip.trip.title, '已更新');
  assert.deepEqual(savedTrip.flights, flights);

  const afterOwnerSave = await handler(request('GET', null, id));
  const ownerRevision = (await afterOwnerSave.json()).revision;
  const patch = (action, fields={}) => handler(request('PATCH', { action, id, ...fields }));
  const manage = async (action='members', fields={}) => {
    const response=await patch(action,{token,...fields});
    assert.equal(response.status,200);
    return response.json();
  };
  const {invite,members}=await manage();
  assert.deepEqual(members,[]);
  assert.match(invite,/^[A-Za-z0-9_-]{22}$/);
  assert.equal((await manage()).invite,invite);
  assert.equal((await patch('members')).status,403);
  assert.equal((await patch('join',{invite,name:'  '})).status,400);
  assert.equal((await patch('join',{invite:'wrong',name:'test'})).status,403);
  const join=async (name,invitation=invite)=>{
    const response=await patch('join',{name,invite:invitation});
    assert.equal(response.status,200);
    return (await response.json()).memberToken;
  };
  const first=await join('小林');
  const second=await join('电脑');
  assert.notEqual(first,second);
  assert.match(first,/^[a-f0-9]{64}$/);
  const list=await manage();
  assert.deepEqual(list.members.map(m=>m.name),['小林','电脑']);
  assert.equal(list.members[0].hash,undefined);
  for(const secret of [first,second,token,invite])assert.ok(!JSON.stringify(records.get(id)).includes(secret));
  const publicData=await (await handler(request('GET',null,id))).json();
  assert.deepEqual(Object.keys(publicData).sort(),['revision','trip']);
  assert.equal(publicData.revision,ownerRevision);
  for(const action of ['members','reset','remove']){
    assert.equal((await patch(action,{token:first,memberId:list.members[0].id})).status,403);
  }
  const save=(credential,revision=ownerRevision,trip=savedTrip)=>handler(request('PUT',{id,revision,trip,...credential}));
  assert.equal((await save({invite})).status,403);
  assert.equal((await save({memberToken:first},'stale')).status,409);
  const reset=await manage('reset');
  assert.notEqual(reset.invite,invite);
  assert.equal((await patch('join',{name:'迟到',invite})).status,403);
  const sectionOrder=['map','tasks','days','flights','notices'];
  const changed={...savedTrip,sectionOrder};
  const saved=await save({memberToken:first},ownerRevision,changed);
  assert.equal(saved.status,200);
  const {revision}=await saved.json();
  const removed=await manage('remove',{memberId:list.members[0].id});
  assert.deepEqual(removed.members.map(m=>m.name),['电脑']);
  assert.notEqual(removed.invite,reset.invite);
  assert.equal((await patch('join',{name:'迟到',invite:reset.invite})).status,403);
  assert.equal((await save({memberToken:first},revision)).status,403);
  for(const [credential,expected] of [[first,false],[second,true]]){
    const read=request('GET',null,id);
    read.headers.set('X-Trip-Member',credential);
    const result=await (await handler(read)).json();
    assert.equal(result.canEdit,expected);
    assert.deepEqual(result.trip,changed);
  }
  assert.equal((await save({memberToken:second},revision,changed)).status,200);
  const third=await join('新设备',removed.invite);
  assert.notEqual(third,first);
  const separate = await (await handler(request('POST', { trip: sample() }))).json();
  const other = await (await handler(request('GET', null, separate.id))).json();
  assert.deepEqual(other.trip, sample());
});

test('rejects malformed ids and malformed trip data', async () => {
  const handler = createHandler(() => ({ getWithMetadata: async () => null, setJSON: async () => ({ etag: '"1"' }) }));
  assert.equal((await handler(request('GET', null, '../bad'))).status, 400);
  assert.equal((await handler(request('POST', { trip: { version: 1 } }))).status, 400);
  assert.equal((await handler(request('GET', null, '0'.repeat(32)))).status, 404);
});

test('existing trip links open but legacy collaboration codes cannot join or save', async () => {
  const id = 'a'.repeat(32);
  const code = 'B'.repeat(12);
  const record = { trip: sample(), revision: 'old', ownerHash: '0'.repeat(64), collaboratorHash: createHash('sha256').update(code).digest('hex') };
  const handler = createHandler(() => ({ getWithMetadata: async key => key === id ? { data: record, etag: '"old"' } : null }));
  assert.equal((await handler(request('GET', null, id))).status, 200);
  assert.equal((await handler(request('PATCH', { action: 'join', id, code, name:'old' }))).status, 403);
  assert.equal((await handler(request('PUT', {id,revision:'old',trip:sample(),code}))).status,403);
});

test('invite management retries against the latest trip without overwriting concurrent edits',async()=>{
  const token='a'.repeat(64);
  let attempts=0;
  const data={trip:sample(),ownerHash:createHash('sha256').update(token).digest('hex'),revision:'before'};
  const handler=createHandler(()=>({
    getWithMetadata:async()=>({data:structuredClone(data),etag:data.revision}),
    setJSON:async(id,updated,options)=>{
      attempts++;
      if(attempts===1){
        data.revision='after';
        data.trip.trip.title='updated';
        return {modified:false};
      }
      assert.equal(options.onlyIfMatch,'after');
      assert.equal(updated.trip.trip.title,'updated');
      assert.equal(updated.revision,'after');
      return {modified:true};
    }
  }));
  const result=await handler(request('PATCH',{action:'members',id:'a'.repeat(12),token}));
  assert.equal(result.status,200);
  assert.equal(attempts,2);
});
