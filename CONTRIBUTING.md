# Contributing to Framequilt

This guide covers how to set up the project, which checks a change must pass, and the rules for code, artwork and copy.

## Set up

You need Node.js 26 and pnpm 12.

```sh
git clone https://github.com/framequilt/framequilt.git
cd framequilt
pnpm install
pnpm dev
```

`pnpm dev` starts the app with hot reload.

## Commands

| Command | What it does |
| --- | --- |
| `pnpm dev` | Run the app in development mode. |
| `pnpm typecheck` | Type-check the main, preload, renderer and test code. |
| `pnpm lint` | Run ESLint. |
| `pnpm test` | Run the unit tests with Vitest. |
| `pnpm test:e2e` | Build the app and run the Playwright end-to-end tests against it. |
| `pnpm pack:dir` | Build an unpacked app under `release/` for the current OS. |
| `pnpm dist` | Build the installers for the current OS under `release/`. |
| `pnpm test:packaged` | Launch the app that `pnpm dist` or `pnpm pack:dir` built and check that it opens. |
| `pnpm icon` | Render `build/icon.svg` to `build/icon.png`. Run it after you change the SVG. |
| `pnpm elements [id...]` | Draw the bundled objects from `art/elements/` into `src/renderer/assets/elements/`, all of them or only those you name. Run it after you change a source. It needs a graphics card with WebGL 2. |

Run `pnpm typecheck`, `pnpm lint`, `pnpm test` and `pnpm test:e2e` before you open a pull request. CI runs the same checks on macOS, Windows and Linux.

## Pull requests

- Keep each pull request to one change.
- Add or update tests for any change in behaviour.
- Changes to rendering need an updated golden image.
- Describe what changed and why in a few sentences.

## Sign your commits (DCO)

Framequilt uses the [Developer Certificate of Origin](https://developercertificate.org/). By signing off a commit, you state that you wrote the change or have the right to submit it under the project licence. There is no contributor licence agreement.

Add the sign-off with `-s`:

```sh
git commit -s -m "Fix the export folder picker on Windows"
```

This adds a line like `Signed-off-by: Your Name <you@example.com>` to the commit message. The name and email must match your git configuration. To sign off commits you already made on your branch, run `git rebase --signoff main`.

## Artwork, copy and assets

- All artwork, themes, sample copy, icons and device frames must be your own original work. Do not trace or copy another product's design, screenshots or marketing text.
- Fonts and other third-party assets must use a permissive licence: OFL, MIT, ISC, Apache-2.0 or CC0. Add the licence file next to the asset.
- Do not add dependencies under GPL or AGPL.

## Bundled objects

Each object is a source file `art/elements/<id>.glsl` that describes its shape and its surfaces. `lib.glsl` holds the shared shapes and materials, and `trace.glsl` the camera and the light, so every object matches the others. To add one:

1. Write `art/elements/<id>.glsl`.
2. Run `pnpm elements <id>` and look at the image it writes.
3. Add the object to `src/renderer/assets/elements/pack.json` with a name, a category and 3 to 8 tags.

Commit the source, the image and `art/elements/sha256.txt`, which the command updates. A graphics card of another make can give slightly different pixels, so draw only the objects you changed.

## Security issues

Do not report security problems in public issues. See [SECURITY.md](SECURITY.md).

## Code of conduct

Everyone who takes part follows the [code of conduct](CODE_OF_CONDUCT.md).
