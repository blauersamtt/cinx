# CINX-Server

**Dein Kino. Dein Server.** CINX (früher „Heimkino“) ist ein privater Medienserver als Docker-App. Er ersetzt Plex und Seerr, ohne Konto, ohne Cloud und ohne Tracking.

- Er liest **dieselben Ordner** wie Radarr und Sonarr (und bisher Plex). Er liest nur, es entsteht **keine zweite Kopie**.
- Was das Gerät selbst abspielen kann, wird **unverändert gestreamt**. Alles andere wird **live umgewandelt**, z.B. HEVC 10-bit oder DTS. Er nutzt dafür Intel Quick Sync oder AMD, sonst die CPU.
- Anfragen laufen über Radarr/Sonarr, der Download-Fortschritt kommt von SABnzbd. Die API-Keys bleiben auf dem Server.
- **Web-Version** unter `http://SERVER-IP:8787`, dazu die **Android-App** für Handy, Tablet und Android TV / Google TV.
- **Profile** für alle im Haushalt: eigener Fortschritt, optional PIN, Kinderprofile mit Altersgrenze.
- **Detailseiten** wie bei Plex: Besetzung & Crew mit Fotos, Bewertungen (IMDb, Rotten Tomatoes, TMDB, TVmaze), Regie/Drehbuch, Ton- und Untertitelwahl.
- **Entdecken** wie bei Seerr: Suche nach allen Filmen und Serien, Kürzlich hinzugefügt, Letzte Anfragen (wer hat was angefragt), Merkliste pro Profil. Mit TMDB-Schlüssel zusätzlich Trends, Beliebt, Demnächst, Genres und „Weil du … geschaut hast“.

**Voraussetzung:** Radarr, Sonarr, Prowlarr und SABnzbd laufen schon und funktionieren, für Hörbücher zusätzlich Audiobookshelf. CINX installiert sie nicht mit, es ist die Oberfläche darüber.

