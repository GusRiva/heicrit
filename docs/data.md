# HeiCrit Data Model

This document describes the data model used by HeiCrit: how TEI/XML source files are structured, how they reference each other, and what data structures the backend produces for the frontend.

---

## 1. Overview

Three kinds of file work together:

```
apparatus/edition_app.xml   ←  lists all witnesses; contains <app> entries
    │  corresp="…/synoptic_map.xml"
    ↓
synopses/synoptic_map.xml   ←  aligns every location across every witness
    │  target="a:l_5 ba:l_5 bb:l_5 …"
    ↓
texts/Witness_A.xml         ←  tokenised witness text (words have xml:id)
texts/Witness_Ba.xml
…
```

The **apparatus file** is the entry point. It declares all witnesses, defines short prefixes for them, and records textual variants. The **synoptic map** is a global alignment table that maps each location in the base text (Leithandschrift) to the corresponding element in every other witness. The **witness text files** contain the actual word-for-word text, each token tagged with a unique `xml:id`.

---

## 2. Witness Text Files (`texts/*.xml`)

Each manuscript copy is encoded as a standalone TEI document. Words are tokenised so the apparatus can reference them by ID.

### Structure

```xml
<TEI xmlns="http://www.tei-c.org/ns/1.0">
  <teiHeader>
    <fileDesc>
      <sourceDesc>
        <msDesc>
          <msIdentifier>
            <idno ana="hc:EditorialSiglum">A</idno>  <!-- editorial abbreviation -->
          </msIdentifier>
        </msDesc>
      </sourceDesc>
    </fileDesc>
  </teiHeader>
  <text ana="hc:CompleteExpression">
    <body>
      <lg ana="hc:Couplet" xml:id="lg_1">
        <l n="5" xml:id="l_5">
          <w xml:id="w_5_1">
            <choice><orig>D</orig><reg>d</reg></choice>ienſtman
          </w>
          <c> </c>
          <w xml:id="w_5_2">was</w>
          <c> </c>
          <w xml:id="w_5_3">er</w>
          <c> </c>
          <w xml:id="w_5_4">zu<choice><orig>ͦ</orig><reg>o</reg></choice></w>
        </l>
        <l n="6" xml:id="l_6">
          <w xml:id="w_6_1">Er</w>
          <c> </c>
          <w xml:id="w_6_2">nam</w>
          …
        </l>
      </lg>
    </body>
  </text>
</TEI>
```

### Elements

| Element | Attributes | Purpose |
|---------|-----------|---------|
| `<lg>` | `xml:id="lg_N"` | Line group (couplet, stanza) |
| `<l>` | `n="N"`, `xml:id="l_N"` | Line; the `@n` number matches `@loc` in apparatus entries |
| `<w>` | `xml:id="w_N_M"` | Word token at position M in line N; **the primary reference target** |
| `<pc>` | `xml:id="pc_N_M"` | Punctuation token (period, comma, …) |
| `<c>` | — | Whitespace separator; not addressable, not selectable |
| `<choice>` | — | Editorial choice between two forms |
| `<orig>` | — | Diplomatic form (exactly as in manuscript) |
| `<reg>` | — | Regularised/normalised form |
| `<am>` / `<abbr>` | — | Abbreviation mark / abbreviated form; shown in the apparatus |
| `<ex>` / `<expan>` | — | Its expansion; not shown when the `<choice>` also has the `<am>`/`<abbr>` |
| `<titlePart>` | `xml:id="titlePart_N"` | Title elements; same ID scheme |

### ID Conventions

```
l_5        line 5
w_5_1      word 1 in line 5
w_5_2      word 2 in line 5
pc_5_3     punctuation at position 3 in line 5
gap_leaf_1 placeholder for a missing leaf (lacuna)
```

---

## 3. Apparatus File (`apparatus/*.xml`)

The apparatus file is the central file of a project. It declares all witnesses and contains all textual variants.

### Overall Structure

```xml
<TEI xmlns="http://www.tei-c.org/ns/1.0">
  <teiHeader>
    <fileDesc>
      <sourceDesc>
        <listWit> … </listWit>        <!-- witness declarations -->
      </sourceDesc>
    </fileDesc>
    <encodingDesc>
      <listPrefixDef> … </listPrefixDef>   <!-- prefix → file mapping -->
    </encodingDesc>
  </teiHeader>
  <text>
    <body>
      <listApp corresp="../synopses/synoptic_map.xml">
        <desc> … </desc>             <!-- optional: introduction to the apparatus -->
        <app …> … </app>             <!-- apparatus entries -->
        <app …> … </app>
      </listApp>
    </body>
  </text>
</TEI>
```

