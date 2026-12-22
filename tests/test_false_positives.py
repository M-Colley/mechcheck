"""Regression tests for false positives found on a real paper.

Every case here was reported wrongly by the checker on an actual ACM paper.
They are the most valuable tests in the suite: a checker people are asked to
satisfy spends its credibility on wrong findings, and `REF009` in particular
carried an auto-fix, so its mistakes would have deleted words from the paper.
"""

from __future__ import annotations

import pytest

import mechcheck.rules  # noqa: F401
from mechcheck.config import Config
from mechcheck.runner import run

BS = chr(92)


def build(tmp_path, body: str, cls: str = "acmart") -> str:
    doc = (BS + "documentclass{" + cls + "}\n"
           + BS + "begin{document}\n" + body + "\n" + BS + "end{document}\n")
    (tmp_path / "main.tex").write_text(doc, encoding="utf-8", newline="\n")
    return str(tmp_path)


def check(root: str, only=None, **overrides):
    config = Config.load(root, overrides={"max_per_rule": 0, **overrides})
    return run(root, config, only=only, offline=True, baseline=None)


def fired(result) -> set:
    return {f.rule for f in result.findings}


# --------------------------------------------------------------------------- #
# REF009: a noun before a citation is not an author
# --------------------------------------------------------------------------- #

def test_a_common_noun_before_a_citation_is_not_a_name(tmp_path):
    root = build(tmp_path, "We used the Questionnaire~" + BS + "cite{a} and the Scale~" + BS + "cite{b}.")
    assert "REF009" not in fired(check(root, only=["REF009"]))


def test_an_acronym_before_a_citation_is_not_a_name(tmp_path):
    body = ("We used ANOVA~" + BS + "cite{a}, VR~" + BS + "cite{b} and ADMS~" + BS + "cite{c}.")
    assert "REF009" not in fired(check(build(tmp_path, body), only=["REF009"]))


def test_et_al_is_still_reported(tmp_path):
    root = build(tmp_path, "Colley et al.~" + BS + "cite{a} showed this.")
    assert "REF009" in fired(check(root, only=["REF009"]))


def test_two_surnames_are_still_reported(tmp_path):
    root = build(tmp_path, "Rukzio and Colley~" + BS + "cite{a} disagree.")
    assert "REF009" in fired(check(root, only=["REF009"]))


def test_single_names_can_be_switched_back_on(tmp_path):
    root = build(tmp_path, "Bazilinskyy~" + BS + "cite{a} measured it.")
    assert "REF009" not in fired(check(root, only=["REF009"]))
    louder = check(root, only=["REF009"],
                   rules={"REF009": {"include_single_names": True}})
    assert "REF009" in fired(louder)


def test_a_wrong_ref009_never_carries_an_auto_fix(tmp_path):
    """The edit deletes the matched words, so a false positive would corrupt text."""
    root = build(tmp_path, "We used the Questionnaire~" + BS + "cite{a}.")
    for f in check(root, only=["REF009"]).findings:
        assert f.edit is None or "Questionnaire" not in f.edit.replacement


# --------------------------------------------------------------------------- #
# REF002: section labels exist to be referenced *if needed*
# --------------------------------------------------------------------------- #

def test_unreferenced_section_labels_are_not_reported(tmp_path):
    body = (BS + "section{Method}" + BS + "label{sec:method}\nText here for the section.\n"
            + BS + "section{Results}" + BS + "label{subsec:results}\nMore text here.")
    assert "REF002" not in fired(check(build(tmp_path, body), only=["REF002"]))


def test_other_unreferenced_labels_are_still_reported(tmp_path):
    body = "Some text." + BS + "label{eq:important}\nMore text follows here."
    assert "REF002" in fired(check(build(tmp_path, body), only=["REF002"]))


# --------------------------------------------------------------------------- #
# STR004: a section that opens onto a subsection is ordinary writing
# --------------------------------------------------------------------------- #

def test_a_section_opening_on_a_subsection_is_not_empty(tmp_path):
    body = (BS + "section{Related Work}\n"
            + BS + "subsection{Virtual reality in training}\n"
            "Plenty of real content lives here in the subsection, many words long.")
    assert "STR004" not in fired(check(build(tmp_path, body), only=["STR004"]))


def test_a_genuinely_empty_subtree_is_still_reported(tmp_path):
    body = (BS + "section{Placeholder}\n" + BS + "subsection{Also empty}\n"
            + BS + "section{Real}\nThis one has actual content written under it.")
    result = check(build(tmp_path, body), only=["STR004"])
    assert "STR004" in fired(result)
    assert any("Placeholder" in f.message for f in result.findings)


# --------------------------------------------------------------------------- #
# STR005: Title Case sections with sentence case subsections is a house style
# --------------------------------------------------------------------------- #

def test_title_case_sections_with_sentence_case_subsections(tmp_path):
    body = "\n".join([
        BS + "section{Related Work}", "Content for this one.",
        BS + "subsection{Virtual reality in training}", "Content here.",
        BS + "subsection{Command and control}", "Content here.",
        BS + "section{Phase II: Method}", "Content for this one.",
        BS + "subsection{Participants and procedure}", "Content here.",
        BS + "subsection{Apparatus and measures}", "Content here.",
        BS + "section{Phase II: Results}", "Content for this one.",
        BS + "section{Open Questions Remaining}", "Content for this one.",
    ])
    assert "STR005" not in fired(check(build(tmp_path, body), only=["STR005"]))


def test_a_genuine_inconsistency_within_one_level_is_reported(tmp_path):
    body = "\n".join([
        BS + "section{Introduction and aims}", "Content.",
        BS + "section{Method and materials}", "Content.",
        BS + "section{Results and findings}", "Content.",
        BS + "section{Discussion Of The Whole Study}", "Content.",
    ])
    assert "STR005" in fired(check(build(tmp_path, body), only=["STR005"]))


# --------------------------------------------------------------------------- #
# MET005, STY007, THE*
# --------------------------------------------------------------------------- #

def test_sections_that_are_short_by_design_are_exempt(tmp_path):
    long_body = " ".join(["content"] * 400)
    body = "\n".join([
        BS + "section{Introduction}", long_body,
        BS + "section{Method}", long_body,
        BS + "section{Results}", long_body,
        BS + "section{Discussion}", long_body,
        BS + "section{Open Science}", "The data are available on OSF at the link given.",
        BS + "section{Acknowledgements}", "We thank the participants for their time.",
    ])
    assert "MET005" not in fired(check(build(tmp_path, body), only=["MET005"]))


