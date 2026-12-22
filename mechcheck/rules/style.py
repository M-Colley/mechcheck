"""Source-level writing mechanics.

Everything here is decidable from the characters on the page.  Anything that
needs an opinion about the argument belongs in a supervision meeting, not in a
linter -- that boundary is what makes the tool trustworthy enough to be
mandatory.
"""

from __future__ import annotations

import re
from itertools import pairwise

from mechcheck.model import ALL_FORMATS, Category, Severity, rule

#: In capitals only: "we rewrite each query" and "attackers hack the device"
#: are English, and failed the build as unfinished work.
_TODO = re.compile(r"(?<![\w])(TODO|FIXME|XXX|TBD|HACK|REWRITE|CITATION NEEDED|\?\?\?)(?![\w])")
#: A note in lower case is still a note when it ends in a colon ("todo: fix"),
#: and todonotes' \todo{...} and \missingfigure print a box in the margin.
_TODO_NOTE = re.compile(r"(?<![\w])(todo|fixme)(?=\s*:)|(?<=\\)(todo|missingfigure)(?=\s*[\[{])",
                        re.IGNORECASE)

#: Two equal words in a row. A hyphen joins a word to its neighbour, so "in"
#: next to "opt-in" or "in-person" is not a repeat.
_DOUBLE_WORD = re.compile(r"(?<![\w])(?<!\w-)([A-Za-z]{2,})\s+\1(?![\w])(?!-\w)", re.IGNORECASE)

#: Maths the prose view blanks but the reader sees: ``$...$``, \(...), \[...].
#: A command that prints between the words closes a group, which the
#: heading check below already skips.
_MATH_BETWEEN = re.compile(r"(?<!\\)\$|\\[(\[]")

#: Words that legitimately repeat. German articles repeat by grammar:
#: "Die Personen, die die Aufgabe gelöst haben".
_DOUBLE_OK = {"had", "that", "long", "sehr", "die", "das", "der", "den", "dem"}

_US_UK = [
    ("behavior", "behaviour"), ("color", "colour"), ("modeling", "modelling"),
    ("analyze", "analyse"), ("organization", "organisation"), ("visualization", "visualisation"),
    ("center", "centre"), ("labeled", "labelled"), ("traveled", "travelled"),
    ("recognize", "recognise"), ("customization", "customisation"), ("defense", "defence"),
    ("fulfill", "fulfil"), ("judgment", "judgement"), ("license", "licence"),
]

_US_UK_CLASSIFY = sorted(
    [(us, True, uk, idx) for idx, (us, uk) in enumerate(_US_UK) if us != "fulfill"]
    + [(uk, False, us, idx) for idx, (us, uk) in enumerate(_US_UK) if uk != "fulfil"],
    key=lambda t: len(t[0]),
    reverse=True,
)
_US_UK_RE = re.compile(
    r"(?<![\w])(?:"
    r"behaviou?r\w*|colou?r\w*|modell?ing\w*|analy[zs]e\w*|organi[zs]ation\w*|"
    r"visuali[zs]ation\w*|cent(?:er|re)\w*|labell?ed\w*|travell?ed\w*|"
    r"recogni[zs]e\w*|customi[zs]ation\w*|defen[cs]e\w*|"
    r"fulfill(?:s|ments?)?(?![\w])|fulfil(?:s|ments?)?(?![\w])|"
    r"judge?ment\w*|licen[cs]e\w*"
    r")",
    re.IGNORECASE,
)

_CAMEL_CASE = re.compile(r"[a-z][A-Z]")

_CONTRACTIONS = re.compile(
    r"(?<![\w])((?:do(?:es)?|did|ca|wo|is|are|was|were|has|have|could|should|would)n't|"
    r"(?:it|there|that|let)'s|(?:we|they)'re|we've)(?![\w])",
    re.IGNORECASE)


@rule("STY001", "Unfinished-work marker left in the text", Category.STYLE, Severity.ERROR,
      rationale="A TODO that reaches a supervisor or a reviewer costs more credibility than the missing content would have.",
      fix="Resolve it, or move it to your issue tracker.",
      formats=ALL_FORMATS)
def todo_marker(ctx):
    latex = ctx.project.format == "tex"
    for line in ctx.project.lines:
        hits = sorted([*_TODO.finditer(line.raw), *_TODO_NOTE.finditer(line.raw)], key=lambda m: m.start())
        taken = set()
        for m in hits:
            if m.start() in taken:      # "% TODO: x" is one marker, not two
                continue
            taken.add(m.start())
            # A marker inside a comment is a private note; still worth flagging
            # before submission, but not while drafting. "%\todo{...}" is in a
            # comment even though a backslash comes right before the match.
            if latex:
                comment = _comment_start(line.raw)
                in_comment = 0 <= comment < m.start()
                in_code = line.verbatim
            else:
                # Markdown: an HTML comment is the note to self, and inline
                # code, which the code view masks, is code being shown.
                in_comment = ctx.project.in_comment(line.offset + m.start())
                in_code = line.verbatim or (not in_comment and line.code[m.start()] != line.raw[m.start()])
            if in_comment and ctx.config.stage == "draft":
                continue
            # '# TODO: handle errors' in a code listing is part of the code
            # being shown; worth a look, not a failed build.
            where = " (in a comment)" if in_comment else " (in a code listing)" if in_code else ""
            yield ctx.finding("STY001", f"`{m.group(m.lastindex)}` left in the source" + where,
                              file=line.file, line=line.lineno, col=m.start() + 1,
                              context=line.raw.strip()[:90],
                              severity=Severity.INFO if in_code and not in_comment
                              else ctx.config.severity_for("STY001"))
    yield from _placeholders(ctx)


