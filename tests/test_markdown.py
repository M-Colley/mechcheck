"""Markdown and plain-text documents.

The fixtures in tests/fixtures/markdown hold one of each thing a reader of
Markdown has to keep apart from prose: front matter, fenced and indented
code, inline code, tables, lists, links, maths, HTML comments and minus
signs. Every finding has to land on its line, and ``mechcheck fix`` may
change prose only.
"""

from __future__ import annotations

import os
import shutil
from collections import Counter

import pytest

import mechcheck.rules  # noqa: F401
from mechcheck import fixer
from mechcheck.cli import EXIT_USAGE, main
from mechcheck.config import DEFAULTS, Config
from mechcheck.mdsource import document_format, load_project
from mechcheck.runner import run

BS = chr(92)
FIXTURES = os.path.join(
    os.path.dirname(os.path.abspath(__file__)), "fixtures", "markdown"
)

PROTOCOL_FINDINGS = Counter(
    {
        ("STY003", 10): 1,
        ("STY005", 11): 1,
        ("STY020", 11): 1,
        ("STY001", 16): 1,
        ("STY022", 27): 1,
        ("ABB004", 32): 1,
        ("STY022", 39): 4,
        ("STY001", 40): 1,
    }
)
NOTES_FINDINGS = Counter(
    {
        ("STY003", 3): 1,
        ("STY005", 5): 1,
        ("STY020", 5): 1,
        ("STY022", 5): 2,
    }
)


def check(root, document: str, **overrides):
    config = Config.load(
        str(root), overrides={"max_per_rule": 0, "main": document, **overrides}
    )
    return run(str(root), config, offline=True)


def found(result) -> Counter:
    return Counter((f.rule, f.line) for f in result.findings)


def write(tmp_path, name: str, text: str) -> str:
    (tmp_path / name).write_text(text, encoding="utf-8", newline="\n")
    return name


def prose_of(project, line_no: int) -> str:
    line = project.lines[line_no - 1]
    return project.prose[line.offset : line.offset + len(line.code)]


# --------------------------------------------------------------------------- #
# reading
# --------------------------------------------------------------------------- #


@pytest.mark.parametrize(
    "path, fmt",
    [
        ("main.tex", "tex"),
        ("README.md", "md"),
        ("notes.MARKDOWN", "md"),
        ("notes.txt", "txt"),
        ("notes.text", "txt"),
        ("main", "tex"),
        (None, "tex"),
    ],
)
def test_document_format_follows_the_extension(path, fmt):
    assert document_format(path) == fmt


@pytest.mark.parametrize("name", ["protocol.md", "notes.txt"])
def test_the_views_keep_offsets(name):
    project = load_project(FIXTURES, name)
    assert len(project.text) == len(project.prose) == len(project.source)
    newlines = [i for i, c in enumerate(project.source) if c == "\n"]
    assert newlines == [i for i, c in enumerate(project.prose) if c == "\n"]
    assert newlines == [i for i, c in enumerate(project.text) if c == "\n"]


def test_code_tables_maths_and_front_matter_are_not_prose():
    project = load_project(FIXTURES, "protocol.md")
    for n in [*range(1, 5), *range(15, 19), 20, *range(22, 26), *range(35, 38), 40]:
        assert not prose_of(project, n).strip(), f"line {n} reached the prose view"
    for n in [*range(1, 5), *range(15, 19), 20]:
        assert project.lines[n - 1].verbatim
        assert not project.lines[n - 1].code.strip(), f"line {n} reached the code view"
    assert not project.lines[22].code.strip()  # the table's delimiter row
    assert "the" in project.lines[23].code  # a cell is shown
    assert "x , y" not in project.lines[23].code  # inline code in a cell is not
    assert {project.lines[n - 1].kind for n in range(22, 26)} == {"table"}
    assert {project.lines[n - 1].kind for n in range(35, 38)} == {"math"}