def test_a_genuinely_stunted_section_is_still_reported(tmp_path):
    long_body = " ".join(["content"] * 400)
    body = "\n".join([
        BS + "section{Introduction}", long_body,
        BS + "section{Method}", long_body,
        BS + "section{Results}", long_body,
        BS + "section{Discussion}", "Too short.",
    ])
    assert "MET005" in fired(check(build(tmp_path, body), only=["MET005"]))


def test_a_product_number_is_not_a_range(tmp_path):
    root = build(tmp_path, "The machine had a Core 7-1355 processor inside it.")
    assert "STY007" not in fired(check(root, only=["STY007"]))


def test_a_real_range_is_still_reported(tmp_path):
    root = build(tmp_path, "We recruited 10-20 participants for the study.")
    assert "STY007" in fired(check(root, only=["STY007"]))


def test_thesis_rules_do_not_fire_on_a_paper_class(tmp_path):
    root = build(tmp_path, "A paper, not a thesis.", cls="acmart")
    result = check(root, profile="thesis")
    assert not [f for f in result.findings if f.rule.startswith("THE")]


def test_thesis_rules_still_fire_on_a_thesis_class(tmp_path):
    root = build(tmp_path, BS + "chapter{One}\nText.", cls="scrbook")
    result = check(root, profile="thesis", only=["THE001", "THE005"])
    assert fired(result) == {"THE001", "THE005"}


# --------------------------------------------------------------------------- #
# STR005: a one-word heading is not evidence of a house style
# --------------------------------------------------------------------------- #
#
# Found by running the checker on the thesis template, whose section headings
# are the ordinary ones -- Motivation, Participants, Apparatus, Analysis. Only
# the words after the first tell the two conventions apart, because the first
# is capitalised in both, so a heading with no such word decides nothing. The
# rule used to count those as sentence case and then report them for being in
# the minority it had just invented.

def _sections(*titles: str) -> str:
    return "\n\n".join(BS + "section{" + t + "}\n\nSome text in the section."
                       for t in titles)


def test_one_word_headings_are_not_reported(tmp_path):
    body = _sections("Motivation", "Participants", "Apparatus", "Analysis",
                     "Study Design", "Design Implications")
    assert "STR005" not in fired(check(build(tmp_path, body), only=["STR005"]))


def test_headings_whose_only_other_word_is_short_are_not_reported(tmp_path):
    # "Research Gap" -- "Gap" is filtered out as too short to carry the signal.
    body = _sections("Research Gap", "Future Work", "Related Work", "Study Design",
                     "Design Implications", "Summary of Contributions")
    assert "STR005" not in fired(check(build(tmp_path, body), only=["STR005"]))


def test_a_genuine_mixture_is_still_reported(tmp_path):
    body = _sections("Study Design", "Design Implications", "Summary of Contributions",
                     "Related Work Overview", "The odd one out here")
    result = check(build(tmp_path, body), only=["STR005"])
    assert "STR005" in fired(result)
    assert [f for f in result.findings if "odd one out" in f.message]


def test_undecidable_headings_do_not_swing_the_majority(tmp_path):
    # Three sentence-case headings decide the house style; the one-word
    # headings must not outvote them into Title Case.
    body = _sections("Motivation", "Analysis", "Apparatus", "Participants",
                     "The study design", "The design implications",
                     "The summary of contributions")
    result = check(build(tmp_path, body), only=["STR005"])
    assert not [f for f in result.findings if "study design" in f.message.lower()]


# --------------------------------------------------------------------------- #
# REF008: \autoref is not appropriate for sections
# --------------------------------------------------------------------------- #
#
# \autoref takes the word from the level of the thing labelled, not from the
# word the author wrote. A \subsection prints "Subsection 3.2.1" where the
# convention is "Section" at every depth, and a reference into the appendix
# prints "Chapter". Demanding \autoref there would demand a change to the
# printed text, which is a house-style decision and not a mistake.

def test_a_section_reference_is_left_alone(tmp_path):
    root = build(tmp_path, "Section~" + BS + "ref{sec:i} explains them.")
    assert "REF008" not in fired(check(root, only=["REF008"]))


def test_appendix_and_subsection_references_are_left_alone(tmp_path):
    body = ("Appendix~" + BS + "ref{app:a} lists the items, and "
            "Subsection~" + BS + "ref{sec:b} explains them.")
    assert "REF008" not in fired(check(build(tmp_path, body), only=["REF008"]))


def test_a_figure_reference_is_still_reported(tmp_path):
    root = build(tmp_path, "As shown in Figure~" + BS + "ref{fig:a}, it holds.")
    assert "REF008" in fired(check(root, only=["REF008"]))


def test_a_doubled_word_is_reported_even_for_a_section(tmp_path):
    # \autoref supplies the word itself, so this prints it twice whatever the
    # house style is. That is an outright error, not a preference.
    root = build(tmp_path, "Section~" + BS + "autoref{sec:i} prints it twice.")
    result = check(root, only=["REF008"])
    assert "REF008" in fired(result)
    assert any("twice" in f.message for f in result.findings)


def test_sections_can_be_opted_back_in(tmp_path):
    # A document that has redefined \subsectionautorefname can ask for it.
    root = build(tmp_path, "Section~" + BS + "ref{sec:i} explains them.")
    result = check(root, only=["REF008"], rules={"REF008": {"sections": True}})
    assert "REF008" in fired(result)


def test_a_missing_tie_on_a_section_is_still_reported(tmp_path):
    # The hole this would otherwise leave: REF004 used to stand aside entirely
    # whenever REF008 was enabled, so with REF008 silent on sections nothing
    # would report "Section \ref" at all.
    root = build(tmp_path, "Section " + BS + "ref{sec:i} has no tie.")
    assert "REF004" in fired(check(root, only=["REF004", "REF008"]))


def test_a_missing_tie_on_a_figure_defers_to_ref008(tmp_path):
    root = build(tmp_path, "Figure " + BS + "ref{fig:a} has no tie.")
    result = check(root, only=["REF004", "REF008"])
    assert "REF008" in fired(result)
    assert "REF004" not in fired(result)


