"""
Text the editor deletes (<surplus>): a whole deleted word is suggested
together with the word before it ("des] des des Bn") - or, at the start of
a verse, the word after it; a saved entry is marked
<app ana="hc:SurplusEmendation"> and needs no other witness.
"""

import os
import shutil
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'backend'))

from apparatus import Apparatus, SURPLUS_ANA, WORD_DIVISION_ANA  # noqa: E402

PROJECT = os.path.join(ROOT, 'test_data', 'emendatio')

# A deleted word at the start of verse 1, and a word holding both a word
# division and a surplus in verse 6.
VERSE_START = ('<w xml:id="w_1_1">Nachts</w>', '<surplus><w xml:id="w_1_1">Nachts</w></surplus>')
BOTH = ('<w xml:id="w_6_7">grau</w>',
        '<w xml:id="w_6_7">gr<choice><orig><c> </c></orig><reg/></choice>au<surplus>e</surplus></w>')


def _project(tmp_path):
    project = tmp_path / 'emendatio'
    shutil.copytree(PROJECT, project)
    text = project / 'texts' / 'A' / 'A_1.xml'
    xml = text.read_text(encoding='utf-8')
    for old, new in (VERSE_START, BOTH):
        assert old in xml, old
        xml = xml.replace(old, new, 1)
    text.write_text(xml, encoding='utf-8')
    return project, project / 'apparatus' / 'app_emendatio.xml'


def test_deleted_word_at_verse_start_takes_the_next_word(tmp_path):
    _, app_path = _project(tmp_path)
    entry = next(e for e in Apparatus(str(app_path)).get_generated_entries() if e['loc'] == '1')
    assert entry['target'] == 'a:range(w_1_1, w_1_2)'
    assert entry['lemma']['text'] == 'sind'
    assert entry['base_reading']['text'] == 'Nachts sind'
    assert entry['is_surplus'] and entry['is_emendation']


def test_recorded_entries_are_flagged(tmp_path):
    _, app_path = _project(tmp_path)
    entries = {e['target']: e for e in Apparatus(str(app_path)).get_entries()}
    assert entries['a:w_4_5']['is_surplus']        # in-token: grau] grauenhaft A
    assert entries['a:surplus_1']['is_surplus']    # whole token, by its id
    assert not entries['a:w_1_4']['is_surplus']    # sic/corr only


def test_routes_bare_entries_and_markers(tmp_path):
    from app import create_app

    project, app_path = _project(tmp_path)
    files = {str(p.relative_to(tmp_path)): {'content': p.read_text(encoding='utf-8')}
             for p in project.rglob('*.xml')}
    client = create_app().test_client()
    assert client.post('/api/project/open', json={
        'apparatus_filepath': 'emendatio/apparatus/app_emendatio.xml',
        'project_files': files}).status_code == 200
    request = {'apparatus_file': 'apparatus/app_emendatio.xml', 'project_directory': str(project)}

    check = client.post('/api/apparatus/emendation-check', json={'target': 'a:w_6_1'}).get_json()
    assert check['is_surplus'] and check['is_emendation']

    # no readings: fine for a surplus, not for a plain word
    response = client.post('/api/apparatus/entry/create', json={**request, 'target': 'a:w_1_5', 'readings': []})
    assert response.status_code == 400
    response = client.post('/api/apparatus/entry/create', json={**request, 'target': 'a:w_6_1', 'readings': []})
    assert response.status_code == 200, response.get_json()
    response = client.post('/api/apparatus/entry/create', json={**request, 'target': 'a:w_6_7', 'readings': []})
    assert response.status_code == 200, response.get_json()

    xml = app_path.read_text(encoding='utf-8')
    assert f'<app target="a:w_6_1" ana="{SURPLUS_ANA}"/>' in xml
    assert f'<app target="a:w_6_7" ana="{WORD_DIVISION_ANA} {SURPLUS_ANA}"/>' in xml
    entries = Apparatus(str(app_path)).get_entries()
    entry = next(e for e in entries if e['target'] == 'a:w_6_7')
    assert entry['lemma']['text'] == 'grau' and entry['base_reading']['text'] == 'gr aue'


def test_word_division_inside_deleted_text_is_ignored(tmp_path):
    project = tmp_path / 'emendatio'
    shutil.copytree(PROJECT, project)
    text = project / 'texts' / 'A' / 'A_1.xml'
    old = '<surplus xml:id="surplus_1"><w xml:id="w_5_4">Katzen</w></surplus>'
    xml = text.read_text(encoding='utf-8')
    assert old in xml
    text.write_text(xml.replace(old, '<surplus xml:id="surplus_1"><w xml:id="w_5_4">Kat'
                                     '<choice><orig><c> </c></orig><reg/></choice>zen</w></surplus>'),
                    encoding='utf-8')
    apparatus = Apparatus(str(project / 'apparatus' / 'app_emendatio.xml'))
    assert not any(e['is_word_division'] for e in apparatus.get_generated_entries())
    entry = next(e for e in apparatus.get_entries() if e['target'] == 'a:surplus_1')
    assert entry['is_surplus'] and not entry['is_word_division']
