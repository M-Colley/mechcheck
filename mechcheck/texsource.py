"""Reading a LaTeX project the way a checker needs to see it.

Design note: every transformation *masks* characters with spaces instead of
deleting them.  ``raw``, ``code`` and ``prose`` therefore all have identical
lengths and identical offsets, so a regex match found in the prose view maps
back to an exact file/line/column in the original source with no bookkeeping.
"""

from __future__ import annotations

import os
import re
from bisect import bisect_right
from collections.abc import Iterable
from dataclasses import dataclass, field
from itertools import pairwise

# Environments whose body must not be parsed as LaTeX at all.
VERBATIM_ENVS = {
    "verbatim", "verbatim*", "Verbatim", "Verbatim*", "lstlisting", "minted",
    "alltt", "semiverbatim", "comment", "filecontents", "filecontents*",
    "sagesilent", "asy", "pycode", "codeblock",
    # acmart excludes it like a comment: the CCS XML is never typeset, and
    # read as prose it defined 'HCI' before the paper did.
    "CCSXML",
}

# Environments that are mathematics: masked out of the prose view.
MATH_ENVS = {
    "equation", "equation*", "align", "align*", "alignat", "alignat*", "gather",
    "gather*", "multline", "multline*", "flalign", "flalign*", "eqnarray",
    "eqnarray*", "displaymath", "math", "split", "IEEEeqnarray", "IEEEeqnarray*",
    "dmath",
}

FLOAT_ENVS = {"figure", "figure*", "table", "table*", "wrapfigure",
              "sidewaysfigure", "sidewaystable", "listing", "algorithm", "algorithm*"}

# Commands whose *entire* invocation carries no prose (masked away completely).
NON_PROSE_COMMANDS = {
    "label", "ref", "cref", "Cref", "autoref", "eqref", "pageref", "vref",
    "cite", "citep", "citet", "citeauthor", "citeyear", "citealp", "nocite",
    "includegraphics", "input", "include", "usepackage", "documentclass",
    "bibliography", "bibliographystyle", "addbibresource", "url", "href",
    "def", "newcommand", "renewcommand", "providecommand", "DeclareMathOperator",
    "setlength", "addtolength", "vspace", "hspace", "graphicspath", "geometry",
    "lstinputlisting", "toprule", "midrule", "bottomrule", "cmidrule", "hline",
    "centering", "raggedright", "noindent", "clearpage", "newpage", "pagebreak",
    "linebreak", "ccsdesc", "acmDOI", "acmISBN", "orcid", "affiliation",
    "email", "institution", "streetaddress", "postcode", "country", "city",
}

_CONTROL_WORD = re.compile(r"\\([A-Za-z@]+\*?|.)", re.DOTALL)


# --------------------------------------------------------------------------- #
# low-level scanning helpers
# --------------------------------------------------------------------------- #

def read_group(text: str, pos: int, open_ch: str = "{", close_ch: str = "}"):
    """Read a balanced group starting at ``pos``.

    Returns ``(inner_text, index_after_group)`` or ``None`` if ``text[pos]`` is
    not ``open_ch`` or the group never closes.
    """
    if pos >= len(text) or text[pos] != open_ch:
        return None
    depth = 0
    i = pos
    n = len(text)
    while i < n:
        c = text[i]
        if c == "\\" and i + 1 < n:
            i += 2
            continue
        if c == open_ch:
            depth += 1
        elif c == close_ch:
            depth -= 1
            if depth == 0:
                return text[pos + 1:i], i + 1
        i += 1
    return None


def skip_space(text: str, pos: int) -> int:
    n = len(text)
    while pos < n and text[pos] in " \t\r\n":
        pos += 1
    return pos


@dataclass(frozen=True)
class Command:
    """One command invocation found in the flattened project text."""

    name: str
    start: int              # offset of the backslash
    end: int                # offset just past the last consumed argument
    args: tuple = ()
    opts: tuple = ()
    #: offsets of each mandatory argument's *content*
    arg_spans: tuple = ()

    def arg(self, i: int = 0, default: str = "") -> str:
        return self.args[i] if i < len(self.args) else default

    def opt(self, i: int = 0, default: str = "") -> str:
        return self.opts[i] if i < len(self.opts) else default


@dataclass(frozen=True)
class Environment:
    name: str
    start: int              # offset of \begin
    body_start: int
    body_end: int           # offset of \end
    end: int
    opts: tuple = ()

    def body(self, text: str) -> str:
        return text[self.body_start:self.body_end]


@dataclass
class SourceLine:
    file: str
    lineno: int
    raw: str
    code: str
    verbatim: bool = False
    #: offset of this line's first character inside ``TexProject.text``
    offset: int = 0
    #: offset of the same character inside its own file's raw text
    file_offset: int = 0
    #: Markdown and plain text only: the block the line belongs to
    #: ("paragraph", "list", "heading", "table", "code", ...). Empty for LaTeX.
    kind: str = ""