def test_inline_markup_is_not_prose():
    project = load_project(FIXTURES, "protocol.md")
    line13 = prose_of(project, 13)
    assert "Call" in line13 and "neither is prose." in line13
    assert "log" not in line13 and "the the" not in line13 and "`" not in line13
    line27 = prose_of(project, 27)
    assert "Recall" in line27 and "*" not in line27
    assert not line27.startswith("-")  # the list marker
    line29 = prose_of(project, 29)
    assert "this link" in line29 and "is fine." in line29
    assert "PLAN" not in line29 and "https" not in line29 and "example" not in line29
    assert "[!NOTE]" not in prose_of(project, 43)
    assert "THIRD_PARTY" not in prose_of(project, 44) and "time_s" in prose_of(
        project, 44
    )


# --------------------------------------------------------------------------- #
# checking
# --------------------------------------------------------------------------- #


def test_findings_land_on_their_lines():
    result = check(FIXTURES, "protocol.md", enable=["STY022"])
    assert found(result) == PROTOCOL_FINDINGS
    assert [f.rule for f in result.suppressed] == [
        "STY009"
    ]  # <!-- mechcheck: off STY009 -->


def test_plain_text_findings_land_on_their_lines():
    result = check(FIXTURES, "notes.txt", enable=["STY022"])
    assert found(result) == NOTES_FINDINGS


def test_a_todo_in_a_listing_is_a_note_and_in_a_comment_an_error():
    result = check(FIXTURES, "protocol.md")
    todo = {
        f.line: (f.severity.label, f.message)
        for f in result.findings
        if f.rule == "STY001"
    }
    assert todo[16][0] == "info" and "code listing" in todo[16][1]
    assert todo[40][0] == "error" and "comment" in todo[40][1]


@pytest.mark.parametrize(
    "name, fmt", [("protocol.md", "Markdown"), ("notes.txt", "plain-text")]
)
def test_latex_rules_say_why_they_did_not_run(name, fmt):
    result = check(FIXTURES, name)
    assert "STY004" in result.skipped  # straight quotes: LaTeX only
    assert result.skipped["STY004"] == f"reads LaTeX markup; this is a {fmt} document"


def test_a_markdown_document_gets_no_venue_by_default(tmp_path):
    assert Config.load(str(tmp_path), overrides={"main": "README.md"}).venue is None
    assert (
        Config.load(str(tmp_path), overrides={"main": "main.tex"}).venue
        == DEFAULTS["venue"]
    )
    assert (
        Config.load(
            str(tmp_path), overrides={"main": "README.md", "venue": "chi"}
        ).venue
        == "chi"
    )


def test_a_heading_or_a_list_item_ends_a_sentence(tmp_path):
    items = "\n".join(
        f"- item {k} with several words in it and no full stop at all" for k in range(5)
    )
    doc = write(
        tmp_path,
        "list.md",
        f"# Tool\n\n## 1. Install\n\n{items}\n\nThe tool runs on every push.\n",
    )
    result = check(tmp_path, doc)
    assert not [f for f in result.findings if f.rule == "STY012"]


def test_a_hyphenated_word_is_one_word_for_repeats(tmp_path):
    doc = write(
        tmp_path,
        "notes.md",
        "STY022 is opt-in in every format.\n\nSessions ran in in-person labs.\n\n"
        "We saw the the effect.\n",
    )
    result = check(tmp_path, doc)
    assert [(f.rule, f.line) for f in result.findings if f.rule == "STY003"] == [
        ("STY003", 5)
    ]


def test_a_word_repeated_across_list_items_is_not_a_repeat(tmp_path):
    doc = write(
        tmp_path,
        "list.md",
        "- ends with the\n- the next item\n\nWe saw the\nthe effect.\n",
    )
    result = check(tmp_path, doc)
    assert [(f.rule, f.line) for f in result.findings if f.rule == "STY003"] == [
        ("STY003", 4)
    ]


def test_a_plain_text_directive_is_not_prose(tmp_path):
    doc = write(
        tmp_path,
        "notes.txt",
        "We don't skip this. <!-- mechcheck: off STY009 -- quoted speech -->\n",
    )
    result = check(tmp_path, doc, enable=["STY022"])
    assert not result.findings
    assert [f.rule for f in result.suppressed] == ["STY009"]


def test_off_file_silences_a_rule_in_markdown(tmp_path):
    doc = write(
        tmp_path,
        "notes.md",
        "<!-- mechcheck: off-file STY003 -- quoted transcript -->\n\nWe saw the the effect.\n",
    )
    result = check(tmp_path, doc)
    assert not [f for f in result.findings if f.rule == "STY003"]


