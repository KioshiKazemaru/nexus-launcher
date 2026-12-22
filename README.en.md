# Nexus Launcher — Windows, macOS and Linux

[Русский](README.md) · **English**

One launcher for Steam and Epic Games: a shared store with the prices of both services and a shared library of the games from all connected accounts. Nexus is an independent app, not affiliated with Valve or Epic Games. Purchases go through the official stores; Nexus downloads and starts Epic games itself (Windows), and Steam games through Steam running in the background.

## Download

**[Latest version on the releases page](https://github.com/KioshiKazemaru/nexus-launcher/releases/latest)**

| System | File |
|---|---|
| Windows 10/11 | `Nexus-Setup-<version>.exe` |
| macOS (Apple Silicon / Intel) | `Nexus-<version>-mac-arm64.dmg` / `…-mac-x64.dmg` |
| Linux | `Nexus-<version>-linux-x86_64.AppImage` or `.deb` |

The Windows installer is not digitally signed yet: if SmartScreen warns you, press “More info” → “Run anyway”. Later updates are installed from Nexus itself.

The interface is in English and Russian. A new installation follows the language of the system; to change it, open Settings (`Ctrl+,`) → Language.

## Features

- **Store** of Steam and Epic Games in one window: prices of both services, the cheaper one, sales, Epic giveaways, price tracking. The official checkout opens inside Nexus.
- **Shared library** of all connected accounts (up to 5 Steam and any number of Epic), collections, favorites, hidden games, a year in review.
- **Epic games without the Epic Games Launcher** (Windows): downloads, launching and cloud saves. Saves of different Epic accounts are kept apart.
- **Friends and Steam chat**, status, in-game overlay, notifications.
- **Steam Community** inside the window: discussions, Workshop, market.
- **Appearance:** themes, accent color, scale, font, your own background, light and dark themes by the time of day.

The change history is in [CHANGELOG.md](CHANGELOG.md) (in Russian).

## Privacy

Nexus collects no telemetry and sends no user data to the developer or third parties. It contacts only Steam and Epic Games, GitHub (updates) and the services you connect yourself in Settings → External services. Passwords are never stored; sessions and tokens are encrypted on your computer. Details: [PRIVACY.md](PRIVACY.md) (in Russian).

## About the rules of the services

- The Epic library is read with the public client_id of the Epic launcher, as Legendary and Heroic do. Epic has no official library API for third-party apps, so this is a gray area of its terms. The Steam part uses your session on the Steam website and unofficial endpoints.
- Nexus does not store passwords, does not bypass two-factor authentication or security checks, does not confirm purchases for you and does not activate keys from third-party shops.

## Running from source

Node.js 22.12 or newer is required.

```powershell
npm ci
npm run lint
npm test
npm run test:ui   # after npx playwright install chromium
npm start
```

## License

[MIT](LICENSE) © 2026 KioshiKazemaru.