def _comment_start(raw: str) -> int:
    """Index of the first unescaped % on a line, or -1."""
    i = 0
    while i < len(raw):
        if raw[i] == "\\":
            i += 2
            continue
        if raw[i] == "%":
            return i
        i += 1
    return -1


#: A bracket standing in for a citation that was never added: to a desk-reject
#: screen, '(cite)' in the argument is an unfinished manuscript. 'ref' is matched
#: in lower case only: '(Ref)' and '(REF)' are how an abbreviation is introduced.
_PLACEHOLDER_CITE = re.compile(
    r"[(\[]\s*(?:cites?|citations?|(?:citation|reference|source)s?\s+needed"
    r"|add\s+(?:a\s+)?(?:cite|citation|ref|reference)|missing\s+(?:citation|reference))\s*[)\]]",
    re.IGNORECASE)
_PLACEHOLDER_REF = re.compile(r"[(\[]\s*refs?(?:\s+needed)?\s*[)\]]")
#: '(Github-link)', '[URL]': the artifact link a reviewer is promised.
_PLACEHOLDER_LINK = re.compile(
    r"[(\[]\s*(?:(?:github|gitlab|osf|zenodo|repo|repository|project|code|data|supplementary"
    r"|anonymi[sz]ed)[\s-]+)?(?:link|url)\s*[)\]]", re.IGNORECASE)
#: A statistic whose value was never filled in: '(k=[])', 'N = XX', 'M = X.XX',
#: 'p = ?'. The name on the left is a symbol (one to three letters or a macro
#: such as \kappa), never a word, so 'results = []' in a code sample is quiet.
_PLACEHOLDER_VALUE = re.compile(
    r"(?:(?<![\w\\])[A-Za-z]{1,3}|\\[A-Za-z]+)\s*=\s*"
    r"(?:\[\s*\]|\?(?![?\w])|(?:XX+|X+\.X+|\.X{2,}|x+\.x+|\.x{2,})(?![\w]))")
#: Pseudo-code legitimately initialises an empty list, and so does inline code.
_CODE_ENVS = ("algorithm", "algorithmic", "algorithmicx", "algorithm2e", "pseudocode")
_CODE_COMMANDS = (("texttt", 1), ("code", 1), ("lstinline", 1), ("mintinline", 2),
                  ("path", 1), ("url", 1), ("href", 2))


def _placeholders(ctx):
    """Brackets and values that stand in for content, on the code view.

    The code view is what prints: a placeholder inside a % comment is a note
    to self, and the TODO check above already reports those.
    """
    code_spans = ([(e.start, e.end) for name in _CODE_ENVS for e in ctx.project.environments(name)]
                  + [(c.start, c.end) for name, n in _CODE_COMMANDS for c in ctx.project.commands(name, n)])
    checks = ((_PLACEHOLDER_CITE, "stands in for a citation that was never added"),
              (_PLACEHOLDER_REF, "stands in for a citation that was never added"),
              (_PLACEHOLDER_LINK, "stands in for a link that was never added"),
              (_PLACEHOLDER_VALUE, "is a value that was never filled in"))
    latex = ctx.project.format == "tex"
    for line in ctx.project.lines:
        if line.verbatim or not line.code.strip():
            continue
        # Outside LaTeX, the words alone: '[link](https://...)' is a link.
        view = line.code if latex else ctx.project.prose[line.offset:line.offset + len(line.code)]
        for pattern, what in checks:
            for m in pattern.finditer(view):
                if pattern is _PLACEHOLDER_VALUE and any(
                        a <= line.offset + m.start() < b for a, b in code_spans):
                    continue
                yield ctx.finding("STY001", f"`{m.group(0).strip()}` {what}",
                                  file=line.file, line=line.lineno, col=m.start() + 1,
                                  context=line.raw.strip()[:90])
    for name, nargs in (("url", 1), ("href", 2)):
        for c in ctx.project.commands(name, nargs):
            if c.args and not c.arg(0).strip():
                f, line, col = ctx.project.locate(c.start)
                yield ctx.finding("STY001", f"empty \\{name}{{}} stands in for a link that was never added",
                                  file=f, line=line, col=col, context=ctx.project.excerpt(c.start))


@rule("STY002", "Forced line break in running text", Category.STYLE, Severity.WARN,
      rationale=r"A \\ inside a paragraph breaks the line mid-sentence and leaves the previous line unjustified; it is almost always a leftover from editing.",
      fix=r"Delete the \\ and let LaTeX break the paragraph, or start a new paragraph with a blank line.")
