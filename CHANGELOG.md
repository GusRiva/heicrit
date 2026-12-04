# Changelog

Format loosely follows [Keep a Changelog](https://keepachangelog.com/).

## v0.4.0 - 2026-12-04

### Verse transpositions
- **Edit → Find Verse Transpositions…** finds every verse a witness has in
  another order than the base text, comparing the order of the verses in
  each witness file with the base text's, and writes the ones the editor
  approves: `33–36] ord. 35. 36. 33. 34 Bl`. Stored as an `<app>` over the
  base verse span with a `hc:TranspositionVariant` `<rdg>` of `<link>`s per
  order; shown at each verse of the span.

### Surplus
- A deleted whole word (`<surplus>` around tokens) is suggested together with
  the word before it, as a lemma is always text of the edition: `des] des
  des Bn` instead of `om.] des Bn` (at the start of a verse, with the word
  after it). An emendation of that previous word joins the same suggestion.
- A surplus entry can be saved without readings of other witnesses; the
  saved `<app>` is marked `ana="hc:SurplusEmendation"`, set and removed by
  HeiCrit on every save.

### Word division
- A regularized word division in the base text (an orig/reg `<choice>` whose
  one side is just a `<c>` space) is recorded like an emendation: the lemma
  shows the edited division, then the base text's own (`vertribe] ver tribe
  Bn`, `dar umb] darumb Bn`). Places without an entry are suggested as
  *not saved*; such an entry can be saved without further readings.
- The saved `<app>` is marked `ana="hc:WordDivisionRegularization"`, set and
  removed by HeiCrit on every save.
- Readings follow such a choice between two tokens: diplomatic `darumb`,
  normalized `dar umb`.
- A word division inside deleted text (`<surplus>`, a correction's `<sic>`)
  is ignored.

### Apparatus introduction
- **Edit → Apparatus Introduction…** opens a dialog for an introductory
  comment to the whole apparatus, saved as `<desc>`, the first child of
  `<listApp>` (italics as `<mentioned>`, as in notes).
- Re-sorting entries by verse after creating one no longer assumes every
  child of `<listApp>` is an `<app>`, so the `<desc>` stays first.

### Help
- A user guide inside the app: **Help → HeiCrit Help** (F1) or the "?" button
  at the right end of the toolbar opens it in a small window
  (`frontend/help.html`).

### Apparatus display
- Readings after the lemma are separated by commas instead of semicolons.
- Emendations: right after `]` come the sigla of the source of emendation
  (`hc:CorrectionVariant` readings, merged, without their text), then the
  base text's uncorrected reading, then all other readings
  (`*K*atzen] C, Tatzen A B, om. D`).
- Text the editor deletes (in-word `<surplus>`, empty `<corr/>`) is no longer
  marked `[ ]` in the lemma; it is simply left out (`grau] grauenhaft A`).
- Verses of a reading that spans several of them are separated by `|`
  instead of `/` (`Ende | gut`).
- A whole-verse entry over several verses (added verses 32a–32c, omitted
  verses 5–6) is shown at each of them, not only at the first; it is still
  one entry in the file.
- An abbreviation in a `<choice>` shows only its abbreviated form: `<am>`
  (or `<abbr>`), not also the expansion `<ex>` (`<expan>`), in the apparatus
  readings and in the witness lines of Location Details.
- Punctuation follows printing conventions: the lemma leaves it out (unless
  the entry is on punctuation alone), and in readings it attaches to the
  preceding word (`sind· alle`), an opening mark (`„`) to the following one.
  No space before `]` (`sêle lîp und guot] ſel und muot Z1`).

## v0.3.1 - 2026-11-24

### Locations other than verses
- Apparatus entries at a heading (`<head>`) and any other element a synoptic
  map can link (`<p>`, `<titlePart>`, `<s>`, `<seg>`, `<label>`, `<div>`)
  are shown; before, only entries inside a verse (`<l>`) appeared. Elements
  can nest (`div` > `l` > `seg`): an entry belongs to the nearest element
  around it that the synoptic map links.
- Locations without `@n` are labelled by their kind ("Head", "Label", ...),
  and entries are listed in base-text order.
- The base text panel shows these elements as units with their label in
  the margin (clickable, highlighted like verses); headings no longer vanish.
- Whole-location entries (click a row's siglum) work for all of them, not
  only verses; consecutive elements of one kind form a span (`range(p_1, p_2)`).

### Main witness of a reading
- In a reading of several witnesses, the witness whose `<ptr>` comes first
  is the main witness: the reading shows its text and lists its siglum first.
- Click another siglum of a saved reading to make it the main witness; in
  New/Edit Entry mode, the "Main" select chooses it.

### Other
- Emendation markers (`hc:CorrectionVariant`, `hc:BaseTextSupportingVariant`)
  are only set by hand and only offered when the lemma is an emended span;
  "auto" decides only Addition/Omission/Substitution.
- Moving away from an entry being edited asks for confirmation first.


## v0.3.0 - 2026-11-19

### Emendations in the critical text
- Base-text emendations (`<choice><sic/><corr/></choice>`, `<supplied>`,
  `<surplus>`, also spanning whole tokens) are now handled: the lemma shows
  the emended text with emended parts in italics, followed by the base
  text's own uncorrected reading (`*K*atzen] Tatzen A B, Katzen C, om. D`).
  Previously both sides of a sic/corr pair were concatenated ("TKatzen").
- New reading types `hc:CorrectionVariant` (marker) and
  `hc:BaseTextSupportingVariant`, set by hand when creating/editing entries;
  offered only when the lemma is an emended span.
- Emendations in the base text that have no apparatus entry yet appear as
  generated, unsaved entries (`Nachts[ ] ] Nachtss A`); "Create Entry" turns
  one into a real entry with the lemma preselected.
- A reading covering all remaining witnesses is abbreviated **rel.**
- The base text panel and the base text row in Location Details show the
  emended text; other witnesses and the diplomatic row show the uncorrected text.
- Test project `test_data/emendatio/` and a pytest suite (`tests/`).

### Whole-verse entries
- Entries can address whole verses (`<l>`) instead of words: in creation/edit
  mode, click a row's siglum to select that witness's verse. Spans of
  consecutive verses are saved as `range(l_5, l_6)`; the apparatus shows only
  the verse number (`5–6 om. H3`).
- Verses the synoptic map shows as missing in a witness (omissions) or in the
  base text (additions) appear as suggested, unsaved entries; "Create Entry"
  preselects them for confirmation. Lacunae are not suggested.

### Other
- Multi-word readings stored as one `<ptr>` per word now show every word,
  in text order; word order and adjacency no longer depend on the ids.
- The lemma shows the normalized form (`<reg>`, ſ as s).
- The desktop app's "Open Project" dialog starts at the last opened project.

### Scribal corrections
- `<del>`/`<add>` (inside `<subst>` or on their own, also spanning whole
  words) are displayed instead of being run together ("doas"): the
  regularized base-text row shows the addition underlined without the
  deletion; the diplomatic row and other witnesses show the deletion struck
  through and the addition underlined. The apparatus follows the same rules
  (lemma: addition only; readings: both marked).

### Packaging
- Debug pipeline output (`backend/tmp/`) and `__pycache__` are no longer
  included in the installers.


## v0.2.0 - 2026-09-03

### Frontend Changes
- The "Base Text" panel toolbar (heading + Edit Punctuation button) now stays
  pinned to the top of the panel while scrolling the base text, instead of
  scrolling out of view.
- The loaded-apparatus tab now shows the apparatus file's own title (read
  from its TEI header, same as the file-picker labels) instead of
  `App: <siglum>`.
- Removed the "HeiCrit Critical Apparatus Editor" banner in the top navbar. It made
  sense for the originally-planned online deployment but is just wasted
  space now that the app is used locally as a desktop app.

### Major Bug Fixed
- Windows app crashing on startup with `ModuleNotFoundError: No module named
  'heipy.heipipe'`. The packaged app installed the `heipy` submodule as an
  editable pip install, which bakes an absolute build-machine path into
  `site-packages` that doesn't exist on the end user's PC; `heipy` is now
  installed normally so its files are copied directly into the bundled venv.

## v0.1.0 - 2026-09-01

_Initial release._