# --------------------------------------------------------------------------- #
# ANON002: acmart removes its own acks environment
# --------------------------------------------------------------------------- #
#
# From acmart.cls:
#
#     \if@ACM@anonymous
#       \excludecomment{anonsuppress}
#       \excludecomment{acks}
#
# The content is not typeset at all, so a reviewer never sees it. Reporting it
# reports the correct construct as a mistake.

def _acmart(tmp_path, body, options="manuscript,screen,review,anonymous"):
    doc = (BS + "documentclass[" + options + "]{acmart}" + chr(10)
           + BS + "begin{document}" + chr(10) + body + chr(10)
           + BS + "end{document}" + chr(10))
    (tmp_path / "main.tex").write_text(doc, encoding="utf-8", newline=chr(10))
    return str(tmp_path)


ACKS = (BS + "begin{acks}" + chr(10)
        + "We thank all study participants." + chr(10)
        + BS + "end{acks}")


def test_acks_under_the_anonymous_option_is_not_reported(tmp_path):
    root = _acmart(tmp_path, ACKS)
    assert "ANON002" not in fired(check(root, only=["ANON002"], profile="paper-anonymous"))


def test_acks_without_the_anonymous_option_is_still_reported(tmp_path):
    # The class only removes it when the option is actually set. Anonymous
    # stage from the profile alone is not the same thing.
    root = _acmart(tmp_path, ACKS, options="manuscript,screen,review")
    assert "ANON002" in fired(check(root, only=["ANON002"], profile="paper-anonymous"))


def test_an_acknowledgements_section_is_still_reported(tmp_path):
    # Written as a plain section, acmart does not remove it, so it reaches the
    # reviewer and the rule must say so.
    body = BS + "section{Acknowledgements}" + chr(10) + "We thank the participants."
    root = _acmart(tmp_path, body)
    assert "ANON002" in fired(check(root, only=["ANON002"], profile="paper-anonymous"))


def test_a_funder_named_inside_acks_is_not_reported(tmp_path):
    body = (BS + "begin{acks}" + chr(10)
            + "This work was funded by the Deutsche Forschungsgemeinschaft." + chr(10)
            + BS + "end{acks}")
    root = _acmart(tmp_path, body)
    assert "ANON004" not in fired(check(root, only=["ANON004"], profile="paper-anonymous"))


def test_a_funder_named_in_the_body_is_still_reported(tmp_path):
    body = "This work was funded by the Deutsche Forschungsgemeinschaft."
    root = _acmart(tmp_path, body)
    assert "ANON004" in fired(check(root, only=["ANON004"], profile="paper-anonymous"))


def test_a_repository_link_inside_anonsuppress_is_not_reported(tmp_path):
    body = (BS + "begin{anonsuppress}" + chr(10)
            + "Our code is at https://github.com/mcolley/study for review." + chr(10)
            + BS + "end{anonsuppress}")
    root = _acmart(tmp_path, body)
    assert "ANON003" not in fired(check(root, only=["ANON003"], profile="paper-anonymous"))


def test_a_repository_link_in_the_body_is_still_reported(tmp_path):
    body = "Our code is at https://github.com/mcolley/study for review."
    root = _acmart(tmp_path, body)
    assert "ANON003" in fired(check(root, only=["ANON003"], profile="paper-anonymous"))


# --------------------------------------------------------------------------- #
# ABB004: names of technologies and standards need no expansion
# --------------------------------------------------------------------------- #

def test_protocol_and_format_names_need_no_introduction(tmp_path):
    body = ("The client speaks TCP and UDP, exchanges JSON over HTTPS, "
            "and stores the result as a PDF on an SSD.")
    assert "ABB004" not in fired(check(build(tmp_path, body), only=["ABB004"]))


def test_a_citation_inside_the_parentheses_still_introduces_the_abbreviation(tmp_path):
    body = ("The simulator Car Learning to Act (CARLA; Dosovitskiy et al., 2017) loads "
            "the maps. CARLA renders them.")
    assert "ABB004" not in fired(check(build(tmp_path, body), only=["ABB004"]))


def test_standards_bodies_need_no_introduction(tmp_path):
    body = "The format follows an ISO standard, an IETF RFC and an ANSI profile."
    assert "ABB004" not in fired(check(build(tmp_path, body), only=["ABB004"]))


def test_domain_jargon_is_still_reported(tmp_path):
    # The whole point of the rule: the outside examiner does not know these,
    # so they must not be in the built-in list.
    body = "The ADAS relies on the eHMI, and the TOR was issued by the LSTM model."
    reported = {f.data["acronym"] for f in check(build(tmp_path, body), only=["ABB004"]).findings}
    assert {"ADAS", "TOR", "LSTM"} <= reported


def test_the_technology_list_holds_only_matchable_entries():
    # Only runs of 2-9 capitals ever reach ABB004, so an entry with a digit or
    # a lower-case letter would be dead weight that nobody would ever notice.
    import re

    from mechcheck.rules.abbrev import _TECHNOLOGY
    bad = [w for w in _TECHNOLOGY if not re.fullmatch(r"[A-Z]{2,9}", w)]
    assert not bad, bad


# --------------------------------------------------------------------------- #
# ABB004: the parts of a CamelCase word are initials too
# --------------------------------------------------------------------------- #

@pytest.mark.parametrize("body", [
    "Roads come from OpenStreetMap (OSM). OSM labels are noisy.",
    "The pipeline runs on GitHub Actions (GHA). GHA is free for public projects.",
    "Training uses PyTorch Lightning (PTL). PTL writes the checkpoints.",
    "The page calls XMLHttpRequest (XHR). XHR is asynchronous.",
    # Plain words already worked and must keep working.
    "We list Areas of interest (AOIs). Each AOI is processed on its own.",
])
def test_a_camelcase_term_introduces_its_abbreviation(tmp_path, body):
    assert "ABB004" not in fired(check(build(tmp_path, body), only=["ABB004"]))


