# Heimkino-Server

Privater Medienserver als Docker-App. Er ersetzt Plex und Seerr, ohne Konto, ohne Cloud und ohne Tracking.

- Er liest **dieselben Ordner** wie Radarr und Sonarr (und bisher Plex). Er liest nur, es entsteht **keine zweite Kopie**.
- Was das Gerät selbst abspielen kann, wird **unverändert gestreamt**. Alles andere wird **live umgewandelt**, z.B. HEVC 10-bit oder DTS. Er nutzt dafür Intel Quick Sync oder AMD, sonst die CPU.
- Anfragen laufen über Radarr/Sonarr, der Download-Fortschritt kommt von SABnzbd. Die API-Keys bleiben auf dem Server.
- **Web-Version** unter `http://SERVER-IP:8787`, dazu die **Android-App** für Handy, Tablet und Android TV / Google TV.

## Installation auf Unraid

1. Die Datei `unraid/heimkino.xml` nach `/boot/config/plugins/dockerMan/templates-user/my-heimkino.xml` kopieren (z.B. über das Share `flash`).
2. Wähle *Docker → Add Container → Template* und dort `heimkino`.
3. Die Vorgaben passen normalerweise:
   - **Einstellungen** liegen in `/mnt/user/appdata/heimkino`.
   - **Medien**: `/mnt/user` wird nur lesend eingebunden. Der Server findet die Film- und Serienordner selbst.
   - **Grafikchip** `/dev/dri`: Bei Intel vorher das Plugin *Intel GPU TOP* installieren.
4. Wähle *Apply*. Danach im Docker-Menü auf *WebUI* klicken.

## Installation mit Docker Compose (Synology, QNAP, Linux …)

```sh
docker compose up -d
```

Passe in `docker-compose.yml` die zwei Volumes an:
- `/config`: wohin die Einstellungen kommen
- `/media`: der Ordner, unter dem Filme und Serien liegen

Bei Synology und anderen Systemen setzt du `PUID`/`PGID` auf deine eigene User-ID (`id` im Terminal). Ohne GPU löschst du den Block `devices`.

## Einrichtung im Browser

Öffne `http://SERVER-IP:8787/admin`.

1. **Passwort festlegen.** Beim ersten Aufruf ist die Seite offen, setze das Passwort deshalb gleich.
2. **Dienste:** Trage Adresse und API-Key von Radarr, Sonarr und SABnzbd ein. Die Keys stehen jeweils unter *Settings → General*. Verwende die IP des Servers, nicht `localhost`. Mit **Testen** prüfst du die Verbindung.
3. **Medienordner:** Mit **Ordner prüfen** siehst du, ob jeder Radarr/Sonarr-Ordner gefunden wird. Im Normalfall klappt das von selbst. Falls nicht, ergänzt du eine Zuordnung von Hand, z.B. `/movies` → `/media/data/movies`.
4. **Umwandlung:** Hier steht, ob Quick Sync/VAAPI erkannt wurde. Außerdem stellst du die höchste Qualität beim Umwandeln ein (720p bis 4K).
5. **Geräte verbinden:** Mit **Code erzeugen** bekommst du einen 6-stelligen Code. Er gilt 10 Minuten und nur für ein Gerät.

Danach auf **Speichern** klicken.

## Apps verbinden

- **Browser:** Öffne `http://SERVER-IP:8787`. Melde dich mit einem Kopplungscode an, oder mit dem Admin-Passwort.
- **Android / Android TV:** Installiere die APK. Trage unter *Einstellungen* die Adresse `http://SERVER-IP:8787` und den 6-stelligen Code ein. Dann wählst du *Verbindung testen* und *Speichern*.
  Auf dem Fernseher bedienst du alles mit der Fernbedienung:
  - Ein Textfeld öffnest du mit OK, danach erscheint die Tastatur.
  - Im Player springst du mit links/rechts 10 Sekunden, mit OK erscheinen die Bedienelemente.
  APK auf den Fernseher bringen: Am einfachsten mit *Send Files to TV* oder *Downloader*. Alternativ per `adb install Heimkino.apk`, wenn das Entwickler-Debugging aktiv ist.

## Von unterwegs

Am besten nutzt du **Tailscale** auf dem Server (Unraid: Plugin *Tailscale*) und auf dem Handy. Dann trägst du in der App die Tailscale-IP ein. Port 8787 **nicht** im Router freigeben.

## Passwort vergessen

Lege im Einstellungsordner eine leere Datei `reset-password` an (Unraid: `/mnt/user/appdata/heimkino/reset-password`) und starte den Container neu. Danach kannst du auf `/admin` ein neues Passwort setzen.

## Für Fortgeschrittene: Umgebungsvariablen

Normalerweise brauchst du sie nicht. Wenn du sie setzt, haben sie Vorrang vor der Einrichtungsseite und erscheinen dort als gesperrt.

| Variable | Bedeutung |
|---|---|
| `RADARR_URL`, `RADARR_KEY`, `SONARR_URL`, `SONARR_KEY`, `SAB_URL`, `SAB_KEY` | Dienste |
| `HEIMKINO_TOKEN` | festes Token für die Apps |
| `PATH_MAP` | `/movies=/media/movies;/tv=/media/tv` |
| `MEDIA_DIRS` | wo nach Ordnern gesucht wird (Standard `/media`) |
| `HWACCEL` | `auto`, `vaapi`, `qsv` oder `none` |
| `MAX_HEIGHT` | `720`, `1080`, `1440` oder `2160` |
| `PUID`, `PGID` | Benutzer, unter dem der Server läuft (Standard 99:100) |

## Image (privat auf GitHub)

Bei jedem Push auf `main` baut GitHub Actions (`.github/workflows/docker.yml`) das Image `ghcr.io/blauersamtt/heimkino-server` für amd64 und arm64. Das Image ist **privat**, deshalb muss sich Unraid einmal bei GitHub anmelden.

1. Auf GitHub unter *Settings → Developer settings → Personal access tokens → Tokens (classic)* ein Token erstellen, nur mit dem Recht **read:packages**.
2. Im Unraid-Terminal einmal ausführen. Den Token gibst du bei der Passwortabfrage ein.
   ```sh
   docker login ghcr.io -u blauersamtt
   ```
3. Unraid vergisst die Anmeldung beim Neustart. Damit spätere Updates trotzdem klappen, legst du mit dem Plugin *User Scripts* ein Skript mit der Einstellung „At Startup of Array“ an:
   ```sh
   echo "DEIN-TOKEN" | docker login ghcr.io -u blauersamtt --password-stdin
   ```

Wenn andere den Server nutzen sollen, stellst du das Paket auf GitHub auf *public*, dann entfällt die Anmeldung. Ohne GitHub geht es auch so: `docker build -t heimkino-server server/`

## Prüfen

```sh
curl http://SERVER-IP:8787/health
```

Meldet ein Film „Datei nicht lesbar“, prüfst du auf `/admin` unter *Medienordner → Ordner prüfen*.

## Grenzen

- Beim Umwandeln wird HDR nicht in SDR umgerechnet, die Farben wirken dann blass.
- Bei der Umwandlung gehen Untertitel verloren. Direkt abgespielte Dateien behalten beides.
- Im Browser startet Spulen bei umgewandelten Filmen den Stream an der neuen Stelle neu. Das dauert 1–2 Sekunden.
- Der Wiedergabe-Fortschritt wird pro Gerät gespeichert (App bzw. Browser) und nicht zwischen den Geräten abgeglichen.
