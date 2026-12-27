# The page of pr-overview

The source of the page that the [`pr-overview`](../../skills/pr-overview/SKILL.md) skill fills with a review. The skill ships the build, so an agent never needs these dependencies.

```sh
pnpm install
pnpm build
```

The build replaces `skills/pr-overview/viewer`. Commit it together with the change in `src/`.

- `src/review.js` reads the data that `build.mjs` puts into the page, and keeps what the reader chose.
- `src/code.js` shows code with [`@pierre/diffs`](https://diffs.com). Only the visible files exist in the page, which keeps a very large request fast.
- `src/patch.js` turns the stored diff into what the reader sees. It shares `skills/pr-overview/scripts/spacing.mjs` with the collector, so a change there needs a new build too.
- `src/overview.js` is the first page, and `src/app.js` is everything around it.

The page has to work inside Artiflow's sandbox and from disk. Neither has storage, and neither can load a module or a worker by address, so scripts are classic and inlined, and the worker starts from text.
