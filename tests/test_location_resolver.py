"""
WitnessFragmentResolver.resolve_text_html: a reading addressed by several
parts of one witness must render all of them, in the witness's own word
order - whatever the ids look like.
"""

import os
import shutil
import sys

import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'backend'))

from apparatus import Apparatus  # noqa: E402

PROJECT = os.path.join(ROOT, 'test_data', 'emendatio')
APPARATUS_FILE = os.path.join(PROJECT, 'apparatus', 'app_emendatio.xml')


@pytest.fixture(scope='module')
def resolver():
    return Apparatus(APPARATUS_FILE).get_resolver()


def test_single_token(resolver):
    assert resolver.resolve_text_html(['b:w_1_4'])[0] == 'Katzen'


def test_several_ptrs_of_one_witness(resolver):
    assert resolver.resolve_text_html(['b:w_1_4', 'b:w_1_5'])[0] == 'Katzen grau'


def test_parts_ordered_by_document_not_listing(resolver):
    assert resolver.resolve_text_html(['b:w_1_5', 'b:w_1_4'])[0] == 'Katzen grau'


def test_only_first_witness_rendered(resolver):
    text = resolver.resolve_text_html(['b:w_1_4', 'b:w_1_5', 'c:w_1_4', 'c:w_1_5'])[0]
    assert text == 'Katzen grau'


def test_single_token_plus_range(resolver):
    text = resolver.resolve_text_html(['b:range(w_1_3, w_1_4)', 'b:w_1_1'])[0]
    assert text == 'Nachts alle Katzen'


def test_unresolvable_part_is_skipped(resolver):
    assert resolver.resolve_text_html(['b:None', 'b:range(w_1_4, w_1_5)'])[0] == 'Katzen grau'


def test_arbitrary_ids(tmp_path):
    # Ids with no numeric pattern, alphabetically in reverse of text order.
    project = tmp_path / 'emendatio'
    shutil.copytree(PROJECT, project)
    text_file = project / 'texts' / 'B' / 'B_1.xml'
    xml = text_file.read_text(encoding='utf-8')
    xml = xml.replace('xml:id="w_1_4"', 'xml:id="zeta"').replace('xml:id="w_1_5"', 'xml:id="alpha"')
    text_file.write_text(xml, encoding='utf-8')

    resolver = Apparatus(str(project / 'apparatus' / 'app_emendatio.xml')).get_resolver()
    assert resolver.resolve_text_html(['b:alpha', 'b:zeta'])[0] == 'Katzen grau'


def test_lemma_is_normalized(tmp_path):
    # orig/reg choice and long s: readings stay diplomatic, the lemma
    # (NORMALIZED mode) shows <reg> and plain s.
    from location_resolver import NORMALIZED
    project = tmp_path / 'emendatio'
    shutil.copytree(PROJECT, project)
    text_file = project / 'texts' / 'B' / 'B_1.xml'
    xml = text_file.read_text(encoding='utf-8')
    xml = xml.replace('<w xml:id="w_1_2">sind</w>', '<w xml:id="w_1_2">ſi<choice><orig>n</orig><reg>nn</reg></choice>d</w>')
    text_file.write_text(xml, encoding='utf-8')

    resolver = Apparatus(str(project / 'apparatus' / 'app_emendatio.xml')).get_resolver()
    assert resolver.resolve_text_html(['b:w_1_2'])[0] == 'ſind'
    assert resolver.resolve_text_html(['b:w_1_2'], mode=NORMALIZED)[0] == 'sinnd'
    assert resolver.resolve_text_html(['b:left(w_1_2)'], mode=NORMALIZED)[0] == 'vor sinnd'
    assert resolver.resolve_text_html(['b:range(w_1_1, w_1_2)'], mode=NORMALIZED)[0] == 'Nachts sinnd'


