# Asset licenses

Every font, music track and sound effect a video can contain is listed here with its source
and license (plan §8, ADR-0006), so a Content ID claim can be disputed with evidence.

## Fonts

Bundled from `node_modules` into the Remotion bundle; a render never fetches them (plan §9).

| package | version | font | license | source | ai_generated |
| --- | --- | --- | --- | --- | --- |
| `@fontsource/inter` | 5.3.0 | Inter by Rasmus Andersson | SIL OFL 1.1 | https://www.npmjs.com/package/@fontsource/inter | no |
| `twemoji-colr-font` | 15.0.3 | Twemoji as a COLR font, built by Tilman Vatteroth with Mozilla's twemoji-colr | Font: SIL OFL 1.1; emoji art: Twemoji by Twitter, Inc. and contributors, CC BY 4.0 (https://github.com/twitter/twemoji#license) | https://www.npmjs.com/package/twemoji-colr-font | no |

## Audio

`pipeline` reads this table at startup and refuses to run unless:

- every audio file under `assets/audio/` has a row, and every row's file exists;
- every row has a title, author, source URL, license, `downloaded_on` (`YYYY-MM-DD`) and
  evidence (where the proof of license is kept, for example a saved license page or receipt);
- `ai_generated` is `no` on every row: only human-created music and SFX are used (ADR-0006);
- at least one `music` track and one `whoosh` exist.

`role` is `music` (background, -24 dB under the narration with sidechain ducking; each video
gets one, chosen by its Video ID), `whoosh` (played at every scene transition), or `pop` and
`cash` (recorded for later use). `file` is relative to `assets/`, with `/`.

To add a file: put it under `assets/audio/music/` or `assets/audio/sfx/`, add its row, and
keep the license evidence where the `evidence` column says.

| file | role | title | author | source_url | license | downloaded_on | ai_generated | evidence |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| audio/music/Badinerie - The Soundlings.mp3 | music | Badinerie | The Soundlings | https://www.youtube.com/audiolibrary | YouTube Audio Library standard license, attribution not required | 2026-11-27 | no | Downloaded by the operator from the YouTube Studio Audio Library; MP3 encoder tag "Google"; the operator read License type "attribution not required" in Studio on 2026-11-27; screenshots of the Studio license panel are in the operator's Google Drive license-evidence folder https://drive.google.com/drive/folders/1QRAJ6sNSTu6jLwPCb9gktxDbIu0dW7ZO |
| audio/music/Deepest Part - The Soundlings.mp3 | music | Deepest Part | The Soundlings | https://www.youtube.com/audiolibrary | YouTube Audio Library standard license, attribution not required | 2026-11-27 | no | Downloaded by the operator from the YouTube Studio Audio Library; MP3 encoder tag "Google"; the operator read License type "attribution not required" in Studio on 2026-11-27; screenshots of the Studio license panel are in the operator's Google Drive license-evidence folder https://drive.google.com/drive/folders/1QRAJ6sNSTu6jLwPCb9gktxDbIu0dW7ZO |
| audio/music/Forever Leaving You - The Soundlings.mp3 | music | Forever Leaving You | The Soundlings | https://www.youtube.com/audiolibrary | YouTube Audio Library standard license, attribution not required | 2026-11-27 | no | Downloaded by the operator from the YouTube Studio Audio Library; MP3 encoder tag "Google"; the operator read License type "attribution not required" in Studio on 2026-11-27; screenshots of the Studio license panel are in the operator's Google Drive license-evidence folder https://drive.google.com/drive/folders/1QRAJ6sNSTu6jLwPCb9gktxDbIu0dW7ZO |
| audio/music/Humoresque - half.cool.mp3 | music | Humoresque | half.cool | https://www.youtube.com/audiolibrary | YouTube Audio Library standard license, attribution not required | 2026-11-27 | no | Downloaded by the operator from the YouTube Studio Audio Library; MP3 encoder tag "Google"; the operator read License type "attribution not required" in Studio on 2026-11-27; screenshots of the Studio license panel are in the operator's Google Drive license-evidence folder https://drive.google.com/drive/folders/1QRAJ6sNSTu6jLwPCb9gktxDbIu0dW7ZO |
| audio/sfx/427823__kinoton__whoosh-1.wav | whoosh | Whoosh #1 | Kinoton | https://freesound.org/people/Kinoton/sounds/427823/ | CC0 1.0 | 2026-11-27 | no | Freesound page shows Creative Commons 0; recorded by swinging a bamboo stick (MixPre-6, Mk 012), checked 2026-11-27 |
| audio/sfx/802451__sadiquecat__stick-whoosh-1.wav | whoosh | Stick - Whoosh 1 | Sadiquecat | https://freesound.org/people/Sadiquecat/sounds/802451/ | CC0 1.0 | 2026-11-27 | no | Freesound page shows Creative Commons 0; recorded swinging a stick (Tascam FR-AV2, Rode NT5); the file's comment tag repeats CC0, checked 2026-11-27 |
| audio/sfx/701104__xkeril__whoosh-stereo-light-transition.wav | whoosh | Whoosh stereo light (transition) | xkeril | https://freesound.org/people/xkeril/sounds/701104/ | CC0 1.0 | 2026-11-27 | no | Freesound page shows Creative Commons 0; made with a pump, recorded in stereo on a Zoom H5n, checked 2026-11-27 |
| audio/sfx/683185__neartheatmoshphere__power-up.wav | pop | Power Up | NearTheAtmoshphere | https://freesound.org/people/NearTheAtmoshphere/sounds/683185/ | CC0 1.0 | 2026-11-27 | no | Freesound page shows Creative Commons 0; recorded with a Neumann TLM-103 on an API Legacy console; not mixed into videos yet, checked 2026-11-27 |