### Witness Declarations (`listWit`)

```xml
<listWit>
  <witness xml:id="A" ana="hc:Leithandschrift">
    <ptr target="../texts/AH_A.xml"/>
    <idno ana="hc:EditorialSiglum">A</idno>
  </witness>
  <witness xml:id="Ba">
    <ptr target="../texts/AH_Ba.xml"/>
    <idno ana="hc:EditorialSiglum">Ba</idno>
  </witness>
  <witness xml:id="Bb">
    <ptr target="../texts/AH_Bb.xml"/>
    <idno ana="hc:EditorialSiglum">Bb</idno>
  </witness>
</listWit>
```

| Attribute / Element | Meaning |
|--------------------|---------|
| `witness/@xml:id` | Internal identifier; used in `wit="#A"` references |
| `witness/@ana="hc:Leithandschrift"` | Marks the base manuscript (exactly one per project) |
| `ptr/@target` | Relative path to the witness text file |
| `idno[@ana="hc:EditorialSiglum"]` | The siglum printed in the apparatus (A, Ba, Bb …) |

The order of `<witness>` elements in `listWit` defines the display order of witnesses throughout the application.

### Prefix Definitions (`listPrefixDef`)

```xml
<listPrefixDef>
  <prefixDef ident="a"  matchPattern="(.+)"
             replacementPattern="../texts/AH_A.xml/$1"
             ana="hc:SynopticTextPrefixDefinition"/>
  <prefixDef ident="ba" matchPattern="(.+)"
             replacementPattern="../texts/AH_Ba.xml/$1"
             ana="hc:SynopticTextPrefixDefinition"/>
  <prefixDef ident="bb" matchPattern="(.+)"
             replacementPattern="../texts/AH_Bb.xml/$1"
             ana="hc:SynopticTextPrefixDefinition"/>
</listPrefixDef>
```

Each `prefixDef` maps a short prefix to the witness file it belongs to. The prefix is used in all `corresp` and `target` attributes throughout the project (see §4). `ana="hc:SynopticTextPrefixDefinition"` marks definitions that participate in the synoptic map.

### Apparatus introduction (`listApp/desc`)

An optional introductory comment for the whole apparatus, edited in the UI via **Edit → Apparatus Introduction…**. It is a `<desc>`, always the first child of `<listApp>`, with inline content only: text, plus `<mentioned>` for italics (as in entry notes):

```xml
<listApp corresp="../synopses/synoptic_map.xml">
  <desc>Die Lesarten von <mentioned>B</mentioned> werden nur verzeichnet, wenn …</desc>
  <app …> … </app>
</listApp>
```

Saving empty text removes the `<desc>`. Re-sorting entries by verse after creating one moves only the `<app>` children, so the `<desc>` stays first. Helpers: `get_introduction(root)` / `set_introduction(root, html)` in `apparatus.py`.

### Apparatus Entries (`<app>`)

```xml
<!-- Single-token variant -->
<app loc="6" corresp="a:l_6">
  <lem wit="#A"       corresp="a:w_6_1">Er</lem>
  <rdg wit="#Ba #Bb"  corresp="ba:w_6_1 bb:w_6_1">der</rdg>
</app>

<!-- Multi-token variant: lemma spans a range -->
<app loc="5" corresp="a:l_5">
  <lem wit="#A"      corresp="a:range(w_5_1, w_5_4)">Dienſtman wars er zuͦ</lem>
  <rdg wit="#Ba #Bb" corresp="ba:range(w_5_1, w_5_4) bb:range(w_5_1, w_5_4)">
    Vn̄ was ein dinſteman von
  </rdg>
</app>

<!-- Two independent variants at the same location -->
<app loc="6" corresp="a:l_6">
  <lem wit="#A"      corresp="a:w_6_4">mange</lem>
  <rdg wit="#Ba #Bb" corresp="ba:w_6_4 bb:w_6_4">eine</rdg>
</app>
```

