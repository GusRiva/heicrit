# Apparatus Editing

This is a user guide to the main HeiCrit workflow: opening a project and creating, editing, deleting, and reordering critical-apparatus entries. For the Synoptic Map Editor (a separate sub-feature for editing witness alignment), see [`synopse_editing.md`](synopse_editing.md). For the underlying XML data model, see [`data.md`](data.md).

The same instructions, written for end users, are built into the app: **Help → HeiCrit Help** (F1) or the **?** button at the right end of the toolbar opens [`frontend/help.html`](../frontend/help.html) in a small window. Keep the two in step when the workflow changes.

---

## Opening a project

**File → Open Project** (or the folder icon in the toolbar). Pick a directory containing `apparatus/`, `texts/`, and `synopses/` subfolders (see the README for the expected layout). In the desktop app the dialog starts at the last opened project.

- If the project has more than one apparatus file, you'll be asked which one to open. **File → Switch Apparatus File** (the arrows icon) opens another one later.
- If the apparatus file's declared synoptic map can't be resolved and the project has more than one candidate synoptic map, you'll be asked which one to use.
- A loading overlay shows progress through each step (reading files, parsing the apparatus, loading witness mappings, processing the synoptic map, generating the main text, building the interface).

Once loaded, the project opens as a tab (titled with the apparatus file's own title) with three panels: **Base Text** (left), **Critical Apparatus** (right), and **Location Details** (bottom of the apparatus panel).

---

## The three panels

- **Base Text** — the base witness, continuously readable, with editorial emendations carried out (emended text in italics). Each location (verse, heading, paragraph, …) has its number or label in the margin; click it to go to that location. The active location is highlighted.
- **Critical Apparatus** — the classical apparatus display: one entry per location, in base-text order, formatted *lemma*`]` *reading sigla*, with the readings separated by commas. Locations with multiple entries show them stacked as subentries. See [Reading the apparatus](#reading-the-apparatus).
- **Location Details** — shows the currently active location: one row per witness, in witness order, with that witness's text at this point (the "Synoptic Comparison"). This is where you click words to build lemma/reading selections. Words that already belong to an entry have a grey background. Scribal additions are underlined and deletions struck through. The base-text row shows the normalized, emended text; the **▸** next to its siglum shows or hides the diplomatic (as transmitted) form below it.

Click any entry in the Critical Apparatus panel to make it active and load its Location Details.

---

## Reading the apparatus

- `Katzen] Hatzen B, om. D, Kätzen rel.` — the lemma (the base text's reading, normalized and without punctuation), then each reading with its witnesses' sigla.
- ***om.*** — the witness omits the lemma; also shown for a lacuna.
- **rel.** (*reliqui*) — a reading shared by all remaining witnesses that have text at this location (at least two). It is always listed last.
- **Whole-verse entries** show only the verse number(s): `5–6 om. H3`.
- **Emendations** — see [Emendations](#emendations) for the order of the readings.
- **not saved** — a suggested entry that isn't in the file yet: an emendation in the base text without an entry, or a verse the synoptic map shows as missing in a witness (or in the base text). These can't be dragged, edited or deleted; select one and click **Create Entry** to record it, with the selection already made.

---

## Navigating entries

- **← Previous / Next →** buttons step through apparatus entries in base-text order; the counter shows position (e.g. `3 / 12`).
- **Go to:** type a location/verse number and press **Go** or **Enter**.
- Clicking a location number in the Base Text also jumps to that location's details.

While an entry is being edited, moving to another location asks for confirmation first; confirming discards the edit.

---

## Creating a new entry

1. Click **New Entry** (it becomes **Finish**, and **Cancel** plus the reading-group, variant-type and main-witness selectors appear) — or press **N** on the keyboard (ignored while typing in a note or other text field, and while editing an existing entry).
2. In the Location Details panel, click words to build your selection:
   - The **lemma** group is selected first (words from the base-text row only) — highlighted **green**.
   - Switch to a reading group via the dropdown, the **+ New reading group** option, or press **1**–**9** on the keyboard (**0** switches back to lemma). Each reading group gets its own highlight color (reading-1 orange, reading-2 purple, reading-3 blue, …).
   - Click words from any other witness row to add them to the active reading group. You can select from more than one witness in the same group if they share the same reading.
   - **Ctrl/Cmd+click** a word to fill in every word between it and the farthest already-selected word in that same row — a quick way to extend a multi-word selection without clicking each word individually.
   - To mark an addition or omission, select a **gap position** instead of a word (click between two words) on the empty side.
3. The variant type is auto-detected from the shape of your selection while the variant-type selector is left on *auto*:

   | Lemma selection | Reading selection | Variant type |
   |---|---|---|
   | word(s) | word(s) | Substitution |
   | gap | word(s) | Addition |
   | word(s) | gap | Omission |

   Only the shape counts; the readings' text is never compared. The manual choices are **Transposition** (see below) and, when the lemma is an emended passage, the two [emendation](#emendations) types.
4. For a reading of several witnesses, the **Main** selector picks its [main witness](#main-witness-of-a-reading) (by default the first witness selected).
5. Click **Finish** to save, or **Cancel** to discard. If the selection is invalid (e.g. a reading group with no tokens, or a lemma spanning more than one location), an error message explains what to fix — you stay in creation mode until it's resolved.

A new entry is inserted into the file in the correct position automatically, even if you create it out of order (e.g. a verse-5 entry after verse 6 already exists).

### Whole-verse entries

In creation or edit mode, click a witness row's **siglum** instead of a word to select that witness's whole verse (or other location element). The selection is kept across locations, so a span is built by selecting the verse at each location. On save, consecutive verses are stored as one `range()`, and the variant type is set from the shape: base verse absent → Addition, reading verse absent → Omission, otherwise Substitution.

An entry for several verses (added verses `32a–32c`, omitted verses `5–6`) stays one entry in the file but is shown at each of those verses.

### Transpositions

For a reading where witnesses reorder words rather than substitute/add/omit them:

1. Select the lemma tokens (base-text words involved), in any order.
2. Switch to a reading group and choose **Transposition** from the variant-type dropdown (only available in creation mode, for non-lemma groups).
3. Click each witness's corresponding tokens **in order** — witness token #1 pairs with lemma token #1, #2 with #2, and so on. Small numbered badges appear under tokens as you click, showing this correspondence. Every witness you select from in this group must contribute exactly as many tokens as the lemma has.
4. Witnesses that share the *same* transposition pattern can be selected together in one reading group — they'll be recorded as one shared link per position rather than duplicated per witness.

### Verse transpositions

**Edit → Find Verse Transpositions…** compares the order of the verses in each witness file with the base text's and lists every difference as `33–36] ord. 35. 36. 33. 34 Bl` (Bl has verses 33–36 in that order). Witnesses with the same order share one reading. New ones are ticked, ones already in the apparatus are greyed out; **Add selected** writes the ticked ones. The entry is shown at each verse of the span; a verse a witness lacks inside the span remains a separate omission entry. Verse transpositions can't be edited — delete and find them again.

---

## Emendations

When the lemma covers an editorial emendation in the base text (`<choice><sic/><corr/></choice>`, `<supplied>`, `<surplus>`), the lemma shows the emended text, the emended parts in italics; text the editor deletes is left out. The readings after `]` are ordered:

1. the sigla of the **source of emendation** readings, merged, without repeating their text (never abbreviated *rel.*);
2. the base text's **uncorrected reading**, attributed to the base witness plus every witness marked as supporting it;
3. all other readings.

Example: `*K*atzen] C, Tatzen A B, om. D`. Without a source reading (a conjecture) the line starts with the uncorrected reading: `*K*atzen] Tatzen A`.

The two emendation types are set by hand in the variant-type selector, which offers them only when the lemma is an emended passage:

- **Source of emendation** — this reading was used to emend the base text (added to the reading's own type, which stays Substitution/Omission/Addition).
- **Supports uncorrected base text** — the witness agrees with the base text's uncorrected reading; it is merged into that reading and not shown on its own.

Emendations without an entry appear as **not saved** entries; **Create Entry** starts creation mode with the emended span already selected as the lemma.

**Surplus** (text the editor deletes): inside a word the lemma is the edited word, `genesen] geneiſen Bn`. A deleted whole word is cited with the word before it, since a lemma is always text of the edition: `des] des des Bn` (at the start of a verse, with the word after it). A surplus entry can be saved without readings of other witnesses (**Finish** right away); the `<app>` is marked `ana="hc:SurplusEmendation"`, set by HeiCrit.

## Word division

When the base text regularizes word division (`<choice><orig><c> </c></orig><reg/></choice>` for a space the edition removes, `<choice><orig/><reg><c> </c></reg></choice>` for one it adds), the entry works like an emendation: the lemma shows the edited division, followed by the base text's own: `vertribe] ver tribe Bn`, `dar umb] darumb Bn`. Spacing that comes with punctuation (a `<choice>` that also holds a `<pc>`) is not word division.

Every such place without an entry appears as **not saved**. **Create Entry** preselects the lemma; add readings of other witnesses (the emendation types are offered too), or click **Finish** right away to save it with no further reading. The saved `<app>` is marked `ana="hc:WordDivisionRegularization"`; HeiCrit sets and removes this marker itself whenever the entry is saved.

---

## Main witness of a reading

When several witnesses share a reading, its text is taken from the **main witness**, whose siglum is listed first. To change it on a saved entry, click another siglum of that reading in the Critical Apparatus panel. In creation/edit mode, use the **Main** selector. Transpositions have no main witness.

---

## Editing an entry

Select the entry (in the Critical Apparatus panel or via navigation) and click **Edit Entry**. Adjust the token selection the same way as creating an entry, then click **Finish** to save or **Cancel** to discard. Moving to another location while editing asks for confirmation and then discards the edit.

Two kinds of entries can't be edited here (yet): **transpositions**, and entries whose adopted reading was manually overridden (an explicit `<lem>`). Clicking Edit Entry on one shows an explanation instead of entering edit mode.

---

## Deleting an entry

Select the entry and click **Delete Entry** (hidden for placeholder locations, for *not saved* suggestions, and for entries with a manually overridden adopted reading — but unlike editing, transpositions *can* be deleted). You'll be asked to confirm — this can't be undone.

---

## Reordering entries within a verse

If a location has more than one entry, drag by the **⋮⋮** handle to reorder them. This is purely about *your* editorial ordering when multiple entries share one verse.

---

## Adding editorial notes

Each entry has a small **+** area. Click it and type a note; **Ctrl/Cmd+I** toggles italics within the note. A checkmark save button appears while the note is focused — click it, or simply click elsewhere, to save.

---

## Apparatus introduction

**Edit → Apparatus Introduction…** opens a dialog for an introductory comment to the whole apparatus. Type the text, using **Ctrl/Cmd+I** for italics, and click **Save**. Leave the text empty and save to remove the introduction. **Cancel** or **Esc** closes the dialog; if you changed the text, you are asked first. The introduction is stored in the apparatus file as a `<desc>`, the first child of `<listApp>`.

---

## Editing punctuation

Click **Edit Punctuation** at the top of the Base Text panel. Small dots appear between the words: click one to insert a punctuation mark or toggle the space there; click an existing mark to change or remove it. Click the button again to leave this mode.

---

## Saving and files

Entry creation, editing, deletion, reordering, main-witness changes, and notes all save directly to the apparatus XML file as you perform them — there's no separate "save project" step for apparatus data.

---

## Reloading texts after an external fix

If you notice a mistake in a witness's transcription or tokenization, fix it in whatever tool you use to edit the TEI/XML text files, then click **Reload Texts** in the toolbar. This re-reads the witness text files, regenerates the Base Text panel and the current Location Details comparison, and leaves you on the same apparatus entry — no need to reopen the project. It does not touch the apparatus XML file itself.

If an entry is in progress (creating or editing), you'll be asked to confirm first — reloading discards it, since the token positions it refers to may no longer match.

Reloading re-reads the files already selected when the project was opened, without reprompting the folder picker. If the files can no longer be accessed (e.g. the project folder was moved), you'll get an error asking you to reopen the project directory instead.
