"""
The apparatus introduction: a <desc> as the first child of <listApp>,
edited like the entry notes (italics stored as <mentioned>).
"""

import os
import shutil
import sys

import pytest
from lxml import etree as et

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'backend'))

from apparatus import Apparatus, get_introduction, set_introduction  # noqa: E402
from heipy.namespaces import ns  # noqa: E402

PROJECT = os.path.join(ROOT, 'test_data', 'emendatio')


@pytest.fixture
def app_path(tmp_path):
    project = tmp_path / 'emendatio'
    shutil.copytree(PROJECT, project)
    return project / 'apparatus' / 'app_emendatio.xml'


def _root(path):
    return et.parse(str(path)).getroot()


def _write(path, root):
    path.write_bytes(et.tostring(root, xml_declaration=True, encoding='UTF-8'))


def _first_element_child(list_app):
    return next(c for c in list_app if isinstance(c.tag, str))


def test_set_get_replace_remove(app_path):
    entries_before = Apparatus(str(app_path)).get_entries()

    root = _root(app_path)
    assert get_introduction(root) is None
    assert set_introduction(root, ' Lesarten von <i>B</i> nur, wenn ... ')
    _write(app_path, root)

    root = _root(app_path)
    list_app = root.find('.//tei:listApp', namespaces=ns)
    desc = _first_element_child(list_app)
    assert et.QName(desc).localname == 'desc'
    assert et.tostring(desc, encoding='unicode', with_tail=False).endswith(
        '>Lesarten von <mentioned>B</mentioned> nur, wenn ...</desc>')
    assert get_introduction(root) == {'html': 'Lesarten von <i>B</i> nur, wenn ...',
                                      'text': 'Lesarten von B nur, wenn ...'}
    # the entries are untouched
    assert Apparatus(str(app_path)).get_entries() == entries_before

    # saving again replaces it
    assert set_introduction(root, 'Neu')
    assert len(root.findall('.//tei:listApp/tei:desc', namespaces=ns)) == 1
    assert get_introduction(root)['text'] == 'Neu'

    # empty text removes it
    assert set_introduction(root, '<div><br></div>')
    assert get_introduction(root) is None
    assert root.findall('.//tei:listApp/tei:desc', namespaces=ns) == []


def test_no_list_app():
    root = et.fromstring('<TEI xmlns="http://www.tei-c.org/ns/1.0"><text><body/></text></TEI>')
    assert get_introduction(root) is None
    assert set_introduction(root, 'Text') is False
