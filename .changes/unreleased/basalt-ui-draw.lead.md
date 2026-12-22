# Preview formats in basalt-ui-draw

Version 0.4.0 keeps a preview's format through the file store and the preview HTTP routes, so new previews show correctly in the dark scheme instead of as a white box, while previews stored earlier stay format 1. If you run your own preview store, handle the new optional `put` argument, or it keeps answering format 1; `withHttpPreviews` from `basalt-ui-draw/http` connects the React parts to your server's preview routes.