def forced_linebreak_in_prose(ctx):
    text = ctx.project.text
    # Positions inside environments where \\ is the correct row separator.
    protected = []
    for env in ("tabular", "tabular*", "tabularx", "longtable", "tabu", "tblr", "longtblr",
                "talltblr", "array", "matrix", "pmatrix", "bmatrix", "Bmatrix", "vmatrix",
                "Vmatrix", "smallmatrix", "subarray", "align", "align*", "aligned", "alignat",
                "alignat*", "alignedat", "gather", "gather*", "gathered", "eqnarray",
                "eqnarray*", "cases", "cases*", "dcases", "dcases*", "rcases", "rcases*",
                "split", "multline", "multline*", "flalign", "flalign*", "IEEEeqnarray",
                "IEEEeqnarray*", "tikzpicture", "verse", "addmargin", "titlepage", "center",
                "flushleft", "flushright", "minipage", "algorithmic", "lstlisting", "abstract"):
        for e in ctx.project.environments(env):
            protected.append((e.start, e.end))
    # Author blocks and title material legitimately use \\ too.
    for name in ("author", "title", "affiliation", "address", "date", "thanks", "makecell",
                 "shortstack", "parbox", "caption", "institute", "email"):
        for c in ctx.project.commands(name, 1):
            protected.append((c.start, c.end))

    def is_protected(pos: int) -> bool:
        return any(a <= pos <= b for a, b in protected)

    for m in re.finditer(r"\\\\(?![a-zA-Z])", text):
        if is_protected(m.start()):
            continue
        f, line, col = ctx.project.locate(m.start())
        yield ctx.finding("STY002", "forced line break (\\\\) in running text",
                          file=f, line=line, col=col, context=ctx.project.excerpt(m.start()),
                          fix="Remove it; use a blank line if you want a new paragraph.")


@rule("STY003", "Repeated word", Category.STYLE, Severity.WARN,
      rationale="'the the' survives every spell-checker and every read-through, because the eye supplies the correct text.",
      fix="Delete the duplicate.",
      formats=ALL_FORMATS)
def repeated_word(ctx):
    text = ctx.project.text
    for m in _DOUBLE_WORD.finditer(ctx.project.prose):
        word = m.group(1).lower()
        if word in _DOUBLE_OK:
            continue
        # "\paragraph{Latency} Latency was measured": a heading and the first
        # word of its text, not a slip. A group closes between the two words.
        between = text[m.start(1) + len(m.group(1)):m.end() - len(m.group(1))]
        if "}" in between:
            continue
        # "$a$ and $b$ and $c$": the maths between the two words is masked in
        # the prose view, but the reader sees it, so the words are not adjacent (#3).
        if _MATH_BETWEEN.search(between):
            continue
        # Markdown: markup or code between the two words is masked in both
        # views, so the file shows whether they touch. A heading and the
        # paragraph under it, two list items or two paragraphs are separate blocks.
        if ctx.project.format != "tex":
            a, b = m.start(1) + len(m.group(1)), m.end() - len(m.group(1))
            if ctx.project.source[a:b].strip() or ctx.project.crosses_block(a, b):
                continue
        f, line, col = ctx.project.locate(m.start())
        yield ctx.finding("STY003", f"repeated word: '{m.group(0).strip()}'",
                          file=f, line=line, col=col, context=ctx.project.excerpt(m.start()),
                          edit=ctx.edit_span(m.start(), m.end(), m.group(1),
                                             f"{m.group(0)} -> {m.group(1)}"))


_STRAIGHT_QUOTE_RE = re.compile(r'(?<![\\=])"')
_SPACE_BEFORE_PUNCT_RE = re.compile(r"(?<=[\w\)\}])[ \t]+([,.;:!?])(?=[ \t]|$)")
_CITE_GLUED_RE = re.compile(r"[A-Za-z0-9\)]\\(cite|citep|citet|autocite|parencite)\b")
_NUMERIC_RANGE_RE = re.compile(r"(?<![\d\-:.,])(\d{1,4})\s?-\s?(\d{1,4})(?![\d\-:])")
_FIG_LONG_RE = re.compile(r"(?<![\w])Figures?(?![\w])")
_FIG_SHORT_RE = re.compile(r"(?<![\w])Figs?\.")
_EG_IE_RE = re.compile(r"(?<![\w])(e\.g\.|i\.e\.|cf\.|et al\.)(?![,)\\])\s")
_SENTENCE_CHUNK_RE = re.compile(r"[^.!?]+(?:[.!?]|\Z)")
_MID_SENTENCE_SKIP_RE = re.compile(
    r"\\(item|end|begin|section|subsection|subsubsection|chapter|paragraph|caption|label|]|\))"
    r"|[.!?](?:\\rq){1,2}$"
)
_LOWER_END_RE = re.compile(r"[a-z]\s*$")
_UNESCAPED_PCT_RE = re.compile(r"\d\s*%(?!\s*mechcheck)")


@rule("STY004", "Straight double quotes", Category.STYLE, Severity.INFO,
      rationale='A typed " renders as two identical marks; LaTeX needs ``opening and closing'' quotes.',
      fix="Use ``like this'' in English, or the csquotes package.")
def straight_quotes(ctx):
    if "csquotes" in ctx.project.packages():
        return
    for line in ctx.project.lines:
        if line.verbatim or '"' not in line.code:
            continue
        for m in _STRAIGHT_QUOTE_RE.finditer(line.code):
            yield ctx.finding("STY004", "straight \" quote; LaTeX renders this as two closing marks",
                              file=line.file, line=line.lineno, col=m.start() + 1,
                              context=line.raw.strip()[:90],
                              fix="Write ``quoted text'' (two backticks, two apostrophes).")


@rule("STY005", "Space before punctuation", Category.STYLE, Severity.WARN,
      rationale="A space before a comma or full stop is a typing slip that survives into print.",
      fix="Delete the space.",
      formats=ALL_FORMATS)
