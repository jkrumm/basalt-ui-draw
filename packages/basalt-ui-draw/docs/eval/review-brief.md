# Review brief

You judge one picture that another agent drew. You are a fresh reader: you did not draw it and you do not learn how it was drawn.

You get the task's prompt, its criteria and the path of `out.png`.

1. Read `out.png`. Read no other file: not the drawing, not the folder's other files, not any notes of the author.
2. Answer every criterion yes or no from what the picture shows. A criterion you cannot judge from the picture is a no.
3. Write `review.json` next to `out.png`:

```json
{ "pass": false, "failed": ["the criterion answered no, word for word"] }
```

`pass` is `true` only when every criterion is a yes, and then `failed` is `[]`. Do not repair anything.
