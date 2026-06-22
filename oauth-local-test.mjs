import http from 'node:http';
import { URL } from 'node:url';

const defaultProviderBase = (process.env.FISHPI_OAUTH_PROVIDER || 'http://localhost:8080').replace(/\/$/, '');
const port = Number(process.env.OAUTH_TEST_PORT || 3100);
const defaultClientBase = (process.env.OAUTH_TEST_CLIENT || `http://localhost:${port}`).replace(/\/$/, '');
const requestedScope = process.env.OAUTH_TEST_SCOPE || 'profile.read points.read articles.read';

let tokenState = null;
let lastVerifyRaw = '';
let lastError = '';
let providerBase = defaultProviderBase;
let clientBase = defaultClientBase;

function normalizeBase(value, fallback) {
  const text = String(value || '').trim().replace(/\/$/, '');
  if (!/^https?:\/\/[^/]+/i.test(text)) {
    return fallback;
  }
  return text;
}

function buildLoginUrl() {
  const params = new URLSearchParams({
    'openid.ns': 'http://specs.openid.net/auth/2.0',
    'openid.mode': 'checkid_setup',
    'openid.return_to': `${clientBase}/callback`,
    'openid.realm': clientBase,
    'openid.claimed_id': 'http://specs.openid.net/auth/2.0/identifier_select',
    'openid.identity': 'http://specs.openid.net/auth/2.0/identifier_select',
    'fishpi.scope': requestedScope,
  });

  return `${providerBase}/openid/login?${params.toString()}`;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function parsePlainOpenId(text) {
  const result = {};
  for (const line of text.split(/\r?\n/)) {
    const index = line.indexOf(':');
    if (index <= 0) {
      continue;
    }
    result[line.slice(0, index)] = line.slice(index + 1);
  }
  return result;
}

function sendHtml(res, html) {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data, null, 2));
}

function redirectHome(res) {
  res.writeHead(302, { Location: '/' });
  res.end();
}

function redirectStart(res) {
  res.writeHead(302, { Location: '/start' });
  res.end();
}

