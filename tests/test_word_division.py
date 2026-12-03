"""
Regularized word division in the base text: an orig/reg <choice> whose one
side is just a <c> space. HeiCrit suggests an entry for it, like for an
emendation ("Nachts] Nach ts A"), and marks a saved one
<app ana="hc:WordDivisionRegularization">.
"""

import os
import shutil
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'backend'))

from apparatus import Apparatus, WORD_DIVISION_ANA  # noqa: E402
from location_resolver import NORMALIZED, is_word_division_choice  # noqa: E402

PROJECT = os.path.join(ROOT, 'test_data', 'emendatio')

# Space removed inside a token ("Nach ts" -> "Nachts"), space added between
# two tokens ("sindalle" -> "sind alle"), and spacing that comes with
# punctuation, which is not word division.
JOINED = ('<w xml:id="w_1_1">Nachts</w>',
          '<w xml:id="w_1_1">Nach<choice><orig><c> </c></orig><reg/></choice>ts</w>')
SPLIT = ('<w xml:id="w_1_2">sind</w>\n          <c> </c>\n          <w xml:id="w_1_3">alle</w>',
         '<w xml:id="w_1_2">sind</w><choice><orig/><reg><c> </c></reg></choice><w xml:id="w_1_3">alle</w>')
PUNCT = ('<w xml:id="w_1_5">grau</w>\n          <pc>.</pc>',
         '<w xml:id="w_1_5">grau</w><choice><orig><c> </c><pc>/</pc></orig><reg/></choice>')


def _replace(path, *pairs):
    xml = path.read_text(encoding='utf-8')
    for old, new in pairs:
        assert old in xml, old
        xml = xml.replace(old, new, 1)
    path.write_text(xml, encoding='utf-8')


def _project(tmp_path):
    project = tmp_path / 'emendatio'
    shutil.copytree(PROJECT, project)
    _replace(project / 'texts' / 'A' / 'A_1.xml', JOINED, SPLIT, PUNCT)
    _replace(project / 'texts' / 'B' / 'B_1.xml', SPLIT)
    return project, project / 'apparatus' / 'app_emendatio.xml'


def _suggestions(apparatus):
    return {e['target']: e for e in apparatus.get_generated_entries() if e['is_word_division']}


def test_suggested_entries(tmp_path):
    _, app_path = _project(tmp_path)
    suggestions = _suggestions(Apparatus(str(app_path)))
    assert set(suggestions) == {'a:w_1_1', 'a:range(w_1_2, w_1_3)'}

    joined = suggestions['a:w_1_1']
    assert joined['lemma']['text'] == 'Nachts'
    assert joined['base_reading']['text'] == 'Nach ts'
    assert joined['base_reading']['wit_ids'] == ['a']
    assert joined['loc'] == '1' and not joined['is_emendation']

    split = suggestions['a:range(w_1_2, w_1_3)']
    assert split['lemma']['text'] == 'sind alle'
    assert split['base_reading']['text'] == 'sindalle'


def test_witness_reading_follows_its_orig(tmp_path):
    _, app_path = _project(tmp_path)
    resolver = Apparatus(str(app_path)).get_resolver()
    assert resolver.resolve_text_html(['b:range(w_1_2, w_1_3)'])[0] == 'sindalle'
    assert resolver.resolve_text_html(['b:range(w_1_2, w_1_3)'], mode=NORMALIZED)[0] == 'sind alle'


def test_punctuation_spacing_is_not_word_division(tmp_path):
    from lxml import etree as et
    choice = et.fromstring('<choice xmlns="http://www.tei-c.org/ns/1.0"><orig><c> </c><pc>/</pc></orig><reg/></choice>')
    assert not is_word_division_choice(choice)
    divider = et.fromstring('<choice xmlns="http://www.tei-c.org/ns/1.0"><orig><metamark ana="hc:WordDivider">|</metamark>'
                            '</orig><reg><c> </c></reg></choice>')
    assert is_word_division_choice(divider)


def test_recorded_entry_shows_base_division(tmp_path):
    _, app_path = _project(tmp_path)
    _replace(app_path, ('</listApp>', '<app target="a:w_1_1"><rdg wit="#b" ana="hc:SubstitutionVariant">'
                                      '<ptr target="b:w_1_1"/></rdg></app></listApp>'))
    apparatus = Apparatus(str(app_path))
    assert 'a:w_1_1' not in _suggestions(apparatus)
    entry = next(e for e in apparatus.get_entries() if e['target'] == 'a:w_1_1')
    assert entry['is_word_division']
    assert entry['base_reading']['text'] == 'Nach ts'
    assert [r['text'] for r in entry['readings']] == ['Nachts']


def test_routes_write_and_remove_marker(tmp_path):
    from app import create_app

    project, app_path = _project(tmp_path)
    files = {str(p.relative_to(tmp_path)): {'content': p.read_text(encoding='utf-8')}
             for p in project.rglob('*.xml')}
    client = create_app().test_client()
    response = client.post('/api/project/open', json={
        'apparatus_filepath': 'emendatio/apparatus/app_emendatio.xml', 'project_files': files})
    assert response.status_code == 200
    request = {'apparatus_file': 'apparatus/app_emendatio.xml', 'project_directory': str(project)}

    check = client.post('/api/apparatus/emendation-check', json={'target': 'a:w_1_1'}).get_json()
    assert check['is_word_division'] and not check['is_emendation']

    # no readings: allowed for a word division only
    response = client.post('/api/apparatus/entry/create', json={**request, 'target': 'a:w_1_5', 'readings': []})
    assert response.status_code == 400
    response = client.post('/api/apparatus/entry/create', json={**request, 'target': 'a:w_1_1', 'readings': []})
    data = response.get_json()
    assert response.status_code == 200, data
    assert f'<app target="a:w_1_1" ana="{WORD_DIVISION_ANA}"/>' in app_path.read_text(encoding='utf-8')

    entries = Apparatus(str(app_path)).get_entries()
    index = next(i for i, e in enumerate(entries) if e['target'] == 'a:w_1_1')
    assert entries[index]['base_reading']['text'] == 'Nach ts'

    # retargeted away from the word division: the marker goes
    response = client.post('/api/apparatus/entry/update', json={
        **request, 'entry_index': index, 'target': 'a:w_1_5',
        'readings': [{'wit': ['b'], 'ana': 'hc:SubstitutionVariant', 'ptrs': ['b:w_1_5']}]})
    assert response.status_code == 200, response.get_json()
    xml = app_path.read_text(encoding='utf-8')
    assert '<app target="a:w_1_5">' in xml and WORD_DIVISION_ANA not in xml