@dataclass
class TexFile:
    path: str               # project-relative, forward slashes
    abspath: str
    lines: list = field(default_factory=list)
    missing: bool = False
    #: (index into ``lines``, TexFile) for every file \input on that line
    children: list = field(default_factory=list)


# --------------------------------------------------------------------------- #
# masking
# --------------------------------------------------------------------------- #

_MASK = " "
_NON_NL = re.compile(r"[^\n]+")


def _mask(s: str) -> str:
    """Replace every character with a space, preserving newlines and length."""
    if "\n" not in s:
        return _MASK * len(s)
    return _NON_NL.sub(lambda m: _MASK * len(m.group(0)), s)


def strip_comments_line(line: str) -> str:
    """Mask the comment part of a single line, keeping length identical."""
    if "%" not in line:
        return line
    out = []
    i = 0
    n = len(line)
    while i < n:
        c = line[i]
        if c == "\\" and i + 1 < n:
            out.append(line[i:i + 2])
            i += 2
            continue
        if c == "%":
            out.append(_MASK * (n - i))
            break
        out.append(c)
        i += 1
    return "".join(out)


_INLINE_VERB_HEAD = re.compile(r"\\(verb\*?|lstinline|mintinline)(?![A-Za-z@])")


def _mask_inline_verb(line: str) -> str:
    r"""Mask ``\verb|...|``, ``\lstinline`` and ``\mintinline`` spans on ``line``."""
    if "\\verb" not in line and "\\lstinline" not in line and "\\mintinline" not in line:
        return line
    out = list(line)
    i = 0
    n = len(line)
    while i < n:
        c = line[i]
        if c == "%":
            break
        if c != "\\":
            i += 1
            continue
        m = _INLINE_VERB_HEAD.match(line, i)
        if not m:
            i += 2
            continue
        cmd = m.group(1)
        pos = m.end()
        while pos < n and line[pos] in " \t":
            pos += 1
        if cmd in ("lstinline", "mintinline") and pos < n and line[pos] == "[":
            opt = read_group(line, pos, "[", "]")
            if not opt:
                i = m.end()
                continue
            pos = opt[1]
            while pos < n and line[pos] in " \t":
                pos += 1
        if cmd == "mintinline":
            if pos >= n or line[pos] != "{":
                i = m.end()
                continue
            lang = read_group(line, pos, "{", "}")
            if not lang:
                i = m.end()
                continue
            pos = lang[1]
            while pos < n and line[pos] in " \t":
                pos += 1
        if pos >= n:
            break
        delim = line[pos]
        if delim == "{" and cmd in ("lstinline", "mintinline"):
            grp = read_group(line, pos, "{", "}")
            if not grp:
                i = m.end()
                continue
            end = grp[1]
        elif not delim.isalnum() and not delim.isspace() and delim not in "{}%":
            close = line.find(delim, pos + 1)
            if close == -1:
                i = m.end()
                continue
            end = close + 1
        else:
            i = m.end()
            continue
        for k in range(i, end):
            out[k] = _MASK
        i = end
    return "".join(out)


_BEGIN_ENV = re.compile(r"\\begin\s*\{([^}]*)\}")
_END_ENV = re.compile(r"\\end\s*\{([^}]*)\}")
_END_OF: dict = {}


def _verbatim_head_end(code: str, pos: int, env: str) -> int:
    r"""End of ``[options]`` (and minted's ``{language}``) after ``\begin{lstlisting}``.

    They are LaTeX, not verbatim text: ``label=lst:x`` in them defines a label.
    """
    groups = (("[", "]"), ("{", "}")) if env == "minted" else (("[", "]"),)
    for open_ch, close_ch in groups:
        nxt = skip_space(code, pos)
        if nxt < len(code) and code[nxt] == open_ch:
            grp = read_group(code, nxt, open_ch, close_ch)
            if grp:
                pos = grp[1]
    return pos


def _end_of(env: str):
    r"""The ``\end{env}`` that closes one particular environment."""
    if env not in _END_OF:
        _END_OF[env] = re.compile(r"\\end\s*\{\s*" + re.escape(env) + r"\s*\}")
    return _END_OF[env]


# --------------------------------------------------------------------------- #
# the project
# --------------------------------------------------------------------------- #

