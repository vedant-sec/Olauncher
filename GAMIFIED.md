# Prism Constellation preview

Prism Constellation is a separate edition of Progress Launcher. Its debug Android package is
`com.mine.progresslauncher.gamified.debug`, so it installs alongside the existing launcher and
has its own Android app data. The browser edition uses `prism_constellation_db` and `prism.*`
settings rather than the original mirror's storage.

From the workspace root, build the web preview with `npm run build`, then serve it with
`npm run preview -- --host 127.0.0.1 --port 4174`. Open
`http://127.0.0.1:4174/?gamified=1`.

For Android, build `Olauncher/web` with `npm run build`, then run
`./gradlew assembleDebug -PgamifiedEdition=true` from `Olauncher`. The resulting APK is
`app/build/outputs/apk/debug/app-debug.apk`; copy it elsewhere before building the normal
edition, since both editions use the same Gradle output path.

Prism starts with removable sample data in its **own** database. Remove it with the
“Remove preview” control. Daily quest swaps are saved per day; past activity days and monthly
constellations are derived from completed work and are not deleted when a streak breaks.
