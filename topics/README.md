# Topic bank

Curated Topics for the channel (plan §6.1, ADR-0002, ADR-0016). `topics sync` reads every
`*.yaml` file in this folder; this README is not read.

## Topics: `topics/*.yaml`

Each file is a YAML list of Topics. Split them across files however you like (for example
one file per category); a `slug` must be unique across all files.

```yaml
- slug: decoy-effect                  # explicit, never derived from the title; lowercase-and-hyphens
  title: Why a third price option sells the second
  category: pricing
  angle_seed: The decoy as a comparison anchor   # optional
  sources:                            # 1 to 3
    - url: https://en.wikipedia.org/wiki/Decoy_effect
    - url: https://example.com/annual-report-2025.pdf   # non-Wikipedia: needs an excerpt file
```

YAML owns `title`, `category`, `angle_seed` and `sources`. The database owns runtime state
(`status`, fail, orphan and reject counts, cooldown, used time); sync never overwrites it.

## Source Excerpts: `topics/sources/<slug>/<n>.md`

Every source that is not a `https://<lang>.wikipedia.org/wiki/<Title>` URL needs an excerpt
file, where `<n>` is the source's position in the Topic's `sources` list (1, 2 or 3). Paste
only the passages the claims need, verbatim:

```markdown
---
url: https://example.com/annual-report-2025.pdf
accessed_on: 2026-11-18
locator: p. 12, "Pricing tiers"
---
The passage, copied exactly as it appears in the source.
```

`url` must equal the URL in the YAML. The text after the front matter becomes the Source
Snapshot text.

## Commands

```powershell
npm run topics -- sync
```

```powershell
npm run topics -- refresh decoy-effect
```

- **`sync`** imports the YAML idempotently by `slug` and captures a Source Snapshot for every
  source that has none yet: Wikipedia articles with their revision ID, excerpt files as they
  are. Sources that already have a snapshot are not captured again.
- **`refresh <slug>`** captures every source of one Topic again. A changed article or excerpt
  becomes a new snapshot; old snapshots, and the videos bound to them, never change.
- Every broken source is reported by URL: article not found, article renamed (a redirect),
  article shorter than 1500 characters, missing or invalid excerpt file. A Topic becomes a
  Ready Topic only when every one of its sources has a snapshot. The exit code is 0 when every
  source is fine and 65 when the bank is invalid (nothing is written) or a source is broken.
- A changed source becomes a new snapshot, and so does a new Wikipedia revision or a corrected
  excerpt `locator` / `accessed_on` with the same text. When a source reverts to an earlier
  version, that earlier snapshot becomes current again (`restored`). New videos always bind
  the current snapshot of each source the Topic declares.
- Nothing is ever deleted. A Topic removed from YAML keeps its snapshots and is never picked
  again; declaring the same `slug` again brings it back with its runtime state.