class TexProject:
    """A flattened, comment-stripped view of a multi-file LaTeX project."""

    #: Which rules apply; see ``RuleMeta.formats``. mdsource.TextProject
    #: reads Markdown and plain text into the same views.
    format = "tex"
    #: Offsets of headings in ``text``. LaTeX headings are commands, which
    #: the rules find themselves.
    heading_spans: tuple = ()
    #: Offsets in ``text`` where a Markdown or plain-text block starts,
    #: sorted. No sentence runs across one. LaTeX has none.
    block_starts: tuple = ()

    def __init__(self, root: str, main: str) -> None:
        self.root = os.path.abspath(root)
        self.main = main
        self.files: list = []
        self.lines: list = []
        self.text: str = ""
        self.prose: str = ""
        self.missing_inputs: list = []
        #: project-relative path -> bool: the configuration's ignore_paths
        self.ignore = None
        self._line_offsets: list = []
        self._by_path: dict = {}
        self._cmd_cache: dict = {}
        self._env_cache: dict = {}
        self._raw_cache: dict = {}
        self._source: str | None = None

    # -- construction ------------------------------------------------------ #

    @classmethod
    def load(cls, root: str, main: str | None = None, encoding: str = "utf-8",
             ignore=None) -> TexProject:
        root = os.path.abspath(root)
        main = main or find_main_document(root, ignore) or "main.tex"
        proj = cls(root, main)
        proj.ignore = ignore
        proj._read_file(main, seen=set(), encoding=encoding)
        proj._finalise()
        return proj

    def _resolve(self, path: str):
        r"""Resolve an \input target to a project-relative path that exists."""
        cand = path.strip().strip('"').replace("\\", "/")
        options = [cand]
        if not cand.lower().endswith(".tex"):
            options.append(cand + ".tex")
        # LaTeX runs in the main file's folder: paper/main.tex inputs
        # paper/chapters/intro.tex as chapters/intro.
        base = os.path.dirname(self.main.replace("\\", "/"))
        if base:
            options = [base + "/" + o for o in options] + options
        for opt in options:
            full = os.path.normpath(os.path.join(self.root, opt))
            if os.path.isfile(full):
                try:
                    return os.path.relpath(full, self.root).replace(os.sep, "/")
                except ValueError:  # another drive on Windows: no relative path exists
                    return full.replace(os.sep, "/")
        return None

    def _read_file(self, relpath: str, seen: set, encoding: str, _depth: int = 0) -> None:
        if _depth > 24 or relpath in seen:
            return
        seen.add(relpath)
        abspath = os.path.normpath(os.path.join(self.root, relpath))
        tf = TexFile(path=relpath, abspath=abspath)
        self.files.append(tf)
        self._by_path[relpath] = tf
        try:
            with open(abspath, "r", encoding=encoding, errors="replace") as fh:
                raw_lines = fh.read().split("\n")
        except OSError:
            tf.missing = True
            return

        verbatim_env = None
        for i, raw in enumerate(raw_lines, start=1):
            raw = raw.rstrip("\r")
            if verbatim_env is not None:
                code = _mask(raw)
                m = _end_of(verbatim_env).search(raw)
                if m:
                    verbatim_env = None
                    # Keep the \end{...} visible to the parser; what follows it
                    # on the line is LaTeX again, comments included.
                    code = (_mask(raw[:m.start()]) + raw[m.start():m.end()]
                            + strip_comments_line(_mask_inline_verb(raw[m.end():])))
                tf.lines.append(SourceLine(relpath, i, raw, code, verbatim=True))
                continue

            code = _mask_inline_verb(raw)
            code = strip_comments_line(code)
            # Any \begin on the line may open a verbatim environment, and the
            # environment may close again before the line ends.
            mb = next((b for b in _BEGIN_ENV.finditer(code) if b.group(1).strip() in VERBATIM_ENVS), None)
            if mb:
                env = mb.group(1).strip()
                head = _verbatim_head_end(code, mb.end(), env)   # [label=lst:x] stays readable
                me = _end_of(env).search(raw, head)
                if me:
                    code = (code[:head] + _mask(raw[head:me.start()]) + raw[me.start():me.end()]
                            + strip_comments_line(_mask_inline_verb(raw[me.end():])))
                else:
                    code = code[:head] + _mask(raw[head:])
                    verbatim_env = env
            tf.lines.append(SourceLine(relpath, i, raw, code))

            for child in self._child_inputs(code):
                resolved = self._resolve(child)
                if resolved:
                    included = self._read_file(resolved, seen, encoding, _depth + 1)
                    if included is not None:
                        tf.children.append((len(tf.lines) - 1, included))
                elif not _looks_like_variable(child):
                    self.missing_inputs.append((relpath, i, child))
        return tf

    @staticmethod
    def _child_inputs(code: str) -> list:
        out = []
        for m in re.finditer(r"\\(input|include|subfile|subfileinclude|includestandalone)\s*\{", code):
            grp = read_group(code, m.end() - 1)
            if grp:
                out.append(grp[0])
        for m in re.finditer(r"\\(subimport|import)\*?\s*\{", code):
            g1 = read_group(code, m.end() - 1)
            if not g1:
                continue
            g2 = read_group(code, skip_space(code, g1[1]))
            if g2:
                out.append(g1[0].rstrip("/") + "/" + g2[0])
        return out

    def _finalise(self) -> None:
        for tf in self.files:
            local = 0
            for ln in tf.lines:
                ln.file_offset = local
                local += len(ln.raw) + 1
        # An \input file's text goes where LaTeX reads it: after the line that
        # inputs it, not after the rest of its parent. Grouped by file, every
        # chapter landed behind \end{document} and out of the word count.
        chunks = []
        offset = 0

        def emit(tf) -> None:
            nonlocal offset
            children: dict = {}
            for index, child in tf.children:
                children.setdefault(index, []).append(child)
            for index, ln in enumerate(tf.lines):
                ln.offset = offset
                self.lines.append(ln)
                self._line_offsets.append(offset)
                chunks.append(ln.code)
                offset += len(ln.code) + 1  # +1 for the joining newline
                for child in children.get(index, ()):
                    emit(child)

        if self.files:
            emit(self.files[0])
        self.text = "\n".join(chunks)
        self.prose = build_prose_view(self.text)

    # -- location mapping -------------------------------------------------- #

    def locate(self, offset: int) -> tuple:
        """Map a ``self.text`` offset to ``(file, lineno, column)`` (1-based col)."""
        if not self._line_offsets:
            return (self.main, 1, 1)
        ln = self.line_at(offset)
        return (ln.file, ln.lineno, offset - ln.offset + 1)

    def line_at(self, offset: int) -> SourceLine:
        idx = bisect_right(self._line_offsets, offset) - 1
        idx = max(0, min(idx, len(self.lines) - 1))
        return self.lines[idx]

    def excerpt(self, offset: int, width: int = 90) -> str:
        ln = self.line_at(offset)
        s = ln.raw.strip()
        return s if len(s) <= width else s[:width - 1] + "\u2026"

    # -- queries ----------------------------------------------------------- #

    def commands(self, name: str, max_args: int = 1, source: str | None = None) -> list:
        r"""All invocations of ``\name`` with up to ``max_args`` brace arguments."""
        key = (name, max_args)
        if source is None and key in self._cmd_cache:
            return self._cmd_cache[key]
        text = self.text if source is None else source
        out = parse_commands(text, name, max_args)
        if source is None:
            self._cmd_cache[key] = out
        return out

    def any_commands(self, names: Iterable, max_args: int = 1) -> list:
        out = []
        for n in names:
            out.extend(self.commands(n, max_args))
        out.sort(key=lambda c: c.start)
        return out

    def environments(self, name: str) -> list:
        if name in self._env_cache:
            return self._env_cache[name]
        out = parse_environments(self.text, name)
        self._env_cache[name] = out
        return out

    def floats(self) -> list:
        out = []
        for env in FLOAT_ENVS:
            out.extend(self.environments(env))
        out.sort(key=lambda e: e.start)
        return out

    def bib_files(self) -> list:
        """Resolved .bib paths referenced by the project."""
        names = []
        for cmd in self.any_commands(["bibliography", "addbibresource"], 1):
            for part in cmd.arg(0).split(","):
                part = part.strip()
                if part:
                    names.append(part)
        out = []
        for n in names:
            cand = n if n.lower().endswith(".bib") else n + ".bib"
            full = os.path.normpath(os.path.join(self.root, cand))
            if os.path.isfile(full):
                out.append(full)
        if not out:  # projects that let latexmk/biblatex find the .bib
            for dirpath, dirnames, filenames in os.walk(self.root):
                dirnames[:] = [d for d in dirnames
                               if not d.startswith(".") and d not in {"node_modules", "build", "out"}]
                for fn in filenames:
                    if fn.lower().endswith(".bib"):
                        full = os.path.join(dirpath, fn)
                        if self.ignore and self.ignore(os.path.relpath(full, self.root).replace(os.sep, "/")):
                            continue
                        out.append(full)
        seen = set()
        uniq = []
        for p in out:
            key = os.path.normcase(os.path.abspath(p))
            if key not in seen:
                seen.add(key)
                uniq.append(p)
        return uniq

    def documentclass(self) -> tuple:
        cmds = self.commands("documentclass", 1)
        if not cmds:
            return ("", [])
        c = cmds[0]
        return (c.arg(0).strip(), normalise_class_options(c.opt(0)))

    def packages(self) -> dict:
        out: dict = {}
        for c in self.commands("usepackage", 1):
            opts = [o.strip() for o in c.opt(0).split(",") if o.strip()]
            for name in c.arg(0).split(","):
                name = name.strip()
                if name:
                    out.setdefault(name, []).extend(opts)
        return out

    def is_thesis_like(self) -> bool:
        cls, _ = self.documentclass()
        return cls.lower() in {"book", "report", "scrbook", "scrreprt", "memoir", "thesis"} or bool(
            self.commands("chapter", 1))

    def raw_text(self, path: str) -> str:
        """The file exactly as it is on disk, rebuilt from its lines.

        Every edit a rule builds reads this text, so it is joined once per file.
        """
        if path not in self._raw_cache:
            self._raw_cache[path] = next(
                ("\n".join(ln.raw for ln in tf.lines) for tf in self.files if tf.path == path), "")
        return self._raw_cache[path]

    @property
    def source(self) -> str:
        """The lines as written, joined like ``text``: same length, same offsets.

        Masking leaves spaces where markup was, so a rule that asks whether
        two characters are really adjacent reads this view.
        """
        if self._source is None:
            self._source = "\n".join(ln.raw for ln in self.lines)
        return self._source

    def blocks(self) -> list:
        """Spans of ``prose`` that no sentence crosses. LaTeX gives one span."""
        n = len(self.prose)
        edges = [0, *(s for s in self.block_starts if 0 < s < n), n]
        return list(pairwise(edges))

    def crosses_block(self, start: int, end: int) -> bool:
        """Does a block start in ``(start, end]``?"""
        i = bisect_right(self.block_starts, start)
        return i < len(self.block_starts) and self.block_starts[i] <= end

    def to_file_span(self, start: int, end: int):
        """Map a span of ``self.text`` to ``(file, start, end)`` within that file.

        Returns ``None`` when the span crosses a file boundary or touches
        verbatim content, neither of which may be rewritten automatically.
        """
        first, last = self.line_at(start), self.line_at(max(start, end - 1))
        if first.file != last.file or first.verbatim or last.verbatim:
            return None
        # An \input file now sits inside its parent's text, so a span can
        # begin and end in one file with another file's lines between.
        lo = bisect_right(self._line_offsets, start) - 1
        hi = bisect_right(self._line_offsets, max(start, end - 1)) - 1
        if any(ln.file != first.file for ln in self.lines[max(lo, 0):hi + 1]):
            return None
        return (first.file,
                first.file_offset + (start - first.offset),
                last.file_offset + (end - last.offset))

    def rel(self, path: str) -> str:
        try:
            return os.path.relpath(path, self.root).replace(os.sep, "/")
        except ValueError:
            return path