def test_a_camelcase_definition_counts_for_the_other_abbreviation_rules(tmp_path):
    # ABB001 and ABB002 read the same definitions as ABB004. A definition that
    # is now recognised must also be reported when it comes late or is repeated,
    # and the span the fix deletes must start at the term, not at the words
    # before it.
    body = ("OSM is used first. Roads come from OpenStreetMap (OSM).\n"
            "Later we draw them from OpenStreetMap (OSM) again.")
    result = check(build(tmp_path, body), only=["ABB001", "ABB002"])
    assert fired(result) == {"ABB001", "ABB002"}
    repeated = [f for f in result.findings if f.rule == "ABB001"]
    assert [f.context for f in repeated] == ["OpenStreetMap (OSM)"]


def test_initials_that_the_parts_do_not_spell_are_still_reported(tmp_path):
    # O, S and M are all there, but not in the order MSO asks for.
    body = "Roads come from OpenStreetMap (MSO). MSO labels are noisy."
    reported = {f.data["acronym"] for f in check(build(tmp_path, body), only=["ABB004"]).findings}
    assert reported == {"MSO"}


def test_camelcase_words_give_one_initial_per_part():
    from mechcheck.rules.abbrev import _initials
    assert _initials("OpenStreetMap") == "OSM"
    assert _initials("XMLHttpRequest") == "XHR"
    assert _initials("Human-Machine Interface") == "HMI"
    assert _initials("Automated Driving System") == "ADS"
    # An acronym is one word, and so is its plural.
    assert _initials("REST APIs") == "RA"


# --------------------------------------------------------------------------- #
# Abbreviations with lower-case letters: IoU, LoA, MuJoCo
# --------------------------------------------------------------------------- #
# browser/test-engine.mjs asserts the same cases against the browser engine.
# Definitions are keyed by the upper-cased abbreviation, but only all-caps
# tokens were ever counted as uses, so ABB003 said "IoU" was used 0 times.

ABB_RULES = ["ABB001", "ABB002", "ABB003", "ABB004", "ABB005"]
IOU = "The intersection over union (IoU) is high. "


@pytest.mark.parametrize("body", [
    IOU + "The IoU is 0.5 for the first map. The second IoU is 0.4.",
    IOU + "The IoUs differ between maps. The IoU is 0.4.",
    "The level of automation (LoA) is two. The LoA rises. The LoA falls.",
    "We use Multi-Joint dynamics with Contact (MuJoCo) for physics. MuJoCo is fast. "
    "The MuJoCo model is small.",
])
def test_a_used_abbreviation_with_lower_case_letters_is_not_reported_as_unused(tmp_path, body):
    result = check(build(tmp_path, body), only=ABB_RULES)
    assert not result.findings, [f.message for f in result.findings]


def test_an_unused_abbreviation_with_lower_case_letters_is_still_reported(tmp_path):
    result = check(build(tmp_path, IOU), only=ABB_RULES)
    assert [(f.rule, f.message, f.context) for f in result.findings] == [
        ("ABB003", "`IoU` is introduced but then used 0 time(s)", "intersection over union (IoU)")]


def test_a_use_before_the_definition_is_reported_for_lower_case_letters(tmp_path):
    body = "The IoU is high. The intersection over union (IoU) is 0.5. The IoU is 0.4."
    result = check(build(tmp_path, body), only=ABB_RULES)
    assert [(f.rule, f.data["acronym"]) for f in result.findings] == [("ABB002", "IOU")]
    assert result.findings[0].message.startswith("`IoU` is used here")


def test_a_repeated_definition_and_a_repeated_expansion_are_reported_for_lower_case_letters(tmp_path):
    body = (IOU + "The IoU is 0.5. Later the intersection over union (IoU) again. "
            "The intersection over union rises. The intersection over union falls. "
            "The intersection over union stays.")
    result = check(build(tmp_path, body), only=["ABB001", "TRM005"])
    assert fired(result) == {"ABB001", "TRM005"}
    again = next(f for f in result.findings if f.rule == "ABB001")
    assert again.context == "intersection over union (IoU)"
    assert "write just `IoU`" in again.fix
    assert "`IoU` was introduced" in next(f for f in result.findings if f.rule == "TRM005").message


def test_a_name_without_a_definition_stays_outside_abb004(tmp_path):
    # Mixed-case names are technologies, products and quantities. Only a
    # definition makes one an abbreviation, and then ABB002 and ABB003 count it.
    body = "The IoU is high, MuJoCo is fast, IPv6 works and NoSQL stores the maps."
    assert not check(build(tmp_path, body), only=ABB_RULES).findings


@pytest.mark.parametrize("body", [
    "Levels of automation (LoAs) are listed. The LoAs differ. The LoA is two.",
    "The intersection over unions (IoUs) differ. The IoU is 0.4. The IoUs rise.",
    # All-caps plurals keep working.
    "Large language models (LLMs) are listed. The LLMs differ. The LLM is big.",
])
def test_a_plural_definition_defines_the_singular(tmp_path, body):
    result = check(build(tmp_path, body), only=ABB_RULES)
    assert not result.findings, [f.message for f in result.findings]


def test_an_unused_plural_definition_is_reported_as_the_singular(tmp_path):
    result = check(build(tmp_path, "Levels of automation (LoAs) are listed."), only=ABB_RULES)
    assert [(f.rule, f.message) for f in result.findings] == [
        ("ABB003", "`LoA` is introduced but then used 0 time(s)")]


def test_a_use_before_a_plural_definition_is_reported(tmp_path):
    body = "The LoA is two. Levels of automation (LoAs) are listed. The LoAs differ."
    result = check(build(tmp_path, body), only=ABB_RULES)
    assert [(f.rule, f.data["acronym"]) for f in result.findings] == [("ABB002", "LOA")]


def test_a_lower_case_s_after_a_lower_case_letter_is_part_of_the_abbreviation(tmp_path):
    # "Ads" is no plural of "Ad": the s comes from the word Systems.
    body = "Automated Driving Systems (Ads) are listed."
    result = check(build(tmp_path, body), only=ABB_RULES)
    assert [f.message for f in result.findings] == ["`Ads` is introduced but then used 0 time(s)"]


# --------------------------------------------------------------------------- #
# STY003: maths between two words is text the reader sees (#3)
# --------------------------------------------------------------------------- #

def test_words_either_side_of_maths_are_not_a_repeat(tmp_path):
    body = ("The intervals were $[0.1, 0.2]$ for one arm, and $[0.3, 0.4]$ and "
            "$[0.5, 0.6]$ for the others, and " + BS + "(x" + BS + ") and " + BS + "(y" + BS + ").")
    assert "STY003" not in fired(check(build(tmp_path, body), only=["STY003"]))


