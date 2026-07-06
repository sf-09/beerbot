// Optional secure proxy for posting to Discord.
// Deploy path (from your site): /.netlify/functions/discord
//
// WHY: posting from the browser exposes your webhook URL to anyone who opens
// devtools, and Discord's CORS headers aren't guaranteed on every domain.
// Routing through this function keeps the webhook server-side and avoids CORS.
//
// SETUP:
//   1. Put this file at  netlify/functions/discord.js  in your repo.
//   2. In Netlify: Site settings -> Environment variables -> add
//        DISCORD_WEBHOOK_URL = https://discord.com/api/webhooks/xxx/yyy
//   3. In the app, save the webhook field as:  /.netlify/functions/discord
//      (the app will POST its message JSON there instead of straight to Discord)
//
// The function ignores any webhook sent from the client and uses only the
// env var, so the real URL never travels to the browser.

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: 'Method Not Allowed' };
  }

  const webhook = process.env.DISCORD_WEBHOOK_URL;
  if (!webhook) {
    return { statusCode: 500, body: 'DISCORD_WEBHOOK_URL is not set' };
  }

  let payload;
  try {
    payload = JSON.parse(event.body || '{}');
  } catch (e) {
    return { statusCode: 400, body: 'Invalid JSON body' };
  }

  // Only forward the fields Discord accepts for a simple message.
  const body = {
    content: String(payload.content || '').slice(0, 2000),
    username: payload.username ? String(payload.username).slice(0, 80) : 'BeerBot'
  };
  if (!body.content) {
    return { statusCode: 400, body: 'content is required' };
  }

  try {
    let res;
    if (payload.photo && payload.photo.data) {
      // photo travels as base64 JSON from the app; rebuild Discord's multipart here
      if (String(payload.photo.data).length > 5.5 * 1024 * 1024) {
        return { statusCode: 413, body: 'photo too large' };
      }
      const buf = Buffer.from(String(payload.photo.data), 'base64');
      const fd = new FormData();
      fd.append('payload_json', JSON.stringify(body));
      fd.append('files[0]', new Blob([buf], { type: payload.photo.type || 'image/jpeg' }), String(payload.photo.name || 'photo.jpg').slice(0, 100));
      res = await fetch(webhook, { method: 'POST', body: fd });
    } else {
      res = await fetch(webhook, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
    }
    if (!res.ok) {
      const text = await res.text();
      return { statusCode: 502, body: 'Discord rejected the post: ' + res.status + ' ' + text };
    }
    return { statusCode: 204, body: '' };
  } catch (e) {
    return { statusCode: 502, body: 'Failed to reach Discord: ' + e.message };
  }
};
