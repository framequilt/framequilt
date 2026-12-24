# Framequilt

Free, offline-first App Store / Google Play screenshot editor for macOS, Windows and Linux.
Quilt your screenshots, headlines and device frames into one store-ready set — no account, no watermark, no paywall.

- Themes: community registry at https://github.com/framequilt/framequilt-themes
- Licence: PolyForm Perimeter 1.0.0 — free to use commercially, no competing product. Source-available, not OSI open source.
- Website: framequilt.com (coming soon)

## Development

You need Node.js 26 and pnpm 12.

```sh
pnpm install
pnpm dev          # run the app with hot reload
pnpm typecheck
pnpm lint
pnpm test         # unit tests
pnpm test:e2e     # end-to-end tests
pnpm dist         # build the installers for your OS into release/
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for the full list of commands and how to send a change.

## Unsigned builds

The installers are not code-signed yet, so your operating system warns you the first time you open the app.

On macOS:

1. Open the `.dmg` and drag Framequilt to Applications.
2. Open Framequilt. macOS says it cannot verify the developer. Click **Done**.
3. Open **System Settings > Privacy & Security**, scroll to Security, and click **Open Anyway** next to the message about Framequilt.
4. Confirm with your password. macOS remembers this choice.

On Windows:

1. Run the installer or the portable `.exe`.
2. If Microsoft Defender SmartScreen shows "Windows protected your PC", click **More info**, then **Run anyway**.