# --------------------------------------------------------------------------- #
# dashes and minus signs
# --------------------------------------------------------------------------- #


@pytest.mark.parametrize(
    "sentence",
    [
        "The tool - which is new - works.",
        "It ends here — abruptly.",
        "It ends here—abruptly.",
        "A range – not this one.",
        "The tool -- which is new -- works.",
        "It ends here --- abruptly.",
    ],
)
def test_a_dash_between_clauses_is_reported(tmp_path, sentence):
    doc = write(tmp_path, "doc.md", sentence + "\n")
    result = check(tmp_path, doc, enable=["STY022"])
    assert [f.rule for f in result.findings] in (["STY022"], ["STY022", "STY022"])


@pytest.mark.parametrize(
    "sentence",
    [
        "The outcome is d = log(time_s) - log(predicted time) per trial.",
        "The error is sqrt(mean((predicted - observed)^2)) / mean(predicted).",
        "The range is 10 - 20 participants and n - 1 degrees of freedom.",
        "The difference x - y is small.",
        "The bound is $a - b$ here.",
        "The value is `a - b` here.",
        "A within-subjects design on a 5-point scale.",
        "We cut min(n, flows) - 1 trials.",
    ],
)
def test_a_minus_sign_is_not_a_dash(tmp_path, sentence):
    doc = write(tmp_path, "doc.md", sentence + "\n")
    result = check(tmp_path, doc, enable=["STY022"])
    assert not [f for f in result.findings if f.rule == "STY022"]


def test_a_list_marker_is_not_a_dash(tmp_path):
    doc = write(tmp_path, "notes.txt", "Items:\n- first item\n* second item\n")
    result = check(tmp_path, doc, enable=["STY022"])
    assert not [f for f in result.findings if f.rule == "STY022"]


def test_the_dash_rule_runs_only_when_enabled(tmp_path):
    doc = write(tmp_path, "doc.md", "The tool - which is new - works.\n")
    result = check(tmp_path, doc)
    assert not result.findings
    assert "off unless enabled" in result.skipped["STY022"]


def test_the_dash_rule_reads_latex(tmp_path):
    body = (
        "Pages 1--13 report the Mann--Whitney test and a 5-point scale.\n"
        "The tool --- which is new --- works.\n"
    )
    doc = (
        BS
        + "documentclass{article}\n"
        + BS
        + "begin{document}\n"
        + body
        + BS
        + "end{document}\n"
    )
    (tmp_path / "main.tex").write_text(doc, encoding="utf-8", newline="\n")
    config = Config.load(
        str(tmp_path), overrides={"max_per_rule": 0, "enable": ["STY022"]}
    )
    result = run(str(tmp_path), config, offline=True)
    assert [(f.rule, f.line) for f in result.findings if f.rule == "STY022"] == [
        ("STY022", 4)
    ] * 2


# --------------------------------------------------------------------------- #
# fixing
# --------------------------------------------------------------------------- #


@pytest.mark.parametrize(
    "name, changed",
    [
        (
            "protocol.md",
            {
                10: "Exclusions are fixed before data collection. We saw the effect in the pilot.",
                11: "Prior work by Card et al. reported it, and we report it again.",
            },
        ),
        (
            "notes.txt",
            {
                3: "We saw the effect twice, see https://example.com/the/the for the log.",
                5: "The pilot - a short one - ran in March. Card et al. reported it.",
            },
        ),
    ],
)
def test_fix_changes_prose_only(tmp_path, name, changed):
    shutil.copy(os.path.join(FIXTURES, name), tmp_path / name)
    before = (tmp_path / name).read_text(encoding="utf-8").split("\n")
    kinds = [(ln.kind, ln.verbatim) for ln in load_project(str(tmp_path), name).lines]
    config = Config.load(
        str(tmp_path), overrides={"max_per_rule": 0, "main": name, "enable": ["STY022"]}
    )

    report = fixer.fix(str(tmp_path), config, run, offline=True)

    after = (tmp_path / name).read_text(encoding="utf-8").split("\n")
    assert len(after) == len(before)
    assert {n: b for n, (a, b) in enumerate(zip(before, after), 1) if a != b} == changed
    for n, (kind, verbatim) in enumerate(kinds, 1):
        if verbatim or kind in ("code", "table", "math", "html"):
            assert after[n - 1] == before[n - 1], f"line {n} ({kind}) changed"
    assert not report.new_findings
    for rule in ("STY003", "STY005", "STY020"):
        assert report.before[rule] == 1 and not report.after.get(rule)


