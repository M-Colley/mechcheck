"""Reading Markdown and plain-text documents the way the rules need them.

A Markdown or plain-text file gets the views a LaTeX project has (see
texsource.py): ``raw``, ``code`` and ``prose`` keep identical lengths and
offsets, so a finding in the prose view maps back to an exact line and column.

markdown-it-py parses the document, with the mdit-py-plugins for front matter,
footnotes and dollar maths. Block tokens carry their source lines. Inline
tokens carry none, so every inline rule is wrapped to record the span of the
inline source it consumed, and each span is mapped back to the file.

code
    What the document shows. Fenced and indented code, inline code, HTML
    comments, front matter and table delimiter rows are masked. Link targets,
    HTML tags and maths stay, as ``\\url`` and maths stay in the LaTeX view.
prose
    The words only. Everything outside the text of paragraphs, headings, list
    items, block quotes and footnotes is masked, and so are inline markup,
    maths, bare URLs and whole tables, as LaTeX masks a tabular.

Plain text has no markup. Its code view is the file; its prose view masks
bare URLs, file paths and ``<!-- mechcheck: ... -->`` directives.
"""

from __future__ import annotations

import bisect
import functools
import os
import re
from typing import NamedTuple

from mechcheck.texsource import SourceLine, TexFile, TexProject

#: File extension -> document format. Every other extension is read as LaTeX.
FORMATS = {".md": "md", ".markdown": "md", ".txt": "txt", ".text": "txt"}

#: How messages name each format.
FORMAT_NAMES = {"tex": "LaTeX", "md": "Markdown", "txt": "plain-text"}

_MASK = " "

#: A URL typed into the text; the prose view masks it.
_BARE_URL = re.compile(r"(?<![\w/@])(?:https?://|www\.)[^\s<>\"'`]+", re.IGNORECASE)

#: A path or a file name typed into the text: 'docs/PLAN.md', 'src/uxci/cli',
#: 'THIRD_PARTY.md'. 'and/or' and 'km/h' are words.
_PATH = re.compile(
    r"(?<![\w/.-])(?:[\w.-]+/)+[\w.-]*\.[A-Za-z]\w{0,5}(?![\w/])"
    r"|(?<![\w/.-])(?:[\w.-]+/){2,}[\w.-]*"
    r"|(?<![\w/.-])[\w-]+\.(?:md|markdown|txt|rst|ya?ml|json|toml|cfg|ini|py|ipynb|js|mjs|ts"
    r"|html|css|csv|tsv|tex|bib|pdf|png|jpe?g|svg|sh|ps1|lock|xml)(?![\w/])"
)

#: GitHub's alert marker opening a block quote: '> [!NOTE]'.
_ALERT = re.compile(r"\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]", re.IGNORECASE)

#: A plain-text line that opens a list item: '- ', '* ', '1. ', '2) '.
_TEXT_ITEM = re.compile(r"[ \t]*(?:[-*+\u2022]|\d{1,3}[.)])[ \t]")

_ATX_OPEN = re.compile(r" {0,3}#{1,6}(?=[ \t]|$)")
_HTML_COMMENT = re.compile(r"<!--.*?-->", re.DOTALL)
#: A suppression comment in a plain-text file; see runner._SUPPRESS_HTML.
_DIRECTIVE = re.compile(r"<!--\s*mechcheck:.*?-->", re.IGNORECASE)

#: Inline rules whose source is text the reader reads as words.
_TEXT_RULES = {"text", "newline"}

#: The key under which the inline rules find the token being parsed.
_CURRENT = "mechcheck.inline"


class Views(NamedTuple):
    """What a reader makes of one document: see the module docstring."""

    code: str
    prose: str
    #: Per line: is it a code listing?
    verbatim: list
    #: Per line: 'paragraph', 'list', 'heading', 'table', 'code', 'html',
    #: 'math', 'hr' or '' (blank, or markup only).
    kinds: list
    #: Offsets of heading text, sorted.
    headings: list
    #: Offsets of HTML comments, sorted.
    comments: list
    #: Offsets where a block starts, sorted.
    block_starts: list


def document_format(path) -> str:
    """'md', 'txt' or 'tex', from the file extension."""
    return FORMATS.get(os.path.splitext(str(path or ""))[1].lower(), "tex")


def load_project(
    root: str, main: str | None = None, encoding: str = "utf-8", ignore=None
):
    """A LaTeX project, or one Markdown or plain-text document."""
    fmt = document_format(main)
    if fmt == "tex":
        return TexProject.load(root, main, encoding=encoding, ignore=ignore)
    return TextProject.load(root, main, fmt, encoding=encoding, ignore=ignore)


