"""
Verse transpositions: a witness's verses in another order than the base
text's, found from each witness's own document order and written - after
the editor approves them - as
<app target="a:range(l_5, l_6)"><rdg ana="hc:TranspositionVariant"><link/>...</rdg></app>,
shown as "5–6] ord. 6. 5 B C".
"""

import os
import re
import shutil
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'backend'))

from apparatus import Apparatus  # noqa: E402
from verse_transpositions import find_verse_transpositions  # noqa: E402

PROJECT = os.path.join(ROOT, 'test_data', 'emendatio')


def _verse(xml, n):
    match = re.search(rf'<l n="{n}" xml:id="l_{n}">.*?</l>', xml, re.S)
    assert match, n
    return match.group(0)


def _move_before(path, moved, before):
    """Put verse `moved` right before verse `before` in a witness file."""
    xml = path.read_text(encoding='utf-8')
    verse = _verse(xml, moved)
    xml = xml.replace(verse, '', 1)
    target = _verse(xml, before)
    path.write_text(xml.replace(target, verse + target, 1), encoding='utf-8')


def _project(tmp_path):
    """B and C have 6 before 5; D has 4 before 2."""
    project = tmp_path / 'emendatio'
    shutil.copytree(PROJECT, project)
    texts = project / 'texts'
    _move_before(texts / 'B' / 'B_1.xml', 6, 5)
    _move_before(texts / 'C' / 'C_1.xml', 6, 5)
    _move_before(texts / 'D' / 'D_1.xml', 4, 2)
    return project, project / 'apparatus' / 'app_emendatio.xml'


def _loci(lacking=None):
    """Synoptic loci 1-8 for a-d; lacking: {verse n: witness prefix} without that verse."""
    loci = {}
    for n in range(1, 9):
        targets = [f'{p}:l_{n}' for p in 'abcd']
        for prefix in (lacking or {}).get(n, []):
            targets['abcd'.index(prefix)] = f'{prefix}:right(l_{n - 1})'
        loci[f'a:l_{n}'] = {'n': str(n), 'target': targets}
    return loci


def _summary(proposals):
    return [(p['target'], p['label'], [(r['order'], r['wit_ids']) for r in p['readings']], p['recorded'])
            for p in proposals]


def test_find(tmp_path):
    _, app_path = _project(tmp_path)
    proposals = find_verse_transpositions(Apparatus(str(app_path)), _loci())
    assert _summary(proposals) == [
        ('a:range(l_2, l_4)', '2–4', [(['4', '2', '3'], ['d'])], False),
        ('a:range(l_5, l_6)', '5–6', [(['6', '5'], ['b', 'c'])], False),
    ]
    links = proposals[1]['readings'][0]['links']
    assert links == [{'base': 'a:l_5', 'witnesses': ['b:l_5', 'c:l_5']},
                     {'base': 'a:l_6', 'witnesses': ['b:l_6', 'c:l_6']}]


def test_nothing_without_reordering(tmp_path):
    project = tmp_path / 'emendatio'
    shutil.copytree(PROJECT, project)
    apparatus = Apparatus(str(project / 'apparatus' / 'app_emendatio.xml'))
    assert find_verse_transpositions(apparatus, _loci()) == []


def test_missing_verse_inside_the_span(tmp_path):
    # D lacks verse 3 (synoptic map): its order of the rest is 4. 2
    _, app_path = _project(tmp_path)
    proposals = find_verse_transpositions(Apparatus(str(app_path)), _loci({3: ['d']}))
    assert _summary(proposals)[0] == ('a:range(l_2, l_4)', '2–4', [(['4', '2'], ['d'])], False)


def test_entry_display_and_omission_kept(tmp_path):
    _, app_path = _project(tmp_path)
    loci = _loci({3: ['d']})
    xml = app_path.read_text(encoding='utf-8')
    app_path.write_text(xml.replace('</listApp>', (
        '<app target="a:range(l_2, l_4)"><rdg wit="#d" ana="hc:TranspositionVariant">'
        '<link target="a:l_2 d:l_2"/><link target="a:l_4 d:l_4"/></rdg></app></listApp>'), 1),
        encoding='utf-8')
    apparatus = Apparatus(str(app_path))
    entry = next(e for e in apparatus.get_entries() if e['target'] == 'a:range(l_2, l_4)')
    assert entry['is_verse_transposition'] and entry['is_verse_entry']
    assert entry['lemma']['text'] == '2–4'
    assert entry['readings'][0]['text'] == 'ord. 4. 2'
    assert entry['readings'][0]['html'] == '<i>ord.</i> 4. 2'

    display = apparatus.get_display_entries(loci)
    shown_at = sorted(e['corresp'] for e in display if e.get('id') == entry['id'])
    assert shown_at == ['a:l_2', 'a:l_3', 'a:l_4']
    # D's missing verse 3 is still suggested as an omission
    assert any(e.get('is_generated') and e['target'] == 'a:l_3' and e['readings'][0]['attributes']['wit'] == '#d'
               for e in display)
    # and the transposition counts as recorded
    assert find_verse_transpositions(apparatus, loci)[0]['recorded']


def test_write_route(tmp_path):
    from app import create_app

    project, app_path = _project(tmp_path)
    files = {str(p.relative_to(tmp_path)): {'content': p.read_text(encoding='utf-8')}
             for p in project.rglob('*.xml')}
    client = create_app().test_client()
    assert client.post('/api/project/open', json={
        'apparatus_filepath': 'emendatio/apparatus/app_emendatio.xml',
        'project_files': files}).status_code == 200
    request = {'apparatus_file': 'apparatus/app_emendatio.xml', 'project_directory': str(project)}

    proposals = client.post('/api/apparatus/verse-transpositions', json=request).get_json()['proposals']
    assert [p['target'] for p in proposals] == ['a:range(l_2, l_4)', 'a:range(l_5, l_6)']

    response = client.post('/api/apparatus/verse-transpositions/write',
                           json={**request, 'targets': ['a:range(l_5, l_6)']})
    data = response.get_json()
    assert response.status_code == 200, data
    assert data['written'] == 1
    xml = app_path.read_text(encoding='utf-8')
    assert ('<app target="a:range(l_5, l_6)"><rdg wit="#b #c" ana="hc:TranspositionVariant">'
            '<link target="a:l_5 b:l_5 c:l_5"/><link target="a:l_6 b:l_6 c:l_6"/></rdg></app>') in xml
    # sorted into the file by verse: before the verse-6 and later entries
    assert xml.index('a:range(l_5, l_6)') < xml.index('a:choice_1')
    entry = next(e for e in data['apparatus_entries'] if e.get('target') == 'a:range(l_5, l_6)')
    assert entry['readings'][0]['text'] == 'ord. 6. 5'

    # again: recorded, nothing written
    proposals = client.post('/api/apparatus/verse-transpositions', json=request).get_json()['proposals']
    assert [p['recorded'] for p in proposals] == [False, True]
    response = client.post('/api/apparatus/verse-transpositions/write',
                           json={**request, 'targets': ['a:range(l_5, l_6)']})
    assert response.get_json()['written'] == 0

    # a transposition can't be edited
    index = next(i for i, e in enumerate(Apparatus(str(app_path)).get_entries())
                 if e['target'] == 'a:range(l_5, l_6)')
    response = client.post('/api/apparatus/entry/update', json={
        **request, 'entry_index': index, 'target': 'a:l_5',
        'readings': [{'wit': ['b'], 'ana': 'hc:SubstitutionVariant', 'ptrs': ['b:l_5']}]})
    assert response.status_code == 400