def test_a_repeat_next_to_maths_is_still_reported(tmp_path):
    body = "The value $x$ is the the largest."
    assert "STY003" in fired(check(build(tmp_path, body), only=["STY003"]))


# --------------------------------------------------------------------------- #
# ACC006: a catalog in a compressed object stream is still a catalog (#4)
# --------------------------------------------------------------------------- #

def _pdf(catalog: bytes, compressed: bool) -> bytes:
    import zlib
    if not compressed:
        return b"%PDF-1.4\n1 0 obj\n" + catalog + b"\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n"
    body = zlib.compress(b"1 0 " + catalog)
    return (b"%PDF-1.7\n2 0 obj\n<< /Type /ObjStm /N 1 /First 4 /Filter /FlateDecode /Length "
            + str(len(body)).encode() + b" >>\nstream\n" + body + b"\nendstream\nendobj\n"
            b"3 0 obj\n<< /Type /XRef /Root 1 0 R >>\nendobj\n%%EOF\n")


TAGGED = b"<< /Type /Catalog /MarkInfo << /Marked true >> /StructTreeRoot 5 0 R >>"
UNTAGGED = b"<< /Type /Catalog /Pages 4 0 R >>"


def test_the_marked_flag_is_found_inside_an_object_stream():
    from mechcheck.rules.accessibility import pdf_declares_tagged
    assert pdf_declares_tagged(_pdf(TAGGED, compressed=True))
    assert pdf_declares_tagged(_pdf(TAGGED, compressed=False))
    assert not pdf_declares_tagged(_pdf(UNTAGGED, compressed=True))
    assert not pdf_declares_tagged(_pdf(UNTAGGED, compressed=False))


def test_a_tagged_pdf_with_object_streams_is_not_reported(tmp_path):
    root = build(tmp_path, "Hello.")
    (tmp_path / "main.pdf").write_bytes(_pdf(TAGGED, compressed=True))
    assert "ACC006" not in fired(check(root, only=["ACC006"]))
    (tmp_path / "main.pdf").write_bytes(_pdf(UNTAGGED, compressed=True))
    assert "ACC006" in fired(check(root, only=["ACC006"]))


# --------------------------------------------------------------------------- #
# BIO002: Crossref keeps the subtitle in its own field (#5)
# --------------------------------------------------------------------------- #

def _with_record(tmp_path, monkeypatch, bib_title: str, record: dict):
    from mechcheck.rules import bibonline
    root = build(tmp_path, "See " + BS + "cite{peng2018}." + "\n" + BS + "bibliography{refs}")
    (tmp_path / "refs.bib").write_text(
        "@article{peng2018,\n  title = {" + bib_title + "},\n  author = {Peng, Xue Bin},\n"
        "  year = {2018},\n  doi = {10.1145/3197517.3201311}\n}\n", encoding="utf-8", newline="\n")
    monkeypatch.setattr(bibonline, "_resolved", lambda ctx: {"10.1145/3197517.3201311": record})
    # online, so the rule runs; _resolved is the only network access and it is replaced above
    config = Config.load(root, overrides={"max_per_rule": 0})
    result = run(root, config, only=["BIO002"], offline=False, baseline=None)
    assert "BIO002" not in result.skipped
    return result


DEEPMIMIC = {"title": ["DeepMimic"],
             "subtitle": ["example-guided deep reinforcement learning of physics-based character skills"]}


def test_a_title_with_its_crossref_subtitle_matches(tmp_path, monkeypatch):
    title = "{DeepMimic}: Example-Guided Deep Reinforcement Learning of Physics-Based Character Skills"
    assert "BIO002" not in fired(_with_record(tmp_path, monkeypatch, title, DEEPMIMIC))


def test_a_title_without_the_subtitle_still_matches(tmp_path, monkeypatch):
    assert "BIO002" not in fired(_with_record(tmp_path, monkeypatch, "{DeepMimic}", DEEPMIMIC))


def test_a_different_work_is_still_reported(tmp_path, monkeypatch):
    title = "Knitting Patterns of the Nineteenth Century"
    assert "BIO002" in fired(_with_record(tmp_path, monkeypatch, title, DEEPMIMIC))


# --------------------------------------------------------------------------- #
# ignore_paths is applied by the rules that walk the tree (#6)
# --------------------------------------------------------------------------- #

def test_ignore_patterns_read_like_gitignore():
    from mechcheck.config import path_ignored
    pats = ["**/__pycache__/**", "build/**", "*.cpython-313.pyc", "authors.tex", "figs/raw/"]
    assert path_ignored("scripts/__pycache__/plot.cpython-313.pyc", pats)
    assert path_ignored("__pycache__/x.pyc", pats)
    assert path_ignored("build/main.log", pats)
    assert path_ignored("deep/dir/a.cpython-313.pyc", pats)
    assert path_ignored("authors.tex", pats) and path_ignored("sub/authors.tex", pats)
    assert path_ignored("figs/raw/a b.png", pats)
    assert not path_ignored("figs/plot.pdf", pats)
    assert not path_ignored("mybuild/main.log", pats)
    assert not path_ignored("sections/main.tex", ["*/x/*.tex"])
    assert path_ignored("sections/x/a.tex", ["*/x/*.tex"])


def test_ignored_files_are_not_reported_as_unsafe_names(tmp_path):
    root = build(tmp_path, "Hello.")
    cache = tmp_path / "scripts" / "__pycache__"
    cache.mkdir(parents=True)
    (cache / "plot.cpython-313.pyc").write_bytes(b"")
    (tmp_path / "my figure.png").write_bytes(b"")
    hits = [f.file for f in check(root, only=["VEN006"], venue="chi").findings]
    assert hits == ["my figure.png"]                      # the default list skips the cache
    (tmp_path / "mechcheck.yaml").write_text("ignore_paths:\n  - 'my figure.png'\n", encoding="utf-8")
    hits = [f.file for f in check(root, only=["VEN006"], venue="chi").findings]
    assert hits == ["scripts/__pycache__/plot.cpython-313.pyc"]  # a project list replaces it


