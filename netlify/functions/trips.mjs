import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { getStore } from '@netlify/blobs';

const ID_PATTERN = /^(?:[A-Za-z0-9_-]{12}|[A-Za-z0-9_-]{16}|[a-f0-9]{32})$/;
const TOKEN_PATTERN = /^[a-f0-9]{64}$/;
const CODE_PATTERN = /^[A-HJ-NP-Z2-9]{12}$/;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode = () => Array.from(randomBytes(12), byte => CODE_ALPHABET[byte & 31]).join('');
const MAX_BODY_BYTES = 512_000;
const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
});

function validTrip(data) {
  return !!(data && typeof data === 'object' && data.version === 1 &&
    data.trip && typeof data.trip === 'object' &&
    ['flights', 'days', 'expenses', 'tasks', 'notices', 'places'].every(key =>
      Array.isArray(data[key]) && data[key].length <= 2000));
}

async function readBody(request) {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) return null;
  if (Number(request.headers.get('content-length')) > MAX_BODY_BYTES) return null;
  const body = await request.text();
  if (new TextEncoder().encode(body).length > MAX_BODY_BYTES) return null;
  try { return JSON.parse(body); } catch { return null; }
}

const digest = token => createHash('sha256').update(token).digest('hex');
function authorized(token, savedHash) {
  if (!TOKEN_PATTERN.test(token || '') || !TOKEN_PATTERN.test(savedHash || '')) return false;
  return timingSafeEqual(Buffer.from(digest(token), 'hex'), Buffer.from(savedHash, 'hex'));
}
function codeAuthorized(code, savedHash) {
  const normalized = String(code || '').trim().toUpperCase().replace(/[\s-]/g, '');
  if (!CODE_PATTERN.test(normalized) || !TOKEN_PATTERN.test(savedHash || '')) return false;
  return timingSafeEqual(Buffer.from(digest(normalized), 'hex'), Buffer.from(savedHash, 'hex'));
}

export function createHandler(storeFactory = () => getStore({ name: 'travel-plans', consistency: 'strong' })) {
  return async request => {
    try {
      const method = request.method.toUpperCase();
      const store = storeFactory();
      if (method === 'GET') {
        const id = new URL(request.url).searchParams.get('id');
        if (!ID_PATTERN.test(id || '')) return json({ error: '分享链接无效。' }, 400);
        const entry = await store.getWithMetadata(id, { type: 'json', consistency: 'strong' });
        return entry ? json({ trip: entry.data.trip, revision: entry.data.revision || entry.etag || 'legacy' }) : json({ error: '未找到这份行程。' }, 404);
      }
      if (method === 'POST') {
        const body = await readBody(request);
        if (!validTrip(body?.trip)) return json({ error: '行程数据无效或过大。' }, 400);
        const id = randomBytes(9).toString('base64url');
        const token = randomBytes(32).toString('hex');
        const revision = randomBytes(16).toString('hex');
        const created = await store.setJSON(id, { trip: body.trip, ownerHash: digest(token), revision }, { onlyIfNew: true });
        if (!created.modified) return json({ error: '生成链接失败，请重试。' }, 503);
        return json({ id, token, revision }, 201);
      }
      if (method === 'PUT') {
        const body = await readBody(request);
        if (!ID_PATTERN.test(body?.id || '') || !validTrip(body?.trip))
          return json({ error: '行程数据无效或过大。' }, 400);
        const entry = await store.getWithMetadata(body.id, { type: 'json', consistency: 'strong' });
        if (!entry) return json({ error: '未找到这份行程。' }, 404);
        if (!authorized(body.token, entry.data.ownerHash) && !codeAuthorized(body.code, entry.data.collaboratorHash)) return json({ error: '没有编辑权限。' }, 403);
        if (!body.revision || body.revision !== (entry.data.revision || entry.etag || 'legacy')) return json({ error: '云端已有更新，请先加载最新版本。' }, 409);
        const revision = randomBytes(16).toString('hex');
        const result = await store.setJSON(body.id, { ...entry.data, trip: body.trip, revision }, entry.etag ? { onlyIfMatch: entry.etag } : {});
        return result.modified ? json({ ok: true, revision }) : json({ error: '云端已有更新，请先加载最新版本。' }, 409);
      }
      if (method === 'PATCH') {
        const body = await readBody(request);
        if (!ID_PATTERN.test(body?.id || '')) return json({ error: '分享链接无效。' }, 400);
        const entry = await store.getWithMetadata(body.id, { type: 'json', consistency: 'strong' });
        if (!entry) return json({ error: '未找到这份行程。' }, 404);
        if (body.action === 'join') return codeAuthorized(body.code, entry.data.collaboratorHash) ? json({ ok: true }) : json({ error: '协作码无效。' }, 403);
        if (body.action === 'invite') {
          if (!authorized(body.token, entry.data.ownerHash)) return json({ error: '只有创建者可以生成协作码。' }, 403);
          if (!body.revision || body.revision !== (entry.data.revision || entry.etag || 'legacy')) return json({ error: '云端已有更新，请先加载最新版本。' }, 409);
          const code = newCode();
          const revision = randomBytes(16).toString('hex');
          const result = await store.setJSON(body.id, { ...entry.data, collaboratorHash: digest(code), revision }, entry.etag ? { onlyIfMatch: entry.etag } : {});
          return result.modified ? json({ code, revision }) : json({ error: '云端已有更新，请重试。' }, 409);
        }
        return json({ error: '不支持此操作。' }, 400);
      }
      return json({ error: '不支持此操作。' }, 405);
    } catch {
      return json({ error: '云端暂不可用，请稍后重试。' }, 503);
    }
  };
}

export default createHandler();
