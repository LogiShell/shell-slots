// slots.lsh.dev after the move to the mini app kit (kit.lsh.dev). Booking links now live at
// https://kit.lsh.dev/a/slots/<id>/; an old link /c/<id> gets a short page that says so.
import { DurableObject } from 'cloudflare:workers';

// The old calendars stay stored, untouched and unreachable, so nothing is deleted by this change. Removing them for
// good needs a "deleted_classes" migration in wrangler.jsonc.
export class Calendar extends DurableObject {
  async fetch() { return new Response('Gone', { status: 410 }); }
}

const page = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>Ссылка устарела</title><link rel="stylesheet" href="https://shell.lsh.dev/kit/kit.css">
<style>body{min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px}main{max-width:520px}</style></head>
<body><main class="surface" style="padding:24px"><p class="eyebrow">LogiShell · Slots</p>
<h1>Эта ссылка устарела</h1><p>Запись переехала на новый адрес. Попросите у человека, который прислал ссылку, новую.</p>
<p lang="en">This booking link is out of date. Please ask the person who sent it for a new one.</p></main></body></html>`;

export default {
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === '/') return Response.redirect('https://shell.lsh.dev/s/LogiShell/shell-slots', 302);
    if (url.pathname.startsWith('/api/')) {
      return new Response(JSON.stringify({ error: 'Эта ссылка устарела. Попросите новую.' }), { status: 410, headers: { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*' } });
    }
    return new Response(req.method === 'HEAD' ? null : page, { status: 410, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=300' } });
  },
};
