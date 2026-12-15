# Slots

A LogiShell shell for "when are you free?", made as content: this repository only, nothing of the LogiShell core.

* Open the shell: https://shell.lsh.dev/s/LogiShell/shell-slots
* "Ссылка" makes a booking link (https://slots.lsh.dev/c/<id>). A guest picks a day and a time in their own zone,
  leaves name and email (company and topic optional), gets an .ics and a Google Calendar link, and can cancel.
  The booking shows up in "Ссылка" and that time is no longer offered.
* "Слоты" picks free times by hand and writes a text to send, in the reader's zone.
* "Занято" and "Часы": busy time and working hours. Both feed the link; titles of busy time never leave the browser.

## Parts

* `*.html`, `common.js`, `common.css`: the shell tools. Data in `localStorage` under `slots.*`, the owner key of
  the link included (the server keeps only its hash).
* `worker/`: the small server at slots.lsh.dev. One Durable Object per calendar, so two guests cannot take the same
  minute. Rate limits per address. `worker/rules.js` is pure and tested.
* `public/`: the booking page a guest opens.

## Work on it

* Tests: `npm test` (runs `TZ=Europe/Lisbon node --test`).
* Shell preview: `node ~/.claude/skills/logishell-shell/preview.mjs .`
* Server locally: `pnpm dlx wrangler@4 dev --port 8799`, and set `slots.api` in the shell's localStorage to
  `"http://127.0.0.1:8799"`.
* Deploy the server: `npm run deploy` (Cloudflare token from Doppler, project logishell). The shell itself is live
  as soon as `main` is pushed.