class TextProject(TexProject):
    """One Markdown or plain-text document, in the views the rules read.

    It has no ``\\input`` tree, so the LaTeX queries (commands, environments,
    packages) find nothing, and the rules that need them do not run on it.
    """

    def __init__(self, root: str, main: str, fmt: str = "md") -> None:
        super().__init__(root, main)
        self.format = fmt
        self.heading_spans: list = []
        #: Offsets in ``text`` of HTML comments, sorted.
        self.comment_spans: list = []
        self._prose_view = ""

    @classmethod
    def load(
        cls,
        root: str,
        main: str | None = None,
        fmt: str | None = None,
        encoding: str = "utf-8",
        ignore=None,
    ) -> TextProject:
        root = os.path.abspath(root)
        main = str(main or "").replace("\\", "/")
        proj = cls(root, main, fmt or document_format(main))
        proj.ignore = ignore
        tf = TexFile(path=main, abspath=os.path.normpath(os.path.join(root, main)))
        proj.files.append(tf)
        proj._by_path[main] = tf
        try:
            with open(tf.abspath, "r", encoding=encoding, errors="replace") as fh:
                raw_lines = [ln.rstrip("\r") for ln in fh.read().split("\n")]
        except OSError:
            tf.missing = True
            proj._finalise()
            return proj
        views = (
            markdown_views(raw_lines) if proj.format == "md" else text_views(raw_lines)
        )
        proj._prose_view = views.prose
        proj.heading_spans, proj.comment_spans = views.headings, views.comments
        proj.block_starts = views.block_starts
        offset = 0
        for i, raw in enumerate(raw_lines):
            tf.lines.append(
                SourceLine(
                    main,
                    i + 1,
                    raw,
                    views.code[offset : offset + len(raw)],
                    verbatim=views.verbatim[i],
                    kind=views.kinds[i],
                )
            )
            offset += len(raw) + 1
        proj._finalise()
        return proj

    def _finalise(self) -> None:
        offset = 0
        for tf in self.files:
            for ln in tf.lines:
                ln.offset = ln.file_offset = offset
                self.lines.append(ln)
                self._line_offsets.append(offset)
                offset += len(ln.code) + 1
        self.text = "\n".join(ln.code for ln in self.lines)
        self.prose = self._prose_view

    def in_comment(self, offset: int) -> bool:
        """Is this offset inside an HTML comment?"""
        i = bisect.bisect_right(self.comment_spans, (offset, float("inf"))) - 1
        return i >= 0 and self.comment_spans[i][0] <= offset < self.comment_spans[i][1]


# --------------------------------------------------------------------------- #
# plain text
# --------------------------------------------------------------------------- #


def text_views(lines: list) -> Views:
    """Views of a plain-text file: the file itself, and its words without addresses.

    A block starts after a blank line and at each list item. A
    ``<!-- mechcheck: ... -->`` directive is a comment, as in Markdown.
    """
    src = "\n".join(lines)
    kinds = ["paragraph" if line.strip() else "" for line in lines]
    blocks, offset, blank = [], 0, True
    for line in lines:
        if line.strip() and (blank or _TEXT_ITEM.match(line)):
            blocks.append(offset)
        blank = not line.strip()
        offset += len(line) + 1
    prose = list(mask_addresses(src))
    comments = [(m.start(), m.end()) for m in _DIRECTIVE.finditer(src)]
    for a, b in comments:
        prose[a:b] = [c if c == "\n" else _MASK for c in src[a:b]]
    return Views(src, "".join(prose), [False] * len(lines), kinds, [], comments, blocks)


def mask_addresses(text: str) -> str:
    """Blank bare URLs and file paths; the punctuation after one belongs to the sentence."""
    out = list(text)
    for pattern in (_BARE_URL, _PATH):
        for m in pattern.finditer(text):
            found = m.group(0).rstrip(".,;:!?)]")
            out[m.start() : m.start() + len(found)] = _MASK * len(found)
    return "".join(out)


# --------------------------------------------------------------------------- #
# Markdown
# --------------------------------------------------------------------------- #