def space_before_punctuation(ctx):
    # Deliberately on the code view, not the prose view: prose masks commands to
    # spaces, so "\ref{x}." would look like " ." and every citation would fire.
    # Markdown masks inline code in the code view too, so there the line is
    # read as written, and the word, the space and the mark must all be text.
    latex = ctx.project.format == "tex"
    prose = ctx.project.prose
    for line in ctx.project.lines:
        if line.verbatim:
            continue
        for m in _SPACE_BEFORE_PUNCT_RE.finditer(line.code if latex else line.raw):
            start = line.offset + m.start()
            end = line.offset + m.end()
            if not latex and prose[start - 1:end] != line.raw[m.start() - 1:m.end()]:
                continue
            yield ctx.finding("STY005", f"space before '{m.group(1)}'",
                              file=line.file, line=line.lineno, col=m.start() + 1,
                              context=line.raw.strip()[:90],
                              edit=ctx.edit_span(start, line.offset + m.end(), m.group(1),
                                                 f"' {m.group(1)}' -> '{m.group(1)}'"))


@rule("STY006", "Citation glued to the preceding word", Category.STYLE, Severity.INFO,
      rationale="'shown in[12]' prints without a space; a tie keeps the citation attached but readable.",
      fix="Write word~\\cite{key}.")
def citation_spacing(ctx):
    for m in _CITE_GLUED_RE.finditer(ctx.project.text):
        f, line, col = ctx.project.locate(m.start())
        yield ctx.finding("STY006", "no space or tie before the citation",
                          file=f, line=line, col=col, context=ctx.project.excerpt(m.start()),
                          fix="Insert ~ before \\cite.")


@rule("STY007", "Hyphen used for a numeric range", Category.STYLE, Severity.INFO,
      rationale="A range takes an en dash (--) in LaTeX; a single hyphen prints too short.",
      fix="Write 10--20.")
def numeric_range_hyphen(ctx):
    # Not inside a time or a decimal: "10:00-12:00" became "10:0--12:00".
    for m in _NUMERIC_RANGE_RE.finditer(ctx.project.prose):
        a, b = int(m.group(1)), int(m.group(2))
        if b <= a:
            continue
        # "Core 7-1355" is a product number, not a range. Real ranges have
        # endpoints of comparable magnitude; a 1-digit to 4-digit jump does not.
        if len(m.group(2)) - len(m.group(1)) > 1:
            continue  # not a range: more likely a subtraction or an identifier
        f, line, col = ctx.project.locate(m.start())
        # The digits as typed: int() turned "05-09" into "5--9".
        dashed = f"{m.group(1)}--{m.group(2)}"
        yield ctx.finding("STY007", f"'{m.group(0)}' should use an en dash: {dashed}",
                          file=f, line=line, col=col, context=ctx.project.excerpt(m.start()),
                          edit=ctx.edit_span(m.start(), m.end(), dashed,
                                             f"{m.group(0)} -> {dashed}"))


@rule("STY008", "Mixed British and American spelling", Category.STYLE, Severity.WARN,
      rationale="Reviewers read inconsistent spelling as carelessness; it is also the commonest artefact of text assembled from several sources.",
      fix="Pick one variety and apply it throughout.",
      formats=ALL_FORMATS)
def mixed_spelling(ctx):
    us_hits, uk_hits = [], []
    for m in _US_UK_RE.finditer(ctx.project.prose):
        # 'ColorAide' and 'LicenseManager' are names, not spelling choices.
        if _CAMEL_CASE.search(m.group(0)):
            continue
        w = m.group(0).lower()
        # Also the American plural of 'analysis', so it marks neither variety.
        if w == "analyses":
            continue
        if w.startswith("fulfill"):
            us_hits.append((12, m.start(), w, "fulfil"))
        elif w.startswith("fulfil"):
            uk_hits.append((12, m.start(), w, "fulfill"))
        else:
            for stem, is_us, alt, idx in _US_UK_CLASSIFY:
                if w.startswith(stem):
                    (us_hits if is_us else uk_hits).append((idx, m.start(), w, alt))
                    break
    if not us_hits or not uk_hits:
        return
    minority = us_hits if len(us_hits) <= len(uk_hits) else uk_hits
    majority_label = "British" if minority is us_hits else "American"
    minority.sort()
    for _idx, offset, word, alternative in minority[:12]:
        f, line, col = ctx.project.locate(offset)
        yield ctx.finding("STY008",
                          f"'{word}' is the minority spelling here; the document is mostly {majority_label}",
                          file=f, line=line, col=col, context=ctx.project.excerpt(offset),
                          fix=f"Use '{alternative}...' for consistency.")


@rule("STY009", "Contraction in formal writing", Category.STYLE, Severity.INFO,
      rationale="Contractions are out of register for a thesis or an ACM paper.",
      fix="Write the words out: don't -> do not.",
      formats=ALL_FORMATS)
def contractions(ctx):
    for m in _CONTRACTIONS.finditer(ctx.project.prose):
        f, line, col = ctx.project.locate(m.start())
        yield ctx.finding("STY009", f"contraction '{m.group(1)}'",
                          file=f, line=line, col=col, context=ctx.project.excerpt(m.start()))


@rule("STY010", "Inconsistent Figure/Fig. abbreviation", Category.STYLE, Severity.INFO,
      rationale="'Figure 1' in one paragraph and 'Fig. 1' in the next is the sort of inconsistency that makes a careful reader distrust the numbers too.",
      fix="Use one form; ACM style spells out 'Figure'.",
      formats=ALL_FORMATS)