| Element / Attribute | Meaning |
|--------------------|---------|
| `app/@loc` | Location number (matches `<l @n>` in the Leithandschrift) |
| `app/@corresp` | Reference to the line in the Leithandschrift (`leiths_prefix:l_N`) |
| `lem` | The lemma — the reading adopted by the editor (from the Leithandschrift) |
| `lem/@wit` | Witness(es) supporting the lemma, preceded by `#` |
| `lem/@corresp` | Exact token(s) in the Leithandschrift text this lemma covers |
| `rdg` | A variant reading from one or more other witnesses |
| `rdg/@wit` | Witnesses supporting this reading, space-separated, each preceded by `#` |
| `rdg/@corresp` | Token(s) in each witness's text that correspond to this reading |

Multiple `<app>` elements may share the same `@loc` and `@corresp` when there are several independent points of variation within one line.

### Emendations in the critical text

The base text may carry editorial emendations: `<choice><sic>…</sic><corr>…</corr></choice>` (inside a token, or spanning whole tokens with its own `xml:id`), `<supplied>` (added text) and `<surplus>` (text the editor deletes — inside a token, or wrapping whole tokens with its own `xml:id`). Worked examples: `test_data/emendatio/spec/app_emendatio.xml`; a loadable project with one example per line: `test_data/emendatio/`.

When an `<app>`'s `@target` span contains an emendation, it is processed twice:

Outside emendations too, the lemma is the base text normalized (`<reg>`, long s as `s`), without punctuation unless the entry is on punctuation alone. In every reading a `<pc>` attaches to the preceding word, an opening mark (`„ ‚ « ‹ ( [`) to the following one (`location_resolver._render_tokens`).

1. **Lemma** — the emended text, emended parts in italics: `*K*atzen`; in-word surplus is dropped (`grau`); a whole-token surplus target (`a:surplus_1`) becomes a gap, `*vor* grau`, while the suggested target for one includes the word before it (see *Surplus* below); a token-spanning choice (`a:choice_1`) shows its corr tokens, `*keine Hunde*`.
2. **Uncorrected base reading** — the base text's own reading, attributed to the base witness plus every `hc:BaseTextSupportingVariant` reading.

The display order after `]` is: first the sigla of every `hc:CorrectionVariant` reading (the source of the emendation), merged into one group, without their text and never abbreviated as *rel.*; then the uncorrected base reading; then all other readings: `*K*atzen] C, Tatzen A B, om. D`. Without a correction reading (a conjecture) the line starts with the base reading (`*K*atzen] Tatzen A`). Readings are separated by commas.

The typology of the other readings never depends on whether the base text is emended. Two extra `rdg/@ana` values:

| `@ana` | Meaning |
|--------|---------|
| `hc:CorrectionVariant` | Optional marker, added after the variant type (`"hc:SubstitutionVariant hc:CorrectionVariant"`): this reading was used to emend the base text. |
| `hc:BaseTextSupportingVariant` | Used instead of a variant type: the witness agrees with the base text's uncorrected reading. Merged into the base reading at an emendation, otherwise not displayed. |

Not treated as emendations: `<supplied>` beside an `<orig>` in a `<choice>` (reconstruction of illegible text) and a standalone `<sic>` without `<corr>`.

A reading covering all remaining witnesses with text at the location (at least two) is printed as **rel.** and moved last (`Tatzen] om. D, Katzen rel.`). This applies to every entry except the source-of-emendation sigla. A `<rdg>` without `@wit` gets its witnesses from its `<ptr>` prefixes.

**Main witness.** In a reading of several witnesses, the first `<ptr>` child of the `<rdg>` names the main witness. The reading's text is taken from it, and its siglum is listed first, whatever the order in `@wit` (`<rdg wit="#b #c"><ptr target="c:w_5_2"/><ptr target="b:w_5_2"/></rdg>` shows C's wording as `… C B`). The backend reports it as the reading's `main_wit` and lists it first in `attributes.wit`. In the UI, clicking another siglum of a saved entry makes that witness the main one: `POST /apparatus/reading/main-witness` moves its `<ptr>`s first and its id first in `@wit`. In New/Edit Entry mode the *Main* select picks it, defaulting to the first witness selected. Transposition readings (`<link>`s) have no main witness.

**Emendations without an `<app>`** are never silent: for every emendation in the base text that no `<app>` target covers (neither the emendation nor any of its tokens), the backend generates a provisional entry by the same rules (`Nachts] Nachtss A`). Generated entries are only shown, never written to the file. They carry `is_generated: True` and `id: None`, and come from `apparatus.get_generated_entries()`, while `get_entries()` keeps returning only the real `<app>` entries, whose positions the write routes rely on. Responses to the frontend use `get_display_entries()` (real entries followed by generated ones). In the UI they are marked *not saved*, can't be dragged, edited or deleted, and their **Create Entry** button starts creation mode with the lemma preselected. Once an `<app>` records the emendation, the generated entry disappears.

