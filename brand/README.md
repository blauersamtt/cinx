# CINX

**Dein Kino. Dein Server.**

CINX ist ein privater Medienserver für zu Hause: Filme und Serien vom eigenen NAS, im Browser, auf dem Handy und auf dem Fernseher. Kein Konto, keine Cloud, kein Tracking. Früher hiess das Projekt „Heimkino“.

## Die Marke in einem Satz

Ein dunkler Saal, ein warmes Licht: CINX ist ruhig und dunkel, und nur das Wichtige glüht – der Abspielknopf, der Fortschritt, das X.

## Name und Schreibweise

- Immer **CINX**, in Versalien. Nicht „Cinx“, nicht „C.I.N.X.“.
- Ausgesprochen wie „Sinks“ (von *Cinema* + *X*). Das X steht für den Kreuzungspunkt: dein Server, deine Geräte, deine Leute.
- Claim: **Dein Kino. Dein Server.** Immer mit Punkt, immer in dieser Reihenfolge.
- Technische Namen bleiben aus Kompatibilitätsgründen „heimkino“ (Container, Ordner `/mnt/user/appdata/heimkino`, Android-Paket `app.heimkino`). Sichtbar ist nur CINX.

## Logo

| Datei | Wofür |
|---|---|
| `assets/Logos/cinx-logo.svg` | Wortmarke für Kopfzeilen, Anmeldung, Brandbook. Mindesthöhe 20 px. |
| `assets/Logos/cinx-mark.svg` | Nur das X, wo wenig Platz ist (Abzeichen, Ladebildschirm). Mindestens 24 px. |
| `assets/Logos/cinx-icon.svg` | App-Symbol und Favicon: das X auf **nacht**, Ecken 22 %. |

Aufbau: „CIN“ in **licht**, das X aus zwei runden Strichen im Verlauf **glut → bernstein** (135°), in der Mitte ein kleines Play-Dreieck in **nacht** ausgeschnitten.

Regeln:
- Das Logo steht nur auf **nacht** oder **kohle**. Nie auf Fotos ohne dunkle Abdeckung.
- Freiraum rundum: mindestens die Höhe des X-Strichs.
- Den Verlauf nie umdrehen, nie einfärben, das X nie drehen oder durch ein anderes Zeichen ersetzen.

## Farbe

CINX ist **nur dunkel**. Es gibt bewusst kein helles Thema: Man schaut abends, oft im dunklen Raum.

- **nacht** ist der Grund, **kohle** und **schiefer** sind die Ebenen darüber. Mehr Ebenen gibt es nicht.
- **licht** für Text, **nebel** für alles Zweitrangige.
- Der **Markenverlauf** (glut → bernstein) ist knapp: Logo, der eine Hauptknopf („Abspielen“) und Fortschrittsbalken. Pro Bildschirm höchstens ein Knopf im Verlauf.
- **akzent** ist der einfarbige Ersatz, wo ein Verlauf nicht geht (Fokusring, aktiver Reiter, Zähler).
- **erfolg** heisst „gesehen“ oder „klappt“, **fehler** heisst „etwas ist schiefgegangen“. Beides nie als Dekoration.
- Text auf glut, bernstein, akzent und erfolg ist immer **nacht**, nie weiss.

## Schrift

Systemschrift: Roboto auf Android, Segoe UI bzw. SF im Browser. Keine Web-Fonts – CINX läuft auch ohne Internet und lädt nichts von Dritten.

- Titel fett (800), leicht enger (–1.5 %).
- Beschriftungen von Fakten („REGIE“, „TON“) klein, fett, in Versalien mit etwas Laufweite.
- Zahlen in Zeitangaben tabellarisch (`font-variant-numeric: tabular-nums`).

## Form

- Ecken: 6 px für Abzeichen, 10 px für Knöpfe, Felder und Poster, 16 px für Dialoge und Profilbilder, rund für Pillen und Personenfotos.
- Poster 2:3, Szenenbilder 16:9. Bilder füllen ihre Fläche (`cover`), ohne Rahmen.
- Schatten nur unter dem Poster auf der Detailseite und unter Menüs. Keine farbigen Leuchteffekte.
- Fokus (Fernbedienung, Tastatur): 3 px **akzent**, 2 px Abstand. Immer sichtbar.

## Ton und Sprache

CINX spricht wie ein guter Freund, der sich mit Technik auskennt: kurz, warm, auf Augenhöhe. Immer **du**, immer Deutsch.

- Sag, was passiert, nicht was das System tut: „Weiter mit S1:F2“ statt „Nächste Episode wird geladen“.
- Fehler erklären, was der Mensch tun kann: „Server nicht erreichbar. Bist du im selben WLAN?“ statt „Connection failed“.
- Keine Ausrufezeichen-Kaskaden, keine Emojis in Meldungen, kein Fachjargon, wo es ein Alltagswort gibt („umwandeln“ statt „transkodieren“, „Folge“ statt „Episode“).
- Knöpfe sind Verben: „Abspielen“, „Fortsetzen“, „Anfragen“, „Verbinden“.
- Zahlen menschlich: „noch 12 Min.“, „1 Std. 45 Min.“, „vor 3 Min.“.

## Bausteine (wie sie in den Apps aussehen)

- **Hauptknopf:** Verlauf glut → bernstein, Text nacht, „▶ Abspielen“ oder „▶ Fortsetzen ab 12:30“.
- **Knopf zweiter Ordnung:** schiefer, Text licht.
- **Kachel:** Poster mit radius-mittel, darunter Titel (13 px, 600) und Jahr in nebel. Fortschritt als 4-px-Balken unten im Bild, im Verlauf. Gesehen: runder Haken in erfolg oben rechts.
- **Profil:** Quadrat mit radius-gross in der Profilfarbe, darin der erste Buchstabe in nacht. Profilfarben: bernstein, akzent, glut, erfolg, ein Blau und ein Violett.
- **Bewertungen:** kleine Chips mit der Quellfarbe (IMDb gelb, Rotten Tomatoes rot, TMDB blau, TVmaze petrol) und dem Wert in licht.

## Symbole

Einfache Unicode-Zeichen statt einer Icon-Schrift: ▶ abspielen, ❚❚ pause, ↺ / ↻ 10 Sekunden, ✓ gesehen, ⚙ Verwaltung, ⇄ Profil wechseln. Auf Android die Material Symbols (abgerundet) in licht.

## Quelle

Die Werte stammen aus `brand/tokens.json` im Repository und sind in `server/web/style.css` (Web und Verwaltung) und in der Android-App umgesetzt.