def figure_abbreviation(ctx):
    prose = ctx.project.prose
    long_form = [m.start() for m in _FIG_LONG_RE.finditer(prose)]
    short_form = [m.start() for m in _FIG_SHORT_RE.finditer(prose)]
    if not long_form or not short_form:
        return
    minority = short_form if len(short_form) <= len(long_form) else long_form
    preferred = "Figure" if minority is short_form else "Fig."
    for offset in minority[:8]:
        f, line, col = ctx.project.locate(offset)
        yield ctx.finding("STY010",
                          f"mixed 'Figure'({len(long_form)}) and 'Fig.'({len(short_form)}) forms",
                          file=f, line=line, col=col, context=ctx.project.excerpt(offset),
                          fix=f"Use '{preferred}' consistently.")


@rule("STY011", "Sentence-ending period after an abbreviation", Category.STYLE, Severity.INFO,
      rationale="'e.g. the' without a comma reads as a sentence break to LaTeX's spacing rules and prints a wide space.",
      fix="Write 'e.g.,' and 'i.e.,' -- or use \\eg macros.")
def eg_ie_comma(ctx):
    for m in _EG_IE_RE.finditer(ctx.project.prose):
        f, line, col = ctx.project.locate(m.start())
        yield ctx.finding("STY011", f"'{m.group(1)}' is not followed by a comma",
                          file=f, line=line, col=col, context=ctx.project.excerpt(m.start()),
                          fix=f"Write '{m.group(1)},' or add \\ after the period to fix the spacing.")


_PARAGRAPH_BREAK_RE = re.compile(r"\n[ \t]*\n")
_SENTENCE_BREAK_CMDS = (
    "part", "chapter", "section", "subsection", "subsubsection",
    "paragraph", "subparagraph", "title", "caption", "subcaption", "Description",
)


def _sentence_blocks(ctx) -> list:
    """Spans of ``prose`` that a sentence cannot cross."""
    prose = ctx.project.prose
    if ctx.project.format != "tex":
        return ctx.project.blocks()
    n = len(prose)
    cuts = {0, n}
    for m in _PARAGRAPH_BREAK_RE.finditer(prose):
        cuts.add(m.start())
        cuts.add(m.end())
    for c in ctx.project.any_commands(_SENTENCE_BREAK_CMDS, 1):
        cuts.add(c.start)
        cuts.add(c.end)
    for c in ctx.project.commands("item", 0):
        cuts.add(c.start)
    ordered = sorted(pos for pos in cuts if 0 <= pos <= n)
    return [(a, b) for a, b in pairwise(ordered) if a < b]


@rule("STY012", "Very long sentence", Category.STYLE, Severity.INFO,
      rationale="Sentences beyond roughly 45 words are where a second-language reader loses the thread; the count is objective even though the fix is editorial.",
      fix="Split it at the first 'and' or 'which'.",
      formats=ALL_FORMATS)
def long_sentence(ctx):
    limit = int(ctx.opt("STY012", "max_words", 45) or 45)
    prose = ctx.project.prose
    # One pass, sentence by sentence. "[^.!?]{40,}[.!?]" was retried from every
    # position of a long tail with no full stop -- 43 s for a listing appendix.
    # Headings, list items, captions and paragraph breaks do not run into the
    # sentence that follows them.
    chunks = (m for a, b in _sentence_blocks(ctx) for m in _SENTENCE_CHUNK_RE.finditer(prose, a, b))
    for m in chunks:
        chunk = m.group(0)
        if len(chunk) <= 40 or chunk[-1] not in ".!?":
            continue
        words = chunk.split()
        if len(words) <= limit:
            continue
        f, line, col = ctx.project.locate(m.start())
        yield ctx.finding("STY012", f"sentence of {len(words)} words (limit {limit})",
                          file=f, line=line, col=col,
                          context=" ".join(words[:12]) + " …")


@rule("STY013", "Paragraph break inside a sentence", Category.STYLE, Severity.WARN,
      rationale="A blank line ends the paragraph; when it lands mid-sentence the output silently splits in two.",
      fix="Remove the blank line, or finish the sentence.",
      formats=ALL_FORMATS)
def paragraph_break_mid_sentence(ctx):
    lines = ctx.project.lines
    for i, line in enumerate(lines[:-1]):
        code = line.code.rstrip()
        if not code or line.verbatim:
            continue
        # Blank next line = paragraph break.
        nxt = lines[i + 1]
        if nxt.file != line.file or nxt.code.strip():
            continue
        # Markdown and plain text: a heading, a list item or a table row ends
        # without a full stop by design, and so does the line that introduces
        # a code block. Only a paragraph that the next paragraph continues counts.
        if line.kind and not _continued_paragraph(lines, i):
            continue
        stripped = code
        if stripped.endswith((".", "!", "?", ":", ";", "}", "]", "%", "\\", "-", ",")):
            continue
        if len(stripped) < 25 or not _LOWER_END_RE.search(stripped):
            continue
        if _MID_SENTENCE_SKIP_RE.search(stripped):
            continue
        yield ctx.finding("STY013", "paragraph ends mid-sentence (blank line follows)",
                          file=line.file, line=line.lineno,
                          context=stripped[-70:],
                          fix="Delete the blank line, or complete the sentence.")


def _continued_paragraph(lines, i: int) -> bool:
    """Is line ``i`` the end of a paragraph, with a paragraph next after the blank lines?"""
    if lines[i].kind != "paragraph":
        return False
    for nxt in lines[i + 1:]:
        if nxt.kind or nxt.code.strip():
            return nxt.kind == "paragraph"
    return False


