# Preview formats in basalt-ui-draw

Version 0.4.0 keeps a preview's format through the file store and the preview HTTP routes, so new previews show correctly in the dark scheme instead of as a white box, while previews stored earlier, which record no format, keep the white box. If you run your own preview store, handle the new optional `put` argument, or every preview keeps the white box; `withHttpPreviews` from `basalt-ui-draw/http` connects the React parts to your server's preview routes.