def test_an_ignored_file_is_not_taken_for_the_main_document(tmp_path):
    from mechcheck.texsource import find_main_document
    build(tmp_path, "Hello.")
    old = tmp_path / "attic"
    old.mkdir()
    (old / "main.tex").write_text(BS + "documentclass{article}" + BS + "begin{document}x" + BS + "end{document}",
                                  encoding="utf-8")
    (tmp_path / "main.tex").rename(tmp_path / "paper.tex")
    assert find_main_document(str(tmp_path)) == "attic/main.tex"
    assert find_main_document(str(tmp_path), lambda rel: rel.startswith("attic/")) == "paper.tex"


# --------------------------------------------------------------------------- #
# Parity, inline verbatim masking, subfolder main.tex, and network outages
# --------------------------------------------------------------------------- #

def test_inline_verb_with_percent_or_braces_masks_cleanly(tmp_path):
    body = ("Inline " + BS + "verb|a%b| and " + BS + "lstinline[language=C]{x_y} "
            "and " + BS + "mintinline{python}{z = []} % TODO note")
    # In submission stage, % TODO note after \verb|a%b| is still a real comment!
    res = check(build(tmp_path, body), only=["STY001"], stage="submission")
    assert "STY001" in fired(res)
    # Meanwhile % inside \verb|100% ok| is verbatim, not a comment or STY014!
    body2 = "Code prints " + BS + "verb|100% ok| in prose."
    assert "STY014" not in fired(check(build(tmp_path, body2), only=["STY014"]))


def test_fulfill_is_consistent_american_spelling(tmp_path):
    body = "We fulfill the goal and color the bar; this fulfills every requirement."
    assert "STY008" not in fired(check(build(tmp_path, body), only=["STY008"]))


def test_subfolder_main_resolves_inputs_and_graphics(tmp_path):
    sub = tmp_path / "paper"
    (sub / "chapters").mkdir(parents=True)
    (sub / "figs").mkdir(parents=True)
    (sub / "figs" / "plot.png").write_bytes(b"\x89PNG\r\n")
    (sub / "chapters" / "intro.tex").write_text("Hello world.\n", encoding="utf-8")
    (sub / "main.tex").write_text(
        BS + "documentclass{article}\n" + BS + "usepackage{graphicx}\n"
        + BS + "begin{document}\n" + BS + "input{chapters/intro}\n"
        + BS + "includegraphics{figs/plot}\n" + BS + "end{document}\n",
        encoding="utf-8",
    )
    res = check(str(tmp_path), only=["STR001", "STR013", "FIG008", "FIG012"])
    assert not res.findings


def test_bio005_silent_when_network_outage_blocks_search(tmp_path, monkeypatch):
    import json

    from mechcheck.net import Fetcher

    monkeypatch.setenv("MECHCHECK_CACHE", str(tmp_path / "cache"))
    doc = (BS + "documentclass{article}\n" + BS + "begin{document}\n"
           "See " + BS + "cite{ghost}.\n" + BS + "bibliography{refs}\n" + BS + "end{document}\n")
    bib = ("@inproceedings{ghost,\n"
           "  author = {Nobody, Alice},\n"
           "  title = {A Totally Nonexistent Imaginary Work For Testing},\n"
           "  booktitle = {Proceedings of Nowhere},\n"
           "  year = {2021}\n}\n")
    (tmp_path / "main.tex").write_text(doc, encoding="utf-8")
    (tmp_path / "refs.bib").write_text(bib, encoding="utf-8")

    cfg = Config.load(str(tmp_path), overrides={"verify_online": True, "profile": "all"})

    # Simulate total network failure (_fetch returns None; Fetcher.answered stays empty)
    monkeypatch.setattr(Fetcher, "_fetch", lambda self, url, headers, attempts=3: None)
    res_offline = run(str(tmp_path), cfg, only=["BIO005"], offline=False, baseline=None)
    assert "BIO005" not in fired(res_offline)

    # Simulate healthy registries returning empty search results (_fetch returns HTTP 200 JSON)
    def fake_healthy_fetch(self, url, headers, attempts=3):
        if "crossref.org" in url:
            return json.dumps({"message": {"items": []}})
        if "dblp.org" in url:
            return json.dumps({"result": {"hits": {"hit": []}}})
        return json.dumps({"results": []})

    monkeypatch.setattr(Fetcher, "_fetch", fake_healthy_fetch)
    res_online = run(str(tmp_path), cfg, only=["BIO005"], offline=False, baseline=None)
    assert "BIO005" in fired(res_online)


def test_log009_skips_acmart_no_description_when_acc001_enabled(tmp_path):
    build(tmp_path, "Hello.")
    (tmp_path / "main.log").write_text(
        "This is pdfTeX, Version 3.141592653\n"
        "Class acmart Warning: Figure 1 has no \\Description on input line 42.\n",
        encoding="utf-8",
    )
    assert "LOG009" not in fired(check(str(tmp_path), only=["ACC001", "LOG009"]))


# --------------------------------------------------------------------------- #
# ABB004: a non-ASCII letter belongs to its word
# --------------------------------------------------------------------------- #
# Python's \w matches every Unicode letter and JavaScript's matches ASCII only.
# browser/test-engine.mjs asserts the same cases against the browser engine.

def test_an_expansion_with_a_non_ascii_letter_introduces_its_abbreviation(tmp_path):
    body = "We call it München Area (MA) here. MA is used again."
    assert "ABB004" not in fired(check(build(tmp_path, body), only=["ABB004"]))


def test_a_later_word_with_a_non_ascii_letter_introduces_its_abbreviation(tmp_path):
    body = "The Display Größe Index (DGI) is new. The DGI rises."
    assert "ABB004" not in fired(check(build(tmp_path, body), only=["ABB004"]))


def test_an_all_caps_word_with_a_non_ascii_letter_is_not_an_abbreviation(tmp_path):
    body = "Die GRÖSSE und die ÜBERSICHT der Anzeige werden gemessen."
    assert "ABB004" not in fired(check(build(tmp_path, body), only=["ABB004"]))


def test_an_acronym_that_starts_with_a_non_ascii_letter_is_not_split(tmp_path):
    body = "Der Öffentliche Personennahverkehr (ÖPNV) wächst. ÖPNV hilft."
    assert "ABB004" not in fired(check(build(tmp_path, body), only=["ABB004"]))


def test_an_expansion_that_starts_with_a_non_ascii_letter_is_left_alone(tmp_path):
    body = "The Équipe Nationale (ÉN) won. ÉN won again."
    assert "ABB004" not in fired(check(build(tmp_path, body), only=["ABB004"]))