@rule("STY014", "Unescaped percent sign risk", Category.STYLE, Severity.INFO,
      rationale="A literal % comments out the rest of the line; the loss is silent and often only noticed in print.",
      fix="Write \\% for a percentage.")
def unescaped_percent(ctx):
    for line in ctx.project.lines:
        if line.verbatim or "%" not in line.raw:
            continue
        m = _UNESCAPED_PCT_RE.search(line.raw)
        if not m:
            continue
        # If the % survived comment-stripping it was escaped; only flag the raw case.
        if len(line.code.rstrip()) > m.start():
            continue
        yield ctx.finding("STY014", "a number followed by an unescaped % -- the rest of the line is a comment",
                          file=line.file, line=line.lineno, col=m.start() + 1,
                          context=line.raw.strip()[:90], fix="Write \\%.")


#: A LaTeX control sequence starts with this. Named, so replacement strings
#: that must contain a backslash are built from something no escaping can eat.
BS = chr(92)

_ELLIPSIS = re.compile(r"(?<![.\\])\.\.\.(?!\.)")


@rule("STY015", "Three periods instead of an ellipsis", Category.STYLE, Severity.INFO,
      rationale="Typed periods are set too tightly and can break across a line; \\dots is the ellipsis LaTeX knows how to space.",
      fix="Write \\dots{} -- the empty braces keep the space that follows.")
def typed_ellipsis(ctx):
    for m in _ELLIPSIS.finditer(ctx.project.prose):
        f, line, col = ctx.project.locate(m.start())
        yield ctx.finding("STY015", "'...' typed as three periods",
                          file=f, line=line, col=col, context=ctx.project.excerpt(m.start()),
                          edit=ctx.edit_span(m.start(), m.end(), BS + "dots{}",
                                             "... -> " + BS + "dots{}"))


_BARE_URL = re.compile(r"(?<![\w/@])(?:https?://|www\.)[^\s{}<>\"']+", re.IGNORECASE)

#: Commands whose arguments legitimately contain a URL as-is.
_URL_WRAPPERS = (("url", 1), ("href", 2), ("path", 1), ("nolinkurl", 1), ("hyperref", 2),
                 ("newcommand", 2), ("renewcommand", 2), ("providecommand", 2),
                 ("hypersetup", 1), ("includegraphics", 1), ("lstinputlisting", 1),
                 ("input", 1), ("include", 1), ("bibliography", 1), ("addbibresource", 1),
                 ("acmDOI", 1), ("doi", 1), ("Description", 1))


@rule("STY016", "Bare URL in running text", Category.STYLE, Severity.WARN,
      rationale="A URL typed as plain text cannot be broken across lines, so it runs into the margin, and its underscores, percent signs and tildes are read as LaTeX syntax rather than as characters.",
      fix="Wrap it: \\url{https://...}, from hyperref or the url package.")
def bare_url(ctx):
    text = ctx.project.text
    docs = ctx.project.environments("document")
    lo, hi = (docs[0].body_start, docs[0].body_end) if docs else (0, len(text))
    protected = []
    for name, nargs in _URL_WRAPPERS:
        for c in ctx.project.commands(name, nargs):
            protected.append((c.start, c.end))
    packages = ctx.project.packages()
    can_wrap = any(p in packages for p in ("hyperref", "url", "xurl"))
    for m in _BARE_URL.finditer(text, lo, hi):
        if any(a <= m.start() < b for a, b in protected):
            continue
        url = m.group(0).rstrip(".,;:)]")
        end = m.start() + len(url)
        shown = url if len(url) <= 48 else url[:47] + "\u2026"
        f, line, col = ctx.project.locate(m.start())
        yield ctx.finding("STY016", f"bare URL: {shown}",
                          file=f, line=line, col=col, context=ctx.project.excerpt(m.start()),
                          fix=("Write " + BS + "url{" + shown + "}"
                               + ("" if can_wrap else ", and load hyperref (or url) in the preamble") + "."),
                          edit=(ctx.edit_span(m.start(), end, BS + "url{" + url + "}",
                                              "wrap in " + BS + "url{}") if can_wrap else None))


_SPACE_BEFORE_FOOTNOTE = re.compile(r"(?<=[^\s\\])(\s+)\\footnote(?![A-Za-z@])")


@rule("STY017", "Space before \\footnote", Category.STYLE, Severity.INFO,
      rationale="The footnote mark is set exactly where the command is, so a space before \\footnote prints a gap between the word and its superscript.",
      fix="Attach it directly to the word: word\\footnote{...}.")
def space_before_footnote(ctx):
    text = ctx.project.text
    for m in _SPACE_BEFORE_FOOTNOTE.finditer(text):
        f, line, col = ctx.project.locate(m.start(1))
        yield ctx.finding("STY017", "space between the word and its \\footnote",
                          file=f, line=line, col=col, context=ctx.project.excerpt(m.start()),
                          edit=ctx.edit_span(m.start(1), m.end(1), "",
                                             "delete the space before " + BS + "footnote"))


_NUMERAL_SENTENCE = re.compile(r"(?<![\w.,:;/\-])(\d[\d,.]*)\s+([a-z]{2,})")


@rule("STY018", "Sentence begins with a numeral", Category.STYLE, Severity.INFO,
      rationale="Style guides from APA to the ACM ask that a sentence not open with digits: '12 participants ...' reads as a fragment and is easily taken for a list item.",
      fix="Spell the number out ('Twelve participants ...') or rephrase ('A total of 12 participants ...').",
      formats=ALL_FORMATS)