def normalise_class_options(spec: str) -> list:
    """acmart also takes its options as keys.

    ``review=true`` is ``review``, ``anonymous=false`` is no option at all, and
    ``format=manuscript`` is ``manuscript``. Read literally, a correctly
    anonymised paper was told it had no ``anonymous`` option.
    """
    out = []
    for raw in (spec or "").split(","):
        o = raw.strip()
        if not o:
            continue
        key, eq, value = o.partition("=")
        if not eq:
            out.append(o)
            continue
        key, value = key.strip(), value.strip()
        if value.startswith("{") and value.endswith("}"):
            value = value[1:-1].strip()
        if key.lower() == "format":
            out.append(value)
        elif value.lower() == "true":
            out.append(key)
        elif value.lower() != "false":
            out.append(o)
    return out


def _looks_like_variable(name: str) -> bool:
    return "\\" in name or "#" in name


# --------------------------------------------------------------------------- #
# parsing primitives usable without a project (handy in tests)
# --------------------------------------------------------------------------- #

_CMD_RE_CACHE: dict = {}
_ENV_RE_CACHE: dict = {}


def parse_commands(text: str, name: str, max_args: int = 1) -> list:
    r"""Find ``\name`` invocations and their ``[opt]``/``{arg}`` arguments."""
    out = []
    pattern = _CMD_RE_CACHE.get(name)
    if pattern is None:
        esc = re.escape(name)
        # A trailing letter must not continue the control word (\ref must not match \reflect).
        pattern = re.compile(r"\\" + esc + (r"(?![A-Za-z@])" if name[-1:].isalpha() else ""))
        _CMD_RE_CACHE[name] = pattern
    for m in pattern.finditer(text):
        # An escaped backslash before it means this is not a control word.
        if _is_escaped(text, m.start()):
            continue
        pos = m.end()
        if pos < len(text) and text[pos] == "*":
            pos += 1
        opts = []
        args = []
        spans = []
        while len(args) < max_args:
            nxt = skip_space(text, pos)
            if nxt < len(text) and text[nxt] == "[":
                grp = read_group(text, nxt, "[", "]")
                if not grp:
                    break
                opts.append(grp[0])
                pos = grp[1]
                continue
            if nxt < len(text) and text[nxt] == "{":
                grp = read_group(text, nxt, "{", "}")
                if not grp:
                    break
                args.append(grp[0])
                spans.append((nxt + 1, nxt + 1 + len(grp[0])))
                pos = grp[1]
                continue
            break
        out.append(Command(name=name, start=m.start(), end=pos, args=tuple(args),
                           opts=tuple(opts), arg_spans=tuple(spans)))
    return out


