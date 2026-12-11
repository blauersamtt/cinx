<p align="center"><img src="brand/cinx-icon-512.png" width="96" alt="CINX"></p>

# CINX

**Your cinema. Your server.** *(say "sin-ex")*

<p>
  <a href="https://github.com/blauersamtt/heimkino/releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/blauersamtt/heimkino?label=release&color=FF6A2B"></a>
  <a href="LICENSE"><img alt="License: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-blue"></a>
  <img alt="Platforms" src="https://img.shields.io/badge/platforms-Android%20%C2%B7%20Android%20TV%20%C2%B7%20Web-555">
  <a href="https://zerokool.ch/en/projekte/cinx/"><img alt="Project page" src="https://img.shields.io/badge/zerokool.ch-project%20page-36D6FF"></a>
</p>

CINX is a private media server for your home with an app for Android, Android TV and the browser. It replaces Plex and Seerr in one: stream movies, shows and audiobooks and request new ones. No account, no cloud, no tracking.

- Reads the same folders as Radarr and Sonarr, read-only. No second copy.
- Streams what the device can play untouched, transcodes the rest live (Intel Quick Sync, AMD or CPU).
- Requests like Seerr, detail pages like Plex, profiles with PIN and kids' age limits, audiobooks, play-on-TV.
- Works on your Wi-Fi and on the go via Tailscale, without opening a port.

<p align="center">
  <img src="docs/screenshots/cinx-start.webp" width="49%" alt="Home: what's on, continue watching">
  <img src="docs/screenshots/cinx-detail.webp" width="49%" alt="Detail page with ratings and audio tracks">
  <img src="docs/screenshots/cinx-entdecken.webp" width="49%" alt="Discover and request">
  <img src="docs/screenshots/cinx-hoerbuecher.webp" width="49%" alt="Audiobooks">
</p>

## Download

| | |
|---|---|
| **Android & Android TV** | [CINX APK](https://zerokool.ch/cinx.apk) (Android 8+) or from the [latest release](https://github.com/blauersamtt/heimkino/releases/latest) |
| **iPhone & iPad** | Web app: open CINX in Safari, then *Share → Add to Home Screen* |
| **Server** | Docker image `ghcr.io/blauersamtt/cinx-server`, Unraid template and ZIP in the [releases](https://github.com/blauersamtt/heimkino/releases) |

Checksums (SHA-256) are listed with every release and on the [project page](https://zerokool.ch/en/projekte/cinx/).

## Requirements

CINX is the screen on top. These must already be installed and working:

| | |
|---|---|
| **Radarr** | movies |
| **Sonarr** | shows |
| **Prowlarr** | indexers for Radarr and Sonarr |
| **SABnzbd** | downloads |
| **Audiobookshelf** | audiobooks (optional) |

Plus a NAS or home server with Docker (Synology, QNAP, Unraid, Linux; amd64 or arm64).

## Install

Step-by-step guides for Synology, Unraid and QNAP: **[zerokool.ch/projekte/cinx](https://zerokool.ch/en/projekte/cinx/#installation)**

Short version:

```yaml
services:
  cinx:
    image: ghcr.io/blauersamtt/cinx-server:latest
    container_name: cinx
    restart: unless-stopped
    ports:
      - "8787:8787"
    volumes:
      - ./config:/config
      - /path/to/your/media:/media:ro
    tmpfs:
      - /tmp/heimkino:size=4g
    devices:
      - /dev/dri:/dev/dri   # Intel/AMD GPU, remove without one
```

Then open `http://SERVER-IP:8787/admin`, set a password and connect your services. The Android app is on the [project page](https://zerokool.ch/en/projekte/cinx/) or at `zerokool.ch/cinx.apk`.

All settings in detail (German): [server/README.md](server/README.md)

## Repository

| Folder | |
|---|---|
| `server/` | Node.js server and web app (Docker image, Unraid template) |
| `app/` | Android and Android TV app (Kotlin, Jetpack Compose, Media3) |
| `brand/` | logo, colours, tokens |

Internal names like `heimkino` (package, settings folder) are kept on purpose so existing installs keep running.

### Build

```sh
# Server image
docker build -t cinx-server server/

# Android app (debug build, signed with your local debug key)
./gradlew assembleDebug
```

Release builds expect a signing key outside the repo (`CINX_KEYSTORE`, see `app/build.gradle.kts`).

## Contributing

Bug reports and ideas are welcome as issues, or as a comment on the [project page](https://zerokool.ch/en/projekte/cinx/#kommentare).

## License

[AGPL-3.0](LICENSE). You may use, change and run CINX. If you offer a modified version to others over a network, you have to publish its source code too.
