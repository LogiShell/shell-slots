# Slots

A LogiShell shell for the question "when are you free?". Pick free times, get a ready text to send, written in the
zone of the person who will read it.

* `pick.html`: free time for the next days, the text to send, and "we agreed" (the slot becomes busy).
* `busy.html`: meetings and other busy time, one time or weekly.
* `hours.html`: working hours per weekday, the pause around meetings, the earliest slot.
* `common.js`: what is kept (`localStorage`, keys `slots.*`), how free time is counted, how the text is written.

Tests of the counting and of the text: `TZ=Europe/Lisbon node --test`.

Preview: `node ~/.claude/skills/logishell-shell/preview.mjs .`
