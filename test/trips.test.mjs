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
  const invited = await handler(request('PATCH', { action: 'invite', id, token, revision: ownerRevision }));
  assert.equal(invited.status, 200);
  const { code, revision } = await invited.json();
  assert.match(code, /^[A-HJ-NP-Z2-9]{12}$/);
  assert.equal((await handler(request('PATCH', { action: 'join', id, code }))).status, 200);
  assert.equal((await handler(request('PATCH', { action: 'join', id, code: '0'.repeat(32) }))).status, 403);
  const stale = await handler(request('PUT', { id, code, revision: ownerRevision, trip: sample() }));
  assert.equal(stale.status, 409);
  const sectionOrder = ['map','tasks','days','flights','notices'];
  const collaboratorUpdate = await handler(request('PUT', { id, code, revision, trip: { ...savedTrip, sectionOrder } }));
  assert.equal(collaboratorUpdate.status, 200);
  const afterReorder = await (await handler(request('GET', null, id))).json();
  assert.deepEqual(afterReorder.trip, { ...savedTrip, sectionOrder });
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

test('previous 32-character trip links still open, but previous collaboration codes cannot edit', async () => {
  const id = 'a'.repeat(32);
  const code = 'b'.repeat(32);
  const record = { trip: sample(), revision: 'old', ownerHash: '0'.repeat(64), collaboratorHash: createHash('sha256').update(code).digest('hex') };
  const handler = createHandler(() => ({ getWithMetadata: async key => key === id ? { data: record, etag: '"old"' } : null }));
  assert.equal((await handler(request('GET', null, id))).status, 200);
  assert.equal((await handler(request('PATCH', { action: 'join', id, code }))).status, 403);
});