def _is_escaped(text: str, pos: int) -> bool:
    """True if the backslash at ``pos`` is itself escaped by a preceding one."""
    n = 0
    i = pos - 1
    while i >= 0 and text[i] == "\\":
        n += 1
        i -= 1
    return n % 2 == 1


def parse_environments(text: str, name: str) -> list:
    r"""Find ``\begin{name} ... \end{name}`` blocks, respecting nesting."""
    out = []
    pair = _ENV_RE_CACHE.get(name)
    if pair is None:
        esc = re.escape(name)
        pair = (re.compile(r"\\begin\s*\{" + esc + r"\}"),
                re.compile(r"\\end\s*\{" + esc + r"\}"))
        _ENV_RE_CACHE[name] = pair
    begin_re, end_re = pair
    starts = [m for m in begin_re.finditer(text) if not _is_escaped(text, m.start())]
    ends = [m for m in end_re.finditer(text) if not _is_escaped(text, m.start())]
    stack = []
    events = sorted([(m.start(), 0, m.end(), m) for m in starts]
                    + [(m.start(), 1, m.end(), m) for m in ends])
    for _pos, kind, _e, m in events:
        if kind == 0:
            stack.append(m)
        elif stack:
            b = stack.pop()
            pos = b.end()
            opts = []
            while True:
                nxt = skip_space(text, pos)
                if nxt < len(text) and text[nxt] == "[":
                    grp = read_group(text, nxt, "[", "]")
                    if not grp:
                        break
                    opts.append(grp[0])
                    pos = grp[1]
                    continue
                break
            out.append(Environment(name=name, start=b.start(), body_start=pos,
                                   body_end=m.start(), end=m.end(), opts=tuple(opts)))
    out.sort(key=lambda e: e.start)
    return out


