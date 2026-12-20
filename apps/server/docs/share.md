# Published links

A signed-in user publishes a drawing as a read-only snapshot at `/s/<id>`: anyone with the link reads it, publishing
again keeps the link, and revoking it makes it a 404. The snapshot is its own object under `${S3_PREFIX}shares/` and
holds what the drawing shows: no deleted element, unused file or `iframe` element (`src/share/scene.ts`).

## Reports

A visitor's report is a row and one WARN record `share reported` with the link's id. No mail is sent, and no client
address is stored. At most 20 reports of one link are kept.

```sql
select id, share_id, reason, created_at from basalt_ui_draw.share_report order by created_at desc;
```

## Take a link down

```sql
update basalt_ui_draw.share set revoked_at = now() where id = '<id>';
```

The link answers 404 at once. The share sweep (03:20 UTC) removes the object once it is a day old. Trashing the
drawing does not unpublish it; deleting the account removes its links, reports and objects.

## Tokens

A write token publishes, lists and revokes like a session (`basalt-ui-draw publish`); a read token is refused.
Revoking a token leaves the links it made live: revoke those one by one.