def test_scribal_corrections_in_lemma_and_readings(tmp_path):
    # Lemma (NORMALIZED): <add> underlined, <del> dropped. Readings
    # (DIPLOMATIC): <del> struck, <add> underlined. Plain text: corrected text.
    from location_resolver import NORMALIZED
    project = tmp_path / 'emendatio'
    shutil.copytree(PROJECT, project)
    text_file = project / 'texts' / 'B' / 'B_1.xml'
    xml = text_file.read_text(encoding='utf-8')
    xml = xml.replace('<w xml:id="w_1_2">sind</w>',
                      '<w xml:id="w_1_2">s<subst><del>a</del><add>i</add></subst>nd</w>')
    xml = xml.replace('<w xml:id="w_1_3">alle</w>',
                      '<subst><del><w xml:id="w_1_3a">keine</w></del><add><w xml:id="w_1_3">alle</w></add></subst>')
    text_file.write_text(xml, encoding='utf-8')
    resolver = Apparatus(str(project / 'apparatus' / 'app_emendatio.xml')).get_resolver()

    assert resolver.resolve_text_html(['b:w_1_2']) == (
        'sind', 's<span class="syn-del">a</span><span class="syn-add">i</span>nd')
    assert resolver.resolve_text_html(['b:w_1_2'], mode=NORMALIZED) == (
        'sind', 's<span class="syn-add">i</span>nd')

    # whole tokens inside <del>/<add>: in a range and addressed directly
    text, html = resolver.resolve_text_html(['b:range(w_1_2, w_1_4)'])
    assert text == 'sind alle Katzen'
    assert '<span class="syn-del">keine</span> <span class="syn-add">alle</span>' in html
    text, html = resolver.resolve_text_html(['b:range(w_1_2, w_1_4)'], mode=NORMALIZED)
    assert text == 'sind alle Katzen' and 'keine' not in html
    assert resolver.resolve_text_html(['b:w_1_3a'])[1] == '<span class="syn-del">keine</span>'
    assert resolver.resolve_text_html(['b:w_1_3a'], mode=NORMALIZED) == ('', '')


def test_abbreviation_shows_am_not_ex(tmp_path):
    # <choice><am/><ex/></choice> (and <abbr>/<expan>): only the
    # abbreviation, in readings and lemma, in a token and spanning tokens.
    from location_resolver import NORMALIZED
    project = tmp_path / 'emendatio'
    shutil.copytree(PROJECT, project)
    text_file = project / 'texts' / 'B' / 'B_1.xml'
    xml = text_file.read_text(encoding='utf-8')
    xml = xml.replace('<w xml:id="w_1_2">sind</w>',
                      '<w xml:id="w_1_2">s<choice><am>ı̄</am><ex>in</ex></choice>d</w>')
    xml = xml.replace('<w xml:id="w_1_3">alle</w>',
                      '<choice><abbr><w xml:id="w_1_3">all̄</w></abbr>'
                      '<expan><w xml:id="w_1_3x">alle</w></expan></choice>')
    text_file.write_text(xml, encoding='utf-8')
    resolver = Apparatus(str(project / 'apparatus' / 'app_emendatio.xml')).get_resolver()

    for mode in ({}, {'mode': NORMALIZED}):
        assert resolver.resolve_text_html(['b:w_1_2'], **mode) == ('sı̄d', 'sı̄d')
        assert resolver.resolve_text_html(['b:range(w_1_2, w_1_4)'], **mode)[0] == 'sı̄d all̄ Katzen'


def test_witness_line_shows_am_not_ex():
    # The Location Details rows (process_synoptic_token) follow the same rule.
    import re
    from lxml import etree as et
    from apparatus import process_synoptic_token
    line = et.fromstring(
        '<l xmlns="http://www.tei-c.org/ns/1.0" xml:id="l_1">'
        '<w xml:id="w_1_1">w<choice><am>ē</am><ex>er</ex></choice></w>'
        '<choice><abbr><w xml:id="w_1_2">all̄</w></abbr><expan><w xml:id="w_1_3">alle</w></expan></choice>'
        '</l>')
    for prefer_reg in (False, True):
        text = re.sub(r'<[^>]+>', '', process_synoptic_token(line, prefer_reg))
        assert text.split() == ['wē', 'all̄']


def test_punctuation_in_lemma_and_readings(tmp_path):
    # The lemma (NORMALIZED) leaves punctuation out unless it is all there
    # is; readings attach it to the preceding word, opening marks to the
    # following one.
    from location_resolver import NORMALIZED
    project = tmp_path / 'emendatio'
    shutil.copytree(PROJECT, project)
    text_file = project / 'texts' / 'B' / 'B_1.xml'
    xml = text_file.read_text(encoding='utf-8')
    xml = xml.replace('<w xml:id="w_1_2">sind</w>',
                      '<w xml:id="w_1_2">sind</w><pc xml:id="pc_1_2a">·</pc>'
                      '<choice><orig/><reg><pc xml:id="pc_1_2b">,</pc></reg></choice>')
    xml = xml.replace('<w xml:id="w_1_4">Katzen</w>',
                      '<pc xml:id="pc_1_3a">„</pc><w xml:id="w_1_4">Katzen</w>')
    text_file.write_text(xml, encoding='utf-8')
    resolver = Apparatus(str(project / 'apparatus' / 'app_emendatio.xml')).get_resolver()

    assert resolver.resolve_text_html(['b:range(w_1_2, w_1_4)'], mode=NORMALIZED) == (
        'sind alle Katzen', 'sind alle Katzen')
    assert resolver.resolve_text_html(['b:pc_1_2b'], mode=NORMALIZED)[0] == ','
    assert resolver.resolve_text_html(['b:range(w_1_2, w_1_4)']) == (
        'sind· alle „Katzen', 'sind· alle „Katzen')