_NON_PROSE_BODY_ENVS = {"tabular", "tabular*", "tabularx", "longtable", "tikzpicture", "axis"}
_DISPLAY_INLINE_MATH_RE = re.compile(r"\\\[.*?\\\]|\\\(.*?\\\)", re.DOTALL)
_DOLLAR_MATH_RE = re.compile(r"(?<!\\)\$\$.*?(?<!\\)\$\$|(?<!\\)\$.*?(?<!\\)\$", re.DOTALL)
_PROSE_ENV_RE = re.compile(
    r"\\(begin|end)\s*\{("
    + "|".join(sorted((re.escape(e) for e in (MATH_ENVS | _NON_PROSE_BODY_ENVS)), key=len, reverse=True))
    + r")\}"
)
_NON_PROSE_CMD_RE = re.compile(
    r"\\(?:" + "|".join(sorted((re.escape(n) for n in NON_PROSE_COMMANDS), key=len, reverse=True)) + r")(?![A-Za-z@])"
)
_BEGIN_END_DELIM_RE = re.compile(r"\\(?:begin|end)\s*\{[^}]*\}")
_PROSE_PUNCT_TABLE = str.maketrans("{}&~^_", "      ")


def build_prose_view(text: str) -> str:
    """Mask maths, non-prose commands and control words; keep readable text.

    Same length as ``text``, so offsets are interchangeable.
    """
    if not text:
        return ""
    n = len(text)
    spans = []

    # 1. display and inline maths, plus tabular/graphics environments
    for m in _DISPLAY_INLINE_MATH_RE.finditer(text):
        spans.append((m.start(), m.end()))
    for m in _DOLLAR_MATH_RE.finditer(text):
        spans.append((m.start(), m.end()))
    env_stacks: dict = {}
    for m in _PROSE_ENV_RE.finditer(text):
        if _is_escaped(text, m.start()):
            continue
        kind, env_name = m.group(1), m.group(2)
        if kind == "begin":
            env_stacks.setdefault(env_name, []).append(m)
        else:
            stk = env_stacks.get(env_name)
            if stk:
                b = stk.pop()
                if env_name in MATH_ENVS:
                    spans.append((b.start(), m.end()))
                else:
                    pos = b.end()
                    while True:
                        nxt = skip_space(text, pos)
                        if nxt < n and text[nxt] == "[":
                            grp = read_group(text, nxt, "[", "]")
                            if not grp:
                                break
                            pos = grp[1]
                            continue
                        break
                    if pos < m.start():
                        spans.append((pos, m.start()))

    # 2. commands that carry no prose at all (single pass over all names)
    for m in _NON_PROSE_CMD_RE.finditer(text):
        if _is_escaped(text, m.start()):
            continue
        pos = m.end()
        if pos < n and text[pos] == "*":
            pos += 1
        args = 0
        while args < 3:
            nxt = skip_space(text, pos)
            if nxt < n and text[nxt] == "[":
                grp = read_group(text, nxt, "[", "]")
                if not grp:
                    break
                pos = grp[1]
                continue
            if nxt < n and text[nxt] == "{":
                grp = read_group(text, nxt, "{", "}")
                if not grp:
                    break
                args += 1
                pos = grp[1]
                continue
            break
        spans.append((m.start(), pos))

    # 3. remaining control words and environment delimiters: keep their argument
    #    text but drop the markup itself.
    for m in _BEGIN_END_DELIM_RE.finditer(text):
        spans.append((m.start(), m.end()))
    for m in _CONTROL_WORD.finditer(text):
        if not _is_escaped(text, m.start()):
            spans.append((m.start(), m.end()))

    if not spans:
        return text.translate(_PROSE_PUNCT_TABLE)

    spans.sort()
    pieces = []
    cur_a, cur_b = spans[0]
    cur_a = max(0, cur_a)
    cur_b = min(n, cur_b)
    prev = 0
    for a, b in spans[1:]:
        a = max(0, a)
        b = min(n, b)
        if a <= cur_b:
            cur_b = max(cur_b, b)
        else:
            if prev < cur_a:
                pieces.append(text[prev:cur_a])
            if cur_a < cur_b:
                pieces.append(_mask(text[cur_a:cur_b]))
            prev = cur_b
            cur_a, cur_b = a, b
    if prev < cur_a:
        pieces.append(text[prev:cur_a])
    if cur_a < cur_b:
        pieces.append(_mask(text[cur_a:cur_b]))
    if cur_b < n:
        pieces.append(text[cur_b:n])
    return "".join(pieces).translate(_PROSE_PUNCT_TABLE)