An empty `<corr/>` (deleting its `<sic>`) is dropped from the lemma, like an in-word `<surplus>`. A token-spanning `<choice>` without an `xml:id` is addressed as a range over both its sides.

When creating an entry, selecting exactly the tokens of a whole-token `<surplus>` or of one side of a token-spanning `<choice>` stores the container's id as `@target`. A reading's variant type left on *auto* is Addition, Omission or Substitution, decided only by whether word tokens or gap positions are selected on either side; the readings' text is never compared. `hc:CorrectionVariant` and `hc:BaseTextSupportingVariant` are always set by hand, and the variant-type select only offers them when the lemma is an emended span (checked via `/api/apparatus/emendation-check`).

### Word division in the critical text

The texts encode regularized word division as an orig/reg `<choice>` whose one side is only a `<c>` space and whose other side is empty (or holds a `<metamark ana="hc:WordDivider">`):

```xml
<!-- the source separates, the edition joins: "ver tribe" -> "vertribe" -->
<w xml:id="w_32_2_7">ver<choice><orig><c> </c></orig><reg/></choice>tribe</w>
<!-- the source joins, the edition separates: "darumb" -> "dar umb" -->
<w xml:id="w_100_37_2">dar</w><choice><orig/><reg><c> </c></reg></choice><w xml:id="w_100_37_3">umb</w>
```

A `<choice>` that also holds `<pc>` (spacing around punctuation) is punctuation regularization, not word division (`location_resolver.word_division_side`).

Between two tokens such a choice decides the spacing: diplomatic renderings follow the `<orig>`, normalized ones the `<reg>` (`darumb` in a reading, `dar umb` in the lemma); elsewhere tokens are always joined with a space.

An `<app>` whose `@target` contains one in the base text is a word-division entry (`is_word_division: True`, also together with `is_emendation`). It is shown like an emendation: the normalized lemma, then the base text's own division as `base_reading`, with the base witness and every `hc:BaseTextSupportingVariant` reading (`vertribe] ver tribe Bn`). The target is the token holding the choice, or the range of the tokens on either side of it:

```xml
<app target="bn:w_32_2_7" ana="hc:WordDivisionRegularization"/>
<app target="bn:range(w_100_37_2, w_100_37_3)" ana="hc:WordDivisionRegularization">
  <rdg wit="#b" ana="hc:BaseTextSupportingVariant"><ptr target="b:range(w_100_37_2, w_100_37_3)"/></rdg>
</app>
```

