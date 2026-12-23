<p align="center"><img src="brand/cinx-icon-512.png" width="96" alt="CINX"></p>

# CINX

**Dein Kino. Dein Server.** *(sprich «sin-ex»)*

[English](README.md) · **Deutsch**

<p>
  <a href="https://github.com/blauersamtt/cinx/releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/blauersamtt/cinx?label=release&color=FF6A2B"></a>
  <a href="LICENSE"><img alt="Lizenz: AGPL-3.0" src="https://img.shields.io/badge/lizenz-AGPL--3.0-blue"></a>
  <img alt="Plattformen" src="https://img.shields.io/badge/plattformen-Android%20%C2%B7%20Android%20TV%20%C2%B7%20Web-555">
  <a href="https://zerokool.ch/projekte/cinx/"><img alt="Projektseite" src="https://img.shields.io/badge/zerokool.ch-projektseite-36D6FF"></a>
</p>

CINX ist ein privater Medienserver für zuhause, mit App für Android, Android TV und den Browser. Er ersetzt **Plex und Seerr** in einem: Filme, Serien und Hörbücher streamen und Neues direkt anfragen. Ohne Konto, ohne Cloud, ohne Tracking.

> [!IMPORTANT]
> **CINX lädt selbst nichts herunter.** Es ist die Oberfläche über einem bestehenden *arr-Setup. **Radarr, Sonarr, Prowlarr und SABnzbd braucht es weiterhin**, und sie müssen schon laufen: Sie suchen, laden und sortieren deine Medien, CINX zeigt und spielt sie ab und gibt Anfragen an sie weiter. Siehe [Voraussetzungen](#voraussetzungen).

- Liest dieselben Ordner wie Radarr und Sonarr, nur lesend. Keine zweite Kopie.
- Was das Gerät kann, läuft unverändert, den Rest wandelt CINX live um (Intel Quick Sync, AMD oder CPU).
- Anfragen wie bei Seerr mit Qualitätsprofil, Ordner und Staffeln, «Mediathek erneuern» für neue Dateien, Detailseiten wie bei Plex, Profile mit PIN und Altersgrenze für Kinder, Hörbücher, Abspielen auf dem TV.
- Funktioniert im WLAN und unterwegs über Tailscale, ohne offenen Port.

<p align="center">
  <img src="docs/screenshots/cinx-start.webp" width="49%" alt="Start: was gerade läuft, Weiterschauen">
  <img src="docs/screenshots/cinx-detail.webp" width="49%" alt="Detailseite mit Bewertungen und Tonspuren">
  <img src="docs/screenshots/cinx-entdecken.webp" width="49%" alt="Entdecken und anfragen">
  <img src="docs/screenshots/cinx-hoerbuecher.webp" width="49%" alt="Hörbücher">
</p>

## Herunterladen

| | |
|---|---|
| **Android & Android TV** | [CINX-APK](https://zerokool.ch/cinx.apk) (Android 8+) oder aus dem [neuesten Release](https://github.com/blauersamtt/cinx/releases/latest) |
| **iPhone & iPad** | Web-App: CINX in Safari öffnen, dann *Teilen → Zum Home-Bildschirm* |
| **Server** | Docker-Image `ghcr.io/blauersamtt/cinx-server`, Unraid-Vorlage und ZIP in den [Releases](https://github.com/blauersamtt/cinx/releases) |

Prüfsummen (SHA-256) stehen bei jedem Release und auf der [Projektseite](https://zerokool.ch/projekte/cinx/).

## Voraussetzungen

CINX ersetzt **Plex** (schauen) und **Seerr** (anfragen), sonst nichts. Alles dahinter bleibt, wie es ist. CINX installiert diese Dienste nicht mit, sie müssen schon eingerichtet sein und funktionieren:

| Dienst | Nötig | Was er für CINX tut |
|---|---|---|
| **Radarr** | ja | verwaltet deine Filme; CINX liest seine Ordner und schickt Film-Anfragen an ihn |
| **Sonarr** | ja | verwaltet deine Serien; CINX liest seine Ordner und schickt Serien-Anfragen an ihn |
| **Prowlarr** | ja | Indexer für Radarr und Sonarr (und die Hörbuchsuche) |
| **SABnzbd** | ja | lädt herunter; CINX zeigt den Fortschritt |
| **Audiobookshelf** | optional | Hörbücher in CINX |
| **ReadMeABook** | optional | Hörbuch-Anfragen (ohne sucht CINX über Prowlarr) |
| **TMDB-Schlüssel** | optional | Vorschläge und Trailer auf *Entdecken* |

Dazu ein NAS oder Heimserver mit Docker (Synology, QNAP, Unraid, Linux; amd64 oder arm64).

**Was du abschalten kannst:** Plex und Seerr/Overseerr/Jellyseerr. CINX liest dieselben Medienordner nur lesend, nichts muss verschoben oder kopiert werden.

## Installieren

Schritt-für-Schritt-Anleitungen für Synology, Unraid und QNAP: **[zerokool.ch/projekte/cinx](https://zerokool.ch/projekte/cinx/#installation)**

Kurzfassung:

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
      - /pfad/zu/deinen/medien:/media:ro
    tmpfs:
      - /tmp/heimkino:size=4g
    devices:
      - /dev/dri:/dev/dri   # Intel/AMD-Grafik, ohne weglassen
```

Danach `http://SERVER-IP:8787/admin` öffnen, ein Passwort setzen und die Dienste verbinden. Die Android-App gibt es auf der [Projektseite](https://zerokool.ch/projekte/cinx/) oder unter `zerokool.ch/cinx.apk`.

Alle Einstellungen im Detail: [server/README.md](server/README.md)

## Aufbau

| Ordner | |
|---|---|
| `server/` | Node.js-Server und Web-App (Docker-Image, Unraid-Vorlage) |
| `app/` | App für Android und Android TV (Kotlin, Jetpack Compose, Media3) |
| `brand/` | Logo, Farben, Tokens |

Interne Namen wie `heimkino` (Paket, Einstellungsordner) bleiben bewusst, damit bestehende Installationen weiterlaufen.

### Bauen

```sh
# Server-Image
docker build -t cinx-server server/

# Android-App (Debug-Build, signiert mit deinem lokalen Debug-Schlüssel)
./gradlew assembleDebug
```

Release-Builds erwarten einen Signaturschlüssel ausserhalb des Repos (`CINX_KEYSTORE`, siehe `app/build.gradle.kts`).

## Mitmachen

Fehler und Ideen gerne als Issue oder als Kommentar auf der [Projektseite](https://zerokool.ch/projekte/cinx/#kommentare).

## Lizenz

[AGPL-3.0](LICENSE). Du darfst CINX nutzen, ändern und betreiben. Wer eine veränderte Version für andere übers Netz anbietet, muss ihren Quellcode ebenfalls offenlegen.