# --------------------------------------------------------------------------- #
# project discovery
# --------------------------------------------------------------------------- #

_MAIN_HINTS = ("main.tex", "thesis.tex", "paper.tex", "root.tex", "master.tex",
               "document.tex", "manuscript.tex", "dissertation.tex", "report.tex")
_DOCUMENTCLASS = re.compile(r"^[^%\n]*\\documentclass\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}", re.MULTILINE)


def find_main_document(root: str, ignore=None):
    r"""Pick the main .tex file the way latexmk/Overleaf would.

    Preference order: files containing ``\documentclass`` and ``\begin{document}``,
    tie-broken by conventional names, then by shallowest path, then by size.
    ``ignore`` (project-relative path -> bool) leaves out the project's
    ``ignore_paths``.
    """
    candidates = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames
                       if not d.startswith(".")
                       and d not in {"node_modules", "build", "out", "_minted", "__pycache__"}]
        for fn in filenames:
            if not fn.lower().endswith(".tex"):
                continue
            full = os.path.join(dirpath, fn)
            if ignore and ignore(os.path.relpath(full, root).replace(os.sep, "/")):
                continue
            try:
                with open(full, "r", encoding="utf-8", errors="replace") as fh:
                    head = fh.read(200_000)
            except OSError:
                continue
            if "\\documentclass" not in head or "\\begin{document}" not in head:
                continue
            # A standalone figure or a subfiles chapter compiles on its own but
            # is not the document: figures/main.tex must not beat paper.tex.
            cls = _DOCUMENTCLASS.search(head)
            if cls and cls.group(1).strip() in ("standalone", "subfiles"):
                continue
            rel = os.path.relpath(full, root).replace(os.sep, "/")
            hint = _MAIN_HINTS.index(fn.lower()) if fn.lower() in _MAIN_HINTS else len(_MAIN_HINTS)
            depth = rel.count("/")
            candidates.append((hint, depth, -len(head), rel))
    if not candidates:
        return None
    candidates.sort()
    return candidates[0][3]


# --------------------------------------------------------------------------- #
# portability of file names
# --------------------------------------------------------------------------- #

_ABSOLUTE_PATH = re.compile(r"^(?:[A-Za-z]:[\\/]|/|~[\\/]|\\\\[\w.])")


def is_absolute_path(name: str) -> bool:
    r"""True for ``C:\Users\...``, ``/home/...``, ``~/...`` and UNC paths.

    A single backslash followed by letters is a macro (``\figdir/plot``), not
    a path, and is deliberately not matched.
    """
    return bool(_ABSOLUTE_PATH.match(name.strip().strip('"')))


def normalise_relpath(name: str) -> str:
    """Forward slashes, no ``./`` segments, no surrounding quotes."""
    parts = [p for p in name.strip().strip('"').replace("\\", "/").split("/") if p and p != "."]
    return "/".join(parts)


def _scan_dir_cached(path: str, dir_cache: dict | None):
    if dir_cache is not None and path in dir_cache:
        return dir_cache[path]
    try:
        exact = set()
        lower = {}
        files = set()
        with os.scandir(path) as it:
            for entry in it:
                name = entry.name
                exact.add(name)
                low = name.lower()
                if low not in lower or name < lower[low]:
                    lower[low] = name
                try:
                    if entry.is_file():
                        files.add(name)
                except OSError:
                    pass
        info = (exact, lower, files)
    except OSError:
        info = None
    if dir_cache is not None:
        dir_cache[path] = info
    return info