def test_fix_keeps_windows_line_endings(tmp_path):
    (tmp_path / "doc.md").write_bytes(
        b"# Notes\r\n\r\nWe saw the the effect.\r\n\r\n```\r\nthe the\r\n```\r\n"
    )
    config = Config.load(str(tmp_path), overrides={"max_per_rule": 0, "main": "doc.md"})
    fixer.fix(str(tmp_path), config, run, offline=True)
    assert (tmp_path / "doc.md").read_bytes() == (
        b"# Notes\r\n\r\nWe saw the effect.\r\n\r\n```\r\nthe the\r\n```\r\n"
    )


# --------------------------------------------------------------------------- #
# the command line
# --------------------------------------------------------------------------- #

ARGS = ["--offline", "--fail-on", "never", "--no-baseline", "--max-per-rule", "0"]


def test_check_takes_a_markdown_file_as_its_path(capsys):
    assert main(["check", os.path.join(FIXTURES, "protocol.md"), *ARGS]) == 0
    out = capsys.readouterr().out
    assert "STY003:10" in out and "STY020:11" in out and "STY022" not in out


def test_check_takes_a_markdown_file_as_main(capsys):
    assert (
        main(["check", FIXTURES, "--main", "notes.txt", "--enable", "STY022", *ARGS])
        == 0
    )
    out = capsys.readouterr().out
    assert "STY003:3" in out and "STY022:5" in out


def test_check_refuses_a_file_it_cannot_read(tmp_path, capsys):
    (tmp_path / "paper.docx").write_bytes(b"PK")
    assert main(["check", str(tmp_path / "paper.docx"), *ARGS]) == EXIT_USAGE
    assert "cannot read paper.docx" in capsys.readouterr().err


def test_check_refuses_a_path_and_main_together(capsys):
    path = os.path.join(FIXTURES, "protocol.md")
    assert main(["check", path, "--main", "notes.txt", *ARGS]) == EXIT_USAGE
    assert "not both" in capsys.readouterr().err


def test_enable_names_a_rule_that_exists(capsys):
    assert (
        main(["check", FIXTURES, "--main", "notes.txt", "--enable", "STY999", *ARGS])
        == EXIT_USAGE
    )


def test_fix_takes_a_markdown_file_as_its_path(tmp_path, capsys):
    write(tmp_path, "doc.md", "We saw the the effect.\n\n    the the\n")
    assert main(["fix", str(tmp_path / "doc.md")]) == 0
    assert (tmp_path / "doc.md").read_text(
        encoding="utf-8"
    ) == "We saw the effect.\n\n    the the\n"


def test_a_mixed_case_abbreviation_is_counted_in_markdown(tmp_path, capsys):
    write(
        tmp_path,
        "map.md",
        "The intersection over union (IoU) is high. The IoU is 0.5 for the first map. "
        "The second IoU is 0.4.\n",
    )
    assert main(["check", str(tmp_path / "map.md"), *ARGS]) == 0
    assert "ABB" not in capsys.readouterr().out
    write(tmp_path, "unused.md", "The intersection over union (IoU) is high.\n")
    assert main(["check", str(tmp_path / "unused.md"), *ARGS]) == 0
    assert "`IoU` is introduced but then used 0 time(s)" in capsys.readouterr().out


def test_rules_and_explain_name_the_formats(capsys):
    main(["rules"])
    out = capsys.readouterr().out
    lines = {
        ln.split()[0]: ln
        for ln in out.splitlines()
        if ln[:3].isalpha() and ln[3:6].isdigit()
    }
    assert "[md, txt]" in lines["STY003"]
    assert "[md" not in lines["STY004"]
    assert "[md, txt, opt-in]" in lines["STY022"]
    main(["explain", "STY022"])
    out = capsys.readouterr().out
    assert "LaTeX, Markdown, plain text" in out and "--enable STY022" in out
    assert "<!-- mechcheck: off STY022" in out