def numeral_starts_sentence(ctx):
    from mechcheck.texsource import sentence_starts_at

    prose = ctx.project.prose
    for m in _NUMERAL_SENTENCE.finditer(prose):
        if not sentence_starts_at(prose, m.start()):
            continue
        f, line, col = ctx.project.locate(m.start())
        yield ctx.finding("STY018", f"sentence begins with '{m.group(1)}'",
                          file=f, line=line, col=col, context=ctx.project.excerpt(m.start()))


_LEGACY_FONT = re.compile(r"\\(bf|it|rm|sc|sf|tt|sl)(?![A-Za-z@])")
_DISPLAY_DOLLARS = re.compile(r"(?<!\\)\$\$")
_FONT_REPLACEMENT = {
    "bf": "\\textbf{...} or \\bfseries", "it": "\\textit{...}, \\emph{...} or \\itshape",
    "rm": "\\textrm{...} or \\rmfamily", "sc": "\\textsc{...} or \\scshape",
    "sf": "\\textsf{...} or \\sffamily", "tt": "\\texttt{...} or \\ttfamily",
    "sl": "\\textsl{...} or \\slshape",
}


@rule("STY019", "LaTeX 2.09 syntax", Category.STYLE, Severity.INFO,
      rationale="\\bf, \\it and $$ ... $$ predate LaTeX2e. The font commands do not nest and skip the italic correction, KOMA-Script and beamer refuse them, and $$ sets display maths with the wrong vertical space.",
      fix="Use \\textbf{...} and \\emph{...}, and \\[ ... \\] or an equation environment.")
def legacy_syntax(ctx):
    from mechcheck.texsource import _is_escaped

    text = ctx.project.text
    for m in _LEGACY_FONT.finditer(text):
        if _is_escaped(text, m.start()):
            continue
        name = m.group(1)
        f, line, col = ctx.project.locate(m.start())
        yield ctx.finding("STY019", f"\\{name} is a LaTeX 2.09 font command",
                          file=f, line=line, col=col, context=ctx.project.excerpt(m.start()),
                          fix=f"Use {_FONT_REPLACEMENT[name]}.")
    opens = [m.start() for m in _DISPLAY_DOLLARS.finditer(text)]
    for start in opens[::2]:
        f, line, col = ctx.project.locate(start)
        yield ctx.finding("STY019", "$$ ... $$ display maths",
                          file=f, line=line, col=col, context=ctx.project.excerpt(start),
                          fix="Write \\[ ... \\] or an equation environment.")


_ET_AL = re.compile(r"(?<![\w])(?:et\.\s*al\.?|et\s+al(?![.\w])|etal\.?)(?![\w])")


_FILLER = re.compile(
    r"\blorem\s+ipsum\b|\bdolor\s+sit\s+amet\b|\btext\s+goes\s+here\b"
    r"|\b(?:figure|table|citation|reference)\s+(?:goes\s+)?here\b|\bplaceholder\s+text\b",
    re.IGNORECASE)

#: LaTeX prints an unresolved reference as "??" and an unresolved citation as
#: "[?]". Typed into the source they are a note to self that reads, in the
#: PDF, exactly like a broken build.
_UNRESOLVED_MARKER = re.compile(r"(?<![\w?])\?\?(?!\?)|(?<![\w])\[\s*\?\s*\]")


@rule("STY021", "Filler text or an unresolved-reference marker", Category.STYLE, Severity.WARN,
      rationale="'lorem ipsum' and a bare '??' reach a reviewer as an unfinished manuscript. The compile log reports '??' only once the document has been built twice, and nobody reads that log; typed into the source it is never reported at all.",
      fix="Write the sentence, or resolve the cross-reference.",
      formats=ALL_FORMATS)
def filler_text(ctx):
    prose = ctx.project.prose
    for m in _FILLER.finditer(prose):
        f, line, col = ctx.project.locate(m.start())
        yield ctx.finding("STY021", f"filler text: '{m.group(0)}'",
                          file=f, line=line, col=col, context=ctx.project.excerpt(m.start()))
    for m in _UNRESOLVED_MARKER.finditer(prose):
        f, line, col = ctx.project.locate(m.start())
        yield ctx.finding("STY021",
                          f"'{m.group(0)}' reads as an unresolved "
                          + ("reference" if "?" == m.group(0)[0] else "citation"),
                          file=f, line=line, col=col, context=ctx.project.excerpt(m.start()),
                          fix="Point it at a real label or citation key.")


@rule("STY020", "'et al.' mistyped", Category.STYLE, Severity.WARN,
      rationale="'et al.' abbreviates 'et alii': no period after 'et', one after 'al'. The variants are the kind of slip a reviewer notices in the first paragraph and holds against the rest.",
      fix="Write 'et al.' -- or let \\citet{...} produce it.",
      formats=ALL_FORMATS)
def malformed_et_al(ctx):
    for m in _ET_AL.finditer(ctx.project.prose):
        f, line, col = ctx.project.locate(m.start())
        yield ctx.finding("STY020", f"'{m.group(0)}' should be 'et al.'",
                          file=f, line=line, col=col, context=ctx.project.excerpt(m.start()),
                          edit=ctx.edit_span(m.start(), m.end(), "et al.", f"{m.group(0)} -> et al."))