function page() {
  const hasToken = Boolean(tokenState?.access_token);
  const tokenJson = hasToken
    ? JSON.stringify({
        scope: tokenState.scope,
        token_type: tokenState.token_type,
        expires_in: tokenState.expires_in,
        refresh_expires_in: tokenState.refresh_expires_in,
        access_token: tokenState.access_token,
        refresh_token: tokenState.refresh_token,
      }, null, 2)
    : '';

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>OAuth 本地测试</title>
  <style>
    body { margin: 32px; color: #172033; background: #f5f7fb; font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    main { max-width: 920px; margin: 0 auto; }
    h1 { margin: 0 0 16px; font-size: 24px; }
    h2 { margin: 22px 0 10px; font-size: 16px; }
    .panel { padding: 18px; border: 1px solid #e1e7f0; border-radius: 8px; background: #fff; box-shadow: 0 10px 26px rgba(26, 42, 68, .06); }
    .config { display: grid; grid-template-columns: 1fr 1fr auto; gap: 12px; align-items: end; }
    label { display: grid; gap: 6px; color: #4b5563; font-size: 13px; }
    input[type="url"] { box-sizing: border-box; width: 100%; height: 38px; padding: 0 10px; border: 1px solid #cfd8e6; border-radius: 6px; color: #172033; }
    .row { display: flex; flex-wrap: wrap; gap: 10px; margin: 16px 0 0; }
    a, button { padding: 9px 14px; border: 1px solid #2563eb; border-radius: 6px; background: #2563eb; color: #fff; font-weight: 600; line-height: 1; text-decoration: none; cursor: pointer; }
    a:hover, button:hover { filter: brightness(.96); }
    a.secondary, button.secondary { background: #fff; color: #2563eb; }
    a.ghost, button.ghost { border-color: #cfd8e6; background: #fff; color: #374151; }
    pre, textarea { box-sizing: border-box; width: 100%; padding: 12px; border: 1px solid #d1d8e4; border-radius: 8px; background: #fff; color: #111827; box-shadow: inset 0 1px 2px rgba(0, 0, 0, .03); }
    pre { min-height: 140px; white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word; }
    textarea { min-height: 220px; white-space: pre-wrap; overflow-wrap: anywhere; font-family: ui-monospace, SFMono-Regular, Consolas, monospace; resize: vertical; }
    .muted { color: #6b7280; font-size: 14px; }
    .error { color: #b91c1c; }
    @media (max-width: 760px) { body { margin: 16px; } .config { grid-template-columns: 1fr; } }
  </style>
</head>
<body>
<main>
  <h1>OAuth 本地测试</h1>
  <section class="panel">
    <form class="config" action="/start" method="get">
      <label>
        服务端
        <input type="url" name="provider" value="${escapeHtml(providerBase)}">
      </label>
      <label>
        回调
        <input type="url" name="client" value="${escapeHtml(clientBase)}">
      </label>
      <button type="submit">授权</button>
    </form>
    <div class="muted" style="margin-top: 10px">回调地址：${escapeHtml(`${clientBase}/callback`)}</div>
    <div class="row">
      <button class="secondary" onclick="callApi('/refresh')">续签</button>
      <button class="secondary" onclick="callApi('/resource/profile')">用户</button>
      <button class="secondary" onclick="callApi('/resource/points?p=1&size=20')">积分</button>
      <button class="secondary" onclick="callApi('/resource/articles?p=1&size=20')">发帖</button>
      <a class="ghost" href="/clear">清空</a>
    </div>
  </section>
  ${lastError ? `<p class="error">${escapeHtml(lastError)}</p>` : ''}
  <h2>令牌</h2>
  <textarea readonly>${escapeHtml(tokenJson)}</textarea>
  <h2>结果</h2>
  <pre id="output">${escapeHtml(lastVerifyRaw || '等待操作')}</pre>
</main>
<script>
async function callApi(path) {
  const output = document.getElementById('output');
  output.textContent = '请求中...';
  try {
    const res = await fetch(path, { method: path === '/refresh' ? 'POST' : 'GET' });
    output.textContent = JSON.stringify(await res.json(), null, 2);
    if (path === '/refresh' && res.ok) {
      setTimeout(() => location.href = '/', 400);
    }
  } catch (err) {
    output.textContent = String(err);
  }
}
</script>
</body>
</html>`;
}

async function handleCallback(req, res, url) {
  if (url.searchParams.has('error')) {
    lastError = url.searchParams.get('error') || '授权失败';
    redirectHome(res);
    return;
  }

  const verifyPayload = {};
  for (const [key, value] of url.searchParams.entries()) {
    if (key.startsWith('openid.')) {
      verifyPayload[key] = value;
    }
  }
  verifyPayload['openid.mode'] = 'check_authentication';

  const verifyRes = await fetch(`${providerBase}/openid/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(verifyPayload),
  });
  lastVerifyRaw = await verifyRes.text();
  const parsed = parsePlainOpenId(lastVerifyRaw);

  if (parsed.is_valid !== 'true') {
    lastError = '验证失败';
    tokenState = null;
  } else {
    lastError = '';
    tokenState = parsed;
  }

  redirectHome(res);
}

async function proxyResource(res, path) {
  if (!tokenState?.access_token) {
    sendJson(res, 401, { code: -1, msg: '未授权' });
    return;
  }

  const upstream = await fetch(`${providerBase}${path}`, {
    headers: { Authorization: `Bearer ${tokenState.access_token}` },
  });
  const text = await upstream.text();
  try {
    sendJson(res, upstream.status, JSON.parse(text));
  } catch {
    sendJson(res, upstream.status, { raw: text });
  }
}

async function refreshToken(res) {
  if (!tokenState?.refresh_token) {
    sendJson(res, 401, { code: -1, msg: '未授权' });
    return;
  }

  const upstream = await fetch(`${providerBase}/openid/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'refresh_token',
      refresh_token: tokenState.refresh_token,
    }),
  });
  const data = await upstream.json();
  if (data.code === 0 && data.data) {
    tokenState = {
      ...tokenState,
      scope: data.data.scope,
      token_type: data.data.token_type,
      access_token: data.data.access_token,
      expires_in: data.data.expires_in,
      refresh_token: data.data.refresh_token,
      refresh_expires_in: data.data.refresh_expires_in,
    };
  }
  sendJson(res, upstream.status, data);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, clientBase);
    if (url.pathname === '/') {
      sendHtml(res, page());
      return;
    }
    if (url.pathname === '/start') {
      providerBase = normalizeBase(url.searchParams.get('provider'), defaultProviderBase);
      clientBase = normalizeBase(url.searchParams.get('client'), defaultClientBase);
      tokenState = null;
      lastVerifyRaw = '';
      lastError = '';
      res.writeHead(302, { Location: buildLoginUrl() });
      res.end();
      return;
    }
    if (url.pathname === '/callback') {
      await handleCallback(req, res, url);
      return;
    }
    if (url.pathname === '/refresh') {
      await refreshToken(res);
      return;
    }
    if (url.pathname === '/resource/profile') {
      await proxyResource(res, '/openid/user/profile');
      return;
    }
    if (url.pathname === '/resource/points') {
      await proxyResource(res, `/openid/user/points${url.search}`);
      return;
    }
    if (url.pathname === '/resource/articles') {
      await proxyResource(res, `/openid/user/articles${url.search}`);
      return;
    }
    if (url.pathname === '/clear') {
      tokenState = null;
      lastVerifyRaw = '';
      lastError = '';
      redirectHome(res);
      return;
    }

    sendJson(res, 404, { code: -1, msg: 'Not found' });
  } catch (err) {
    sendJson(res, 500, { code: -1, msg: String(err?.stack || err) });
  }
});

server.listen(port, () => {
  console.log(`OAuth test server: ${clientBase}`);
  console.log(`Provider: ${providerBase}`);
  console.log(`Scope: ${requestedScope}`);
});
