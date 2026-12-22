# SyZMsg

Eigener Messenger für Android und Windows, ohne eigenen Server.

**Download:**
[Android (APK)](https://github.com/patrickseissler-max/sysmsg/releases/latest/download/SyZMsg.apk) ·
[Windows](https://github.com/patrickseissler-max/sysmsg/releases/latest/download/SyZMsg-Setup.exe)

- Verbinden per Einmal-Code (24 Stunden gültig)
- Verbundene Geräte schicken Texte und Dateien direkt (WebRTC). Aufbau und Ersatzweg über öffentliche MQTT-Vermittler (EMQX, HiveMQ) ohne Tageslimit; ntfy.sh nur als Ablage für nicht abgeholte Nachrichten. Alles Ende-zu-Ende verschlüsselt
- Sprach- und Videoanrufe direkt zwischen den Geräten
- Profilfoto, „Chat leeren“ und Löschen bei beiden Seiten
- Fotos, Videos und Dateien direkt von Gerät zu Gerät (bis 1 GB, beide müssen online sein)

## Gleichbleibende Signatur (für Updates)
Ohne das Actions-Secret `SIGNING_KEY` (Base64 eines JKS, Alias `syzmsg`, Passwort `syzmsg-key`)
wird jede APK mit einem neuen Schlüssel signiert und lässt sich nicht über die alte installieren.

## Test
`node test/e2e.js` (braucht Playwright)