def test_an_undefined_abbreviation_between_non_ascii_quotes_is_still_reported(tmp_path):
    body = "Das „ADAS“ wird genutzt."
    assert "ABB004" in fired(check(build(tmp_path, body), only=["ABB004"]))


# --------------------------------------------------------------------------- #
# Non-ASCII letters in the other rules that read word characters
# --------------------------------------------------------------------------- #
# browser/test-engine.mjs asserts the same cases against the browser engine.

def test_a_word_that_ends_after_a_non_ascii_letter_ends_the_sentence(tmp_path):
    # "Größe." is a word, so the next sentence starts after it (STY018, REF011).
    root = build(tmp_path, "Wir messen die Größe. 12 participants took part in it.")
    assert "STY018" in fired(check(root, only=["STY018"]))
    root = build(tmp_path, "Wir messen die Größe. " + BS + "cite{a} shows this clearly.")
    assert "REF011" in fired(check(root, only=["REF011"]))


def test_a_term_with_a_non_ascii_letter_is_not_split_into_fragments(tmp_path):
    body = "Die Nutzer-Oberfläche ist neu. Die Nutzeroberfläche ist gut. Die Nutzer-Oberfläche bleibt."
    assert "TRM003" not in fired(check(build(tmp_path, body), only=["TRM003"]))


def test_a_funder_or_domain_with_a_non_ascii_letter_is_still_identifying(tmp_path):
    body = "This work was supported by the Zürich Science Foundation."
    root = build(tmp_path, body)
    assert "ANON004" in fired(check(root, only=["ANON004"], profile="paper-anonymous"))
    root = build(tmp_path, "Contact us at https://www.uni-würzburg.de/study for details.")
    assert "ANON003" in fired(check(root, only=["ANON003"], profile="paper-anonymous"))


def test_a_space_before_punctuation_after_a_non_ascii_letter_is_reported(tmp_path):
    root = build(tmp_path, "Voici la réalité : rien ne change.")
    assert "STY005" in fired(check(root, only=["STY005"]))


def test_a_non_ascii_letter_belongs_to_the_word_around_it(tmp_path):
    # "da daß" repeats no word, and "réalité??" is emphasis after a word.
    root = build(tmp_path, "Er sagte da daß es regnet. Ist das wirklich die réalité?? Ja.")
    assert not {"STY003", "STY021"} & fired(check(root, only=["STY003", "STY021"]))


def test_words_are_counted_between_spaces(tmp_path):
    # 240 words: "and/or" and "e.g." are one word each, and so is "Dvořák".
    body = (BS + "begin{abstract}\n" + " ".join(["and/or e.g. Dvořák"] * 80) + "\n"
            + BS + "end{abstract}\nBody text.")
    assert "MET003" not in fired(check(build(tmp_path, body), only=["MET003"]))


# --------------------------------------------------------------------------- #
# Found on the uxci documentation
# --------------------------------------------------------------------------- #

def test_a_creative_commons_licence_is_not_an_abbreviation(tmp_path):
    body = ("The OSF page releases the stimuli under CC BY 4.0 and the data under CC BY-NC-SA 4.0. "
            "The code is under CC-BY-4.0, the maps under CC-BY-3.0-IGO and the photos under CC0.")
    result = check(build(tmp_path, body), only=["ABB004"])
    assert {f.data["acronym"] for f in result.findings} == {"OSF"}


def test_a_word_may_give_more_than_its_first_letter(tmp_path):
    # REstricted Maximum Likelihood, ANalysis of COVAriance.
    body = ("The model was fitted by restricted maximum likelihood (REML). REML suits small samples. "
            "An analysis of covariance (ANCOVA) adjusted for age. The ANCOVA used one covariate.")
    assert not check(build(tmp_path, body), only=["ABB002", "ABB003", "ABB004"]).findings
    # The definition starts at the first word that gives a letter.
    body += " Later the model was fitted by restricted maximum likelihood (REML) again."
    repeated = check(build(tmp_path, body), only=["ABB001"]).findings
    assert [f.context for f in repeated] == ["restricted maximum likelihood (REML)"]


def test_a_parenthesis_its_words_do_not_spell_is_still_reported(tmp_path):
    # No word gives the M of REML.
    body = "The model was fitted by restricted likelihood (REML). REML suits small samples."
    reported = {f.data["acronym"] for f in check(build(tmp_path, body), only=["ABB004"]).findings}
    assert reported == {"REML"}


def test_a_camel_case_name_is_not_a_spelling_choice(tmp_path):
    body = "The colour of each label stays fixed. ColorAide converts the colour of each button."
    assert "STY008" not in fired(check(build(tmp_path, body), only=["STY008"]))
    body = "The colour of each label stays fixed. The color of each button changes."
    assert "STY008" in fired(check(build(tmp_path, body), only=["STY008"]))


@pytest.mark.parametrize("body", [
    "We analyze the data with a t-test. The analyses show an effect.",
    "We analyze the data. ANALYSES were planned. Analyses were run.",
    "We analyse behaviour. The analyses show an effect.",
])
def test_the_plural_noun_analyses_is_not_a_spelling_choice(tmp_path, body):
    assert "STY008" not in fired(check(build(tmp_path, body), only=["STY008"]))


def test_the_verb_analyse_in_an_american_text_is_still_reported(tmp_path):
    body = "We analyze the color data. The analyses use the labels that we analyse."
    reported = check(build(tmp_path, body), only=["STY008"]).findings
    assert [f.message.split("'")[1] for f in reported] == ["analyse"]


def test_a_compound_used_as_a_noun_is_not_compared_with_one_used_as_a_modifier(tmp_path):
    body = ("Each action states the tap target size that reaches the required hit rate. "
            "The three target-size rules merge into one action per element.")
    assert "TRM003" not in fired(check(build(tmp_path, body), only=["TRM003"]))
    body = "The target size is small on the first page. The target-size is large on the next."
    assert "TRM003" in fired(check(build(tmp_path, body), only=["TRM003"]))
    # "or" can join two modifiers, so the hyphenated compound still modifies.
    body = "We ran task time predictions first. No product predicts task-time or touch-accuracy changes."
    assert "TRM003" in fired(check(build(tmp_path, body), only=["TRM003"]))