def find_case_insensitive(base: str, relpath: str, dir_cache: dict | None = None):
    """The on-disk spelling of ``relpath`` under ``base``, or ``None``.

    Each path component is matched exactly first and case-insensitively
    second, so the result tells a caller both whether the file exists and
    whether the author spelt it the way the disk does. Windows and macOS open
    ``Figures/Plot.PNG`` when the file is ``figures/plot.png``; Overleaf and
    every Linux CI runner do not, and the difference is invisible until the
    build moves.
    """
    current = base
    spelled = []
    last_info = None
    for part in normalise_relpath(relpath).split("/"):
        if not part:
            continue
        if part == "..":
            spelled.append(part)
            current = os.path.join(current, part)
            last_info = None
            continue
        info = _scan_dir_cached(current, dir_cache)
        if info is None:
            return None
        exact, lower, _files = info
        if part in exact:
            chosen = part
        else:
            chosen = lower.get(part.lower())
            if chosen is None:
                return None
        spelled.append(chosen)
        last_info = info
        current = os.path.join(current, chosen)
    if not spelled:
        return None
    if last_info is not None:
        if spelled[-1] not in last_info[2]:
            return None
    elif not os.path.isfile(current):
        return None
    return "/".join(spelled)


# --------------------------------------------------------------------------- #
# sentence boundaries
# --------------------------------------------------------------------------- #

#: A period after one of these is not the end of a sentence.
_NOT_SENTENCE_END = ("et al.", "e.g.", "i.e.", "cf.", "vs.", "etc.", "fig.", "figs.",
                     "eq.", "eqs.", "sec.", "no.", "approx.", "resp.", "ca.", "p.", "pp.",
                     "ed.", "eds.", "vol.", "dr.", "prof.", "mr.", "ms.", "st.", "jr.")

#: The abbreviation has to be a word of its own. Matching the bare ending
#: instead made every past-tense verb an abbreviation -- "arrived." ends with
#: "ed." -- so no sentence that ended in one was seen to end at all.
_ABBREVIATION_END = re.compile(
    r"(?<![\w])(?:" + "|".join(re.escape(a) for a in _NOT_SENTENCE_END) + r")$")


def sentence_starts_at(text: str, pos: int) -> bool:
    """Does a new sentence begin at ``pos``?

    True at the start of the text, after a blank line, or after a
    sentence-final mark -- unless that mark belongs to an abbreviation such
    as "et al." or "e.g.", or to an initial, which a checker must not mistake
    for the end of a sentence.
    """
    i = pos - 1
    newlines = 0
    while i >= 0 and text[i] in " \t\r\n":
        if text[i] == "\n":
            newlines += 1
        i -= 1
    if i < 0 or newlines >= 2:
        return True
    if text[i] not in ".!?":
        return False
    head = text[max(0, i - 24):i + 1].lower()
    if _ABBREVIATION_END.search(head):
        return False
    return re.search(r"(?<![\w])[a-z]\.$", head) is None


# --------------------------------------------------------------------------- #
# TeX conditionals
# --------------------------------------------------------------------------- #

_PRIMITIVE_IFS = {
    "if", "ifx", "ifnum", "ifdim", "ifodd", "ifvmode", "ifhmode", "ifmmode", "ifinner",
    "ifvoid", "ifhbox", "ifvbox", "ifeof", "iftrue", "iffalse", "ifcase", "ifdefined",
    "ifcsname", "iffontchar", "ifincsname", "ifpdf", "ifluatex", "ifxetex", "ifdraft",
}


def conditional_spans(text: str) -> list:
    r"""Regions of ``text`` inside a TeX ``\if... \fi`` conditional.

    Only the primitives and the switches declared with ``\newif`` count:
    etoolbox's ``\iftoggle{..}{..}{..}`` and friends take their branches as
    arguments and close with no ``\fi``, so counting them would leave the depth
    off by one for the rest of the document. A preamble that loads one of two
    option sets depending on a switch is ordinary practice, and a rule that
    reads both branches as one document has to know it is doing so.
    """
    names = set(_PRIMITIVE_IFS)
    for m in re.finditer(r"\\newif\s*\\(if[A-Za-z@]*)", text):
        names.add(m.group(1))
    depth = 0
    start = None
    spans = []
    for m in re.finditer(r"\\(if[A-Za-z@]*|fi)(?![A-Za-z@])", text):
        if _is_escaped(text, m.start()):
            continue
        token = m.group(1)
        if token == "fi":
            if depth > 0:
                depth -= 1
                if depth == 0 and start is not None:
                    spans.append((start, m.end()))
                    start = None
            continue
        if token not in names:
            continue
        if text[max(0, m.start() - 8):m.start()].rstrip().endswith("\\newif"):
            continue  # the declaration, not a test
        if depth == 0:
            start = m.start()
        depth += 1
    if start is not None:
        spans.append((start, len(text)))
    return spans
