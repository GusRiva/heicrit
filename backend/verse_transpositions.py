"""
Verse transpositions: verses a witness has in a different order than the
base text. Found by comparing each witness's own document order of its
verses with the base text's; the synoptic map only says which witness verse
corresponds to which base verse (its link order is not reliable around added
verses). The editor reviews the proposals and only then are they written as
<app target="bn:range(l_33, l_36)"> entries with one hc:TranspositionVariant
<rdg> of <link>s per order ("33–36] ord. 35. 36. 33. 34 Bl").
"""

from __future__ import annotations

from typing import Any

from heipy.namespaces import ns
from load_functions import parse_location_token

TRANSPOSITION_ANA = 'hc:TranspositionVariant'


def _real_verse(resolver, token: str | None) -> dict | None:
    """The parsed spec of token if it is one whole verse (not a gap position)."""
    spec = parse_location_token(token) if token else None
    if spec and spec['kind'] == 'single' and resolver.is_verse_spec(spec):
        return spec
    return None


def _blocks(ranks: list[int]) -> list[tuple[int, int]]:
    """
    Minimal (start, end) index blocks of a sequence of ranks 0..n-1 (in
    witness order) that hold exactly the ranks start..end: a block closes
    as soon as the highest rank seen equals the current index.
    """
    blocks, start, highest = [], 0, -1
    for i, rank in enumerate(ranks):
        highest = max(highest, rank)
        if highest == i:
            blocks.append((start, i))
            start = i + 1
    return blocks


def find_verse_transpositions(apparatus, synoptic_loci: dict | None) -> list[dict[str, Any]]:
    """
    Every verse transposition of every witness, as proposals:
    {target, loc, label, display, recorded,
     readings: [{wit_ids, order: ['35', '36', '33', '34'],
                 links: [{base: 'bn:l_33', witnesses: ['bl:l_33']}, ...]}]}
    One proposal per base span; witnesses with the same order share a reading.
    """
    resolver = apparatus.get_resolver()
    base_prefix = apparatus._base_prefix()
    if not base_prefix or not synoptic_loci:
        return []

    mapping = apparatus.get_witness_to_prefix_mapping()
    prefix_to_wit = {info.get('synoptic_prefix'): wit_id for wit_id, info in mapping.items()
                     if info.get('synoptic_prefix')}
    wit_order = list(mapping)

    # (base verse id, witness verse id) pairs per witness prefix
    pairs: dict[str, list[tuple[str, str]]] = {}
    for locus in synoptic_loci.values():
        targets = locus.get('target') or []
        base_spec = next((_real_verse(resolver, t) for t in targets
                          if t.startswith(f'{base_prefix}:') and _real_verse(resolver, t)), None)
        if not base_spec:
            continue
        for token in targets:
            spec = _real_verse(resolver, token)
            if not spec or spec['prefix'] == base_prefix or spec['prefix'] not in prefix_to_wit:
                continue
            pairs.setdefault(spec['prefix'], []).append((base_spec['id'], spec['id']))

    label_cache: dict[str, str] = {}

    def label(base_id: str) -> str:
        if base_id not in label_cache:
            n, _ = resolver.resolve_line_locator(base_prefix, base_id)
            label_cache[base_id] = n or base_id
        return label_cache[base_id]

    # base span -> order (tuple of base ids in witness order) -> reading
    spans: dict[tuple[str, str], dict[tuple, dict]] = {}
    for prefix, witness_pairs in pairs.items():
        # one pair per witness verse and per base verse
        seen_base, seen_wit, unique = set(), set(), []
        for base_id, wit_id in witness_pairs:
            if base_id in seen_base or wit_id in seen_wit:
                continue
            seen_base.add(base_id)
            seen_wit.add(wit_id)
            unique.append((base_id, wit_id))
        in_witness_order = sorted(unique, key=lambda p: resolver._document_order_key(prefix, p[1]))
        base_sorted = sorted(unique, key=lambda p: resolver._document_order_key(base_prefix, p[0]))
        rank = {pair: i for i, pair in enumerate(base_sorted)}
        ranks = [rank[pair] for pair in in_witness_order]
        for start, end in _blocks(ranks):
            if end == start:
                continue
            block = in_witness_order[start:end + 1]
            in_base_order = sorted(block, key=lambda p: rank[p])
            span = (in_base_order[0][0], in_base_order[-1][0])
            order = tuple(base_id for base_id, _ in block)
            reading = spans.setdefault(span, {}).setdefault(order, {'wit_ids': [], 'links': {}})
            reading['wit_ids'].append(prefix_to_wit[prefix])
            for base_id, wit_id in in_base_order:
                reading['links'].setdefault(base_id, []).append(f'{prefix}:{wit_id}')

    recorded = _recorded_transpositions(apparatus)
    proposals = []
    for (first, last), orders in spans.items():
        target = f'{base_prefix}:range({first}, {last})'
        readings = []
        for order, reading in orders.items():
            wit_ids = sorted(reading['wit_ids'], key=lambda w: wit_order.index(w) if w in wit_order else len(wit_order))
            links = [{'base': f'{base_prefix}:{base_id}', 'witnesses': witnesses}
                     for base_id, witnesses in sorted(reading['links'].items(),
                                                      key=lambda kv: resolver._document_order_key(base_prefix, kv[0]))]
            readings.append({'wit_ids': wit_ids, 'order': [label(b) for b in order], 'links': links})
        readings.sort(key=lambda r: wit_order.index(r['wit_ids'][0]) if r['wit_ids'][0] in wit_order else 0)
        loc, _ = resolver.resolve_line_locator(base_prefix, first)
        span_label = f'{label(first)}–{label(last)}'
        all_wits = {w for r in readings for w in r['wit_ids']}
        proposals.append({
            'target': target,
            'loc': loc,
            'label': span_label,
            'readings': readings,
            'recorded': all_wits <= recorded.get(target, set()),
            'sort_key': resolver._document_order_key(base_prefix, first),
        })
    proposals.sort(key=lambda p: p.pop('sort_key'))
    return proposals


def _recorded_transpositions(apparatus) -> dict[str, set]:
    """target -> witness ids with a TranspositionVariant reading in an <app> of that target."""
    recorded: dict[str, set] = {}
    root = apparatus._root
    if root is None:
        return recorded
    for app in root.iter(f"{{{ns['tei']}}}app"):
        target = app.get('target')
        if not target:
            continue
        for rdg in app.findall('tei:rdg', namespaces=ns):
            if TRANSPOSITION_ANA in (rdg.get('ana') or '').split():
                recorded.setdefault(target, set()).update(
                    w.lstrip('#') for w in (rdg.get('wit') or '').split())
    return recorded


def proposal_readings_for_write(proposal: dict) -> list[dict]:
    """The readings of a proposal in the shape build_new_format_app_element takes."""
    return [{'wit': r['wit_ids'], 'ana': TRANSPOSITION_ANA, 'links': r['links']} for r in proposal['readings']]