Eine Schritt-für-Schritt-Anleitung für Synology, Unraid und QNAP steht auf [zerokool.ch/projekte/cinx](https://zerokool.ch/projekte/cinx/#installation).

Marke, Farben und Logo: siehe Ordner `brand/`.

## Installation auf Unraid

1. Die Datei `unraid/cinx.xml` nach `/boot/config/plugins/dockerMan/templates-user/my-CINX.xml` kopieren (z.B. über das Share `flash`).
2. Wähle *Docker → Add Container → Template* und dort `CINX`.
3. Die Vorgaben passen normalerweise:
   - **Einstellungen** liegen in `/mnt/user/appdata/heimkino`.
   - **Medien**: `/mnt/user` wird nur lesend eingebunden. Der Server findet die Film- und Serienordner selbst.
   - **Grafikchip** `/dev/dri`: Bei Intel vorher das Plugin *Intel GPU TOP* installieren.
4. Wähle *Apply*. Danach im Docker-Menü auf *WebUI* klicken.

### Vom alten Container „heimkino“ auf „CINX“ umsteigen

1. Container `heimkino` stoppen und entfernen (*Remove*). Der Ordner `appdata/heimkino` bleibt dabei unangetastet.
2. Wie oben die Vorlage `cinx.xml` installieren. Sie nutzt denselben Einstellungsordner: Profile, Geräte, Fortschritt und Kopplungen bleiben erhalten.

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
5. **TMDB (optional):** Für die Vorschläge auf *Entdecken* trägst du einen kostenlosen TMDB-Schlüssel ein. Du bekommst ihn auf themoviedb.org unter *Einstellungen → API* (API-Key v3 oder Lesezugriffs-Token). Ohne Schlüssel funktionieren Suche, Anfragen und Merkliste trotzdem. Mit Schlüssel zeigt CINX auch Trailer für Serien und einzelne Staffeln (Film-Trailer kommen sonst aus Radarr).
6. **Hörbücher (optional):** Unter *Dienste* trägst du **Audiobookshelf** ein (Adresse und API-Token, in Audiobookshelf unter *Einstellungen → Benutzer → API-Token*). Danach erscheint in der Mediathek der Bereich *Hörbücher*. Zum Anfragen neuer Hörbücher trägst du **ReadMeABook** ein (API-Token beginnt mit `rmab_`). Ohne ReadMeABook sucht CINX direkt über **Prowlarr** (Kategorie Hörbücher, API-Key unter *Settings → General*).
Danach auf **Speichern** klicken.

Die Verwaltung hat links eine Leiste mit allen Bereichen:

- **Übersicht:** Was gerade läuft (wer, welches Gerät, direkt oder umgewandelt), Diagramme für Bandbreite (lokal/entfernt), CPU und Arbeitsspeicher der letzten Stunde, aktive Profile der letzten 7 Tage, Abspielverlauf der letzten 30 Tage, beliebte Filme und Serien, Bibliothek und Speicherplatz.
- **Wiedergabe:** Laufende Streams (lassen sich beenden) und der Verlauf.
- **Protokoll:** Die letzten 500 Zeilen des Servers, mit Filter.
- **Profile:** Wer CINX nutzt. Jedes Profil hat einen eigenen Fortschritt. Optional mit PIN, als Kinderprofil mit Altersgrenze (0, 6, 12 oder 16) und mit oder ohne Recht auf Anfragen/Downloads.
- **Geräte:** Jedes Gerät bekommt einen eigenen Zugang. Du kannst es umbenennen, fest einem Profil zuordnen oder sperren. Mit **Code erzeugen** verbindest du ein neues Gerät (6 Ziffern, 10 Minuten gültig). Gehört das Gerät niemandem fest, fragt es beim Start „Wer schaut?“.

## Apps verbinden

- **Browser:** Öffne `http://SERVER-IP:8787`. Melde dich mit einem Kopplungscode an, oder mit dem Admin-Passwort. Auf grossen Bildschirmen steht das Menü als Liste links, auf dem Handy unten.
- **Android / Android TV:** Installiere die APK (`CINX-x.y.z.apk`). Tippe auf *Server hinzufügen*. Die App sucht dann selbst im WLAN nach CINX-Servern: Tippe auf den gefundenen Server und gib den 6-stelligen Code ein. Findet sie keinen, trägst du die Adresse `http://SERVER-IP:8787` von Hand ein. Läuft im Container Tailscale (*Use Tailscale*), wird die Adresse für unterwegs gleich mit eingetragen. Optional trägst du eine *Adresse unterwegs* ein (Tailscale, siehe unten): Dann wechselt die App selbst zwischen beiden. Du kannst mehrere Server hinzufügen und in den Einstellungen zwischen ihnen wechseln.
  Ist Audiobookshelf eingerichtet, zeigt die App den Tab *Hörbücher*. Hörbücher laufen im Hintergrund weiter, mit Steuerung in der Benachrichtigung und auf dem Sperrbildschirm. Das Design (System, Dunkel, Hell) stellst du in den Einstellungen unter *Darstellung* ein.
  Auf dem Fernseher bedienst du alles mit der Fernbedienung:
  - Das Menü sitzt links. Mit links (oder Zurück auf der Startseite) klappt es auf, mit rechts geht es zurück in die Seite.
  - Die Grösse passt sich automatisch an die Auflösung an. Unter *Einstellungen → Grösse auf dem TV* kannst du sie kleiner oder grösser stellen, je nach Bildschirm und Abstand.
  - Ein Textfeld öffnest du mit OK, danach erscheint die Tastatur.
  - Im Player springst du mit links/rechts 10 Sekunden, mit OK erscheinen die Bedienelemente. Was angewählt ist (Knöpfe, Zeitleiste, Ton und Untertitel im Zahnrad-Menü), ist orange markiert.
  - *Filme* und *Serien* stehen im Menü. Sortieren nach Neu hinzugefügt (nach Monat), Erscheinungsjahr, A–Z oder Bewertung; filtern nach Ungesehen, Angefangen, Gesehen und Genre. Das gibt es genauso im Browser.
  - Gesehenes ist mit einem orangen Haken markiert; bei Serien steht „3/10“, solange noch Folgen fehlen.
  - *Auf TV abspielen:* Im Player (Handy und Browser) und bei Hörbüchern gibt es den TV-Knopf. Er zeigt jeden Fernseher, auf dem CINX gerade offen ist. Der Titel läuft dann auf dem TV an derselben Stelle weiter, mit derselben Tonspur und denselben Untertiteln, und das Handy ist sofort wieder frei. Der TV muss als eigenes Gerät gekoppelt sein.
  - *Anfragen* funktioniert wie Seerr: Trends, Beliebtes, „Weil du … geschaut hast“, Letzte Anfragen und eine Detailseite pro Titel (Handlung, Bewertung, Laufzeit, Trailer, „Mehr wie dieses“). Die Suche findet Filme, Serien und Hörbücher. Auf dem TV steht über der Tastatur, wie viele Treffer es gibt; mit ✓ auf der Tastatur gehst du zu den Ergebnissen.
  - *Hörbücher auf Lautsprechern:* Im Hörbuch-Player gibt es den Knopf *Lautsprecher*. Er zeigt Sonos (pro Gruppe ein Eintrag) und andere Netzwerk-Lautsprecher mit DLNA/UPnP. Der Lautsprecher holt sich das Hörbuch selbst vom Server, das Handy dient nur noch als Fernbedienung und darf aus. Der Fortschritt wird trotzdem gespeichert, und am Ende einer Datei geht es mit der nächsten weiter. Bluetooth-Lautsprecher verbindest du wie gewohnt am Handy oder Fernseher; auf dem iPhone geht im Browser zusätzlich *AirPlay* (HomePod, Apple TV, Sonos mit AirPlay 2).
    Findet CINX keine Lautsprecher, liegt es meist am Docker-Netzwerk *Bridge*. Sonos findet CINX trotzdem; andere Lautsprecher trägst du unter *Verwaltung → Lautsprecher* mit ihrer IP-Adresse ein. Dort steht auch die Adresse, über die die Lautsprecher den Server erreichen.
  - *iPhone und iPad:* Öffne CINX in Safari, tippe auf *Teilen → Zum Home-Bildschirm*. Dann startet CINX wie eine App im Vollbild. Melde dich dort einmal mit einem Kopplungscode an (die Home-Bildschirm-App hat einen eigenen Speicher).
  APK auf den Fernseher bringen: Am einfachsten mit *Send Files to TV* oder *Downloader*. Alternativ per `adb install -r CINX-0.8.4.apk`, wenn das Entwickler-Debugging aktiv ist.
  Updates: Die neue APK einfach über die alte installieren, nicht vorher deinstallieren. Profil, Server und Einstellungen bleiben. (Ab 0.4.0 tragen alle APKs dieselbe Signatur. Wer noch 0.3.x hat, muss einmal deinstallieren.)

## Von unterwegs

Am besten nutzt du **Tailscale** auf dem Server und auf dem Handy. Port 8787 **nicht** im Router freigeben.

- **Unraid 7:** Im Container unter *Bearbeiten* den Schalter **Use Tailscale** aktivieren und einen Namen vergeben, z.B. `cinx`. Beim ersten Start steht im Container-Log ein Anmeldelink. Danach ist CINX unter `http://cinx:8787` erreichbar, bzw. über die Tailscale-IP des Containers.
- **Ältere Unraid-Versionen:** Plugin *Tailscale* installieren. Dann trägst du in der App die Tailscale-IP des Servers ein.
- **Zwei Adressen pro Server:** In der App unter *Server bearbeiten* stehen *Adresse zuhause* (z.B. `http://192.168.1.10:8787`) und *Adresse unterwegs* (z.B. `http://100.101.102.103:8787` oder `http://cinx:8787`). Die App nimmt zuhause die lokale Adresse und wechselt selbst auf Tailscale, sobald die lokale nicht antwortet, auch mitten im Film. Dafür ist kein neuer Kopplungscode nötig. In der Serverliste steht, welche Adresse gerade läuft.
- **Klappt die Tailscale-Adresse nicht?** Öffne sie zuerst im Browser des Handys (Tailscale-App eingeschaltet). Lädt sie dort nicht, liegt es an Tailscale und nicht an CINX. Häufige Gründe: Die Tailscale-App ist aus, das Handy ist in einem anderen Tailnet, oder du nimmst die IP des Unraid-Servers, obwohl der Container mit *Use Tailscale* eine eigene IP hat (oder umgekehrt). Der Port bleibt `:8787`.

## Passwort vergessen

Lege im Einstellungsordner eine leere Datei `reset-password` an (Unraid: `/mnt/user/appdata/heimkino/reset-password`) und starte den Container neu. Danach kannst du auf `/admin` ein neues Passwort setzen.

## Für Fortgeschrittene: Umgebungsvariablen

Normalerweise brauchst du sie nicht. Wenn du sie setzt, haben sie Vorrang vor der Einrichtungsseite und erscheinen dort als gesperrt.

| Variable | Bedeutung |
|---|---|
| `RADARR_URL`, `RADARR_KEY`, `SONARR_URL`, `SONARR_KEY`, `SAB_URL`, `SAB_KEY` | Dienste |
| `TMDB_KEY` | TMDB-Schlüssel für Entdecken und Serien-Trailer |
| `ABS_URL`, `ABS_KEY` | Audiobookshelf (Hörbücher) |
| `RMAB_URL`, `RMAB_KEY` | ReadMeABook (Hörbücher anfragen) |
| `PROWLARR_URL`, `PROWLARR_KEY` | Prowlarr (Hörbücher suchen, wenn kein ReadMeABook) |
| `CINX_TOKEN` | festes gemeinsames Token für ältere Apps (der alte Name `HEIMKINO_TOKEN` geht weiterhin) |
| `PATH_MAP` | `/movies=/media/movies;/tv=/media/tv` |
| `MEDIA_DIRS` | wo nach Ordnern gesucht wird (Standard `/media`) |
| `HWACCEL` | `auto`, `vaapi`, `qsv` oder `none` |
| `MAX_HEIGHT` | `720`, `1080`, `1440` oder `2160` |
| `PUID`, `PGID` | Benutzer, unter dem der Server läuft (Standard 99:100) |

## Image

Bei jedem Push auf `main` baut GitHub Actions (`.github/workflows/docker.yml`) das Image `ghcr.io/blauersamtt/cinx-server` für amd64 und arm64. Es ist öffentlich, eine Anmeldung bei GitHub ist nicht nötig. Unter dem alten Namen `ghcr.io/blauersamtt/heimkino-server` erscheint dasselbe Image weiterhin, bestehende Container laufen also ohne Änderung weiter.

Selbst bauen geht auch: `docker build -t cinx-server server/`

## Prüfen

```sh
curl http://SERVER-IP:8787/health
```

Meldet ein Film „Datei nicht lesbar“, prüfst du auf `/admin` unter *Medienordner → Ordner prüfen*.

## Grenzen

- Beim Umwandeln wird HDR nicht in SDR umgerechnet, die Farben wirken dann blass.
- Text-Untertitel (SRT, ASS, WebVTT, eingebettet oder als Datei daneben wie `Film.de.srt`) gehen immer. Bild-Untertitel (PGS, VobSub) gehen nur, wenn das Gerät die Datei direkt abspielt.
- Im Browser startet Spulen bei umgewandelten Filmen den Stream an der neuen Stelle neu. Das dauert 1–2 Sekunden.
- Besetzung und Bewertungen von Serien kommen von TVmaze (ohne Schlüssel, braucht Internet). Filme nutzen die Daten von Radarr (TMDB).