`@ana="hc:WordDivisionRegularization"` is written by HeiCrit: the create and update routes add it when the target contains a word division and remove it otherwise (`Apparatus.sync_app_markers`). The display does not depend on it, so older entries covering such a place show the base division too. Such an entry may have no `<rdg>` at all (as may a surplus entry, below); any other entry needs at least one. A word division inside text the editor deletes (`<surplus>`, a correction's `<sic>`) is ignored.

Every word division in the base text that no `<app>` target covers gets a generated entry (`is_generated`, `is_word_division`), like an unrecorded emendation; a whole-verse entry doesn't count as covering it.

### Surplus

Text the editor deletes is a `<surplus>` inside a token (`gene<surplus>i</surplus>ſen`) or around whole tokens (`<surplus><w>des</w></surplus>`, e.g. a dittography). An entry on it (`is_surplus: True`, always also `is_emendation`) shows the edited text as lemma and the base text's own reading after it: `genesen] geneiſen Bn`.

A lemma is text of the edition, so a deleted whole word is cited with the word before it in the verse, as MHG editions do: `des] des des Bn`, `latîn] latin zetuſcheze bracht Bn`. At the start of a verse the following word is used instead (`sind] Nachts sind A`). The suggested (generated) target is therefore `range(previous word, last deleted word)`; if the previous word holds an emendation of its own, that is part of the same suggestion (`*K*atzen] Tatzen sehr A`). Selecting only the deleted words still works and lifts to the `<surplus>` id, if it has one.

Like word division, a saved entry is marked `@ana="hc:SurplusEmendation"` by HeiCrit (`Apparatus.sync_app_markers`; together with `hc:WordDivisionRegularization` if the target holds both), and it may have no `<rdg>` at all.

### Verse transpositions

A witness that has verses in another order than the base text is found by `verse_transpositions.find_verse_transpositions(apparatus, synoptic_loci)`. It compares each witness's own **document order** of its verses with the base text's; the synoptic map only supplies which witness verse corresponds to which base verse (its link order is not reliable around added verses). Verses one side lacks are left out. In witness order, the verses are split into minimal blocks that cover a contiguous run of base positions; every block of two or more verses is a transposition. One proposal per base span, witnesses with the same order sharing a reading. Nothing is written until the editor approves: `POST /apparatus/verse-transpositions` lists the proposals (`recorded` if the file already has them), `POST /apparatus/verse-transpositions/write` with the chosen `targets` writes them and re-sorts the entries by verse.

```xml
<app target="bn:range(l_86_33, l_86_36)">
  <rdg wit="#bl" ana="hc:TranspositionVariant">
    <link target="bn:l_86_33 bl:l_86_33"/>
    <link target="bn:l_86_34 bl:l_86_34"/>
    <link target="bn:l_86_35 bl:l_86_35"/>
    <link target="bn:l_86_36 bl:l_86_36"/>
  </rdg>
</app>
```

`@target` is the base verse span; the `<link>`s pair each base verse with the witnesses' verses, in base order. The order shown is read from the witness texts: `33–36] ord. 35. 36. 33. 34 Bl` (`is_verse_transposition: True`; a whole-verse entry, so it is shown at each verse of the span). A transposition reading does not count as recording an omission, so a verse missing inside the span is still suggested. Like word transpositions, these entries can't be edited (the update route refuses `<app>`s with `<link>`s).

### Whole-verse entries

A variant covering one or more whole verses addresses `<l>` elements instead of word tokens. The synoptic map's own token for a verse a witness lacks (`h3:right(l_4)`) is reused as that reading's pointer.

```xml
<!-- omission: H3 lacks verses 5–6 -->
<app target="bn:range(l_epilog_5, l_epilog_6)">
  <rdg wit="#h3" ana="hc:OmissionVariant"><ptr target="h3:right(l_epilog_4)"/></rdg>
</app>
<!-- substitution of a whole verse -->
<app target="bn:l_epilog_6">
  <rdg wit="#k2" ana="hc:SubstitutionVariant"><ptr target="k2:l_epilog_6"/></rdg>
</app>
<!-- addition: H3 and Z1 have verse 40a, which the base text lacks -->
<app target="bn:right(l_26_40)">
  <rdg wit="#h3 #z1" ana="hc:AdditionVariant"><ptr target="h3:l_26_40a"/><ptr target="z1:l_26_40a"/></rdg>
</app>
```

An entry is a whole-verse entry (`is_verse_entry: True`) when its `@target` is an `<l>`, a `range()` of `<l>`, or `left()`/`right()` of an `<l>`. Its lemma shows no verse text, only the verse number: nothing for a single verse (the location number is shown anyway), `5–6` for a span (`5–6 om. H3`). Several verses of one reading are joined with ` | `. An addition is placed at its added locus (40a), since all verses added after the same base verse share that target. An entry over several verses (one `<app>`: an addition `40a–40c`, an omission `5–6`) is also shown at each of its other loci (40b, 40c; 6), suggestions included: `get_display_entries()` appends display-only copies with the same `id` and their own `corresp`/`loc`, marked `repeated_from` (the first locus). Its reading is never abbreviated as **rel.**

When creating or editing an entry, clicking a witness row's siglum selects that witness's whole verse; the selection is kept across locations, so a span is built by selecting the verse at each location. On save, consecutive verses are collapsed into `range()` and the variant type is set from the shape: base verse absent → `hc:AdditionVariant`, reading verse absent → `hc:OmissionVariant`, otherwise `hc:SubstitutionVariant`.

**Suggestions from the synoptic map**: like unrecorded emendations, verses the synoptic map shows as missing appear as generated, unsaved entries. A witness whose token at a locus is `left()`/`right()` of an `<l>` lacks that verse (omission); consecutive loci form one span, and witnesses with the same span share one reading. A locus whose base token is `left()`/`right()` of an `<l>` is an addition by the witnesses that have a verse there. Lacunae (`gap_*`) are not variants and produce no suggestion. A verse already recorded by a real whole-verse entry for a witness is not suggested again. They come from `apparatus.get_display_entries(synoptic_loci)`; "Create Entry" preselects all of their rows.

---

## 4. Reference Notation

All `@corresp` and `@target` values use a unified prefix-colon notation:

```
prefix:reference
```

where `prefix` is the short identifier defined in `prefixDef` and `reference` is an element `xml:id` or a special expression.

### Patterns

| Pattern | Meaning |
|---------|---------|
| `a:l_5` | Witness `a`, element with `xml:id="l_5"` |
| `ba:w_6_1` | Witness `ba`, word element `w_6_1` |
| `a:range(w_5_1, w_5_4)` | Witness `a`, all tokens from `w_5_1` to `w_5_4` inclusive |
| `c:gap_leaf_1` | Witness `c` has a lacuna here (whole leaf missing); displayed as *om.* |
| `e:left(l_29)` | Witness `e` aligns with the beginning of line `l_29` (partial-page reference) |
| `e:right(l_59)` | Witness `e` aligns with the end of line `l_59` |
| `a:titlePart_1` | Witness `a`, title element |

**Multiple references in one attribute** are space-separated. In `rdg/@corresp` this is common when the same reading variant appears at corresponding positions in several witnesses:

```
corresp="ba:w_6_1 bb:w_6_1"       ← w_6_1 in Ba, w_6_1 in Bb
corresp="ba:w_7_2 ba:w_7_3 bb:w_7_2 bb:w_7_3"  ← two tokens in each witness
```

### Insertion and deletion references

`left(w_N_M)` and `right(w_N_M)` appear in two distinct contexts with **different meanings**:

| Context | `left(id)` meaning |
|---------|-------------------|
| Synoptic map `<link @target>` | Witness aligns with the left margin of line `id` (pagination difference) |
| Apparatus `<lem/@corresp>` or `<rdg/@corresp>` | Position marker: entry concerns the gap **before** token `id` |

In the apparatus, `left(w_N_M)` is a **position marker**, not a token ID. It means "the gap immediately before token `w_N_M`" — a synoptic alignment position where this witness has no word.

**Example — A lacks a word that Ba/Bb have:**

```xml
<!-- Ba and Bb have "einem" before their "ieſlichen" (ba:w_7_2 / bb:w_7_2).
     A has nothing at that position. The entry is anchored to the gap
     before A's w_7_2 ("miſlichen"). The lem content is classical apparatus
     context notation ("vor miſlichen" = "before miſlichen"), not variant text. -->
<app loc="7" corresp="a:l_7">
    <lem wit="#A"      corresp="a:left(w_7_2)"><emph>vor</emph> miſlichen</lem>
    <rdg wit="#Ba #Bb" corresp="ba:w_7_2 bb:w_7_2">einem</rdg>
</app>
```

Reading the entry: at the gap before A's `w_7_2`, A has nothing; Ba and Bb have "einem". This records an **omission in A** (or equivalently, an addition in Ba/Bb).

The sibling `<rdg>` points to a regular token (`ba:w_7_2`), not a `left()` position, because Ba/Bb do have a word there — their token numbering is shifted by one relative to A precisely because they have the extra word.

**Mapping to HTML spans** — `a:left(w_7_2)` corresponds to the `syn-token-pre` span with `data-token-id="w_7_2"` in A's row of the synoptic comparison view. That span represents the empty insertion slot before the word.

| Reference syntax | HTML span class | `data-token-id` |
|-----------------|-----------------|----------------|
| `prefix:left(w_N_M)` | `syn-token-pre` | `w_N_M` |
| `prefix:w_N_M` | `syn-tei-w` | `w_N_M` |
| `prefix:right(w_N_M)` | `syn-token-post` | `w_N_M` |

---

## 5. Synoptic Map (`synopses/synoptic_map.xml`)

The synoptic map is a stand-off alignment document. It enumerates every location in the edition and lists the corresponding element in every witness.

### Structure

```xml
<TEI xmlns="http://www.tei-c.org/ns/1.0" ana="hc:SynopticMap">
  <teiHeader>
    <encodingDesc>
      <listPrefixDef>
        <!-- same prefixDef elements as apparatus -->
      </listPrefixDef>
    </encodingDesc>
  </teiHeader>
  <standOff>
    <link n="1"  target="a:l_1  ba:l_1  bb:l_1  c:gap_leaf_1 e:left(l_29)"/>
    <link n="5"  target="a:l_5  ba:l_5  bb:l_5  c:gap_leaf_1 e:left(l_29)"/>
    <link n="6"  target="a:l_6  ba:l_6  bb:l_6  c:gap_leaf_1 e:left(l_29)"/>
    <link n="62a" target="a:l_62a ba:l_62a …"/>   <!-- sub-location -->
    …
  </standOff>
</TEI>
```

### `<link>` element

| Attribute | Meaning |
|-----------|---------|
| `@n` | Sequential location number; may be fractional (62a, 78b) for insertions |
| `@target` | Space-separated list of witness references, one per witness; the first entry anchors on the Leithandschrift |

The synoptic map is referenced by the apparatus file via `listApp/@corresp="../synopses/synoptic_map.xml"`. It is loaded separately by the backend and drives the Location Details panel.

---

## 6. Python Data Structures (Backend)

The backend (`apparatus.py`, `synoptic_map.py`) parses the XML and exposes structured data through the API.

### Apparatus entry (`apparatus.get_entries()`)

```python
{
    'id': int,          # 1-based, sequential within the apparatus file
    'loc': str,         # e.g. "5" or "62a"
    'corresp': str,     # e.g. "a:l_5"  (anchors to leithandschrift line)
    'lemma': {
        'text': str,    # plain text content of <lem>
        'attributes': { # all XML attributes of <lem>
            'wit':     '#A',
            'corresp': 'a:range(w_5_1, w_5_4)',
            # …
        }
    } | None,
    'readings': [
        {
            'text': str,
            'attributes': {
                'wit':     '#Ba #Bb',
                'corresp': 'ba:range(w_5_1, w_5_4) bb:range(w_5_1, w_5_4)',
            }
        },
        # … one dict per <rdg> element
    ],
    'is_emendation': bool,  # @target span contains an editorial emendation
    'is_word_division': bool,  # @target span contains a regularized word division
    'is_surplus': bool,     # @target span contains text the editor deletes (<surplus>)
    'is_verse_transposition': bool,  # whole-verse entry with <link> transposition readings
    'base_reading': {       # only when is_emendation or is_word_division: the base text's own reading
        'text': str, 'html': str,
        'wit_ids': ['a', 'b'],  # base witness + hc:BaseTextSupportingVariant witnesses
        'attributes': {'wit': '#a #b', 'corresp': str},
    },
    'is_generated': bool,   # only in get_generated_entries(): unrecorded emendation, id None
    'is_placeholder': bool  # True if synthesised from synoptic map (no <app> in file)
}
```

**Placeholder entries**: When the synoptic map contains a location that has no `<app>` entry in the apparatus file, the frontend merge creates a placeholder entry with `is_placeholder: True`. This ensures navigation covers every synoptic location even when no variant has been recorded yet.

### Witness mapping (`apparatus.get_witness_to_prefix_mapping()`)

```python
{
    'A': {
        'synoptic_prefix': 'a',            # prefix used in corresp/target attributes
        'target_file':     '../texts/AH_A.xml',
        'siglum':          'A'
    },
    'Ba': {
        'synoptic_prefix': 'ba',
        'target_file':     '../texts/AH_Ba.xml',
        'siglum':          'Ba'
    },
    # …
}
```

Keys are the `witness/@xml:id` values from `listWit`.

### Synoptic loci (`synoptic_map.get_loci()`)

```python
{
    'a:l_5': {
        'n':      '5',
        'target': ['a:l_5', 'ba:l_5', 'bb:l_5', 'c:gap_leaf_1', 'e:left(l_29)']
    },
    'a:l_6': {
        'n':      '6',
        'target': ['a:l_6', 'ba:l_6', 'bb:l_6', 'c:gap_leaf_1', 'e:left(l_29)']
    },
    # …
}
```

The dict key is always `{leiths_prefix}:{element_id}` matching the first entry in `@target`.

### Witness info (`synoptic_map.get_wits()`)

```python
{
    'a':  { 'file_name': '../texts/AH_A.xml',  'elements_count': int, 'siglum': 'A' },
    'ba': { 'file_name': '../texts/AH_Ba.xml', 'elements_count': int, 'siglum': 'Ba' },
    # …
}
```

---

## 7. Token Model in the Synoptic Comparison View

When the frontend requests `/api/synoptic/compare`, the backend retrieves the XML element for each witness at that location and converts it to HTML using `process_synoptic_unit_for_comparison()`. The result is a flat sequence of `<span>` elements:

```html
<!-- For line 6 of witness A -->
<span class="syn-token syn-token-pre"  data-token-id="w_6_1"> </span>
<span class="syn-token syn-tei-w"      data-token-id="w_6_1">Er</span>
<span class="syn-token syn-token-pre"  data-token-id="w_6_2"> </span>
<span class="syn-token syn-tei-w"      data-token-id="w_6_2">nam</span>
<span class="syn-token syn-token-pre"  data-token-id="w_6_3"> </span>
<span class="syn-token syn-tei-w"      data-token-id="w_6_3">ime</span>
…
<span class="syn-token syn-token-post"> </span>
```

### Span classes

| Class | Purpose |
|-------|---------|
| `syn-token` | Applied to all interactive token spans |
| `syn-token-pre` | The **space before** a token. Represents the *insertion/deletion position* immediately preceding this word. Selecting it in creation mode records that a word was added before this token (or that this token is absent in this witness). |
| `syn-tei-w` | An actual **word** token (`<w>` in the source XML) |
| `syn-tei-pc` | A **punctuation** token (`<pc>` in the source XML) |
| `syn-token-post` | Trailing space after the last token on the line |

### `data-token-id`

All three span types (`syn-token-pre`, `syn-tei-w`, `syn-tei-pc`) carry the same `data-token-id` value, matching the `xml:id` of the corresponding source XML element. This allows the frontend to:

- Locate the correct token in any witness given a `prefix:token_id` reference
- Apply apparatus highlighting to the right element
- Build `corresp` values for new apparatus entries

### Apparatus highlighting

Highlighting targets the span that matches the `corresp` reference type:

- Plain `prefix:w_N_M` → highlight the `syn-tei-w` span (the word itself)
- `prefix:left(w_N_M)` → highlight the `syn-token-pre` span before that word (the empty gap)
- `prefix:right(w_N_M)` → highlight the `syn-token-post` span after that word
- `prefix:range(w_N_M, w_N_K)` → highlight all word spans in the range

The CSS classes used are:

| Class | Colour | Applied to |
|-------|--------|-----------|
| `highlight-lemma` | green | Lemma token(s) / gap in the Leithandschrift row |
| `highlight-reading-1` | orange | First reading's token(s) in witness rows |
| `highlight-reading-2` | purple | Second reading (when multiple readings exist) |
| `has-apparatus` | light grey | Any token that has any apparatus entry at this location |

### Creation mode and pre-space selection

When the user activates **New Variant** mode, all `syn-token` spans become clickable. Selecting a `syn-token-pre` means: "the variant I am recording affects the *position before* this word" — for instance, a word that is present in one witness but absent in another, or an addition. The selected tokens (pre-spaces and words) are collected, their `data-token-id` values assembled into `corresp` strings, and eventually written into the apparatus XML as new `<lem>` / `<rdg>` elements.

---

## 8. API Endpoints (summary)

| Endpoint | Method | What it does |
|----------|--------|-------------|
| `/api/apparatus/parse` | POST | Parse apparatus file; store global `Apparatus` object |
| `/api/witnesses/load` | POST | Extract witness mappings from parsed apparatus |
| `/api/synoptic/load` | POST | Load synoptic map with witness data |
| `/api/maintext/generate` | POST | Run pipeline; produce HTML of Leithandschrift |
| `/api/project/finalize` | POST | Return all combined project data |
| `/api/synoptic/compare` | POST | Render tokens for a given `data_link` (e.g. `"a:l_6 ba:l_6"`) |
| `/api/apparatus/save` | POST | Insert new `<app>` entries into the apparatus XML file |
| `/api/apparatus/entry/<id>` | PUT | Update an existing entry in the in-memory apparatus |
| `/api/sigla-mapping` | GET | Return the witness-to-prefix mapping |
| `/api/apparatus/introduction` | POST | The apparatus introduction (`listApp/desc`) as `{html, text}` or null, and whether the file has a `<listApp>` |
| `/api/apparatus/introduction/save` | POST | Save the introduction from editor HTML (italics → `<mentioned>`); empty text removes it |
| `/api/apparatus/verse-transpositions` | POST | Proposed verse transpositions of the open apparatus (`recorded` if already in the file) |
| `/api/apparatus/verse-transpositions/write` | POST | Write the chosen proposals (`targets`) as `<app>`s, sorted by verse |
| `/api/apparatus/emendation-check` | POST | For a lemma `target`: lifted target, whether it is emended, a word division or a surplus, emended and uncorrected text |
