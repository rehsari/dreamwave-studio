# Privacy and hosting

The page makes no third-party requests: three.js and VT323 are served from `vendor/`, so there is
no CDN or font host to log visitors, and the app works offline once loaded. To move to a newer
three.js, replace `vendor/three/` and keep the import map in `index.html` pointing at it.

A `Content-Security-Policy` meta tag limits the page to its own origin plus `blob:`/`data:` for the
user's files and the canvas. No inline scripts or styles are allowed; the one exception is the import
map, by its hash. If you edit the import map, `npm test` prints the new hash to paste in. `frame-ancestors`
is omitted on purpose: it is ignored in a meta tag and only works as a real HTTP header, so add it at
the host if you want to stop other sites from framing the studio.

## Hosting
The site is hosted on GitHub Pages at https://rehsari.github.io/dreamwave-studio/ and the link-preview
tags (`og:url`, `og:image`, `twitter:image`) point there. If the site moves, update them in `index.html`.

Autosave stores the model and images in the visitor's own browser, so on a shared computer the next
person to open the page sees them. Clearing the site's data removes them. A browser may also clear them
itself when space runs low, so anything that matters should be saved as a project file.

Dropped models never reach the network. A `.gltf`, `.obj` or `.mtl` can reference an absolute URL,
which would hand the visitor's IP address to that host, so only files dropped alongside the model are
served to the loaders; anything else is skipped, logged to the console and left as a missing texture.
