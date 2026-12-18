import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { getStore } from '@netlify/blobs';

const ID_PATTERN = /^(?:[A-Za-z0-9_-]{12}|[A-Za-z0-9_-]{16}|[a-f0-9]{32})$/;
const TOKEN_PATTERN = /^[a-f0-9]{64}$/;
const INVITE_PATTERN = /^[A-Za-z0-9_-]{22}$/;
// Only the owner can recover the current invitation. Store no usable credentials.
function invitation(token, salt) {
  return createHmac('sha256', token).update('travel-invite:' + salt).digest().subarray(0,16).toString('base64url');
}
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
function authorized(token, savedHash, pattern = TOKEN_PATTERN) {
  if (typeof token !== 'string' || !pattern.test(token) || !TOKEN_PATTERN.test(savedHash || '')) return false;
  return timingSafeEqual(Buffer.from(digest(token), 'hex'), Buffer.from(savedHash, 'hex'));
}
function isMember(data, token) {
  return !!token && !!data.members?.some(member => authorized(token, member.hash));
}

async function changeAccess(store, body) {
  const { action, id, token } = body;
  // Membership is independent of the itinerary revision. CAS still protects simultaneous writes.
  for (let attempt = 0; attempt < 3; attempt++) {
    const entry = await store.getWithMetadata(id, { type: 'json', consistency: 'strong' });
    if (!entry) return json({ error: '未找到这份行程。' }, 404);
    const { trip, ownerHash, revision, inviteNonce, inviteHash, members = [] } = entry.data;
    const data = { trip, ownerHash, revision: revision || entry.etag || 'legacy', inviteNonce, inviteHash, members };
    let response;
    if (action === 'join') {
      if (!authorized(body.invite, inviteHash, INVITE_PATTERN)) return json({ error: '邀请已失效，请向创建者索取新的邀请链接。' }, 403);
      const name = typeof body.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : '';
      if (!name || name.length > 20) return json({ error: '请输入 1 至 20 个字符的昵称。' }, 400);
      if (members.length >= 100) return json({ error: '成员已满，请联系创建者清理旧设备。' }, 409);
      const memberToken = randomBytes(32).toString('hex');
      const member = { id: randomBytes(9).toString('base64url'), name, joinedAt: Date.now() };
      data.members = [...members, { ...member, hash: digest(memberToken) }];
      response = { memberToken, name };
    } else {
      if (!['members','reset','remove'].includes(action)) return json({ error: '不支持此操作。' }, 400);
      if (!authorized(token, ownerHash)) return json({ error: '只有创建者可以管理协作。' }, 403);
      if (action === 'remove') {
        data.members = members.filter(m => m.id !== body.memberId);
        if (data.members.length === members.length) return json({ error: '成员已移除，请刷新列表。' }, 404);
      }
      const rotate = !inviteNonce || action !== 'members';
      if (rotate) data.inviteNonce = randomBytes(16).toString('hex');
      const invite = invitation(token, data.inviteNonce);
      response = { invite, members: data.members.map(({id,name,joinedAt}) => ({id,name,joinedAt})) };
      if (!rotate) return json(response);
      data.inviteHash = digest(invite);
    }
    const result = await store.setJSON(id, data, { onlyIfMatch: entry.etag });
    if (result.modified) return json(response);
  }
  return json({ error: '协作列表有更新，请重试。' }, 409);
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
        const memberToken = request.headers.get('X-Trip-Member');
        return entry ? json({ trip: entry.data.trip, ...(memberToken ? { canEdit: isMember(entry.data, memberToken) } : {}), revision: entry.data.revision || entry.etag || 'legacy' }) : json({ error: '未找到这份行程。' }, 404);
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
        if (!authorized(body.token, entry.data.ownerHash) && !isMember(entry.data, body.memberToken)) return json({ error: '没有编辑权限。' }, 403);
        if (!body.revision || body.revision !== (entry.data.revision || entry.etag || 'legacy')) return json({ error: '云端已有更新，请先加载最新版本。' }, 409);
        const revision = randomBytes(16).toString('hex');
        const result = await store.setJSON(body.id, { ...entry.data, trip: body.trip, revision }, entry.etag ? { onlyIfMatch: entry.etag } : {});
        return result.modified ? json({ ok: true, revision }) : json({ error: '云端已有更新，请先加载最新版本。' }, 409);
      }
      if (method === 'PATCH') {
        const body = await readBody(request);
        if (!ID_PATTERN.test(body?.id || '')) return json({ error: '分享链接无效。' }, 400);
        return await changeAccess(store, body);
      }
      return json({ error: '不支持此操作。' }, 405);
    } catch {
      return json({ error: '云端暂不可用，请稍后重试。' }, 503);
    }
  };
}

export default createHandler();