#: An em dash; three hyphens (LaTeX's em dash); an en dash; two hyphens
#: (LaTeX's en dash); a hyphen. Longer runs are rules and table syntax.
_DASH = re.compile("—|–|(?<!-)(?:---|--|-)(?!-)")
#: Characters that make a token a formula rather than a word.
_MATHY = re.compile(r"[_^*/=+<>$²³]")
_CALL = re.compile(r"[A-Za-z_]\w*\(")
_NUMBER = re.compile(r"[(\[]?\.?\d")
_LINK_TARGET = re.compile(r"\]\([^)]*\)$")
_SPACE = " \t~"


def _token_before(raw: str, i: int):
    """The whitespace-free token that ends before ``raw[i]``, and where it starts."""
    j = i
    while j > 0 and raw[j - 1] in _SPACE:
        j -= 1
    k = j
    while k > 0 and not raw[k - 1].isspace():
        k -= 1
    return raw[k:j], k, j


def _token_after(raw: str, i: int):
    """The whitespace-free token that starts after ``raw[i - 1]``, and where."""
    j = i
    while j < len(raw) and raw[j] in _SPACE:
        j += 1
    k = j
    while k < len(raw) and not raw[k].isspace():
        k += 1
    return raw[j:k], j, k


def _core(token: str) -> str:
    """A token without emphasis markers, a link target or the punctuation around it."""
    token = _LINK_TARGET.sub("]", token)
    return token.strip("*_~`[](){}.,;:!?\"'")


def _in_formula_group(raw: str, a: int, b: int) -> bool:
    """Is ``raw[a:b]`` inside brackets that belong to a formula?

    'mean((predicted - observed)^2)': the brackets follow a function name or
    another bracket, or a power follows them. A parenthetical remark in a
    sentence has neither.
    """
    depth, p = 0, a - 1
    while p >= 0 and raw[p] != "\n":
        if raw[p] == ")":
            depth += 1
        elif raw[p] == "(":
            if depth == 0:
                break
            depth -= 1
        p -= 1
    if p < 0 or raw[p] != "(":
        return False
    if p > 0 and (raw[p - 1].isalnum() or raw[p - 1] in "_("):
        return True
    depth, q = 0, b
    while q < len(raw) and raw[q] != "\n":
        if raw[q] == "(":
            depth += 1
        elif raw[q] == ")":
            if depth == 0:
                return raw[q + 1:q + 2] in ("^", "²", "³")
            depth -= 1
        q += 1
    return False


def _closes_call(raw: str, end: int) -> bool:
    """Does the ')' just before ``end`` close a function call such as 'log(x)'?"""
    depth, p = 0, end - 1
    while p >= 0 and raw[p] != "\n":
        if raw[p] == ")":
            depth += 1
        elif raw[p] == "(":
            depth -= 1
            if depth == 0:
                return p > 0 and (raw[p - 1].isalnum() or raw[p - 1] in "_(")
        p -= 1
    return False


def _between_operands(raw: str, code: str, a: int, b: int) -> bool:
    """Is the spaced dash at ``raw[a:b]`` a minus sign or a range, not punctuation?"""
    left, la, lb = _token_before(raw, a)
    right, ra, rb = _token_after(raw, b)
    if not left or not right:
        return True     # a list marker, or a line that breaks at the dash
    # Inline code reads as a word beside a word: '`--offline` - skip the
    # network'. Code on both sides is an operator between two expressions.
    left_code, right_code = code[la:lb] != raw[la:lb], code[ra:rb] != raw[ra:rb]
    if left_code and right_code:
        return True
    lcore = "code" if left_code else _core(left)
    rcore = "code" if right_code else _core(right)
    if (not left_code and left[-1].isdigit()) or (not right_code and _NUMBER.match(right)):
        return True     # '10 - 20', 'n - 1'
    if not left_code and left.endswith(")") and _closes_call(raw, lb):
        return True     # 'log(time_s) - log(predicted)'
    if not right_code and _CALL.match(right):
        return True
    if _MATHY.search(lcore) or _MATHY.search(rcore):
        return True     # 'time_s - 1', 'x^2 - y'
    if len(lcore) == 1 and len(rcore) == 1 and lcore.isalpha() and rcore.isalpha():
        return True     # 'a - b'
    return _in_formula_group(raw, a, b)


@rule("STY022", "Dash used as clause punctuation", Category.STYLE, Severity.WARN,
      rationale="Some house styles allow no dash between clauses: a comma, a colon, parentheses or a full stop say how the clauses relate. A spaced hyphen typed as a dash prints as a hyphen in every style. Hyphens inside words, ranges such as 1--13 and minus signs are not reported.",
      fix="Rewrite with a comma, a colon, parentheses or two sentences.",
      formats=ALL_FORMATS, opt_in=True)
def clause_dash(ctx):
    project = ctx.project
    prose, raw, code = project.prose, project.source, project.text
    for m in _DASH.finditer(prose):
        dash = m.group(0)
        a, b = m.start(), m.end()
        if dash in ("—", "---"):
            what = "em dash" if dash == "—" else "'---' (an em dash)"
        else:
            # Only a dash with space on both sides separates clauses;
            # 'within-subjects', 'Mann--Whitney' and '1--13' are words and ranges.
            if not (a > 0 and raw[a - 1] in _SPACE and b < len(raw) and raw[b] in _SPACE):
                continue
            if _between_operands(raw, code, a, b):
                continue
            what = {"-": "spaced hyphen", "--": "spaced '--' (an en dash)"}.get(dash, "spaced en dash")
        f, line, col = project.locate(a)
        yield ctx.finding("STY022", f"{what} used as punctuation",
                          file=f, line=line, col=col, context=project.excerpt(a))
