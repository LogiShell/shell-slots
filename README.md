# Slots

A LogiShell shell for "when are you free?", made as content: this repository only, nothing of the LogiShell core.

* Open the shell: https://shell.lsh.dev/s/LogiShell/shell-slots
* "Ссылка" makes a booking link (https://kit.lsh.dev/a/slots/<id>/). A guest picks a day and a time in their own zone,
  leaves name and email (company and topic optional), gets an .ics and a Google Calendar link, and can cancel.
  The booking shows up in "Ссылка" and that time is no longer offered.
* "Слоты" picks free times by hand and writes a text to send, in the reader's zone.
* "Занято" and "Часы": busy time and working hours. Both feed the link; titles of busy time never leave the browser.

## Parts

* `*.html`, `common.js`, `common.css`: the shell tools. Data in `localStorage` under `slots.*`, the owner key of
  the link included (the kit keeps only its hash).
* `public/`: the booking page a guest opens, and `public/core.js`, the pure core (free time, the text to send)
  that the tools and the page share. Served by the mini app kit at `https://kit.lsh.dev/a/slots/<id>/`.
* The `service` block in `logishell.json`: bookings (unique `start` on a grid of the meeting length, public
  create and read of `start` only, the end is counted from the length, kept 120 days),
  the owner's config as one public record, and the emails (owner on a new or cancelled booking, guest on a new
  one). The owner's address gets mail only after it is confirmed by the link in one email. Slots has no server of its own: records, emails and the page live in LogiShell/mini-app-kit.
* `worker/`: only a short page at slots.lsh.dev for links made before the move.

## Known trade off

The kit checks types, uniqueness and the grid (a start must be a whole multiple of the meeting length since 1970
in UTC), not working hours. The booking page offers only free times on that grid, so two bookings never overlap; but someone calling the kit by hand could book a time
outside the hours or over a busy stretch. The owner sees it in "Ссылка" and can cancel it. Busy stretches (times
only, no titles) are readable by anyone with the link, since the page counts free time in the guest's browser.

## Work on it

* Tests: `npm test` (runs `TZ=Europe/Lisbon node --test`).
* Shell preview: `node ~/.claude/skills/logishell-shell/preview.mjs .`
* Kit locally: see "Work on it" in LogiShell/mini-app-kit, then set `slots.api` in the shell's localStorage to
  `"http://localhost:8790"`.
* The shell and the booking page are live as soon as `main` is pushed. `npm run deploy` only updates the old
  link page at slots.lsh.dev.