def _recording(name: str, fn):
    """Wrap one inline rule so that it records the source span it consumed."""

    def rule(state, silent):
        if silent:
            return fn(state, silent)
        start, count = state.pos, len(state.tokens)
        ok = fn(state, silent)
        current = state.env.get(_CURRENT)
        # Image alt text is parsed into tokens of its own: only spans of the
        # source being read count, and only once the rule has accepted it.
        if not ok or current is None or current[0] is not state.tokens:
            return ok
        extra = None
        if name == "link":
            label_end = state.md.helpers.parseLinkLabel(state, start, True)
            label = (
                state.src[start + 1 : label_end].strip() if label_end > start else ""
            )
            href = next(
                (
                    t.attrs.get("href", "")
                    for t in state.tokens[count:]
                    if t.type == "link_open"
                ),
                "",
            )
            # '[docs/PLAN.md](docs/PLAN.md)' shows a path, not words.
            extra = (label_end, bool(label) and state.md.normalizeLink(label) == href)
        elif name in ("emphasis", "strikethrough"):
            # A run that can neither open nor close emphasis is a character
            # of the word: the underscore in 'time_s' or 'THIRD_PARTY'.
            marker = state.src[start]
            scanned = state.scanDelims(start, marker != "_")
            extra = not scanned.can_open and not scanned.can_close
        current[1].append((name, start, state.pos, len(state.tokens) > count, extra))
        return ok

    return rule


def _inline_core(state) -> None:
    """markdown-it's core 'inline' rule, with each token's spans kept in its meta."""
    for token in state.tokens:
        if token.type != "inline":
            continue
        if token.children is None:
            token.children = []
        spans = token.meta.setdefault("mechcheck", [])
        state.env[_CURRENT] = (token.children, spans)
        state.md.inline.parse(token.content, state.md, state.env, token.children)
    state.env.pop(_CURRENT, None)


class MissingParser(RuntimeError):
    """The Markdown parser is an optional dependency, and it is not installed."""


@functools.lru_cache(maxsize=1)
def markdown_parser():
    """CommonMark with GitHub tables, strikethrough, front matter, footnotes and maths.

    LaTeX and plain text need the standard library only, so the parser is
    the optional extra ``mechcheck[markdown]``.
    """
    try:
        from markdown_it import MarkdownIt
        from mdit_py_plugins.dollarmath import dollarmath_plugin
        from mdit_py_plugins.footnote import footnote_plugin
        from mdit_py_plugins.front_matter import front_matter_plugin
    except ImportError as exc:
        raise MissingParser(
            "reading Markdown needs markdown-it-py and mdit-py-plugins: "
            'pip install "mechcheck[markdown]"'
        ) from exc

    md = (
        MarkdownIt("commonmark", {"html": True})
        .enable(["table", "strikethrough"])
        .use(front_matter_plugin)
        .use(footnote_plugin, inline=False, move_to_end=False)
        # '$5 to $10' is money, not maths.
        .use(
            dollarmath_plugin, allow_space=False, allow_digits=False, double_inline=True
        )
    )
    ruler = md.inline.ruler
    for name, fn in zip(ruler.get_active_rules(), ruler.getRules("")):
        ruler.at(name, _recording(name, fn))
    md.core.ruler.at("inline", _inline_core)
    return md


def _cell_pattern(part: str):
    r"""A table cell's text as it is in the file, where '|' may be written '\|'."""
    return re.compile(re.escape(part).replace(r"\|", r"\\?\|"))


def _inline_offsets(token, mode: str, lines: list, starts: list, cursors: dict):
    """The file offset of each character of an inline token's source, or None.

    markdown-it gives the inline source of a paragraph as its lines without
    the block's indentation and markers, so each line of it is a suffix of
    the line in the file. A heading's text sits between its markers, and a
    table's cells sit in their row from left to right.
    """
    parts = token.content.split("\n")
    first = token.map[0]
    out: list = []
    for k, part in enumerate(parts):
        n = first + k
        if n >= len(lines):
            return None
        line = lines[n]
        if mode == "cell":
            m = _cell_pattern(part).search(line, cursors.get(n, 0))
            if m is None:
                return None
            cursors[n] = m.end()
            col = m.start()
            cols = []
            for ch in part:
                if ch == "|" and line[col] == "\\":
                    col += 1
                cols.append(col)
                col += 1
        else:
            if mode == "atx":
                marker = _ATX_OPEN.match(line)
                col = line.find(part, marker.end() if marker else 0)
            else:
                end = len(line) if line.endswith(part) else len(line.rstrip())
                col = end - len(part) if line[:end].endswith(part) else -1
            if col < 0:
                return None
            cols = range(col, col + len(part))
        out.extend(starts[n] + c for c in cols)
        if k < len(parts) - 1:
            out.append(starts[n] + len(line))  # the newline ending this line
    return out


#: Flags for one character of inline source.
_HIDE_PROSE, _HIDE_CODE = 1, 2