def test_an_open_compound_before_a_coordinator_is_not_compared_with_a_modifier(tmp_path):
    # "per user" after a noun is a prepositional phrase, and "and" joins it to
    # the next noun phrase. Only the attributive use takes the hyphen.
    body = ("We report per-user results and per-user errors. "
            "Each participant gave one session per user and one practice block.")
    assert "TRM003" not in fired(check(build(tmp_path, body), only=["TRM003"]))
    # Two spellings before a coordinator stand in the same position.
    body = "We used eye tracking and motion capture. Later we used eye-tracking and motion capture."
    assert "TRM003" in fired(check(build(tmp_path, body), only=["TRM003"]))
    # So do two spellings before any other word.
    body = "The eye-tracker logged gaze. The eye tracker logged pupil size."
    assert "TRM003" in fired(check(build(tmp_path, body), only=["TRM003"]))


# --------------------------------------------------------------------------- #
# STY003: a hyphenated word is one word
# --------------------------------------------------------------------------- #

def test_a_hyphenated_word_is_one_word_for_repeats(tmp_path):
    body = ("The rule is opt-in in every format. Most sessions ran in in-person labs. "
            "The plug-in in this release is new.")
    assert "STY003" not in fired(check(build(tmp_path, body), only=["STY003"]))
    body = "The rule is opt-in, and it runs in in every format."
    assert "STY003" in fired(check(build(tmp_path, body), only=["STY003"]))


# --------------------------------------------------------------------------- #
# POL007: Cohen's d with a subscript is an effect size
# --------------------------------------------------------------------------- #

@pytest.mark.parametrize("effect", [
    BS + "_z = -2.24",
    BS + "textsubscript{z} = 0.61",
    "_{av} = 0.40",
    BS + "textsubscript{rm} = 0.52",
])
def test_a_cohens_d_with_a_subscript_is_an_effect_size(tmp_path, effect):
    root = build(tmp_path, "The width fell, t(11) = -7.77, p < .001, d" + effect + ".")
    assert "POL007" not in fired(check(root, only=["POL007"]))


@pytest.mark.parametrize("effect", ["d_z = -2.24", "d_{z} = -2.24", "*d*~z~ = -2.24"])
def test_a_cohens_d_with_a_subscript_is_an_effect_size_in_markdown(tmp_path, effect):
    (tmp_path / "paper.md").write_text(
        "The width fell (t(11) = -7.77, p < .001, " + effect + ").\n", encoding="utf-8")
    assert "POL007" not in fired(check(str(tmp_path), only=["POL007"], main="paper.md"))


def test_a_p_value_without_an_effect_size_is_still_reported(tmp_path):
    root = build(tmp_path, "The width fell, t(11) = -7.77, p < .001, and the labels did not.")
    assert "POL007" in fired(check(root, only=["POL007"]))


# --------------------------------------------------------------------------- #
# STY002: nested AMS, mathtools, IEEE, and tabularray row separators
# --------------------------------------------------------------------------- #

@pytest.mark.parametrize("body", [
    BS + "begin{equation}" + BS + "begin{aligned} a &= b " + BS + BS + " &+ c " + BS + "end{aligned}" + BS + "end{equation}",
    BS + "begin{equation}" + BS + "begin{gathered} a = 1 " + BS + BS + " b = 2 " + BS + "end{gathered}" + BS + "end{equation}",
    BS + "begin{alignat}{2} a &= b " + BS + BS + " c &= d " + BS + "end{alignat}",
    BS + "begin{equation}" + BS + "begin{vmatrix} a & b " + BS + BS + " c & d " + BS + "end{vmatrix}" + BS + "end{equation}",
    BS + "begin{IEEEeqnarray*}{rCl} a &=& b " + BS + BS + " c &=& d " + BS + "end{IEEEeqnarray*}",
    BS + "begin{tblr}{ll} a & b " + BS + BS + " c & d " + BS + "end{tblr}",
])
def test_sty002_allows_row_separators_in_math_and_tabularray_envs(tmp_path, body):
    assert "STY002" not in fired(check(build(tmp_path, body), only=["STY002"]))


def test_sty002_still_reports_forced_linebreak_in_prose(tmp_path):
    body = "First line of running text " + BS + BS + " second line."
    assert "STY002" in fired(check(build(tmp_path, body), only=["STY002"]))


# --------------------------------------------------------------------------- #
# STY012: headings and paragraph breaks do not merge into the next sentence
# --------------------------------------------------------------------------- #

def test_sty012_does_not_merge_subsection_heading_into_opening_sentence(tmp_path):
    opening = " ".join(["word"] * 40) + "."
    body = BS + "subsection{Swappable Eight-Task Benchmark and Component Registry}\n\n" + opening
    assert "STY012" not in fired(check(build(tmp_path, body), only=["STY012"]))


def test_sty012_does_not_merge_across_blank_line_paragraph_break(tmp_path):
    p1 = "Our architecture includes four distinct evaluation modules:"
    p2 = " ".join(["word"] * 40) + "."
    assert "STY012" not in fired(check(build(tmp_path, p1 + "\n\n" + p2), only=["STY012"]))


def test_sty012_still_reports_a_genuinely_long_sentence_after_heading(tmp_path):
    opening = " ".join(["word"] * 48) + "."
    body = BS + "subsection{Method}\n\n" + opening
    assert "STY012" in fired(check(build(tmp_path, body), only=["STY012"]))


# --------------------------------------------------------------------------- #
# TRM003: inline code and escaped-underscore identifiers are not open prose
# --------------------------------------------------------------------------- #

def test_trm003_ignores_inline_code_and_escaped_underscore_identifiers(tmp_path):
    body = ("We adapt GeoSem-BEV as " + BS + "texttt{geosem" + BS + "_bev} and evaluate "
            + BS + "texttt{geosem" + BS + "_bev} on zero-coverage routes. "
            "Bare geosem" + BS + "_bev tokens also remain identifiers.")
    assert "TRM003" not in fired(check(build(tmp_path, body), only=["TRM003"]))


def test_trm003_still_reports_mixed_prose_hyphenation(tmp_path):
    body = "We adapt GeoSem-BEV on urban routes. We also evaluate GeoSem BEV on rural routes."
    assert "TRM003" in fired(check(build(tmp_path, body), only=["TRM003"]))
