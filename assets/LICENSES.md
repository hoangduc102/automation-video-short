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
