# /account

**Question.** A signed-in user asks what their account keeps and what can reach it: how close am I to the limits, which
tokens work, what have I published, and how do I leave. Answering figures: drawings of 200, storage of 100 MB.

**Surface.** One column, four sections: Usage (a line and a bare meter per limit), Access tokens (a client table;
revoke is a row action behind a confirm; "New token" is the page's one primary action), Published links (a client table
of drawing, link and publish time; revoke behind a confirm), Delete account (one button, the typed login in a dialog).
No token records which links it made, so a write token's confirm says all links stay live. Nothing shares a focus. Settings-like, so no chart and no card grid.

**Data.** Row: a token. Measures: drawings and bytes, both against a fixed limit; they do not add to each other.
Dimensions: scope. Time: created and last used. Reference: the limits. Relationship: value against limit.

**States.** Signed out: one empty state. Loading: skeleton per section. Error: cause and Retry per section. No token:
the table's own empty line.

## Shot rounds

- 2026-12-20 r3 reviewed: 74 (P0 0, P1 2): the empty token table named no next step (fixed); the rail's "Search" label
  repeats the search row above it (the package's, filed as a follow-up).
- 2026-12-20 r4: detect 100 (P0 0, P1 0), not re-reviewed