def _inline_flags(token, src_len: int) -> bytearray:
    """Which characters of an inline token's source are not words, and which not shown."""
    flags = bytearray(src_len)
    content = token.content

    def hide(a: int, b: int, flag: int) -> None:
        for k in range(max(0, a), min(b, src_len)):
            flags[k] |= flag

    for name, a, b, pushed, extra in token.meta.get("mechcheck", ()):
        if name in _TEXT_RULES:
            continue
        if name == "escape":
            hide(a, a + 1, _HIDE_PROSE)  # the backslash, not the character
        elif name == "backticks":
            if pushed:  # an unmatched backtick is text
                hide(a, b, _HIDE_PROSE | _HIDE_CODE)
        elif name in ("emphasis", "strikethrough") and extra:
            continue
        elif name == "link" and extra and 0 <= extra[0] < b and not extra[1]:
            hide(a, a + 1, _HIDE_PROSE)  # [
            hide(extra[0], b, _HIDE_PROSE)  # ](target "title")
        elif name == "html_inline" and content.startswith("<!--", a):
            hide(a, b, _HIDE_PROSE | _HIDE_CODE)
        else:
            # emphasis, strikethrough, images, autolinks, HTML, entities,
            # maths and footnote references: none of them is a word.
            hide(a, b, _HIDE_PROSE)
    return flags


def markdown_views(lines: list) -> Views:
    """The views of a Markdown document, from its lines."""
    # A lone carriage return would end a line for the parser and not for us.
    lines = [line.replace("\r", " ") for line in lines]
    src = "\n".join(lines)
    starts, offset = [], 0
    for line in lines:
        starts.append(offset)
        offset += len(line) + 1
    code = list(src)
    prose = [c if c == "\n" else _MASK for c in src]
    verbatim = [False] * len(lines)
    kinds = [""] * len(lines)
    headings: list = []
    comments: list = []
    blocks: set = set()

    def mask_code(a: int, b: int) -> None:
        for i in range(a, b):
            if code[i] != "\n":
                code[i] = _MASK

    tokens = markdown_parser().parse(src)
    in_table = in_list = 0
    cursors: dict = {}
    for i, tok in enumerate(tokens):
        kind = tok.type
        if kind in ("bullet_list_open", "ordered_list_open"):
            in_list += 1
        elif kind in ("bullet_list_close", "ordered_list_close"):
            in_list -= 1
        elif kind == "table_close":
            in_table -= 1
        if tok.map is None:
            continue
        rows = range(tok.map[0], min(tok.map[1], len(lines)))
        if not rows:
            continue
        a, b = starts[rows[0]], starts[rows[-1]] + len(lines[rows[-1]])
        if kind != "inline":
            blocks.add(a)
        if kind in ("fence", "code_block", "front_matter"):
            mask_code(a, b)
            for n in rows:
                verbatim[n], kinds[n] = True, "code"
        elif kind == "html_block":
            for n in rows:
                kinds[n] = "html"
            for m in _HTML_COMMENT.finditer(src, a, b):
                mask_code(m.start(), m.end())
                comments.append((m.start(), m.end()))
        elif kind.startswith("math_block"):
            for n in rows:
                kinds[n] = "math"
        elif kind == "hr":
            for n in rows:
                kinds[n] = "hr"
        elif kind == "table_open":
            in_table += 1
            for n in rows:
                kinds[n] = "table"
            delimiter = tok.map[0] + 1
            if delimiter < len(lines):
                mask_code(starts[delimiter], starts[delimiter] + len(lines[delimiter]))
        elif kind == "heading_open":
            for n in rows:
                kinds[n] = "heading"
        elif kind == "paragraph_open" and not in_table:
            for n in rows:
                kinds[n] = "list" if in_list else "paragraph"
        elif kind == "inline":
            parent = tokens[i - 1] if i else None
            if parent is not None and parent.type in ("th_open", "td_open"):
                mode = "cell"
            elif (
                parent is not None
                and parent.type == "heading_open"
                and parent.markup.startswith("#")
            ):
                mode = "atx"
            else:
                mode = "block"
            where = _inline_offsets(tok, mode, lines, starts, cursors)
            if where is None:
                continue
            flags = _inline_flags(tok, len(where))
            for k, off in enumerate(where):
                if flags[k] & _HIDE_CODE and code[off] != "\n":
                    code[off] = _MASK
                if not flags[k] and not in_table:
                    prose[off] = src[off]
            for name, s, e, _pushed, _label in tok.meta.get("mechcheck", ()):
                if (
                    name == "html_inline"
                    and tok.content.startswith("<!--", s)
                    and e - 1 < len(where)
                ):
                    comments.append((where[s], where[e - 1] + 1))
            heading = mode == "atx" or (
                parent is not None and parent.type == "heading_open"
            )
            if heading and where:
                headings.append((where[0], where[-1] + 1))

    prose_text = _ALERT.sub(
        lambda m: _MASK * len(m.group(0)), mask_addresses("".join(prose))
    )
    comments.sort()
    return Views(
        "".join(code), prose_text, verbatim, kinds, headings, comments, sorted(blocks)
    )
