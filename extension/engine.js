/* GENERATED FILE -- do not edit.
 *
 * Built from browser/mechcheck.html by browser/build-extension.mjs, so the
 * extension and the standalone page run byte-for-byte the same checks. Edit
 * mechcheck.html and re-run the build.
 */


/* ==========================================================================
   mechcheck — browser edition
   A direct port of the Python checker, so a project checked here and a project
   checked in CI get the same answer. Three parts, in order:
     1. the LaTeX source model      (parsing, masking, offsets)
     2. the bibliography model      (.bib parsing, title similarity)
     3. the rules, the venue packs, and the UI
   ========================================================================== */

/* ===================== 1. LaTeX source model ============================= */

const VERBATIM_ENVS = new Set(["verbatim","verbatim*","Verbatim","Verbatim*","lstlisting","minted",
  "alltt","semiverbatim","comment","filecontents","filecontents*","sagesilent","asy","pycode","codeblock",
  // acmart excludes it like a comment: the CCS XML is never typeset.
  "CCSXML"]);
const END_OF = new Map();
/* The \end{env} that closes one particular environment. */
function endOf(env) {
  if (!END_OF.has(env)) END_OF.set(env, new RegExp("\\\\end\\s*\\{\\s*" + escapeRe(env) + "\\s*\\}", "g"));
  const re = END_OF.get(env); re.lastIndex = 0; return re;
}
const MATH_ENVS = ["equation","equation*","align","align*","alignat","alignat*","gather","gather*",
  "multline","multline*","flalign","flalign*","eqnarray","eqnarray*","displaymath","math","split","IEEEeqnarray","IEEEeqnarray*","dmath"];
const FLOAT_ENVS = ["figure","figure*","table","table*","wrapfigure","sidewaysfigure","sidewaystable",
  "listing","algorithm","algorithm*"];
const NON_PROSE_COMMANDS = ["label","ref","cref","Cref","autoref","eqref","pageref","vref","cite","citep",
  "citet","citeauthor","citeyear","citealp","nocite","includegraphics","input","include","usepackage",
  "documentclass","bibliography","bibliographystyle","addbibresource","url","href","def","newcommand",
  "renewcommand","providecommand","DeclareMathOperator","setlength","addtolength","vspace","hspace",
  "graphicspath","geometry","lstinputlisting","toprule","midrule","bottomrule","cmidrule","hline",
  "centering","raggedright","noindent","clearpage","newpage","pagebreak","linebreak","ccsdesc","acmDOI",
  "acmISBN","orcid","affiliation","email","institution","streetaddress","postcode","country","city"];

/** Replace every character with a space, keeping newlines and total length. */
function maskRun(s) {
  return s.includes("\n") ? s.replace(/[^\n]+/g, m => " ".repeat(m.length)) : " ".repeat(s.length);
}

/** Mask the comment part of one line without changing its length. */
function stripComments(line) {
  if (!line.includes("%")) return line;
  let out = "", i = 0;
  while (i < line.length) {
    const c = line[i];
    if (c === "\\" && i + 1 < line.length) { out += line.slice(i, i + 2); i += 2; continue; }
    if (c === "%") { out += " ".repeat(line.length - i); break; }
    out += c; i++;
  }
  return out;
}

const VERB_INLINE_CMD = /^\\(verb\*?|lstinline|mintinline)(?![A-Za-z@])/;
function maskInlineVerb(line) {
  if (!line.includes("\\verb") && !line.includes("\\lstinline") && !line.includes("\\mintinline")) return line;
  let out = "", i = 0;
  const n = line.length;
  while (i < n) {
    const c = line[i];
    if (c === "%") { out += line.slice(i); break; }
    if (c === "\\") {
      if (i + 1 < n && line[i + 1] === "\\") { out += "\\\\"; i += 2; continue; }
      const m = VERB_INLINE_CMD.exec(line.slice(i));
      if (m) {
        const cmd = m[1];
        let j = i + m[0].length;
        while (j < n && (line[j] === " " || line[j] === "\t")) j++;
        if ((cmd === "lstinline" || cmd === "mintinline") && j < n && line[j] === "[") {
          const opt = readGroup(line, j, "[", "]");
          if (opt) {
            j = opt.end;
            while (j < n && (line[j] === " " || line[j] === "\t")) j++;
          }
        }
        if (cmd === "mintinline" && j < n && line[j] === "{") {
          const lang = readGroup(line, j, "{", "}");
          if (!lang) { out += c; i++; continue; }
          j = lang.end;
          while (j < n && (line[j] === " " || line[j] === "\t")) j++;
        }
        if (j < n) {
          const delim = line[j];
          if (delim === "{" && (cmd === "lstinline" || cmd === "mintinline")) {
            const body = readGroup(line, j, "{", "}");
            if (body) { out += " ".repeat(body.end - i); i = body.end; continue; }
          } else if (delim !== "{" && !/[A-Za-z0-9\s]/.test(delim)) {
            const close = line.indexOf(delim, j + 1);
            if (close !== -1) { out += " ".repeat(close + 1 - i); i = close + 1; continue; }
          }
        }
      }
      if (i + 1 < n && line[i + 1] === "%") { out += "\\%"; i += 2; continue; }
    }
    out += c; i++;
  }
  return out;
}

/** Read a balanced group. Returns {inner, end} or null. */
function readGroup(text, pos, open = "{", close = "}") {
  if (pos >= text.length || text[pos] !== open) return null;
  let depth = 0, i = pos;
  while (i < text.length) {
    const c = text[i];
    if (c === "\\" && i + 1 < text.length) { i += 2; continue; }
    if (c === open) depth++;
    else if (c === close) { depth--; if (depth === 0) return { inner: text.slice(pos + 1, i), end: i + 1 }; }
    i++;
  }
  return null;
}

function skipSpace(text, pos) {
  while (pos < text.length && " \t\r\n".includes(text[pos])) pos++;
  return pos;
}

function isEscaped(text, pos) {
  let n = 0, i = pos - 1;
  while (i >= 0 && text[i] === "\\") { n++; i--; }
  return n % 2 === 1;
}

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
/* Python's \w matches every Unicode letter and digit. JavaScript's matches
   [A-Za-z0-9_] only, also with the u flag. Wherever the Python rule writes \w,
   this engine writes [\p{L}\p{N}_] with the u flag, so both split words alike. */

const CMD_RE_CACHE = new Map();
/** All \name invocations with up to maxArgs brace arguments. */
function parseCommands(text, name, maxArgs = 1) {
  const out = [];
  let re = CMD_RE_CACHE.get(name);
  if (!re) {
    const tail = /[A-Za-z]$/.test(name) ? "(?![A-Za-z@])" : "";
    re = new RegExp("\\\\" + escapeRe(name) + tail, "g");
    CMD_RE_CACHE.set(name, re);
  }
  re.lastIndex = 0;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (isEscaped(text, m.index)) continue;
    let pos = m.index + m[0].length;
    if (text[pos] === "*") pos++;
    const opts = [], args = [], spans = [];
    while (args.length < maxArgs) {
      const nxt = skipSpace(text, pos);
      if (text[nxt] === "[") {
        const g = readGroup(text, nxt, "[", "]");
        if (!g) break;
        opts.push(g.inner); pos = g.end; continue;
      }
      if (text[nxt] === "{") {
        const g = readGroup(text, nxt);
        if (!g) break;
        args.push(g.inner); spans.push([nxt + 1, nxt + 1 + g.inner.length]); pos = g.end; continue;
      }
      break;
    }
    out.push({ name, start: m.index, end: pos, args, opts, spans,
               arg: i => args[i || 0] || "", opt: i => opts[i || 0] || "" });
  }
  return out;
}

const ENV_RE_CACHE = new Map();
/** \begin{name}...\end{name} blocks, respecting nesting. */
function parseEnvironments(text, name) {
  const out = [], stack = [], events = [];
  let pair = ENV_RE_CACHE.get(name);
  if (!pair) {
    pair = [
      new RegExp("\\\\begin\\s*\\{" + escapeRe(name) + "\\}", "g"),
      new RegExp("\\\\end\\s*\\{" + escapeRe(name) + "\\}", "g"),
    ];
    ENV_RE_CACHE.set(name, pair);
  }
  const [bre, ere] = pair;
  bre.lastIndex = 0; ere.lastIndex = 0;
  let m;
  while ((m = bre.exec(text)) !== null) if (!isEscaped(text, m.index)) events.push({ pos: m.index, kind: 0, end: m.index + m[0].length });
  while ((m = ere.exec(text)) !== null) if (!isEscaped(text, m.index)) events.push({ pos: m.index, kind: 1, end: m.index + m[0].length });
  events.sort((a, b) => a.pos - b.pos || a.kind - b.kind);
  for (const ev of events) {
    if (ev.kind === 0) stack.push(ev);
    else if (stack.length) {
      const b = stack.pop();
      let pos = b.end; const opts = [];
      while (true) {
        const nxt = skipSpace(text, pos);
        if (text[nxt] === "[") { const g = readGroup(text, nxt, "[", "]"); if (!g) break; opts.push(g.inner); pos = g.end; continue; }
        break;
      }
      out.push({ name, start: b.pos, bodyStart: pos, bodyEnd: ev.pos, end: ev.end, opts,
                 body: () => text.slice(pos, ev.pos) });
    }
  }
  out.sort((a, b) => a.start - b.start);
  return out;
}

const PROSE_DISPLAY_MATH_RE = /\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)/g;
const PROSE_INLINE_MATH_RE = /(?<!\\)\$\$[\s\S]*?(?<!\\)\$\$|(?<!\\)\$[\s\S]*?(?<!\\)\$/g;
const PROSE_BODY_ENVS = new Set(["tabular","tabular*","tabularx","longtable","tikzpicture","axis"]);
const PROSE_ENV_RE = new RegExp(
  "\\\\(begin|end)\\s*\\{(" + [...MATH_ENVS, ...PROSE_BODY_ENVS].sort((a, b) => b.length - a.length).map(escapeRe).join("|") + ")\\}", "g");
const NON_PROSE_CMD_RE = new RegExp(
  "\\\\(?:" + [...NON_PROSE_COMMANDS].sort((a, b) => b.length - a.length).map(escapeRe).join("|") + ")(?![A-Za-z@])", "g");
const PROSE_ENV_DELIM_RE = /\\(?:begin|end)\s*\{[^}]*\}/g;
const PROSE_CONTROL_RE = /\\([A-Za-z@]+\*?|[\s\S])/g;
const PROSE_PUNCT_RE = /[{}\&~^_]/g;

/** Mask maths and markup, keep readable words. Same length as the input. */
function buildProse(text) {
  const n = text.length;
  if (!n) return "";
  const spans = [];
  let m;
  PROSE_DISPLAY_MATH_RE.lastIndex = 0;
  while ((m = PROSE_DISPLAY_MATH_RE.exec(text)) !== null) spans.push([m.index, m.index + m[0].length]);
  PROSE_INLINE_MATH_RE.lastIndex = 0;
  while ((m = PROSE_INLINE_MATH_RE.exec(text)) !== null) spans.push([m.index, m.index + m[0].length]);

  const envStacks = new Map();
  PROSE_ENV_RE.lastIndex = 0;
  while ((m = PROSE_ENV_RE.exec(text)) !== null) {
    if (isEscaped(text, m.index)) continue;
    const kind = m[1], env = m[2];
    if (kind === "begin") {
      if (!envStacks.has(env)) envStacks.set(env, []);
      envStacks.get(env).push([m.index, m.index + m[0].length]);
    } else {
      const stack = envStacks.get(env);
      if (stack && stack.length) {
        const [bStart, bEnd] = stack.pop();
        if (PROSE_BODY_ENVS.has(env)) {
          let pos = bEnd;
          while (true) {
            const nxt = skipSpace(text, pos);
            if (text[nxt] === "[") { const g = readGroup(text, nxt, "[", "]"); if (!g) break; pos = g.end; continue; }
            break;
          }
          spans.push([pos, m.index]);
        } else {
          spans.push([bStart, m.index + m[0].length]);
        }
      }
    }
  }

  NON_PROSE_CMD_RE.lastIndex = 0;
  while ((m = NON_PROSE_CMD_RE.exec(text)) !== null) {
    if (isEscaped(text, m.index)) continue;
    let pos = m.index + m[0].length;
    if (text[pos] === "*") pos++;
    let args = 0;
    while (args < 3) {
      const nxt = skipSpace(text, pos);
      if (text[nxt] === "[") { const g = readGroup(text, nxt, "[", "]"); if (!g) break; pos = g.end; continue; }
      if (text[nxt] === "{") { const g = readGroup(text, nxt); if (!g) break; args++; pos = g.end; continue; }
      break;
    }
    spans.push([m.index, pos]);
  }

  PROSE_ENV_DELIM_RE.lastIndex = 0;
  while ((m = PROSE_ENV_DELIM_RE.exec(text)) !== null) spans.push([m.index, m.index + m[0].length]);
  PROSE_CONTROL_RE.lastIndex = 0;
  while ((m = PROSE_CONTROL_RE.exec(text)) !== null) if (!isEscaped(text, m.index)) spans.push([m.index, m.index + m[0].length]);

  let masked = text;
  if (spans.length) {
    spans.sort((a, b) => a[0] - b[0]);
    const chunks = [];
    let cursor = 0;
    let [curA, curB] = spans[0];
    for (let i = 1; i < spans.length; i++) {
      const [a, b] = spans[i];
      if (a <= curB) { if (b > curB) curB = b; }
      else {
        const lo = Math.max(0, curA), hi = Math.min(n, curB);
        if (lo > cursor) chunks.push(text.slice(cursor, lo));
        if (hi > lo) chunks.push(maskRun(text.slice(lo, hi)));
        cursor = hi;
        curA = a; curB = b;
      }
    }
    const lo = Math.max(0, curA), hi = Math.min(n, curB);
    if (lo > cursor) chunks.push(text.slice(cursor, lo));
    if (hi > lo) chunks.push(maskRun(text.slice(lo, hi)));
    if (hi < n) chunks.push(text.slice(Math.max(cursor, hi)));
    masked = chunks.join("");
  }
  return masked.replace(PROSE_PUNCT_RE, " ");
}

const MAIN_HINTS = ["main.tex","thesis.tex","paper.tex","root.tex","master.tex","document.tex",
                    "manuscript.tex","dissertation.tex","report.tex"];

/** The flattened, comment-stripped view of a project. */
class TexProject {
  constructor(files, mainPath) {
    this.sources = files;              // Map path -> text
    this.main = mainPath;
    this.files = [];
    this.lines = [];
    this.lineOffsets = [];
    this.text = "";
    this.prose = "";
    this.missingInputs = [];
    this._cmdCache = new Map();
    this._envCache = new Map();
    this._rawCache = new Map();
    this._read(mainPath, new Set(), 0);
    this._finalise();
  }

  _resolve(path) {
    const cand = path.trim().replace(/^"|"$/g, "").replace(/\\/g, "/");
    let options = [cand];
    if (!/\.tex$/i.test(cand)) options.push(cand + ".tex");
    // LaTeX runs in the main file's folder: paper/main.tex inputs
    // paper/chapters/intro.tex as chapters/intro.
    const base = this.main.includes("/") ? this.main.slice(0, this.main.lastIndexOf("/")) : "";
    if (base) options = [...options.map(o => base + "/" + o), ...options];
    const norms = options.map(normalisePath);
    for (const norm of norms) if (this.sources.has(norm)) return norm;
    for (const norm of norms) {
      const low = norm.toLowerCase();
      for (const key of this.sources.keys()) if (key.toLowerCase() === low) return key;
    }
    return null;
  }

  _childInputs(code) {
    const out = [];
    let m;
    const re = /\\(input|include|subfile|subfileinclude|includestandalone)\s*\{/g;
    while ((m = re.exec(code)) !== null) {
      const g = readGroup(code, m.index + m[0].length - 1);
      if (g) out.push(g.inner);
    }
    const imp = /\\(subimport|import)\*?\s*\{/g;
    while ((m = imp.exec(code)) !== null) {
      const g1 = readGroup(code, m.index + m[0].length - 1);
      if (!g1) continue;
      const g2 = readGroup(code, skipSpace(code, g1.end));
      if (g2) out.push(g1.inner.replace(/\/$/, "") + "/" + g2.inner);
    }
    return out;
  }

  _read(relpath, seen, depth) {
    if (depth > 24 || seen.has(relpath)) return null;
    seen.add(relpath);
    const raw = this.sources.get(relpath);
    // children: [index into lines, file] for every file \input on that line
    const file = { path: relpath, lines: [], children: [] };
    this.files.push(file);
    if (raw === undefined) { file.missing = true; return null; }
    const rawLines = raw.split(/\r\n|\r|\n/);
    let verbatimEnv = null;
    for (let i = 0; i < rawLines.length; i++) {
      const rawLine = rawLines[i].replace(/\r$/, "");
      const lineNo = i + 1;
      if (verbatimEnv !== null) {
        let code = maskRun(rawLine);
        const em = endOf(verbatimEnv).exec(rawLine);
        if (em) {
          verbatimEnv = null;
          // Keep the \end{...} visible; what follows it is LaTeX again.
          const after = em.index + em[0].length;
          code = maskRun(rawLine.slice(0, em.index)) + em[0] + stripComments(maskInlineVerb(rawLine.slice(after)));
        }
        file.lines.push({ file: relpath, lineno: lineNo, raw: rawLine, code, verbatim: true });
        continue;
      }
      let code = stripComments(maskInlineVerb(rawLine));
      // Any \begin on the line may open a verbatim environment, and the
      // environment may close again before the line ends.
      const bm = [...code.matchAll(/\\begin\s*\{([^}]*)\}/g)].find(b => VERBATIM_ENVS.has(b[1].trim()));
      if (bm) {
        const env = bm[1].trim();
        // [options] (and minted's {language}) are LaTeX: label=lst:x defines a label.
        let bEnd = bm.index + bm[0].length;
        for (const [o, c] of env === "minted" ? [["[", "]"], ["{", "}"]] : [["[", "]"]]) {
          const nxt = skipSpace(code, bEnd);
          if (code[nxt] === o) { const g = readGroup(code, nxt, o, c); if (g) bEnd = g.end; }
        }
        const re = endOf(env); re.lastIndex = bEnd;
        const me = re.exec(rawLine);
        if (me) {
          const after = me.index + me[0].length;
          code = code.slice(0, bEnd) + maskRun(rawLine.slice(bEnd, me.index)) + me[0]
               + stripComments(maskInlineVerb(rawLine.slice(after)));
        } else {
          code = code.slice(0, bEnd) + maskRun(rawLine.slice(bEnd));
          verbatimEnv = env;
        }
      }
      file.lines.push({ file: relpath, lineno: lineNo, raw: rawLine, code, verbatim: false });
      for (const child of this._childInputs(code)) {
        const resolved = this._resolve(child);
        if (resolved) {
          const included = this._read(resolved, seen, depth + 1);
          if (included) file.children.push([file.lines.length - 1, included]);
        } else if (!/[\\#]/.test(child)) this.missingInputs.push({ file: relpath, line: lineNo, target: child });
      }
    }
    return file;
  }

  _finalise() {
    for (const file of this.files) {
      let local = 0;                       // offset within this file's own text
      for (const line of file.lines) { line.fileOffset = local; local += line.raw.length + 1; }
    }
    // An \input file's text goes where LaTeX reads it: after the line that
    // inputs it, not after the rest of its parent (and its \end{document}).
    const chunks = [];
    let offset = 0;
    const emit = file => {
      const children = new Map();
      for (const [index, child] of file.children || [])
        children.set(index, [...(children.get(index) || []), child]);
      file.lines.forEach((line, index) => {
        line.offset = offset;
        this.lines.push(line);
        this.lineOffsets.push(offset);
        chunks.push(line.code);
        offset += line.code.length + 1;
        for (const child of children.get(index) || []) emit(child);
      });
    };
    if (this.files.length) emit(this.files[0]);
    this.text = chunks.join("\n");
    this.prose = buildProse(this.text);
  }

  lineIndexAt(offset) {
    let lo = 0, hi = this.lineOffsets.length - 1, best = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (this.lineOffsets[mid] <= offset) { best = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return best;
  }
  lineAt(offset) {
    return this.lines[this.lineIndexAt(offset)] || { file: this.main, lineno: 1, raw: "", offset: 0 };
  }
  locate(offset) {
    const ln = this.lineAt(offset);
    return { file: ln.file, line: ln.lineno, col: offset - ln.offset + 1 };
  }
  /** The file exactly as it is, rebuilt from its lines. Every edit a rule
      builds reads this text, so it is joined once per file. */
  rawText(path) {
    if (!this._rawCache.has(path)) {
      const f = this.files.find(f => f.path === path);
      this._rawCache.set(path, f ? f.lines.map(l => l.raw).join("\n") : "");
    }
    return this._rawCache.get(path);
  }
  /** Map a span of this.text to (file, start, end) inside that file.
      Null when the span crosses files or touches verbatim: neither may be
      rewritten automatically. */
  toFileSpan(start, end) {
    const first = this.lineAt(start), last = this.lineAt(Math.max(start, end - 1));
    if (first.file !== last.file || first.verbatim || last.verbatim) return null;
    // An \input file sits inside its parent's text, so a span can begin and
    // end in one file with another file's lines between.
    const lo = this.lineIndexAt(start), hi = this.lineIndexAt(Math.max(start, end - 1));
    for (let i = lo; i <= hi; i++) if (this.lines[i].file !== first.file) return null;
    return { file: first.file,
             start: first.fileOffset + (start - first.offset),
             end: last.fileOffset + (end - last.offset) };
  }
  excerpt(offset, width = 96) {
    const s = (this.lineAt(offset).raw || "").trim();
    return s.length <= width ? s : s.slice(0, width - 1) + "…";
  }
  commands(name, maxArgs = 1) {
    const key = name + "|" + maxArgs;
    if (!this._cmdCache.has(key)) this._cmdCache.set(key, parseCommands(this.text, name, maxArgs));
    return this._cmdCache.get(key);
  }
  anyCommands(names, maxArgs = 1) {
    const out = [];
    for (const n of names) out.push(...this.commands(n, maxArgs));
    return out.sort((a, b) => a.start - b.start);
  }
  environments(name) {
    if (!this._envCache.has(name)) this._envCache.set(name, parseEnvironments(this.text, name));
    return this._envCache.get(name);
  }
  floats() {
    const out = [];
    for (const env of FLOAT_ENVS) out.push(...this.environments(env));
    return out.sort((a, b) => a.start - b.start);
  }
  documentclass() {
    const c = this.commands("documentclass", 1)[0];
    if (!c) return { cls: "", options: [] };
    return { cls: c.arg(0).trim(), options: normaliseClassOptions(c.opt(0)) };
  }
  packages() {
    const out = new Map();
    for (const c of this.commands("usepackage", 1)) {
      const opts = c.opt(0).split(",").map(o => o.trim()).filter(Boolean);
      for (const name of c.arg(0).split(",")) {
        const n = name.trim();
        if (n) out.set(n, (out.get(n) || []).concat(opts));
      }
    }
    return out;
  }
  isThesisLike() {
    const { cls } = this.documentclass();
    return ["book","report","scrbook","scrreprt","memoir","thesis"].includes(cls.toLowerCase())
        || this.commands("chapter", 1).length > 0;
  }
}

function normalisePath(p) {
  const parts = [];
  for (const seg of p.replace(/\\/g, "/").split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") parts.pop(); else parts.push(seg);
  }
  return parts.join("/");
}

/* acmart also takes its options as keys: `review=true` is `review`,
   `anonymous=false` is no option at all, and `format=manuscript` is `manuscript`. */
function normaliseClassOptions(spec) {
  const out = [];
  for (const raw of String(spec || "").split(",")) {
    const o = raw.trim();
    if (!o) continue;
    const m = /^([^=]+?)\s*=\s*(.*)$/.exec(o);
    if (!m) { out.push(o); continue; }
    const key = m[1].trim(), value = m[2].trim().replace(/^\{(.*)\}$/, "$1").trim();
    if (key.toLowerCase() === "format") out.push(value);
    else if (value.toLowerCase() === "true") out.push(key);
    else if (value.toLowerCase() !== "false") out.push(o);
  }
  return out;
}

const MAIN_SKIP_DIRS = new Set(["node_modules", "build", "out", "_minted", "__pycache__"]);

function findMainDocument(sources) {
  const candidates = [];
  for (const [path, text] of sources) {
    if (!/\.tex$/i.test(path)) continue;
    // The same folders the command line never looks in: build output, old
    // copies in dot-folders, tooling.
    if (path.split("/").slice(0, -1).some(d => d.startsWith(".") || MAIN_SKIP_DIRS.has(d))) continue;
    if (!text.includes("\\documentclass") || !text.includes("\\begin{document}")) continue;
    // A standalone figure or a subfiles chapter is not the document.
    const cls = /^[^%\n]*\\documentclass\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/m.exec(text);
    if (cls && ["standalone", "subfiles"].includes(cls[1].trim())) continue;
    const base = path.split("/").pop().toLowerCase();
    const hint = MAIN_HINTS.indexOf(base);
    candidates.push([hint === -1 ? MAIN_HINTS.length : hint, (path.match(/\//g) || []).length, -text.length, path]);
  }
  if (!candidates.length) return null;
  candidates.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  return candidates[0][3];
}
/* ===================== 2. Bibliography model ============================= */

const LATEX_ACCENTS = { '\\"a':"ä", '\\"o':"ö", '\\"u':"ü", '\\"A':"Ä", '\\"O':"Ö", '\\"U':"Ü",
  "\\ss":"ß", "\\'e":"é", "\\`e":"è", "\\^e":"ê", "\\'a":"á", "\\`a":"à", "\\'o":"ó",
  "\\'u":"ú", "\\'i":"í", "\\~n":"ñ", "\\o":"ø", "\\aa":"å", "\\ae":"æ" };

function cleanLatex(text) {
  if (!text) return "";
  let out = text;
  for (const [tex, ch] of Object.entries(LATEX_ACCENTS)) out = out.split("{" + tex + "}").join(ch).split(tex).join(ch);
  out = out.replace(/\\[a-zA-Z]+\s*/g, " ").replace(/[{}\\]/g, "").replace(/~/g, " ").replace(/--/g, "-");
  return out.replace(/\s+/g, " ").trim();
}

function normaliseTitle(text) {
  return cleanLatex(text).toLowerCase().replace(/<[^>]+>/g, " ")
    .replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
}

/** Token overlap blended with a sequence ratio: order-tolerant, 0..1. */
function similarity(a, b, minScore = 0) {
  const na = normaliseTitle(a), nb = normaliseTitle(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const ta = new Set(na.split(" ")), tb = new Set(nb.split(" "));
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  const union = ta.size + tb.size - inter;
  const jaccard = union ? inter / union : 0;
  if (minScore > 0) {
    if (0.5 * jaccard + 0.5 < minScore) return 0;
    const upperRatio = (2 * Math.min(na.length, nb.length)) / (na.length + nb.length);
    if (0.5 * jaccard + 0.5 * upperRatio < minScore) return 0;
  }
  return Math.round((0.5 * jaccard + 0.5 * ratio(na, nb)) * 10000) / 10000;
}

/** Longest-common-subsequence ratio, the same shape as difflib's. */
function ratio(a, b) {
  if (!a.length || !b.length) return 0;
  if (a.length > 4000) a = a.slice(0, 4000);
  if (b.length > 4000) b = b.slice(0, 4000);
  if (a.length < b.length) { const t = a; a = b; b = t; }
  const m = a.length, n = b.length;
  let prev = new Int32Array(n + 1);
  let cur = new Int32Array(n + 1);
  for (let i = 0; i < m; i++) {
    const ca = a.charCodeAt(i);
    for (let j = 0; j < n; j++) {
      cur[j + 1] = ca === b.charCodeAt(j) ? prev[j] + 1 : (prev[j + 1] >= cur[j] ? prev[j + 1] : cur[j]);
    }
    const tmp = prev; prev = cur; cur = tmp;
  }
  return (2 * prev[n]) / (m + n);
}

const MONTHS = ["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"];

function findTopLevel(text, ch, start = 0) {
  let depth = 0, quote = false, i = start;
  while (i < text.length) {
    const c = text[i];
    if (c === "\\") { i += 2; continue; }
    if (c === '"' && depth === 0) quote = !quote;
    else if (c === "{") depth++;
    else if (c === "}") depth--;
    else if (c === ch && depth === 0 && !quote) return i;
    i++;
  }
  return -1;
}

function readBibValue(text, pos) {
  const n = text.length;
  while (pos < n && " \t\r\n".includes(text[pos])) pos++;
  const parts = [];
  while (pos < n) {
    if (text[pos] === "{") {
      let depth = 0, i = pos;
      while (i < n) {
        if (text[i] === "\\") { i += 2; continue; }
        if (text[i] === "{") depth++;
        else if (text[i] === "}") { depth--; if (depth === 0) break; }
        i++;
      }
      parts.push(text.slice(pos + 1, i)); pos = i + 1;
    } else if (text[pos] === '"') {
      let i = pos + 1, depth = 0;
      while (i < n) {
        if (text[i] === "\\") { i += 2; continue; }
        if (text[i] === "{") depth++;
        else if (text[i] === "}") depth--;
        else if (text[i] === '"' && depth === 0) break;
        i++;
      }
      parts.push(text.slice(pos + 1, i)); pos = i + 1;
    } else {
      let i = pos;
      while (i < n && !",}#\n".includes(text[i])) i++;
      const token = text.slice(pos, i).trim();
      if (token) parts.push(token);
      pos = i;
    }
    while (pos < n && " \t\r\n".includes(text[pos])) pos++;
    if (text[pos] === "#") { pos++; while (pos < n && " \t\r\n".includes(text[pos])) pos++; continue; }
    break;
  }
  return { value: parts.join("").replace(/\s+/g, " ").trim(), end: pos };
}

class BibEntry {
  constructor(key, type, fields, fieldLines, line, file, raw) {
    Object.assign(this, { key, type, fields, fieldLines, line, file, raw });
  }
  get(name) { return this.fields[name.toLowerCase()] || ""; }
  lineOf(name) { return this.fieldLines[name.toLowerCase()] || this.line; }
  get year() {
    for (const name of ["year", "date"]) {
      const m = /(1[6-9]\d{2}|20\d{2})/.exec(this.get(name));
      if (m) return parseInt(m[1], 10);
    }
    return null;
  }
  get doi() {
    let doi = this.get("doi").trim();
    if (!doi) {
      const m = /(?:doi\.org\/|dx\.doi\.org\/)(10\.\S+)/.exec(this.get("url"));
      doi = m ? m[1] : "";
    }
    doi = doi.replace(/\\_/g, "_").replace(/[{}]/g, "").trim()
             .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "");
    return doi.replace(/\.$/, "");
  }
  get authors() {
    const raw = this.get("author") || this.get("editor");
    return raw ? raw.split(/\s+and\s+/i).map(a => a.trim()).filter(Boolean) : [];
  }
  authorSurnames() {
    return this.authors.map(a => {
      const c = cleanLatex(a);
      if (c.includes(",")) return c.split(",")[0].trim();
      const parts = c.split(/\s+/);
      return parts.length ? parts[parts.length - 1] : "";
    }).filter(Boolean);
  }
  get title() { return cleanLatex(this.get("title")); }
  get venue() {
    for (const n of ["booktitle","journal","journaltitle","publisher","howpublished"]) {
      const v = this.get(n);
      if (v) return cleanLatex(v);
    }
    return "";
  }
  isPreprint() {
    const blob = [this.get("journal"), this.get("booktitle"), this.get("archiveprefix"),
      this.get("eprint"), this.get("publisher"), this.get("note"), this.get("url"), this.type]
      .join(" ").toLowerCase();
    return ["arxiv","preprint","biorxiv","psyarxiv","ssrn","osf.io"].some(k => blob.includes(k));
  }
}

function parseBib(text, path = "") {
  const entries = [];
  const lineStarts = [0];
  { let pos = 0; for (const line of text.split("\n")) { pos += line.length + 1; lineStarts.push(pos); } }
  const lineOf = off => {
    let lo = 0, hi = lineStarts.length - 1, best = 0;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (lineStarts[mid] <= off) { best = mid; lo = mid + 1; } else hi = mid - 1; }
    return Math.max(1, best + 1);
  };
  const re = /@([A-Za-z]+)\s*[{(]/g;
  let m, skipUntil = 0;
  while ((m = re.exec(text)) !== null) {
    if (m.index < skipUntil) continue;          // inside an @comment{...}
    const type = m[1].toLowerCase();
    const opener = text[m.index + m[0].length - 1];
    const closer = opener === "{" ? "}" : ")";
    let depth = 0, i = m.index + m[0].length - 1, bodyEnd = -1;
    while (i < text.length) {
      if (text[i] === "\\") { i += 2; continue; }
      if (text[i] === opener) depth++;
      else if (text[i] === closer) { depth--; if (depth === 0) { bodyEnd = i; break; } }
      i++;
    }
    if (["comment","preamble","string"].includes(type)) { skipUntil = bodyEnd === -1 ? text.length : bodyEnd + 1; continue; }
    if (bodyEnd === -1) continue;
    const bodyStart = m.index + m[0].length;
    const body = text.slice(bodyStart, bodyEnd);
    const comma = findTopLevel(body, ",");
    if (comma === -1) continue;
    const key = body.slice(0, comma).trim();
    const rest = body.slice(comma + 1);
    const fields = {}, fieldLines = {};
    let pos = 0;
    while (pos < rest.length) {
      const eq = findTopLevel(rest, "=", pos);
      if (eq === -1) break;
      const segment = rest.slice(pos, eq);
      const name = segment.trim().replace(/^,/, "").trim().toLowerCase();
      const { value, end } = readBibValue(rest, eq + 1);
      if (/^[a-z][a-z0-9_:-]*$/.test(name)) {
        fields[name] = value;
        // The field name's own line, not the comma before it on the previous one.
        fieldLines[name] = lineOf(bodyStart + comma + 1 + pos + segment.length - segment.replace(/^[\s,]+/, "").length);
      }
      pos = end;
      const nxt = findTopLevel(rest, ",", pos);
      pos = nxt === -1 ? rest.length : nxt + 1;
    }
    entries.push(new BibEntry(key, type, fields, fieldLines, lineOf(m.index), path,
                              text.slice(m.index, bodyEnd + 1)));
  }
  return entries;
}

/* ===================== 3. Severity, config, venue packs ================== */

const SEV = { info: 10, warn: 20, error: 30 };
const SEV_NAME = { 10: "info", 20: "warn", 30: "error" };
/* Not a severity a finding can have: the threshold meaning "never". */
const SEV_NEVER = 900;
const SEV_ALIASES = { error: 30, err: 30, fail: 30, block: 30, warn: 20, warning: 20,
                      info: 10, note: 10, hint: 10, never: SEV_NEVER, off: SEV_NEVER, none: SEV_NEVER };
/* The same names Severity.parse accepts. YAML 1.1 reads a bare `off` as false. */
function parseSev(value, fallback) {
  if (value === false) return SEV_NEVER;
  if (value === undefined || value === null) return fallback;
  return SEV_ALIASES[String(value).trim().toLowerCase()] ?? fallback;
}

const PROFILES = {
  // venue: null -- a thesis is not submitted to a venue, so this profile
  // turns the default venue off with it.
  "thesis":          { disable: ["VEN*", "ANON*"], venue: null },
  "paper":           { disable: ["THE*"] },
  "paper-anonymous": { disable: ["THE*"], anonymous: true },
  "camera-ready":    { disable: ["THE*"], stage: "final" },
  "all":             { disable: [] },
};
const STAGES = {
  draft:      { promote: [], demote: ["*"] },
  submission: { promote: [], demote: [] },
  final:      { promote: ["*"], demote: [] },
};

/* Venue packs, mirrored from mechcheck/venues/*.yaml.
   The page is one file and cannot read them off disk, so it carries a
   copy. The copy is GENERATED -- edit the YAML, then run
   `python scripts/sync-venues.py` -- and browser/test-engine.mjs compares
   the two pack by pack, so they cannot drift apart unnoticed.
   Each pack keeps its own `verified` date, `source_url` and the
   `uncertain` list of what could not be confirmed. */
const VENUES = {
  "aaai": {
    "name": "AAAI",
    "verified": "2026-09-21",
    "source_url": "https://aaai.org/conference/aaai/aaai-26/submission-instructions/",
    "anonymity": {
      "model": "double-anonymous",
      "note": "AAAI submissions are anonymous and must conform to the instructions for double-blind review. Anonymous submissions carry Anonymous Submission as the sole author with affiliations left empty, and the PDF metadata must be cleared with a metadata-cleaning tool before submitting."
    },
    "length": {
      "unit": "pages",
      "excludes": "references and the reproducibility checklist do not count",
      "note": "Submissions may consist of up to 7 pages of technical content plus additional pages solely for references and the reproducibility checklist."
    },
    "required_statements": [
      {
        "name": "reproducibility checklist",
        "severity": "warn",
        "pattern": "reproducibility checklist|reproducibility_checklist",
        "fix": "Authors must complete a reproducibility checklist at submission; its responses go in the PDF after the references and do not count towards the page limit."
      }
    ],
    "requires": {
      "ai_disclosure": false,
      "data_availability": false
    },
    "community": {
      "name": "machine learning",
      "min_references": 4,
      "venues": [
        "NeurIPS",
        "Neural Information Processing Systems",
        "ICLR",
        "Learning Representations",
        "ICML",
        "Machine Learning",
        "AAAI",
        "Artificial Intelligence",
        "IJCAI",
        "CVPR",
        "ICCV",
        "ECCV",
        "Computer Vision",
        "Pattern Recognition",
        "ACL",
        "EMNLP",
        "NAACL",
        "Computational Linguistics",
        "JMLR",
        "TPAMI",
        "TMLR",
        "KDD",
        "SIGIR",
        "WWW",
        "AISTATS",
        "COLT",
        "UAI",
        "CoRL",
        "RSS"
      ]
    },
    "uncertain": [
      "The document class and style package are not encoded: the submission instructions point at the AAAI-26 author kit for the template rather than naming a file, and a wrong name would report every conforming paper as wrong. Open the author kit and set document_class and required_packages yourself if you want those checked.",
      "The metadata-cleaning requirement is checked by ANON006, which reads the author out of the compiled PDF -- that needs a build (--build-dir).",
      "The page limit is recorded in the length note but deliberately NOT encoded as max_pages: the venue counts main text without references, and mechcheck counts pages in the whole compiled PDF, so enforcing it here would report conforming papers as over. Check the limit yourself.",
      "The community reference threshold (min_references) is not measured for this venue. CHI publishes the numbers behind its own -- accepted papers cite a median of 17 SIGCHI references, papers desk-rejected as out of scope a median of 0 -- and this pack reuses that shape by analogy. Treat VEN010 as a prompt to look, never as a measurement."
    ]
  },
  "assets": {
    "name": "ACM ASSETS",
    "verified": "2026-08-27",
    "source_url": "https://assets26.sigaccess.org/technical_papers.html",
    "document_class": "acmart",
    "bibliography_style": "ACM-Reference-Format",
    "class_options": {
      "submission": {
        "required": [
          "manuscript"
        ],
        "forbidden": [
          "sigconf"
        ]
      },
      "final": {
        "required": [
          "sigconf"
        ],
        "forbidden": [
          "review"
        ]
      }
    },
    "anonymity": {
      "model": "double-anonymous",
      "note": "Anonymise the paper, supplementary materials AND video figures. ASSETS explicitly asks you NOT to anonymise citations to your own prior work -- cite them in the third person instead."
    },
    "length": {
      "unit": "words",
      "min_words": 7500,
      "max_words": 10000,
      "excludes": "references do not count towards the word count",
      "note": "Full technical papers 7,500-10,000 words; short technical papers 4,000-5,000. Override rules.MET001 in mechcheck.yaml for a short paper."
    },
    "accessibility": {
      "descriptions_required": true,
      "note": "Submissions that are not accessible are desk-rejected, at review AND final stages."
    },
    "requires": {
      "ai_disclosure": true,
      "data_availability": true
    },
    "required_commands": [
      {
        "command": "ccsdesc",
        "why": "ACM requires CCS concepts"
      },
      {
        "command": "keywords",
        "why": "ACM templates expect keywords"
      }
    ],
    "filename_charset_strict": true,
    "rules": {
      "MET001": {
        "max_words": 10000,
        "min_words": 7500
      },
      "ACC002": {
        "min_words": 10
      }
    },
    "severity": {
      "ACC001": "error",
      "ACC002": "error",
      "ACC003": "error",
      "ACC005": "warn",
      "ACC006": "error"
    },
    "community": {
      "name": "SIGCHI/accessibility",
      "min_references": 4,
      "venues": [
        "CHI",
        "UIST",
        "CSCW",
        "DIS",
        "ASSETS",
        "MobileHCI",
        "IUI",
        "TEI",
        "UbiComp",
        "IMWUT",
        "CHI PLAY",
        "IDC",
        "VRST",
        "EICS",
        "CUI",
        "AutomotiveUI",
        "AutoUI",
        "TOCHI",
        "Human Factors in Computing Systems",
        "Computer-Supported Cooperative Work",
        "Computer Supported Cooperative Work",
        "User Interface Software",
        "Interacting with Computers",
        "Human-Computer Interaction",
        "Human Computer Interaction",
        "Human-Computer Studies",
        "SIGACCESS",
        "Accessible Computing",
        "TACCESS",
        "W4A",
        "Accessibility"
      ]
    },
    "uncertain": [
      "Short-paper limits (4,000-5,000 words) are not the default here. Override rules.MET001 if you are submitting a short paper.",
      "The exact definition of an accessible PDF at submission is set by the accessibility chairs; this pack checks alt text and PDF tagging, which is necessary but may not be sufficient.",
      "The community reference threshold (min_references) is not measured for this venue. CHI publishes the numbers behind its own -- accepted papers cite a median of 17 SIGCHI references, papers desk-rejected as out of scope a median of 0 -- and this pack reuses that shape by analogy. Treat VEN010 as a prompt to look, never as a measurement."
    ]
  },
  "autoui": {
    "name": "ACM AutomotiveUI",
    "verified": "2026-08-27",
    "source_url": "https://www.auto-ui.org/26/papers/",
    "document_class": "acmart",
    "bibliography_style": "ACM-Reference-Format",
    "class_options": {
      "submission": {
        "required": [
          "manuscript"
        ],
        "forbidden": [
          "sigconf"
        ]
      },
      "final": {
        "required": [
          "sigconf"
        ],
        "forbidden": [
          "review",
          "anonymous"
        ]
      }
    },
    "anonymity": {
      "model": "double-anonymous",
      "note": "Remove identifying information from the title/header area and from the document metadata; refer to your previous work in the third person."
    },
    "length": {
      "unit": "pages",
      "min_pages": 6,
      "max_pages": 13,
      "excludes": "references do not count towards the submission page limit; the camera-ready must be 12 pages or fewer INCLUDING references",
      "note": "Single-column (manuscript) format. All page elements other than references count."
    },
    "accessibility": {
      "descriptions_required": true
    },
    "requires": {
      "ai_disclosure": true,
      "data_availability": false
    },
    "required_commands": [
      {
        "command": "ccsdesc",
        "why": "ACM requires CCS concepts"
      },
      {
        "command": "keywords"
      }
    ],
    "filename_charset_strict": true,
    "rules": {
      "MET002": {
        "min_pages": 6,
        "max_pages": 13
      },
      "MET004": {
        "min_references": 20
      }
    },
    "community": {
      "name": "SIGCHI/automotive HCI",
      "min_references": 4,
      "venues": [
        "CHI",
        "UIST",
        "CSCW",
        "DIS",
        "ASSETS",
        "MobileHCI",
        "IUI",
        "TEI",
        "UbiComp",
        "IMWUT",
        "CHI PLAY",
        "IDC",
        "VRST",
        "EICS",
        "CUI",
        "AutomotiveUI",
        "AutoUI",
        "Automotive User Interfaces",
        "TOCHI",
        "Human Factors in Computing Systems",
        "Computer-Supported Cooperative Work",
        "Computer Supported Cooperative Work",
        "User Interface Software",
        "Interacting with Computers",
        "Human-Computer Interaction",
        "Human Computer Interaction",
        "Human-Computer Studies",
        "Transportation Research Part F",
        "Human Factors",
        "Accident Analysis",
        "Applied Ergonomics",
        "Intelligent Transportation"
      ]
    },
    "uncertain": [
      "The camera-ready limit (12 pages including references) differs from the submission limit (13 pages excluding references). For the camera-ready check run --stage final and set rules.MET002.max_pages to 12.",
      "The community reference threshold (min_references) is not measured for this venue. CHI publishes the numbers behind its own -- accepted papers cite a median of 17 SIGCHI references, papers desk-rejected as out of scope a median of 0 -- and this pack reuses that shape by analogy. Treat VEN010 as a prompt to look, never as a measurement."
    ]
  },
  "chi": {
    "name": "ACM CHI",
    "verified": "2026-08-27",
    "source_url": "https://chi2026.acm.org/chi-publication-formats/",
    "document_class": "acmart",
    "bibliography_style": "ACM-Reference-Format",
    "class_options": {
      "submission": {
        "required": [
          "manuscript",
          "review"
        ],
        "forbidden": [
          "sigconf"
        ]
      },
      "final": {
        "required": [
          "sigconf"
        ],
        "forbidden": [
          "review",
          "anonymous"
        ]
      }
    },
    "anonymity": {
      "model": "double-anonymous",
      "note": "CHI review is anonymous; acmart replaces the author block when the anonymous option is set."
    },
    "length": {
      "unit": "words",
      "max_words": 12000,
      "excludes": "references, figures and tables are not counted as main text",
      "note": "CHI has no page limit: length must be commensurate with the contribution. The chairs state that submissions above 12000 words are desk-rejected if the excessive length is not justified, so this is a threshold to be able to defend rather than a hard cap."
    },
    "accessibility": {
      "descriptions_required": true,
      "note": "ACM requires alt text for every figure and validates it in TAPS."
    },
    "requires": {
      "ai_disclosure": true,
      "data_availability": false
    },
    "required_commands": [
      {
        "command": "ccsdesc",
        "why": "ACM requires CCS concepts; TAPS rejects submissions without them"
      },
      {
        "command": "keywords",
        "why": "ACM templates expect keywords"
      }
    ],
    "filename_charset_strict": true,
    "forbidden_packages_fix": "TAPS compiles your sources itself and only supports its accepted package list: https://www.acm.org/publications/taps/accepted-latex-packages",
    "community": {
      "name": "SIGCHI/HCI",
      "min_references": 4,
      "venues": [
        "CHI",
        "UIST",
        "CSCW",
        "DIS",
        "ASSETS",
        "MobileHCI",
        "IUI",
        "TEI",
        "UbiComp",
        "IMWUT",
        "CHI PLAY",
        "IDC",
        "VRST",
        "EICS",
        "CUI",
        "AutomotiveUI",
        "AutoUI",
        "Automotive User Interfaces",
        "TOCHI",
        "Human Factors in Computing Systems",
        "Computer-Supported Cooperative Work",
        "Computer Supported Cooperative Work",
        "User Interface Software",
        "Interacting with Computers",
        "Human-Computer Interaction",
        "Human Computer Interaction",
        "Human-Computer Studies"
      ]
    },
    "rules": {
      "MET004": {
        "min_references": 25
      }
    },
    "uncertain": [
      "The 12000-word threshold is the one the chairs published; it is conditional on justification, not a hard cap, and mechchecks word count approximates their basis (references, captions and appendices excluded; abstract counted) rather than reproducing it. Check against your own texcount before acting on a near-miss.",
      "No page limit is encoded, because CHI states length should be commensurate with contribution rather than giving a number.",
      "The community reference threshold comes from the chairs own desk-reject figures (accepted papers cite a median of 17 SIGCHI references; papers rejected as out of scope a median of 0). It is a prompt to look, not a criterion anyone applies numerically."
    ]
  },
  "chiplay": {
    "name": "ACM CHI PLAY (PACM HCI GAMES)",
    "verified": "2026-09-21",
    "source_url": "https://chiplay.acm.org/2026/full-papers/",
    "document_class": "acmart",
    "bibliography_style": "ACM-Reference-Format",
    "class_options": {
      "submission": {
        "required": [
          "manuscript",
          "review",
          "anonymous"
        ],
        "forbidden": [
          "sigconf"
        ]
      },
      "final": {
        "forbidden": [
          "review",
          "anonymous"
        ]
      }
    },
    "anonymity": {
      "model": "double-anonymous",
      "note": "Use manuscript,review,anonymous. The anonymous option replaces the author block with ANONYMOUS AUTHOR(S); the submission must be anonymised whether or not that option is used."
    },
    "length": {
      "unit": "none",
      "excludes": "not applicable: no limit is imposed",
      "note": "No minimum or maximum length is imposed. Reviewers assess the contribution relative to the length, so a long paper has to earn it."
    },
    "accessibility": {
      "descriptions_required": true
    },
    "requires": {
      "ai_disclosure": true,
      "data_availability": false
    },
    "required_commands": [
      {
        "command": "ccsdesc",
        "why": "ACM requires CCS concepts; TAPS rejects submissions without them"
      },
      {
        "command": "keywords"
      }
    ],
    "filename_charset_strict": true,
    "community": {
      "name": "SIGCHI/HCI",
      "min_references": 4,
      "venues": [
        "CHI",
        "UIST",
        "CSCW",
        "DIS",
        "ASSETS",
        "MobileHCI",
        "IUI",
        "TEI",
        "UbiComp",
        "IMWUT",
        "CHI PLAY",
        "IDC",
        "VRST",
        "EICS",
        "CUI",
        "AutomotiveUI",
        "AutoUI",
        "Automotive User Interfaces",
        "TOCHI",
        "Human Factors in Computing Systems",
        "Computer-Supported Cooperative Work",
        "Computer Supported Cooperative Work",
        "User Interface Software",
        "Interacting with Computers",
        "Human-Computer Interaction",
        "Human Computer Interaction",
        "Human-Computer Studies"
      ]
    },
    "uncertain": [
      "No length limit is encoded because the track imposes none. Earlier cycles suggested a typical full paper is under about 8500 words; that is guidance from a previous year and is not enforced here.",
      "The community reference threshold (min_references) is not measured for this venue. CHI publishes the numbers behind its own -- accepted papers cite a median of 17 SIGCHI references, papers desk-rejected as out of scope a median of 0 -- and this pack reuses that shape by analogy. Treat VEN010 as a prompt to look, never as a measurement."
    ]
  },
  "cvpr": {
    "name": "CVPR",
    "verified": "2026-09-21",
    "source_url": "https://cvpr.thecvf.com/Conferences/2026/AuthorGuidelines",
    "document_class": "article",
    "required_packages": [
      {
        "package": "cvpr",
        "why": "the conference style; use \\usepackage[review]{cvpr} for the submission, which adds line numbers and hides the author block, and \\usepackage{cvpr} for the camera-ready"
      }
    ],
    "anonymity": {
      "model": "double-anonymous",
      "note": "Authors must not identify themselves in the acknowledgements (no co-worker or grant ID mentions) or in supplementary material (no institution names in videos), and must not link to sites that identify them. Papers that are not properly anonymised are rejected without review."
    },
    "length": {
      "unit": "pages",
      "excludes": "additional pages containing only cited references are allowed",
      "note": "Papers are limited to eight pages, including figures and tables, in the CVPR style. There is no limit on the length of the references section. Papers over the limit are rejected without review."
    },
    "requires": {
      "ai_disclosure": false,
      "data_availability": false
    },
    "community": {
      "name": "machine learning",
      "min_references": 4,
      "venues": [
        "NeurIPS",
        "Neural Information Processing Systems",
        "ICLR",
        "Learning Representations",
        "ICML",
        "Machine Learning",
        "AAAI",
        "Artificial Intelligence",
        "IJCAI",
        "CVPR",
        "ICCV",
        "ECCV",
        "Computer Vision",
        "Pattern Recognition",
        "ACL",
        "EMNLP",
        "NAACL",
        "Computational Linguistics",
        "JMLR",
        "TPAMI",
        "TMLR",
        "KDD",
        "SIGIR",
        "WWW",
        "AISTATS",
        "COLT",
        "UAI",
        "CoRL",
        "RSS"
      ]
    },
    "uncertain": [
      "The bibliography style is not encoded: the author kit ships its own bst but the guidelines do not name a required one.",
      "The review option is named in the packages why text but not enforced, because mechcheck checks which packages are loaded and not the options they carry.",
      "The page limit is recorded in the length note but deliberately NOT encoded as max_pages: the venue counts main text without references, and mechcheck counts pages in the whole compiled PDF, so enforcing it here would report conforming papers as over. Check the limit yourself.",
      "The community reference threshold (min_references) is not measured for this venue. CHI publishes the numbers behind its own -- accepted papers cite a median of 17 SIGCHI references, papers desk-rejected as out of scope a median of 0 -- and this pack reuses that shape by analogy. Treat VEN010 as a prompt to look, never as a measurement."
    ]
  },
  "iclr": {
    "name": "ICLR",
    "verified": "2026-09-21",
    "source_url": "https://iclr.cc/Conferences/2026/AuthorGuide",
    "document_class": "article",
    "bibliography_style": "iclr2026_conference",
    "required_packages": [
      {
        "package": "iclr2026_conference",
        "why": "the style file for this cycle, from github.com/ICLR/Master-Template; it is renamed every year"
      }
    ],
    "anonymity": {
      "model": "double-anonymous",
      "note": "Submissions are double blind: reviewers cannot see author names when conducting reviews, and authors cannot see reviewer names."
    },
    "length": {
      "unit": "pages",
      "excludes": "references and appendices do not count towards the limit",
      "note": "The main text is limited to 9 pages at submission and 10 at camera-ready. References are unlimited, and appendices may run as long as you like after the bibliography. Papers whose main text runs over are desk-rejected."
    },
    "requires": {
      "ai_disclosure": false,
      "data_availability": false
    },
    "community": {
      "name": "machine learning",
      "min_references": 4,
      "venues": [
        "NeurIPS",
        "Neural Information Processing Systems",
        "ICLR",
        "Learning Representations",
        "ICML",
        "Machine Learning",
        "AAAI",
        "Artificial Intelligence",
        "IJCAI",
        "CVPR",
        "ICCV",
        "ECCV",
        "Computer Vision",
        "Pattern Recognition",
        "ACL",
        "EMNLP",
        "NAACL",
        "Computational Linguistics",
        "JMLR",
        "TPAMI",
        "TMLR",
        "KDD",
        "SIGIR",
        "WWW",
        "AISTATS",
        "COLT",
        "UAI",
        "CoRL",
        "RSS"
      ]
    },
    "uncertain": [
      "The camera-ready limit (10 pages) differs from the submission limit (9). Neither is enforced here -- see the note below.",
      "The page limit is recorded in the length note but deliberately NOT encoded as max_pages: the venue counts main text without references, and mechcheck counts pages in the whole compiled PDF, so enforcing it here would report conforming papers as over. Check the limit yourself.",
      "The community reference threshold (min_references) is not measured for this venue. CHI publishes the numbers behind its own -- accepted papers cite a median of 17 SIGCHI references, papers desk-rejected as out of scope a median of 0 -- and this pack reuses that shape by analogy. Treat VEN010 as a prompt to look, never as a measurement."
    ]
  },
  "imwut": {
    "name": "ACM IMWUT (PACM IMWUT)",
    "verified": "2026-08-27",
    "source_url": "https://dl.acm.org/journal/imwut/author-guidelines",
    "document_class": "acmart",
    "bibliography_style": "ACM-Reference-Format",
    "class_options": {
      "submission": {
        "required": [
          "manuscript"
        ],
        "forbidden": [
          "sigconf"
        ]
      }
    },
    "anonymity": {
      "model": "unknown",
      "note": "Verify the current review model in the author guidelines; enable the anonymity checks with profile paper-anonymous if review is anonymous."
    },
    "length": {
      "unit": "none",
      "note": "IMWUT does not publish a hard page limit the way conferences do. Set rules.MET001/MET002 yourself if your cycle states one."
    },
    "accessibility": {
      "descriptions_required": true
    },
    "requires": {
      "ai_disclosure": true,
      "data_availability": false
    },
    "required_commands": [
      {
        "command": "ccsdesc"
      },
      {
        "command": "keywords"
      }
    ],
    "filename_charset_strict": true,
    "community": {
      "name": "SIGCHI/ubiquitous computing",
      "min_references": 4,
      "venues": [
        "CHI",
        "UIST",
        "CSCW",
        "DIS",
        "ASSETS",
        "MobileHCI",
        "IUI",
        "TEI",
        "UbiComp",
        "IMWUT",
        "CHI PLAY",
        "IDC",
        "VRST",
        "EICS",
        "CUI",
        "AutomotiveUI",
        "AutoUI",
        "TOCHI",
        "Human Factors in Computing Systems",
        "Computer-Supported Cooperative Work",
        "Computer Supported Cooperative Work",
        "User Interface Software",
        "Interacting with Computers",
        "Human-Computer Interaction",
        "Human Computer Interaction",
        "Human-Computer Studies",
        "Pervasive",
        "Wearable",
        "Internet of Things",
        "ISWC"
      ]
    },
    "uncertain": [
      "The final typeset format is a large single-column ACM journal format (acmlarge in some guidance, acmsmall in others). Confirm which the current template uses before the camera-ready.",
      "No length limit is encoded because none was confirmed.",
      "The anonymity model was not confirmed; the ANON rules stay off unless you select the paper-anonymous profile.",
      "The community reference threshold (min_references) is not measured for this venue. CHI publishes the numbers behind its own -- accepted papers cite a median of 17 SIGCHI references, papers desk-rejected as out of scope a median of 0 -- and this pack reuses that shape by analogy. Treat VEN010 as a prompt to look, never as a measurement."
    ]
  },
  "mobilehci": {
    "name": "ACM MobileHCI",
    "verified": "2026-09-21",
    "source_url": "https://mobilehci.acm.org/2026/submit/papers.html",
    "document_class": "acmart",
    "bibliography_style": "ACM-Reference-Format",
    "class_options": {
      "submission": {
        "required": [
          "manuscript",
          "review"
        ],
        "forbidden": [
          "sigconf"
        ]
      },
      "final": {
        "forbidden": [
          "review",
          "anonymous"
        ]
      }
    },
    "anonymity": {
      "model": "double-anonymous",
      "note": "Reviewing is double-anonymous: reviewers and authors are anonymous to each other. Use manuscript,review,anonymous for the submission."
    },
    "length": {
      "unit": "words",
      "min_words": 4000,
      "max_words": 12000,
      "excludes": "references and appendix do not count",
      "note": "Typical length is 4000 to 9000 words. Any length is allowed if the contribution is commensurate, but above 12000 words the conference may reject the paper if no justification is given."
    },
    "accessibility": {
      "descriptions_required": true
    },
    "requires": {
      "ai_disclosure": true,
      "data_availability": false
    },
    "required_commands": [
      {
        "command": "ccsdesc",
        "why": "ACM requires CCS concepts; TAPS rejects submissions without them"
      },
      {
        "command": "keywords"
      }
    ],
    "filename_charset_strict": true,
    "community": {
      "name": "SIGCHI/HCI",
      "min_references": 4,
      "venues": [
        "CHI",
        "UIST",
        "CSCW",
        "DIS",
        "ASSETS",
        "MobileHCI",
        "IUI",
        "TEI",
        "UbiComp",
        "IMWUT",
        "CHI PLAY",
        "IDC",
        "VRST",
        "EICS",
        "CUI",
        "AutomotiveUI",
        "AutoUI",
        "Automotive User Interfaces",
        "TOCHI",
        "Human Factors in Computing Systems",
        "Computer-Supported Cooperative Work",
        "Computer Supported Cooperative Work",
        "User Interface Software",
        "Interacting with Computers",
        "Human-Computer Interaction",
        "Human Computer Interaction",
        "Human-Computer Studies"
      ]
    },
    "rules": {
      "MET001": {
        "max_words": 12000,
        "min_words": 4000
      }
    },
    "uncertain": [
      "The 12000-word figure is a rejection threshold conditional on justification, not a hard cap, and mechchecks word count approximates the venues basis rather than reproducing it.",
      "The screen option appears in the venues own documentclass line; it is a rendering choice rather than a requirement, so it is not enforced here.",
      "The community reference threshold (min_references) is not measured for this venue. CHI publishes the numbers behind its own -- accepted papers cite a median of 17 SIGCHI references, papers desk-rejected as out of scope a median of 0 -- and this pack reuses that shape by analogy. Treat VEN010 as a prompt to look, never as a measurement."
    ]
  },
  "neurips": {
    "name": "NeurIPS",
    "verified": "2026-09-21",
    "source_url": "https://neurips.cc/Conferences/2026/MainTrackHandbook",
    "document_class": "article",
    "required_packages": [
      {
        "package": "neurips_2026",
        "why": "the only supported style file for this cycle; NeurIPS renames it every year, so an older one marks the paper as recycled"
      }
    ],
    "anonymity": {
      "model": "double-anonymous",
      "note": "All submissions must be anonymised and may not contain any identifying information that may violate the double-blind reviewing policy."
    },
    "length": {
      "unit": "pages",
      "excludes": "references, checklist and appendices do not count towards the nine pages",
      "note": "The main text of a submitted paper is limited to nine content pages, including all figures and tables. Papers over the limit are not reviewed."
    },
    "required_statements": [
      {
        "name": "NeurIPS paper checklist",
        "severity": "warn",
        "pattern": "paper checklist|neurips checklist|answer.{0,20}checklist",
        "fix": "Authors are required to complete the paper checklist included in the paper template; it goes after the references and does not count towards the page limit."
      }
    ],
    "requires": {
      "ai_disclosure": false,
      "data_availability": false
    },
    "community": {
      "name": "machine learning",
      "min_references": 4,
      "venues": [
        "NeurIPS",
        "Neural Information Processing Systems",
        "ICLR",
        "Learning Representations",
        "ICML",
        "Machine Learning",
        "AAAI",
        "Artificial Intelligence",
        "IJCAI",
        "CVPR",
        "ICCV",
        "ECCV",
        "Computer Vision",
        "Pattern Recognition",
        "ACL",
        "EMNLP",
        "NAACL",
        "Computational Linguistics",
        "JMLR",
        "TPAMI",
        "TMLR",
        "KDD",
        "SIGIR",
        "WWW",
        "AISTATS",
        "COLT",
        "UAI",
        "CoRL",
        "RSS"
      ]
    },
    "uncertain": [
      "The bibliography style is not encoded: the template ships a natbib setup but the handbook does not name a required bst, and guessing one would report conforming papers as wrong.",
      "Whether the checklist must appear in the submitted PDF or only in the submission form varies by cycle; VEN005 looks for it in the PDF and is a warning, not an error.",
      "The page limit is recorded in the length note but deliberately NOT encoded as max_pages: the venue counts main text without references, and mechcheck counts pages in the whole compiled PDF, so enforcing it here would report conforming papers as over. Check the limit yourself.",
      "The community reference threshold (min_references) is not measured for this venue. CHI publishes the numbers behind its own -- accepted papers cite a median of 17 SIGCHI references, papers desk-rejected as out of scope a median of 0 -- and this pack reuses that shape by analogy. Treat VEN010 as a prompt to look, never as a measurement."
    ]
  },
  "trf": {
    "name": "Transportation Research Part F (Elsevier)",
    "verified": "2026-08-27",
    "source_url": "https://www.sciencedirect.com/journal/transportation-research-part-f-traffic-psychology-and-behaviour/publish/guide-for-authors",
    "document_class": "elsarticle",
    "bibliography_style": "elsarticle-harv",
    "anonymity": {
      "model": "single-anonymous",
      "note": "Verify the review model for your submission type; TRF is not double-anonymous by default."
    },
    "length": {
      "unit": "none",
      "note": "No fixed limit; length is judged editorially."
    },
    "accessibility": {
      "descriptions_required": false
    },
    "requires": {
      "ai_disclosure": true,
      "data_availability": true
    },
    "required_statements": [
      {
        "name": "declaration of competing interest",
        "pattern": "declaration of (competing|conflicting) interest|conflicts? of interest|competing interests?",
        "severity": "error",
        "fix": "Add a Declaration of Competing Interest section, even if you declare none."
      },
      {
        "name": "CRediT author contribution statement",
        "pattern": "CRediT|author(ship)? contribution|conceptuali[sz]ation:|methodology:|writing . original draft",
        "severity": "warn",
        "fix": "Add a CRediT author statement listing each author and their roles."
      },
      {
        "name": "data availability statement",
        "pattern": "data availability|data are available|data will be made available|data cannot be shared",
        "severity": "error",
        "fix": "Add a Data Availability statement; Elsevier requires one for every submission."
      },
      {
        "name": "funding statement",
        "pattern": "funding|funded by|grant|no specific grant|financial support",
        "severity": "warn",
        "fix": "State the funding sources, or state that the work received none."
      },
      {
        "name": "highlights",
        "pattern": "highlights",
        "severity": "warn",
        "fix": "Elsevier requires a separate Highlights file of short bullet points. Check the current guide for the exact count and character limit."
      }
    ],
    "severity": {
      "POL005": "warn",
      "POL006": "warn",
      "POL007": "warn"
    },
    "community": {
      "name": "transport and human factors",
      "min_references": 3,
      "venues": [
        "Transportation Research Part F",
        "Transportation Research Part C",
        "Accident Analysis",
        "Human Factors",
        "Applied Ergonomics",
        "Ergonomics",
        "Safety Science",
        "Journal of Safety Research",
        "Traffic Injury Prevention",
        "IEEE Transactions on Intelligent",
        "AutomotiveUI",
        "AutoUI",
        "CHI",
        "Transport Policy",
        "Travel Behaviour"
      ]
    },
    "uncertain": [
      "The Highlights format (commonly 3-5 bullets of at most 85 characters each) could not be re-verified: the live guide for authors blocks automated fetching. Check the numbers before submitting.",
      "The exact bst/biblatex style name was not confirmed; elsarticle-harv is the usual APA-like Elsevier style but verify against the template you download.",
      "Structured-abstract and keyword-count requirements were not confirmed.",
      "The community reference threshold (min_references) is not measured for this venue. CHI publishes the numbers behind its own -- accepted papers cite a median of 17 SIGCHI references, papers desk-rejected as out of scope a median of 0 -- and this pack reuses that shape by analogy. Treat VEN010 as a prompt to look, never as a measurement."
    ]
  },
  "uist": {
    "name": "ACM UIST",
    "verified": "2026-09-21",
    "source_url": "https://uist.acm.org/2026/cfp/",
    "document_class": "acmart",
    "bibliography_style": "ACM-Reference-Format",
    "class_options": {
      "submission": {
        "required": [
          "sigconf",
          "review",
          "anonymous"
        ],
        "forbidden": [
          "manuscript"
        ]
      },
      "final": {
        "required": [
          "sigconf"
        ],
        "forbidden": [
          "review",
          "anonymous"
        ]
      }
    },
    "anonymity": {
      "model": "double-anonymous",
      "note": "Paper submissions are anonymous: authors must remove names and affiliations from the paper, the video and all supplementary material. The primary AC sees author identities; the secondary AC and external reviewers do not."
    },
    "length": {
      "unit": "pages",
      "excludes": "references and appendices do not count towards the limit",
      "note": "Standard papers are limited to 10 pages and short papers to 5, excluding references and appendices. Papers over the limit are desk-rejected."
    },
    "accessibility": {
      "descriptions_required": true
    },
    "requires": {
      "ai_disclosure": true,
      "data_availability": false
    },
    "required_commands": [
      {
        "command": "ccsdesc",
        "why": "ACM requires CCS concepts; TAPS rejects submissions without them"
      },
      {
        "command": "keywords"
      }
    ],
    "filename_charset_strict": true,
    "community": {
      "name": "SIGCHI/HCI",
      "min_references": 4,
      "venues": [
        "CHI",
        "UIST",
        "CSCW",
        "DIS",
        "ASSETS",
        "MobileHCI",
        "IUI",
        "TEI",
        "UbiComp",
        "IMWUT",
        "CHI PLAY",
        "IDC",
        "VRST",
        "EICS",
        "CUI",
        "AutomotiveUI",
        "AutoUI",
        "Automotive User Interfaces",
        "TOCHI",
        "Human Factors in Computing Systems",
        "Computer-Supported Cooperative Work",
        "Computer Supported Cooperative Work",
        "User Interface Software",
        "Interacting with Computers",
        "Human-Computer Interaction",
        "Human Computer Interaction",
        "Human-Computer Studies"
      ]
    },
    "uncertain": [
      "The bibliography style is the ACM Reference Format that acmart applies by default; the call does not name it explicitly.",
      "The page limit is recorded in the length note but deliberately NOT encoded as max_pages: the venue counts main text without references, and mechcheck counts pages in the whole compiled PDF, so enforcing it here would report conforming papers as over. Check the limit yourself.",
      "The community reference threshold (min_references) is not measured for this venue. CHI publishes the numbers behind its own -- accepted papers cite a median of 17 SIGCHI references, papers desk-rejected as out of scope a median of 0 -- and this pack reuses that shape by analogy. Treat VEN010 as a prompt to look, never as a measurement."
    ]
  }
};

/* ---- the project's own mechcheck.yaml -----------------------------------
   The same file the command line reads, parsed by the same restricted
   subset: two-space indent, `key: value`, `- item` lists, flow lists and
   the empty flow map. A project that disables a rule, silences an acronym
   or names its own vocabulary gets the same answer here as it does in CI --
   which was not true before, and a student who is told one thing by the
   page and another by CI stops believing both. */
const CONFIG_NAMES = ["mechcheck.yaml", "mechcheck.yml", ".mechcheck.yaml", ".mechcheck.yml"];

function yamlSplitFlow(inner) {
  const out = [];
  let buf = "", quote = null;
  for (const ch of inner) {
    if (quote) { buf += ch; if (ch === quote) quote = null; continue; }
    if (ch === "'" || ch === '"') { quote = ch; buf += ch; continue; }
    if (ch === ",") { out.push(buf); buf = ""; continue; }
    buf += ch;
  }
  if (buf) out.push(buf);
  return out.map(p => p.trim()).filter(p => p !== "");
}

function yamlScalar(raw) {
  const s = String(raw).trim();
  if (!s) return "";
  if (s.length >= 2 && s[0] === s[s.length - 1] && (s[0] === "'" || s[0] === '"')) return s.slice(1, -1);
  if (s.startsWith("[") && s.endsWith("]")) {
    const inner = s.slice(1, -1).trim();
    return inner ? yamlSplitFlow(inner).map(yamlScalar) : [];
  }
  if (s.startsWith("{") && s.endsWith("}")) {
    const inner = s.slice(1, -1).trim();
    const out = {};
    for (const part of inner ? yamlSplitFlow(inner) : []) {
      const at = part.indexOf(":");
      if (at !== -1) out[part.slice(0, at).trim().replace(/^['"]|['"]$/g, "")] = yamlScalar(part.slice(at + 1));
    }
    return out;
  }
  const low = s.toLowerCase();
  if (low === "true" || low === "yes" || low === "on") return true;
  if (low === "false" || low === "no" || low === "off") return false;
  // YAML's null tokens are null, ~ and empty; "none" is an ordinary word.
  if (low === "null" || low === "~") return null;
  if (/^[+-]?\d+$/.test(s)) return parseInt(s, 10);
  if (/^[+-]?\d+\.\d+$/.test(s)) return parseFloat(s);
  return s;
}

function yamlStripComment(line) {
  let out = "", quote = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) { out += ch; if (ch === quote) quote = null; continue; }
    if (ch === "'" || ch === '"') { quote = ch; out += ch; continue; }
    if (ch === "#" && (i === 0 || line[i - 1] === " " || line[i - 1] === "\t")) break;
    out += ch;
  }
  return out.replace(/\s+$/, "");
}

/** Split `key: value` outside quotes. The colon must end the line or be followed by a space. */
function yamlSplitKey(body) {
  let quote = null;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (quote) { if (ch === quote) quote = null; continue; }
    if (ch === "'" || ch === '"') { quote = ch; continue; }
    if (ch === ":" && (i + 1 === body.length || body[i + 1] === " " || body[i + 1] === "\t"))
      return [body.slice(0, i).trim().replace(/^['"]|['"]$/g, ""), body.slice(i + 1).trim()];
  }
  return null;
}

function yamlRows(text) {
  const rows = [];
  for (const raw of text.replace(/\r\n/g, "\n").split("\n")) {
    const line = yamlStripComment(raw.replace(/\t/g, "  "));
    if (!line.trim()) continue;
    rows.push([line.length - line.replace(/^ +/, "").length, line.trim()]);
  }
  return rows;
}

function yamlBlock(rows, i, indent) {
  if (i >= rows.length) return [{}, i];
  return rows[i][1].startsWith("- ") ? yamlSeq(rows, i, indent) : yamlMap(rows, i, indent);
}

function yamlMap(rows, i, indent) {
  const out = {};
  while (i < rows.length) {
    const [ind, body] = rows[i];
    if (ind < indent) break;
    if (ind > indent) { i++; continue; }         // stray over-indent: skip, never fail
    const kv = yamlSplitKey(body);
    if (!kv) { i++; continue; }
    const [key, value] = kv;
    if (value === "") {
      const child = i + 1;
      if (child < rows.length && rows[child][0] > ind) {
        const [parsed, next] = yamlBlock(rows, child, rows[child][0]);
        out[key] = parsed; i = next;
      } else { out[key] = {}; i++; }
    } else { out[key] = yamlScalar(value); i++; }
  }
  return [out, i];
}

function yamlSeq(rows, i, indent) {
  const out = [];
  while (i < rows.length) {
    const [ind, body] = rows[i];
    if (ind < indent || !body.startsWith("- ")) break;
    if (ind > indent) { i++; continue; }
    const item = body.slice(2).trim();
    const kv = /^['"[]/.test(item) ? null : yamlSplitKey(item);
    if (kv) {
      const entry = {};
      entry[kv[0]] = kv[1] ? yamlScalar(kv[1]) : {};
      i++;
      // further keys of the same mapping item, indented past the dash
      while (i < rows.length && rows[i][0] > indent && !rows[i][1].startsWith("- ")) {
        const sub = yamlSplitKey(rows[i][1]);
        if (sub) entry[sub[0]] = yamlScalar(sub[1]);
        i++;
      }
      out.push(entry);
    } else { out.push(yamlScalar(item)); i++; }
  }
  return [out, i];
}

/** Parse the subset. Never throws on malformed input; bad lines are skipped. */
function parseYamlSubset(text) {
  const rows = yamlRows(text);
  if (!rows.length) return {};
  const [value] = yamlBlock(rows, 0, rows[0][0]);
  return (value && typeof value === "object" && !Array.isArray(value)) ? value : {};
}

/** The project's configuration file among the dropped files, if it has one. */
function readProjectConfig(files) {
  // The project root only, as the command line reads it: a template folder's
  // own mechcheck.yaml must not switch the thesis profile on for the paper.
  const path = CONFIG_NAMES.find(name => files.has(name));
  if (!path) return null;
  try {
    return { path, data: parseYamlSubset(decodeText(files.get(path))) };
  } catch (err) {
    return { path, data: {}, error: String(err && err.message || err) };
  }
}

// ignore_paths, read as .gitignore reads a pattern (the same as
// mechcheck/config.py): `*` stays inside one directory, `**/` is any number of
// directories (none included), a trailing `/` means everything under it, and a
// pattern without a `/` matches the file name in any directory.
const DEFAULT_IGNORE_PATHS = ["build/**", "out/**", ".git/**", "**/node_modules/**", "**/__pycache__/**"];
const IGNORE_RE_CACHE = new Map();
function ignoreRegex(pattern) {
  const cached = IGNORE_RE_CACHE.get(pattern);
  if (cached) return cached;
  let p = String(pattern).trim().replace(/\\/g, "/");
  while (p.startsWith("./")) p = p.slice(2);
  if (p.endsWith("/")) p += "**";
  let out = "";
  for (let i = 0; i < p.length;) {
    if (p.startsWith("**/", i)) { out += "(?:.*/)?"; i += 3; }
    else if (p.startsWith("**", i)) { out += ".*"; i += 2; }
    else if (p[i] === "*") { out += "[^/]*"; i += 1; }
    else if (p[i] === "?") { out += "[^/]"; i += 1; }
    else { out += p[i].replace(/[.*+?^${}()|[\]\\/]/g, "\\$&"); i += 1; }
  }
  const rx = new RegExp("^(?:" + out + ")$");
  IGNORE_RE_CACHE.set(pattern, rx);
  return rx;
}
function pathIgnored(rel, patterns) {
  rel = String(rel).replace(/\\/g, "/");
  while (rel.startsWith("./")) rel = rel.slice(2);
  const name = rel.split("/").pop();
  for (const raw of patterns || []) {
    const pattern = String(raw).trim();
    if (!pattern) continue;
    const rx = ignoreRegex(pattern);
    if (rx.test(rel) || (!pattern.replace(/\/+$/, "").includes("/") && rx.test(name))) return true;
  }
  return false;
}

/** A key that must be a list, however the file spelled it. */
function asConfigList(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === "string" && value.trim() && value.trim() !== "[]") return [value.trim()];
  return [];
}

const isPlainObject = v => !!v && typeof v === "object" && !Array.isArray(v);

/* fnmatchcase, as the command line reads a pattern: * ? [abc] [!abc]. */
const GLOB_RE_CACHE = new Map();
function globMatch(value, pattern) {
  if (value === pattern) return true;
  let rx = GLOB_RE_CACHE.get(pattern);
  if (!rx) {
    let re = "^";
    for (let i = 0; i < pattern.length; i++) {
      const c = pattern[i];
      if (c === "*") re += ".*";
      else if (c === "?") re += ".";
      else if (c === "[" && pattern.indexOf("]", i + 2) > i) {
        const close = pattern.indexOf("]", i + 2);
        let body = pattern.slice(i + 1, close).replace(/\\/g, "\\\\");
        if (body[0] === "!") body = "^" + body.slice(1);
        re += "[" + body + "]";
        i = close;
      } else re += escapeRe(c);
    }
    rx = new RegExp(re + "$");
    GLOB_RE_CACHE.set(pattern, rx);
  }
  return rx.test(value);
}

/* What a document is assumed to be when nothing says otherwise: a paper
   being submitted to CHI. Mirrors DEFAULTS in mechcheck/config.py. A thesis
   picks the thesis profile, which turns the venue off with it. */
const DEFAULT_PROFILE = "paper";
const DEFAULT_STAGE = "submission";
const DEFAULT_VENUE = "chi";

class Config {
  /** ``options`` is what the person in front of the page chose; ``file`` is
      the project's mechcheck.yaml. An explicit choice wins over the file, so
      the page's own controls always mean what they say; everything the
      controls do not cover comes from the file. */
  constructor(options = {}, file = {}) {
    const pick = (key, fallback) =>
      (Object.prototype.hasOwnProperty.call(options, key) && options[key] !== undefined)
        ? options[key] : (file[key] !== undefined && file[key] !== null ? file[key] : fallback);
    const has = (o, k) => o && Object.prototype.hasOwnProperty.call(o, k) && o[k] !== undefined && o[k] !== null;
    const hasKey = (o, k) => o && Object.prototype.hasOwnProperty.call(o, k) && o[k] !== undefined;
    const profile = pick("profile", DEFAULT_PROFILE);
    const prof = PROFILES[profile] || {};
    this.file = isPlainObject(file) ? file : {};
    this.profile = profile;
    this.stage = has(options, "stage") ? options.stage
      : has(this.file, "stage") ? this.file.stage
      : (prof.stage || DEFAULT_STAGE);
    // A thesis is not submitted to a venue, so that profile turns the
    // default venue off; naming one explicitly still wins.
    // By key, not by truthiness: `venue: null` in a project's file is an
    // explicit "no venue" and has to beat the default. Order: what the
    // person chose, then the file, then the profile, then the default.
    this.venueKey = (hasKey(options, "venue") ? options.venue
      : hasKey(this.file, "venue") ? this.file.venue
      : hasKey(prof, "venue") ? prof.venue
      : DEFAULT_VENUE) || "";
    this.venue = this.venueKey ? (VENUES[this.venueKey] || {}) : {};
    this.language = pick("language", "en");
    this.anonymous = Boolean(has(options, "anonymous") ? options.anonymous
      : has(this.file, "anonymous") ? this.file.anonymous
      : prof.anonymous);
    this.disable = (prof.disable || []).concat(asConfigList(this.file.disable));
    this.enable = asConfigList(this.file.enable);
    this.severityOverrides = isPlainObject(this.file.severity) ? this.file.severity : {};
    this.ruleOptions = isPlainObject(this.file.rules) ? this.file.rules : {};
    this.terminology = asConfigList(this.file.terminology);
    // Files the rules that walk the project leave out (#6); a file the
    // document inputs is still read. A project's own list replaces the
    // default one, as every list in the file does.
    this.ignorePaths = Object.prototype.hasOwnProperty.call(this.file, "ignore_paths")
      ? asConfigList(this.file.ignore_paths) : DEFAULT_IGNORE_PATHS.slice();
  }
  /** Is this project-relative path one of the project's ignore_paths? */
  ignores(path) { return pathIgnored(path, this.ignorePaths); }
  enabled(id) {
    if (this.enable.some(p => globMatch(id, p))) return true;
    if (this.disable.some(p => globMatch(id, p))) return false;
    // `severity: {STY003: off}` is a way of saying "never report this".
    return parseSev(this.ownSeverity(id), SEV.warn) !== SEV_NEVER;
  }
  /* The project's `severity:` entry; an exact rule id beats a pattern,
     whatever order the file lists them in. */
  ownSeverity(id) {
    if (this.severityOverrides[id] !== undefined) return this.severityOverrides[id];
    for (const [pattern, value] of Object.entries(this.severityOverrides))
      if (globMatch(id, String(pattern))) return value;
    return undefined;
  }
  venueSeverity(id) {
    const map = this.venue.severity || {};
    if (map[id] !== undefined) return map[id];
    for (const [pattern, value] of Object.entries(map))
      if (globMatch(id, String(pattern))) return value;
    return undefined;
  }
  severityFor(id) {
    const rule = RULES_BY_ID[id];
    let base = rule ? rule.sev : SEV.warn;
    // The project's own file wins over the venue; the stage applies on top
    // of either, so a rule the project made an error blocks nothing in a draft.
    const own = this.ownSeverity(id);
    if (own !== undefined) base = parseSev(own, base);
    const vsev = this.venueSeverity(id);
    if (own === undefined && vsev !== undefined) base = parseSev(vsev, base);
    const stage = STAGES[this.stage] || STAGES.submission;
    if (stage.promote.some(p => globMatch(id, p)) && base >= SEV.warn) return SEV.error;
    if (stage.demote.some(p => globMatch(id, p)) && base >= SEV.warn) return SEV.info;
    return base;
  }
  option(id, key, fallback) {
    const mine = (this.ruleOptions[id] || {})[key];
    if (mine !== undefined) return mine;
    const v = ((this.venue.rules || {})[id] || {})[key];
    return v === undefined ? fallback : v;
  }
  venueField(...path) {
    let node = this.venue;
    for (const k of path) {
      if (!node || typeof node !== "object" || !(k in node)) return undefined;
      node = node[k];
    }
    return node;
  }
}
/* ===================== 4. The rules ====================================== */

const RULES = [];
const RULES_BY_ID = {};
function rule(spec) { RULES.push(spec); RULES_BY_ID[spec.id] = spec; }

const UNREFERENCED_LABEL_EXEMPT = new Set(["fig","figure","tab","table",
  "sec","subsec","subsubsec","section","chap","chapter","part","app","appendix"]);

const REF_CMDS = ["ref","cref","Cref","crefrange","Crefrange","autoref","vref","pageref","nameref","labelcref","subref","eqref"];
const CITE_CMDS = ["cite","citep","citet","citeauthor","citeyear","citeyearpar","citealp","citealt","citenum","parencite",
                   "textcite","autocite","footcite","nocite","citeA","shortcite","fullcite"];

/* ---- helpers shared by several rules ---- */
const wordsIn = s => s.split(/\s+/).filter(w => /[A-Za-zÀ-ÿ]/.test(w)).length;
/* Panels inside a float carry their own \caption and \label; those belong to
   the panel, not to the float. */
const SUB_ENVS = ["subfigure", "subfigure*", "subtable", "subtable*"];
const SUB_COMMANDS = [["subcaptionbox", 2], ["subfloat", 1]];
function topLevel(body, name) {
  const spans = [...SUB_ENVS.flatMap(n => parseEnvironments(body, n).map(e => [e.start, e.end])),
                 ...SUB_COMMANDS.flatMap(([n, k]) => parseCommands(body, n, k).map(c => [c.start, c.end]))];
  return parseCommands(body, name, 1).filter(c => {
    if (spans.some(([a, b]) => a <= c.start && c.start < b)) return false;
    // \subcaption{Left}\label{fig:a}: the label belongs to the panel.
    if (name !== "label") return true;
    const before = body.slice(0, c.start).trimEnd();
    return !parseCommands(body.slice(0, c.start), "subcaption", 1).some(s => s.end === before.length);
  });
}
function allLabels(env) { return parseCommands(env.body(), "label", 1).map(c => c.arg(0).trim()).filter(Boolean); }
function labelOf(env) { const l = topLevel(env.body(), "label"); return l.length ? l[l.length - 1].arg(0).trim() : null; }
function captionsOf(env) { return topLevel(env.body(), "caption"); }
function referencedLabels(p) {
  const out = new Set();
  for (const c of p.anyCommands(REF_CMDS, 1)) for (const k of c.arg(0).split(",")) { const t = k.trim(); if (t) out.add(t); }
  return out;
}
function closest(key, candidates, cutoff = 0.82) {
  const kl = key.toLowerCase();
  if (!kl.length) return null;
  let best = null, bestScore = 0;
  for (const c of candidates) {
    const cl = String(c).toLowerCase();
    if (!cl.length) continue;
    const minScore = Math.max(cutoff, bestScore);
    if ((2 * Math.min(kl.length, cl.length)) / (kl.length + cl.length) < minScore) continue;
    const s = ratio(kl, cl);
    if (s > bestScore) { bestScore = s; best = c; }
  }
  return bestScore >= cutoff ? best : null;
}
function mainTextSpan(ctx) {
  const p = ctx.project;
  let start = 0;
  const docs = p.environments("document");
  if (docs.length) start = docs[0].bodyStart;
  let end = p.text.length;
  for (const marker of ["printbibliography","bibliography","printbibheading","begin\\{thebibliography\\}","appendix"]) {
    const m = new RegExp("\\\\" + marker).exec(p.text.slice(start));
    if (m) end = Math.min(end, start + m.index);
  }
  return [start, end];
}
function wordCount(ctx) {
  if (ctx.cache.words !== undefined) return ctx.cache.words;
  const p = ctx.project;
  const [start, end] = mainTextSpan(ctx);
  const buf = p.prose.slice(start, end).split("");
  for (const env of p.floats()) {
    for (let i = Math.max(0, env.start - start); i < Math.min(buf.length, env.end - start); i++) buf[i] = " ";
  }
  ctx.cache.words = wordsIn(buf.join(""));
  return ctx.cache.words;
}
function pageCount(ctx) {
  if (ctx.cache.pages !== undefined) return ctx.cache.pages;
  let pages = null;
  if (ctx.pdfBytes) {
    const text = new TextDecoder("latin1").decode(ctx.pdfBytes.slice(0, 6e6));
    const counts = [...text.matchAll(/\/Count\s+(\d+)/g)].map(m => parseInt(m[1], 10));
    if (counts.length) pages = Math.max(...counts);
    else { const hits = (text.match(/\/Type\s*\/Page[^s]/g) || []).length; if (hits) pages = hits; }
  }
  if (pages === null && ctx.log) {
    const m = /Output written on .*?\((\d+) pages?/.exec(ctx.log);
    if (m) pages = parseInt(m[1], 10);
  }
  ctx.cache.pages = pages;
  return pages;
}
function isAnonymousStage(ctx) {
  if (ctx.config.anonymous) return true;
  if (ctx.project.documentclass().options.map(o => o.toLowerCase()).includes("anonymous")) return true;
  // The camera-ready version is not reviewed anonymously.
  if (ctx.config.stage === "final") return false;
  // A whole model, not a substring: "single-anonymous" names the authors.
  const model = String(ctx.config.venueField("anonymity", "model") || "").toLowerCase();
  return model.startsWith("double") || model.startsWith("triple") || model === "anonymous";
}
/* Environments acmart itself removes from an anonymous build. From the class:
       \if@ACM@anonymous
         \excludecomment{anonsuppress}
         \excludecomment{acks}
   Text inside them is not merely styled differently, it is not typeset at all,
   so a reviewer cannot see it. Reporting it would report the correct construct
   as a mistake, which teaches people to stop using it. */
const CLASS_SUPPRESSED_ENVS = ["acks", "anonsuppress"];
function classHidesAcks(ctx) {
  const dc = ctx.project.documentclass();
  return dc.cls.toLowerCase() === "acmart" &&
         dc.options.map(o => o.toLowerCase()).includes("anonymous");
}
function suppressedSpans(ctx) {
  if (!classHidesAcks(ctx)) return [];
  if (!ctx.cache.anonSuppressed) {
    ctx.cache.anonSuppressed = CLASS_SUPPRESSED_ENVS.flatMap(
      n => [...ctx.project.environments(n)].map(e => [e.start, e.end]));
  }
  return ctx.cache.anonSuppressed;
}
const isSuppressed = (ctx, at) => suppressedSpans(ctx).some(([s, e]) => at >= s && at < e);

function hasStudy(ctx) { return (ctx.project.prose.match(STUDY_SIGNALS) || []).length >= 3; }
const STUDY_SIGNALS = /\b(participants?|subjects?|respondents?|interviewees?|we recruited|sample of|between-subjects?|within-subjects?|user study|field study|survey|questionnaire)\b/gi;

/* ---- FIG: figures, tables, captions ---- */
const LABEL_PREFIX = { figure:["fig","figure"], "figure*":["fig","figure"], wrapfigure:["fig","figure"],
  sidewaysfigure:["fig","figure"], table:["tab","table"], "table*":["tab","table"], sidewaystable:["tab","table"],
  listing:["lst","listing","code"], algorithm:["alg","algo","algorithm"], "algorithm*":["alg","algo","algorithm"] };

rule({ id:"FIG001", title:"Float without a caption", cat:"floats", sev:SEV.warn,
  why:"A figure or table with no caption cannot be read on its own, and the list of figures will be wrong.",
  fix:"Add \\caption{...} inside the environment.",
  run(ctx){ for (const env of ctx.project.floats()) {
    if (env.name.startsWith("algorithm")) continue;
    if (captionsOf(env).length) continue;
    ctx.add("FIG001", `\\begin{${env.name}} has no \\caption`, { at: env.start, context: ctx.project.excerpt(env.start) });
  }}});

rule({ id:"FIG002", title:"Float without a label", cat:"floats", sev:SEV.warn,
  why:"Without a label the float cannot be referenced, so it will end up orphaned in the text.",
  fix:"Add \\label{fig:...} directly after the \\caption.",
  run(ctx){ for (const env of ctx.project.floats()) {
    if (allLabels(env).length) continue;
    ctx.add("FIG002", `\\begin{${env.name}} has no \\label`, { at: env.start, context: ctx.project.excerpt(env.start) });
  }}});

rule({ id:"FIG003", title:"Float never referenced in the text", cat:"floats", sev:SEV.warn,
  why:"Every figure and table must be discussed in the running text; an unreferenced float is either redundant or an oversight.",
  fix:"Refer to it (\\Cref{...}) where you discuss it, or delete the float.",
  run(ctx){ const refs = referencedLabels(ctx.project);
    for (const env of ctx.project.floats()) {
      const label = labelOf(env);
      // Referring to one panel ("Figure 3b") is referring to the figure.
      if (!label || allLabels(env).some(l => refs.has(l))) continue;
      ctx.add("FIG003", `${env.name} \`${label}\` is never referenced in the text`,
        { at: env.start, context: ctx.project.excerpt(env.start),
          fix: `Add a reference such as \\Cref{${label}} where you discuss it.` });
    }}});

rule({ id:"FIG004", title:"\\label before \\caption", cat:"floats", sev:SEV.error,
  why:"LaTeX numbers a label from the last counter step, so a label placed before its caption silently points at the wrong number.",
  fix:"Move \\label{...} to immediately after \\caption{...}.",
  run(ctx){ for (const env of ctx.project.floats()) {
    const body = env.body();
    const caps = topLevel(body, "caption"), labs = topLevel(body, "label");
    if (!caps.length || !labs.length || labs[0].start >= caps[0].start) continue;
    const off = env.bodyStart + labs[0].start;
    ctx.add("FIG004", `\\label comes before \\caption in this ${env.name}; the reference will show the wrong number`,
      { at: off, context: ctx.project.excerpt(off) });
  }}});

rule({ id:"FIG005", title:"Caption punctuation is inconsistent", cat:"floats", sev:SEV.info,
  why:"Caption punctuation is a house-style decision; being inconsistent about it looks careless.",
  fix:"End every caption with a period, or none of them.",
  run(ctx){ const caps = [];
    for (const env of ctx.project.floats()) for (const c of captionsOf(env)) {
      const b = c.arg(0).trim(); if (b) caps.push({ env, c, b });
    }
    if (caps.length < 3) return;
    const withPeriod = caps.filter(x => /[.!?]$/.test(x.b.trim())).length;
    const majority = withPeriod * 2 >= caps.length;
    for (const { env, c, b } of caps) {
      if (/[.!?]$/.test(b.trim()) === majority) continue;
      const off = env.bodyStart + c.start;
      ctx.add("FIG005", `caption punctuation differs from the other ${caps.length - 1} captions`,
        { at: off, context: b.slice(0, 80),
          fix: majority ? "End this caption with a period." : "Remove the trailing period." });
    }}});

rule({ id:"FIG006", title:"Label prefix does not match the float type", cat:"floats", sev:SEV.info,
  why:"fig:/tab: prefixes make cross-references readable and make a mismatched \\ref obvious at a glance.",
  fix:"Rename the label to the conventional prefix for its environment.",
  run(ctx){ for (const env of ctx.project.floats()) {
    const label = labelOf(env), prefixes = LABEL_PREFIX[env.name];
    if (!label || !prefixes || !label.includes(":")) continue;
    const prefix = label.split(":")[0].trim().toLowerCase();
    if (prefixes.includes(prefix)) continue;
    ctx.add("FIG006", `${env.name} is labelled \`${label}\` but the convention here is \`${prefixes[0]}:\``,
      { at: env.start, fix: `Rename to \`${prefixes[0]}:${label.split(":").slice(1).join(":")}\`.` });
  }}});

rule({ id:"FIG007", title:"Graphic without a width", cat:"floats", sev:SEV.info,
  why:"An \\includegraphics with no width or scale renders at the image's native size and silently overflows the text block.",
  fix:"Add [width=\\linewidth] or [width=0.8\\columnwidth].",
  run(ctx){ for (const c of ctx.project.commands("includegraphics", 1)) {
    const opts = c.opts.join(" ").toLowerCase();
    if (/width|height|scale|totalheight/.test(opts)) continue;
    ctx.add("FIG007", `\\includegraphics{${c.arg(0)}} has no width or scale`,
      { at: c.start, context: ctx.project.excerpt(c.start) });
  }}});

rule({ id:"FIG008", title:"Graphics file not found", cat:"floats", sev:SEV.error,
  why:"A missing image compiles to a black box on Overleaf and stops the build in CI.",
  fix:"Check the path, the extension and the capitalisation — Overleaf is case-sensitive, Windows is not.",
  run(ctx){
    for (const c of ctx.project.commands("includegraphics", 1)) {
      const name = c.arg(0).trim();
      if (!name || /#/.test(name) || isAbsolutePath(name)) continue;  // FIG015 reports absolute paths
      if (/\\/.test(name)) continue;                                  // built from a macro
      if (locateGraphic(ctx, name).status !== "missing") continue;  // found, or FIG012's case-only match
      ctx.add("FIG008", `graphics file \`${name}\` not found`,
        { at: c.start, context: ctx.project.excerpt(c.start),
          fix: "Fix the path, or add the missing file to the project you dropped in." });
    }}});

rule({ id:"FIG009", title:"Two floats share a caption", cat:"floats", sev:SEV.info,
  why:"Identical captions almost always mean a figure was duplicated and one copy never updated.",
  fix:"Give each float a caption describing what is specific to it.",
  run(ctx){ const seen = new Map();
    for (const env of ctx.project.floats()) for (const c of captionsOf(env)) {
      const key = c.arg(0).trim().toLowerCase().replace(/\s+/g, " ");
      if (key.length < 12) continue;
      const off = env.bodyStart + c.start;
      if (seen.has(key)) {
        const first = ctx.project.locate(seen.get(key));
        ctx.add("FIG009", `caption is identical to the one at ${first.file}:${first.line}`,
          { at: off, context: c.arg(0).slice(0, 80) });
      } else seen.set(key, off);
    }}});

rule({ id:"FIG010", title:"Table caption placed below the table", cat:"floats", sev:SEV.info,
  why:"Table captions go above the table and figure captions below it; mixing the two is a formatting slip reviewers notice.",
  fix:"Move \\caption above \\begin{tabular} for tables.",
  run(ctx){ for (const env of ctx.project.floats()) {
    if (!env.name.startsWith("table")) continue;
    const body = env.body();
    const caps = parseCommands(body, "caption", 1);
    if (!caps.length) continue;
    const tab = /\\begin\s*\{(?:tabular|tabularx|longtable|tabu)/.exec(body);
    if (!tab || caps[0].start < tab.index) continue;
    const off = env.bodyStart + caps[0].start;
    ctx.add("FIG010", "table caption is below the table", { at: off, context: caps[0].arg(0).slice(0, 70) });
  }}});

rule({ id:"FIG011", title:"Hard-coded float number in the text", cat:"floats", sev:SEV.warn,
  why:"A written-out 'Figure 3' stops matching the moment a float is inserted before it.",
  fix:"Replace with \\Cref{...} or \\ref{...}.",
  run(ctx){ const re = /\b(Figure|Fig\.|Table|Section|Sect\.|Chapter|Equation|Algorithm|Listing)\s*~?\s*(\d{1,2})(?![\d.])/gi;
    let m; while ((m = re.exec(ctx.project.prose)) !== null)
      ctx.add("FIG011", `hard-coded '${m[0].trim()}' instead of a cross-reference`,
        { at: m.index, context: ctx.project.excerpt(m.index) });
  }});

/* ---- REF: labels, references, citations ---- */
/* Every label definition, in document order: \label, and listings and minted,
   which take theirs as an option ([label=lst:x]). */
const OPTION_LABEL_HOST = /\\(?:begin\s*\{(?:lstlisting|minted)\}|lstinputlisting|inputminted)\s*\[/g;
const OPTION_LABEL = /(?:^|,)\s*label\s*=\s*\{?\s*([^,{}\]]+?)\s*\}?\s*(?=,|$)/g;
function labelDefinitions(project) {
  const out = project.commands("label", 1).map(c => ({ key: c.arg(0).trim(), start: c.start })).filter(d => d.key);
  for (const m of project.text.matchAll(OPTION_LABEL_HOST)) {
    const g = readGroup(project.text, m.index + m[0].length - 1, "[", "]");
    for (const lm of (g ? g.inner : "").matchAll(OPTION_LABEL)) out.push({ key: lm[1], start: m.index });
  }
  return out.sort((a, b) => a.start - b.start);
}

rule({ id:"REF001", title:"Reference to an undefined label", cat:"crossref", sev:SEV.error,
  why:"An undefined reference prints as '??' in the PDF — the most visible possible sloppiness.",
  fix:"Fix the typo, or add the missing \\label.",
  run(ctx){
    const labels = new Set(labelDefinitions(ctx.project).map(d => d.key));
    for (const c of ctx.project.anyCommands(REF_CMDS, 1)) for (const raw of c.arg(0).split(",")) {
      const key = raw.trim();
      if (!key || labels.has(key) || /[\\#]/.test(key)) continue;
      const near = closest(key, labels);
      ctx.add("REF001", `reference to undefined label \`${key}\`` + (near ? `. Did you mean \`${near}\`?` : ""),
        { at: c.start, context: ctx.project.excerpt(c.start),
          fix: near ? `Change it to \\ref{${near}}.` : `Define \\label{${key}} or correct the key.` });
    }}});

rule({ id:"REF002", title:"Label never referenced", cat:"crossref", sev:SEV.info,
  why:"A label nothing points at is dead weight — and often the sign of a cross-reference that was meant to exist.",
  fix:"Reference it, or delete the label.",
  run(ctx){ const refs = referencedLabels(ctx.project), seen = new Set();
    for (const c of labelDefinitions(ctx.project)) {
      const key = c.key;
      if (!key || refs.has(key) || seen.has(key)) continue;
      // Floats are covered by FIG003. Sectioning labels are exempt outright:
      // authors label sections so a reference *can* be made, and most never are.
      if (UNREFERENCED_LABEL_EXEMPT.has(key.split(":")[0].toLowerCase())) continue;
      seen.add(key);
      ctx.add("REF002", `label \`${key}\` is never referenced`, { at: c.start, context: ctx.project.excerpt(c.start) });
    }}});

rule({ id:"REF003", title:"Duplicate label", cat:"crossref", sev:SEV.error,
  why:"LaTeX keeps only the last definition, so every reference silently points at the wrong place.",
  fix:"Rename one of them.",
  run(ctx){ const first = new Map();
    for (const c of labelDefinitions(ctx.project)) {
      const key = c.key; if (!key) continue;
      if (!first.has(key)) { first.set(key, c.start); continue; }
      const at = ctx.project.locate(first.get(key));
      ctx.add("REF003", `label \`${key}\` is already defined at ${at.file}:${at.line}`,
        { at: c.start, context: ctx.project.excerpt(c.start) });
    }}});

rule({ id:"REF004", title:"Missing non-breaking space before a cross-reference", cat:"crossref", sev:SEV.info,
  why:"'Figure 7' must not break across a line; LaTeX only prevents that if you write the tie yourself.",
  fix:"Write Figure~\\ref{...} with a tilde.",
  run(ctx){ // REF008 covers the same text with better advice, so stand aside —
    // but only for the words it actually asks about. It says nothing about
    // "Section \ref", and a missing tie there is still a bad line break.
    const defer = ctx.config.enabled("REF008");
    const re = /\b(Figure|Fig\.|Table|Section|Sec\.|Chapter|Chap\.|Equation|Eq\.|Algorithm|Listing|Appendix)([ ]+)\\(ref|cref|Cref|autoref|eqref|vref)\b/g;
    let m; while ((m = re.exec(ctx.project.text)) !== null) {
      if (defer && autorefApplies(ctx, m[1])) continue;
      ctx.add("REF004", `use a non-breaking space: \`${m[1]}~\\${m[3]}\``,
        { at: m.index + m[1].length, context: ctx.project.excerpt(m.index) });
    }
  }});

rule({ id:"REF005", title:"Citation key not in the bibliography", cat:"crossref", sev:SEV.error,
  why:"An unresolved citation prints as '[?]' and the entry is missing from the reference list.",
  fix:"Add the entry to the .bib file, or fix the key.",
  run(ctx){ if (!ctx.bib.length) return;
    const keys = new Set(ctx.bib.map(e => e.key));
    for (const c of ctx.project.anyCommands(CITE_CMDS, 1)) for (const raw of c.arg(0).split(",")) {
      const key = raw.trim();
      // \nocite{*} adds every entry; it names no key.
      if (!key || key === "*" || keys.has(key) || key.includes("\\")) continue;
      const near = closest(key, keys);
      ctx.add("REF005", `citation key \`${key}\` is not in the bibliography` + (near ? `. Did you mean \`${near}\`?` : ""),
        { at: c.start, context: ctx.project.excerpt(c.start) });
    }}});

rule({ id:"REF006", title:"Bibliography entry never cited", cat:"crossref", sev:SEV.info,
  why:"Uncited entries bloat a .bib and hide the ones that matter; with biblatex they can also leak into the printed list.",
  fix:"Cite it or remove it — keeping a personal 'to read' .bib separate works well.",
  run(ctx){ if (!ctx.bib.length) return;
    for (const c of ctx.project.commands("nocite", 1)) if (c.arg(0).includes("*")) return;
    const cited = new Set();
    for (const c of ctx.project.anyCommands(CITE_CMDS, 1)) for (const k of c.arg(0).split(",")) { const t = k.trim(); if (t) cited.add(t); }
    for (const e of ctx.bib) {
      if (cited.has(e.key)) continue;
      ctx.add("REF006", `\`${e.key}\` is in the bibliography but never cited`,
        { file: e.file, line: e.line, context: e.title.slice(0, 70) });
    }}});

rule({ id:"REF007", title:"Inconsistent cross-reference commands", cat:"crossref", sev:SEV.info,
  why:"Mixing \\ref, \\autoref and \\Cref produces 'Figure 1', 'figure 1' and '1' in the same document.",
  fix:"Pick one (cleveref's \\Cref is the usual choice) and use it everywhere.",
  run(ctx){ const counts = {}, first = {};
    for (const n of ["ref","autoref","cref","Cref"]) {
      const c = ctx.project.commands(n, 1);
      if (c.length) { counts[n] = c.length; first[n] = c[0].start; }
    }
    const names = Object.keys(counts);
    if (names.length < 2) return;
    const dominant = names.reduce((a, b) => counts[a] >= counts[b] ? a : b);
    const minorTotal = names.filter(n => n !== dominant).reduce((s, n) => s + counts[n], 0);
    if (!minorTotal || minorTotal > counts[dominant]) return;
    for (const n of names) {
      if (n === dominant) continue;
      ctx.add("REF007", `document mostly uses \\${dominant} (${counts[dominant]}×) but \\${n} appears ${counts[n]}×`,
        { at: first[n], fix: `Convert the ${counts[n]} \\${n} to \\${dominant}.` });
    }}});

/* Words \autoref reproduces exactly, so writing them by hand is duplication.
   Only these: \autoref prints "Figure 1 and 2" for "Figures~\ref{a} and~\ref{b}",
   "Figure" for "Fig.", and hyperref's chapter name is lower case. */
const AUTOREF_EXACT = ["Figure", "Table", "Equation", "Part"];

/* Words \autoref would replace with a *different* one, so writing them by hand
   is a decision rather than a mistake. \autoref takes the word from the level
   of the thing labelled, not from the word you wrote: a \subsection prints
   "Subsection 3.2.1" where the convention is to write "Section" at every
   depth, a reference into the appendix prints "Chapter", and most setups
   define no autoref name at all for algorithms and listings. */
const AUTOREF_VARIES = ["Sections", "Section", "Sec\\.", "Subsection",
  "Appendix", "Algorithm", "Listing", "Figures", "Fig\\.", "Tables", "Chapter", "Chap\\.", "Eq\\."];

/* Longest first, so "Figures" is never read as "Figure" plus an "s". */
const AUTOREF_WORDS = [...AUTOREF_EXACT, ...AUTOREF_VARIES].sort((a, b) => b.length - a.length);
const AUTOREF_EXACT_PLAIN = new Set(AUTOREF_EXACT.map(w => w.replace(/\\/g, "")));
const PREFIXED_REF = new RegExp(
  "(?<![\\p{L}\\p{N}_])(" + AUTOREF_WORDS.join("|") + ")[ ~]+\\\\(ref|cref|Cref|autoref)\\b", "gu");

/* Would \autoref print exactly the word the author wrote? It is hyperref's,
   so without hyperref the advice would break the build. */
const autorefApplies = (ctx, word) =>
  (ctx.project.packages().has("hyperref") || ctx.project.documentclass().cls.toLowerCase() === "acmart")
  && (AUTOREF_EXACT_PLAIN.has(word) || !!ctx.config.option("REF008", "sections", false));

/* Capitalised words that are not surnames, so not a case for \citet. */
const NOT_A_NAME = new Set(["figure","fig","table","section","sec","chapter","equation","eq",
  "algorithm","listing","appendix","part","the","in","see","cf","and","for","with","this",
  "these","those","our","we","it","as","january","february","march","april","may","june",
  "july","august","september","october","november","december","acm","ieee","iso"]);

const NAME_BEFORE_CITE =
  /(?<![\p{L}\p{N}_])([A-Z][A-Za-z'’-]{1,})(\s+et\s+al\.|\s+and\s+[A-Z][A-Za-z'’-]{1,})?[ ~]*\\(cite|citep|citealp)\b/gu;

function textualCiteCommand(ctx) {
  const packages = ctx.project.packages();
  const cls = ctx.project.documentclass().cls.toLowerCase();
  if (packages.has("biblatex")) return "\\textcite";
  if (packages.has("natbib") || cls === "acmart") return "\\citet";
  return "";
}

rule({ id:"REF008", title:"Prefixed cross-reference where \\autoref would do", cat:"crossref", sev:SEV.warn,
  why:"Writing the word yourself means two places to keep in step, and it is the half that goes wrong: a table renumbered into a figure still reads 'Table'. \\autoref supplies the word from the label's own type.",
  fix:"Replace Figure~\\ref{x} with \\autoref{x}.",
  run(ctx){ PREFIXED_REF.lastIndex = 0;
    const text = ctx.project.text;
    let m; while ((m = PREFIXED_REF.exec(text)) !== null) {
      const word = m[1], cmd = m[2];
      // Writing the word twice is wrong whatever the house style, so the
      // \autoref and \cref branch below applies to every word. Only the advice
      // to *switch* to \autoref is limited to the words it reproduces.
      if (cmd === "ref" && !autorefApplies(ctx, word)) continue;
      // The argument is needed to rewrite the whole invocation, braces included.
      const group = readGroup(text, skipSpace(text, m.index + m[0].length));
      const key = group ? group.inner : null;
      const argEnd = group ? group.end : m.index + m[0].length;
      if (cmd === "ref") {
        ctx.add("REF008", `write \\autoref instead of '${word}~\\ref'`,
          { at: m.index, context: ctx.project.excerpt(m.index),
            fix: `Replace '${word}~\\ref{x}' with \\autoref{x}.`,
            edit: key ? ctx.editSpan(m.index, argEnd, `\\autoref{${key}}`,
                                     `${word}~\\ref{${key}} -> \\autoref{${key}}`) : null });
      } else {
        // cleveref and \autoref print the word themselves, so this prints it twice.
        ctx.add("REF008", `'${word}~\\${cmd}' prints the word twice — \\${cmd} supplies it already`,
          { at: m.index, context: ctx.project.excerpt(m.index),
            fix: `Delete '${word}~' and keep \\${cmd}{...}.`,
            edit: ctx.editSpan(m.index, m.index + word.length + 1, "", `delete '${word}~'`) });
      }
    }}});

rule({ id:"REF009", title:"Author name written out before \\cite", cat:"crossref", sev:SEV.warn,
  why:"'Colley et al. [12]' spells out a name the bibliography style can produce itself, so the two drift apart when the entry changes; a textual citation command keeps them in one place.",
  fix:"Replace 'Name et al.~\\cite{key}' with \\citet{key} (natbib/acmart) or \\textcite{key} (biblatex).",
  run(ctx){ const command = textualCiteCommand(ctx);
    const entries = new Map(ctx.bib.map(e => [e.key, e]));
    const includeSingle = ctx.config.option("REF009", "include_single_names", false);
    NAME_BEFORE_CITE.lastIndex = 0;
    let m; while ((m = NAME_BEFORE_CITE.exec(ctx.project.text)) !== null) {
      const name = m[1];
      if (NOT_A_NAME.has(name.toLowerCase())) continue;
      const rest = (m[2] || "").trim();
      if (!rest && !includeSingle) continue;
      // ALL-CAPS before a citation is an acronym (VR, ANOVA, ADMS), not a surname.
      if (name === name.toUpperCase()) continue;
      const shown = (name + " " + rest).trim();
      const advice = command
        ? `Replace '${shown}~\\${m[3]}{key}' with ${command}{key}.`
        : "Load natbib (or biblatex) to get a textual citation command, then use \\citet{key}.";
      const group = readGroup(ctx.project.text, skipSpace(ctx.project.text, m.index + m[0].length));
      const key = group ? group.inner : null;
      const argEnd = group ? group.end : m.index + m[0].length;
      // "Unity and Blender~\cite{a}" is two products, not two authors. When the
      // bibliography shows the name is not an author, this is not a case; when
      // it cannot show either way, report it but rewrite nothing.
      const surnames = new Set((key || "").split(",").map(k => entries.get(k.trim())).filter(Boolean)
        .flatMap(e => e.authorSurnames().map(s => s.toLowerCase())));
      const verified = surnames.has(name.toLowerCase());
      if (surnames.size && !verified) continue;
      ctx.add("REF009", `'${shown}~\\${m[3]}' writes out a name the citation style can produce`,
        { at: m.index, context: ctx.project.excerpt(m.index), fix: advice,
          edit: (command && key && verified && !key.includes(","))
            ? ctx.editSpan(m.index, argEnd, `${command}{${key}}`,
                           `${shown}~\\${m[3]}{${key}} -> ${command}{${key}}`)
            : null });
    }}});

/* ---- ABB: abbreviations ---- */
const ABB_COMMON = new Set(["AI","API","CPU","GPU","CSV","PDF","HTML","HTTP","HTTPS","URL","USB","RAM","ROM",
  "OS","PC","ID","IT","UK","USA","US","EU","GDPR","ISO","IEEE","ACM","CHI","DOI","FAQ","README","GPS","LED","PIN","RGB",
  "SQL","XML","JSON","YAML","OK","TV","3D","2D","1D","AM","PM","CI","CD","IRB","ANOVA","SD","SE","RQ","LLM",
  "ML","DL","NLP","TODO","FIXME","XXX","TBD","HACK","NOTE",
  "NASA","HCI","VR","AR","XR","MR","UI","UX","HMD","GB","MB","TB","KB",
  "HZ","FPS","SUS","TLX","IQR","SPSS",
  // Names of technologies, formats and standards. These work as proper nouns:
  // nobody writes "User Datagram Protocol (UDP)", and a reader who does not
  // recognise the name is not helped by the expansion either. Domain jargon
  // does not belong here however ubiquitous it is inside its field — ADAS,
  // eHMI and LSTM are what an outside examiner stumbles over, which is the
  // reason ABB004 exists. Only runs of 2–9 capitals reach this rule, so
  // IPv6, MP4, Wi-Fi and PCIe need no entry.
  "TCP","UDP","IP","FTP","SFTP","SSH","SMTP","IMAP","DNS","DHCP","TLS","SSL",
  "VPN","LAN","WAN","WLAN","MQTT","REST","SOAP","RPC","CDN","NAT","OSI",
  "ICMP","ARP","SIP","RTP","URI","URN","NFC","RFID","BLE","GSM","LTE",
  "CSS","XHTML","TSV","TOML","PNG","JPEG","GIF","SVG","TIFF","BMP","WAV","AVI",
  "MOV","MKV","ZIP","TAR","ASCII","UTF","RDF","EPS",
  "SSD","HDD","HDMI","VGA","DVI","PCI","SATA","TPU","LCD","OLED","DPI",
  "PPI","RGBA","CMYK","HSV",
  "SDK","IDE","GUI","CLI","VM","JVM","JDK","JRE","UML",
  "IEC","ANSI","IETF","RFC","NIST","DIN","SAE","ITU","ISBN","ISSN","ORCID","APA"]);
// \w is ASCII-only in JavaScript, even with the u flag, but it matches every
// Unicode letter and digit in Python. [\p{L}\p{N}_] matches what Python's \w does.
/* Up to eight words directly before a parenthesised abbreviation. The first
   word may be in lower case, as in "restricted maximum likelihood (REML)".
   minimalExpansion drops the leading words that give no letter. The
   parentheses may go on after a semicolon or comma, as in "Car Learning to
   Act (CARLA; Dosovitskiy et al., 2017)". That rest is the tail. */
const ABB_DEF = /(?<![\p{L}\p{N}_-])([A-Za-z][\p{L}\p{N}_-]*(?:[ -][A-Za-z][\p{L}\p{N}_-]*){0,7})\s*\(([A-Z][A-Za-z]{1,9}s?)([;,][^()]*)?\)/gu;
const ABB_USE = /(?<![\p{L}\p{N}_\\])([A-Z]{2,9})(?:s|es)?(?![\p{L}\p{N}_])/gu;
/* A Creative Commons licence name: 'CC BY 4.0', 'CC BY-NC-SA' or the SPDX id
   'CC-BY-3.0-IGO'. Its parts name licence terms, which a reader does not need
   expanded. 'CC0' never reaches the rule, because a digit follows the capitals. */
const ABB_CC_LICENCE = /(?<![\p{L}\p{N}_-])CC[ \t~-]+(?:BY|NC|ND|SA)(?:[ \t~-]+(?:BY|NC|ND|SA))*(?:[ \t~-]+[0-9]+(?:\.[0-9]+)*(?:-[A-Z]{2,3})?)?(?![\p{L}\p{N}_])/gu;
const NOT_ACRONYM = /^(?:[IVXLCDM]+|[A-Z]|\d+[A-Z]*|[A-Z]{2}\d+)$/;
// Where a CamelCase word divides: between a lower-case letter or digit and a
// capital ("Open|Street|Map"), and before the last capital of a run that
// starts a word of its own ("HTTP|Server"). The second case needs two
// lower-case letters after the capital, so an acronym with a plural s ("APIs")
// stays whole. An "es" plural ("OSes") divides, which only adds an initial.
const ABB_CAMEL = /(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z]{2})/g;

function abbManaged(ctx) {
  const pkgs = ctx.project.packages();
  return ["acronym","glossaries","glossaries-extra","acro","nomencl","abbrevs"].some(p => pkgs.has(p));
}
/** First letter of each word, and of each part of a CamelCase word. */
function abbInitials(words) {
  return abbParts(words).map(w => w[0]).join("");
}
/** Words of an expansion. Spaces, hyphens and CamelCase boundaries divide them. */
function abbParts(words) {
  return words.replace(ABB_CAMEL, " ").replace(/-/g, " ").split(/\s+/).filter(Boolean);
}
/** Shortest trailing run of words that still yields the acronym. */
function minimalExpansion(expansion, acronym) {
  const words = expansion.split(" ");
  // From the shortest suffix upwards: the other direction always matches the
  // whole string first and trims nothing.
  for (let start = words.length - 1; start >= 0; start--) {
    const candidate = words.slice(start).join(" ");
    if (abbSpells(candidate, acronym))
      return { expansion: candidate, trimmed: expansion.length - candidate.length };
  }
  return { expansion, trimmed: 0 };
}

function initialsMatch(initials, acronym) {
  const a = acronym.toUpperCase(), i = initials.toUpperCase().replace(/[^A-Z]/g, "");
  if (i === a) return true;
  let idx = 0;
  for (const ch of a) { idx = i.indexOf(ch, idx); if (idx === -1) return false; idx++; }
  return a.length >= 2;
}
/* Whether the words of an expansion give the acronym, in order. Initials may
   skip words: "Level of Automation" gives LoA. A word may also give a run of
   letters from its start: "REstricted Maximum Likelihood" gives REML, and
   "ANalysis of COVAriance" gives ANCOVA. */
function abbSpells(expansion, acronym) {
  if (initialsMatch(abbInitials(expansion), acronym)) return true;
  const target = acronym.toUpperCase();
  if (target.length < 2) return false;
  // The positions in the acronym that the words so far can reach. A word
  // gives nothing, or a run from its start that continues the acronym.
  const reached = new Set([0]);
  for (const part of abbParts(expansion)) {
    const word = part.toUpperCase();
    for (const j of [...reached])
      for (let k = 0; k < word.length && j + k < target.length && word[k] === target[j + k]; k++)
        reached.add(j + k + 1);
    if (reached.has(target.length)) return true;
  }
  return false;
}
function abbDefinitions(ctx) {
  if (ctx.cache.abb) return ctx.cache.abb;
  const found = new Map();
  ABB_DEF.lastIndex = 0;
  let m;
  while ((m = ABB_DEF.exec(ctx.project.prose)) !== null) {
    const acronym = m[2].trim();
    const expansion = m[1].split(/\s+/).filter(Boolean).join(" ");
    // A lower-case s after a capital is a plural: LLMs, IoUs, LoAs.
    const plural = /[A-Z]s$/.test(acronym);
    const core = plural ? acronym.slice(0, -1) : acronym;
    if (!abbSpells(expansion, core)) continue;
    // Keep only the words that actually produce the acronym: the pattern
    // allows stop-words, so "Later the Automated Driving System (ADS)" would
    // otherwise count "Later the" as part of the term -- and the auto-fix
    // deletes the matched span.
    const trim = minimalExpansion(expansion, core);
    const key = core.toUpperCase();
    if (!found.has(key)) found.set(key, []);
    found.get(key).push({ at: m.index + m[0].lastIndexOf("("), expansion: trim.expansion,
                          start: m.index + trim.trimmed, end: m.index + m[0].length,
                          asWritten: acronym, tail: (m[3] || "").replace(/^[;,]/, "").trim() });
  }
  ctx.cache.abb = found;
  return found;
}
/** `asWritten` without a plural s: "IoU" for the key "IOU". */
function abbCore(key, asWritten) { return asWritten.slice(0, key.length); }
/** The abbreviation as its first definition writes it. */
function abbSpelling(key, occ) { return abbCore(key, occ[0].asWritten); }

rule({ id:"ABB001", title:"Abbreviation introduced more than once", cat:"language", sev:SEV.warn,
  why:"An abbreviation is taught once, at first use. A second 'Automated Driving System (ADS)' fifty pages later tells the reader you lost track of your own document.",
  fix:"Keep the first definition, delete the later ones.",
  run(ctx){ if (abbManaged(ctx)) return;
    // The abstract is read on its own, so introducing an abbreviation again in
    // the body is not a second definition (and the fix deleted the body's).
    const abstract = ctx.project.environments("abstract").map(e => [e.start, e.end]);
    for (const [acronym, all] of abbDefinitions(ctx)) {
      const body = all.filter(o => !abstract.some(([a, b]) => a <= o.at && o.at < b));
      const occ = body.length < all.length ? body : all;
      if (occ.length < 2) continue;
      const first = ctx.project.locate(occ[0].at);
      for (const o of occ.slice(1)) {
        const shown = abbCore(acronym, o.asWritten);
        // A citation or note after the abbreviation stays in its parentheses.
        const short = o.tail ? `${o.asWritten} (${o.tail})` : o.asWritten;
        ctx.add("ABB001", `\`${shown}\` was already introduced at ${first.file}:${first.line}`,
          { at: o.at, context: `${o.expansion} (${shown})`,
            fix: `Delete this expansion and write just \`${shown}\`.`,
            edit: ctx.editSpan(o.start, o.end, short,
                               `${o.expansion} (${o.asWritten}) -> ${short}`) });
      }
    }}});

function abbUses(ctx) {
  if (ctx.cache.abbUses) return ctx.cache.abbUses;
  const uses = new Map();
  const prose = ctx.project.prose;
  const licences = [...prose.matchAll(ABB_CC_LICENCE)].map(l => [l.index, l.index + l[0].length]);
  ABB_USE.lastIndex = 0;
  let m;
  while ((m = ABB_USE.exec(prose)) !== null) {
    const at = m.index;
    if (licences.some(([a, b]) => a <= at && at < b)) continue;
    const k = m[1].toUpperCase();
    if (!uses.has(k)) uses.set(k, []);
    uses.get(k).push(m.index);
  }
  // A defined abbreviation with lower-case letters (IoU, LoA, MuJoCo) is never
  // an all-caps token, so it is looked up by the spelling of its definition.
  // Undefined mixed-case names (IPv6, NoSQL) stay outside ABB004.
  for (const [key, occ] of abbDefinitions(ctx)) {
    const spellings = [...new Set(occ.map(o => abbCore(key, o.asWritten)))].filter(s => s !== key).sort();
    if (!spellings.length) continue;
    const pattern = new RegExp("(?<![\\p{L}\\p{N}_\\\\])(?:" + spellings.map(escapeRe).join("|")
                               + ")(?:s|es)?(?![\\p{L}\\p{N}_])", "gu");
    const offsets = [...prose.matchAll(pattern)].map(x => x.index);
    if (offsets.length) uses.set(key, [...(uses.get(key) || []), ...offsets].sort((a, b) => a - b));
  }
  ctx.cache.abbUses = uses;
  return uses;
}

rule({ id:"ABB002", title:"Abbreviation used before it is introduced", cat:"language", sev:SEV.warn,
  why:"A reader meeting 'ADS' before its expansion has to guess or search.",
  fix:"Move the definition to the first use, or expand it there.",
  run(ctx){ if (abbManaged(ctx)) return;
    const defs = abbDefinitions(ctx);
    if (!defs.size) return;
    const uses = abbUses(ctx);
    for (const [acronym, occ] of defs) {
      if (ABB_COMMON.has(acronym)) continue;
      const defineAt = Math.min(...occ.map(o => o.start));
      const positions = uses.get(acronym);
      if (!positions || positions[0] >= defineAt) continue;
      const firstUse = positions[0];
      const at = ctx.project.locate(defineAt);
      ctx.add("ABB002", `\`${abbSpelling(acronym, occ)}\` is used here but only introduced later, at ${at.file}:${at.line}`,
        { at: firstUse, context: ctx.project.excerpt(firstUse) });
    }}});

rule({ id:"ABB003", title:"Abbreviation introduced but never used", cat:"language", sev:SEV.info,
  why:"Introducing an abbreviation you then never use costs the reader effort for nothing.",
  fix:"Drop the parenthesised abbreviation and keep writing the term in full.",
  run(ctx){ if (abbManaged(ctx)) return;
    const defs = abbDefinitions(ctx);
    if (!defs.size) return;
    const uses = abbUses(ctx);
    const minUses = Number(ctx.config.option("ABB003", "min_uses", 2)) || 2;
    for (const [acronym, occ] of defs) {
      const count = (uses.get(acronym) || []).length;
      if (count >= minUses) continue;
      const shown = abbSpelling(acronym, occ);
      ctx.add("ABB003", `\`${shown}\` is introduced but then used ${Math.max(0, (count || 1) - 1)} time(s)`,
        { at: occ[0].at, context: `${occ[0].expansion} (${shown})` });
    }}});

rule({ id:"ABB004", title:"Abbreviation used without ever being introduced", cat:"language", sev:SEV.info,
  why:"Field-specific abbreviations that were never expanded are the commonest reason an outside examiner stumbles.",
  fix:"Expand it at first use, or add it to the ignore list.",
  run(ctx){ if (abbManaged(ctx)) return;
    const defs = abbDefinitions(ctx);
    const ignore = new Set([...ABB_COMMON, ...(ctx.ignoreAcronyms || [])]);
    for (const [token, positions] of abbUses(ctx)) {
      if (defs.has(token) || ignore.has(token) || NOT_ACRONYM.test(token)) continue;
      ctx.add("ABB004", `\`${token}\` is used but never introduced`,
        { at: positions[0], context: ctx.project.excerpt(positions[0]),
          fix: `Write it out at first use: Full Term (${token}).` });
    }}});

rule({ id:"ABB005", title:"Same abbreviation, different expansions", cat:"language", sev:SEV.warn,
  why:"Two expansions of one abbreviation means either a typo or two different concepts sharing a name.",
  fix:"Settle on one expansion, or rename one of the concepts.",
  run(ctx){ if (abbManaged(ctx)) return;
    for (const [acronym, occ] of abbDefinitions(ctx)) {
      const variants = new Map();
      for (const o of occ) {
        const key = o.expansion.toLowerCase().replace(/[^a-z ]/g, "").trim();
        if (!variants.has(key)) variants.set(key, o);
      }
      if (variants.size < 2) continue;
      const list = [...variants.values()];
      const shown = abbSpelling(acronym, occ);
      ctx.add("ABB005", `\`${shown}\` is expanded as both "${list[0].expansion}" and "${list[1].expansion}"`,
        { at: list[1].at, context: `${list[1].expansion} (${shown})` });
    }}});

/* ---- STY: source-level writing mechanics ---- */
const US_UK = [["behavior","behaviour"],["color","colour"],["modeling","modelling"],["analyze","analyse"],
  ["organization","organisation"],["visualization","visualisation"],["center","centre"],["labeled","labelled"],
  ["traveled","travelled"],["recognize","recognise"],["customization","customisation"],["defense","defence"],
  ["fulfill","fulfil"],["judgment","judgement"],["license","licence"]];

function buildUsUkMatcher() {
  const byStem = new Map();
  const stemPat = w => {
    if (w === "fulfill") return "fulfill(?:s|ments?)?(?![\\p{L}\\p{N}_])";
    if (w === "fulfil") return "fulfil(?:s|ments?)?(?![\\p{L}\\p{N}_])";
    return escapeRe(w) + "[\\p{L}\\p{N}_]*";
  };
  for (const [us, uk] of US_UK) {
    byStem.set(us, ["us", uk]);
    byStem.set(uk, ["uk", us]);
  }
  const branches = [];
  for (const [us, uk] of US_UK) {
    if (us === "fulfill") {
      branches.push(stemPat(us), stemPat(uk));
      continue;
    }
    let k = 0;
    while (k < us.length && k < uk.length && us[k] === uk[k]) k++;
    if (k >= 3) {
      branches.push(`${escapeRe(us.slice(0, k))}(?:${escapeRe(us.slice(k))}|${escapeRe(uk.slice(k))})[\\p{L}\\p{N}_]*`);
    } else {
      branches.push(stemPat(us), stemPat(uk));
    }
  }
  return { re: new RegExp("(?<![\\p{L}\\p{N}_])(?:" + branches.join("|") + ")", "giu"), byStem };
}
const US_UK_MATCHER = buildUsUkMatcher();
const STY_CAMEL_CASE = /[a-z][A-Z]/;
const STY_QUOTE_RE = /(?<![\\=])"/g;
const STY_SPACE_PUNCT_RE = /(?<=[\p{L}\p{N}_)\}])[ \t]+([,.;:!?])(?=[ \t]|$)/gu;
const STY_CITE_GLUE_RE = /[A-Za-z0-9)]\\(cite|citep|citet|autocite|parencite)\b/g;
const STY_RANGE_RE = /(?<![\d\-:.,])(\d{1,4})\s?-\s?(\d{1,4})(?![\d\-:])/g;
const STY_CONTRACTION_RE = /(?<![\p{L}\p{N}_])((?:do(?:es)?|did|ca|wo|is|are|was|were|has|have|could|should|would)n't|(?:it|there|that|let)'s|(?:we|they)'re|we've)(?![\p{L}\p{N}_])/giu;
const STY_FIG_LONG_RE = /(?<![\p{L}\p{N}_])Figures?(?![\p{L}\p{N}_])/gu;
const STY_FIG_SHORT_RE = /(?<![\p{L}\p{N}_])Figs?\./gu;
const STY_COMMA_RE = /(?<![\p{L}\p{N}_])(e\.g\.|i\.e\.|cf\.|et al\.)(?![,)\\])\s/gu;
const STY_SENTENCE_RE = /[^.!?]+(?:[.!?]|$)/g;
const STY_MID_SENTENCE_END_RE = /[.!?:;}\]%\\,-]$|\\[)\]]$|[.!?](?:\\rq){1,2}$/;
const STY_MID_SENTENCE_CMD_RE = /\\(item|end|begin|section|subsection|subsubsection|chapter|paragraph|caption|label)/;
const STY_PERCENT_RE = /\d\s*%(?!\s*mechcheck)/;
/* German articles repeat by grammar: "Die Personen, die die Aufgabe gelöst haben". */
const DOUBLE_OK = new Set(["had","that","long","sehr","die","das","der","den","dem"]);

rule({ id:"STY001", title:"Unfinished-work marker left in the text", cat:"style", sev:SEV.error,
  why:"A TODO that reaches a supervisor or a reviewer costs more credibility than the missing content would have.",
  fix:"Resolve it, or move it to your issue tracker.",
  run(ctx){
    // In capitals only: "we rewrite each query" is English, not a marker.
    const re = /(?<![\p{L}\p{N}_])(TODO|FIXME|XXX|TBD|HACK|REWRITE|CITATION NEEDED|\?\?\?)(?![\p{L}\p{N}_])/gu;
    // A note in lower case is still a note when it ends in a colon ("todo: fix"),
    // and todonotes' \todo{...} and \missingfigure print a box in the margin.
    const note = /(?<![\p{L}\p{N}_])(todo|fixme)(?=\s*:)|(?<=\\)(todo|missingfigure)(?=\s*[\[{])/giu;
    for (const line of ctx.project.lines) {
      const hits = [...line.raw.matchAll(re), ...line.raw.matchAll(note)].sort((a, b) => a.index - b.index);
      const taken = new Set();
      for (const m of hits) {
        if (taken.has(m.index)) continue;          // "% TODO: x" is one marker, not two
        taken.add(m.index);
        // The first unescaped %: "%\todo{...}" is in a comment even though a
        // backslash comes right before the match.
        let comment = -1;
        for (let i = 0; i < line.raw.length; i++) {
          if (line.raw[i] === "\\") { i++; continue; }
          if (line.raw[i] === "%") { comment = i; break; }
        }
        const inComment = comment >= 0 && comment < m.index;
        if (inComment && ctx.config.stage === "draft") continue;
        // '# TODO' in a code listing is part of the code being shown.
        const where = inComment ? " (in a comment)" : line.verbatim ? " (in a code listing)" : "";
        ctx.add("STY001", `\`${m[1] || m[2]}\` left in the source` + where,
          { file: line.file, line: line.lineno, col: m.index + 1, context: line.raw.trim().slice(0, 96),
            severity: line.verbatim && !inComment ? SEV.info : undefined });
      }
    }
    placeholders(ctx);
  }});

/* A bracket standing in for a citation that was never added: to a desk-reject
   screen, '(cite)' in the argument is an unfinished manuscript. 'ref' is matched
   in lower case only: '(Ref)' and '(REF)' are how an abbreviation is introduced. */
const PLACEHOLDER_CITE = /[(\[]\s*(?:cites?|citations?|(?:citation|reference|source)s?\s+needed|add\s+(?:a\s+)?(?:cite|citation|ref|reference)|missing\s+(?:citation|reference))\s*[)\]]/gi;
const PLACEHOLDER_REF = /[(\[]\s*refs?(?:\s+needed)?\s*[)\]]/g;
/* '(Github-link)', '[URL]': the artifact link a reviewer is promised. */
const PLACEHOLDER_LINK = /[(\[]\s*(?:(?:github|gitlab|osf|zenodo|repo|repository|project|code|data|supplementary|anonymi[sz]ed)[\s-]+)?(?:link|url)\s*[)\]]/gi;
/* A statistic whose value was never filled in: '(k=[])', 'N = XX', 'M = X.XX',
   'p = ?'. The name on the left is a symbol, never a word, so 'results = []'
   in a code sample is quiet. */
const PLACEHOLDER_VALUE = /(?:(?<![\p{L}\p{N}_\\])[A-Za-z]{1,3}|\\[A-Za-z]+)\s*=\s*(?:\[\s*\]|\?(?![?\p{L}\p{N}_])|(?:XX+|X+\.X+|\.X{2,}|x+\.x+|\.x{2,})(?![\p{L}\p{N}_]))/gu;
/* Pseudo-code legitimately initialises an empty list, and so does inline code. */
const CODE_ENVS = ["algorithm", "algorithmic", "algorithmicx", "algorithm2e", "pseudocode"];
const CODE_COMMANDS = [["texttt", 1], ["code", 1], ["lstinline", 1], ["mintinline", 2],
                       ["path", 1], ["url", 1], ["href", 2]];

/* Brackets and values that stand in for content, on the code view: that is
   what prints, and a placeholder in a % comment is already a TODO finding. */
function placeholders(ctx) {
  const codeSpans = [...CODE_ENVS.flatMap(n => ctx.project.environments(n).map(e => [e.start, e.end])),
                     ...CODE_COMMANDS.flatMap(([n, k]) => ctx.project.commands(n, k).map(c => [c.start, c.end]))];
  const checks = [[PLACEHOLDER_CITE, "stands in for a citation that was never added"],
                  [PLACEHOLDER_REF, "stands in for a citation that was never added"],
                  [PLACEHOLDER_LINK, "stands in for a link that was never added"],
                  [PLACEHOLDER_VALUE, "is a value that was never filled in"]];
  for (const line of ctx.project.lines) {
    if (line.verbatim || !line.code.trim()) continue;
    for (const [re, what] of checks)
      for (const m of line.code.matchAll(re)) {
        if (re === PLACEHOLDER_VALUE && codeSpans.some(([a, b]) => a <= line.offset + m.index && line.offset + m.index < b))
          continue;
        ctx.add("STY001", `\`${m[0].trim()}\` ${what}`,
          { file: line.file, line: line.lineno, col: m.index + 1, context: line.raw.trim().slice(0, 96) });
      }
  }
  for (const [name, nargs] of [["url", 1], ["href", 2]])
    for (const c of ctx.project.commands(name, nargs))
      if (c.args.length && !c.arg(0).trim())
        ctx.add("STY001", `empty \\${name}{} stands in for a link that was never added`,
          { at: c.start, context: ctx.project.excerpt(c.start) });
}

rule({ id:"STY002", title:"Forced line break in running text", cat:"style", sev:SEV.warn,
  why:"A double backslash inside a paragraph breaks the line mid-sentence and leaves the previous line unjustified; it is almost always a leftover from editing.",
  fix:"Delete it and let LaTeX break the paragraph, or start a new paragraph with a blank line.",
  run(ctx){ const p = ctx.project, protectedSpans = [];
    for (const env of ["tabular","tabular*","tabularx","longtable","tabu","tblr","longtblr","talltblr",
      "array","matrix","pmatrix","bmatrix","Bmatrix","vmatrix","Vmatrix","smallmatrix","subarray",
      "align","align*","aligned","alignat","alignat*","alignedat","gather","gather*","gathered",
      "eqnarray","eqnarray*","cases","cases*","dcases","dcases*","rcases","rcases*","split",
      "multline","multline*","flalign","flalign*","IEEEeqnarray","IEEEeqnarray*","tikzpicture","verse",
      "titlepage","center","flushleft","flushright","minipage","algorithmic","lstlisting","abstract","addmargin"])
      for (const e of p.environments(env)) protectedSpans.push([e.start, e.end]);
    for (const name of ["author","title","affiliation","address","date","thanks","makecell","shortstack",
      "parbox","caption","institute","email"])
      for (const c of p.commands(name, 1)) protectedSpans.push([c.start, c.end]);
    const re = /\\\\(?![a-zA-Z])/g;
    let m; while ((m = re.exec(p.text)) !== null) {
      if (protectedSpans.some(([a, b]) => a <= m.index && m.index <= b)) continue;
      ctx.add("STY002", "forced line break in running text", { at: m.index, context: p.excerpt(m.index) });
    }}});

rule({ id:"STY003", title:"Repeated word", cat:"style", sev:SEV.warn,
  why:"'the the' survives every spell-checker and every read-through, because the eye supplies the correct text.",
  fix:"Delete the duplicate.",
  run(ctx){ // A hyphen joins a word to its neighbour, so "in" next to "opt-in"
    // or "in-person" is not a repeat.
    const re = /(?<![\p{L}\p{N}_])(?<![\p{L}\p{N}_]-)([A-Za-z]{2,})\s+\1(?![\p{L}\p{N}_])(?!-[\p{L}\p{N}_])/giu;
    const text = ctx.project.text;
    let m; while ((m = re.exec(ctx.project.prose)) !== null) {
      if (DOUBLE_OK.has(m[1].toLowerCase())) continue;
      // "\paragraph{Latency} Latency": a heading and the first word of its
      // text, not a slip. A group closes between the two words.
      const between = text.slice(m.index + m[1].length, m.index + m[0].length - m[1].length);
      if (between.includes("}")) continue;
      // "$a$ and $b$ and $c$": the maths between the two words is masked in
      // the prose view, but the reader sees it, so the words are not adjacent (#3).
      if (/(?<!\\)\$|\\[(\[]/.test(between)) continue;
      ctx.add("STY003", `repeated word: '${m[0].trim()}'`,
        { at: m.index, context: ctx.project.excerpt(m.index),
          edit: ctx.editSpan(m.index, m.index + m[0].length, m[1], `${m[0]} -> ${m[1]}`) });
    }}});

rule({ id:"STY004", title:"Straight double quotes", cat:"style", sev:SEV.info,
  why:'A typed straight quote renders as two identical marks; LaTeX needs opening and closing quotes.',
  fix:"Write ``like this'' (two backticks, two apostrophes), or use the csquotes package.",
  run(ctx){ if (ctx.project.packages().has("csquotes")) return;
    for (const line of ctx.project.lines) {
      if (line.verbatim || !line.code.includes('"')) continue;
      STY_QUOTE_RE.lastIndex = 0; let m;
      while ((m = STY_QUOTE_RE.exec(line.code)) !== null)
        ctx.add("STY004", "straight quote; LaTeX renders this as two closing marks",
          { file: line.file, line: line.lineno, col: m.index + 1, context: line.raw.trim().slice(0, 96) });
    }}});

rule({ id:"STY005", title:"Space before punctuation", cat:"style", sev:SEV.warn,
  why:"A space before a comma or full stop is a typing slip that survives into print.",
  fix:"Delete the space.",
  run(ctx){ for (const line of ctx.project.lines) {
    if (line.verbatim) continue;
    STY_SPACE_PUNCT_RE.lastIndex = 0; let m;
    while ((m = STY_SPACE_PUNCT_RE.exec(line.code)) !== null)
      ctx.add("STY005", `space before '${m[1]}'`,
        { file: line.file, line: line.lineno, col: m.index + 1,
          context: line.raw.trim().slice(0, 96),
          edit: ctx.editSpan(line.offset + m.index, line.offset + m.index + m[0].length,
                             m[1], `' ${m[1]}' -> '${m[1]}'`) });
  }}});

rule({ id:"STY006", title:"Citation glued to the preceding word", cat:"style", sev:SEV.info,
  why:"'shown in[12]' prints without a space; a tie keeps the citation attached but readable.",
  fix:"Write word~\\cite{key}.",
  run(ctx){ STY_CITE_GLUE_RE.lastIndex = 0;
    let m; while ((m = STY_CITE_GLUE_RE.exec(ctx.project.text)) !== null)
      ctx.add("STY006", "no space or tie before the citation", { at: m.index, context: ctx.project.excerpt(m.index) });
  }});

rule({ id:"STY007", title:"Hyphen used for a numeric range", cat:"style", sev:SEV.info,
  why:"A range takes an en dash in LaTeX; a single hyphen prints too short.",
  fix:"Write 10--20.",
  // Not inside a time or a decimal: "10:00-12:00" became "10:0--12:00".
  run(ctx){ STY_RANGE_RE.lastIndex = 0;
    let m; while ((m = STY_RANGE_RE.exec(ctx.project.prose)) !== null) {
      const a = +m[1], b = +m[2];
      if (b <= a) continue;
      // "Core 7-1355" is a product number. Real ranges have endpoints of
      // comparable magnitude; a one-digit to four-digit jump does not.
      if (m[2].length - m[1].length > 1) continue;
      // The digits as typed: a number turned "05-09" into "5--9".
      const dashed = `${m[1]}--${m[2]}`;
      ctx.add("STY007", `'${m[0]}' should use an en dash: ${dashed}`,
        { at: m.index, context: ctx.project.excerpt(m.index),
          edit: ctx.editSpan(m.index, m.index + m[0].length, dashed, `${m[0]} -> ${dashed}`) });
    }}});

rule({ id:"STY008", title:"Mixed British and American spelling", cat:"style", sev:SEV.warn,
  why:"Reviewers read inconsistent spelling as carelessness; it is also the commonest artefact of text assembled from several sources.",
  fix:"Pick one variety and apply it throughout.",
  run(ctx){ const us = [], uk = [];
    const { re, byStem } = US_UK_MATCHER;
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(ctx.project.prose)) !== null) {
      // 'ColorAide' and 'LicenseManager' are names, not spelling choices.
      if (STY_CAMEL_CASE.test(m[0])) continue;
      const word = m[0].toLowerCase();
      // Also the American plural of 'analysis', so it marks neither variety.
      if (word === "analyses") continue;
      for (const [stem, [side, alt]] of byStem) {
        if (word.startsWith(stem)) {
          (side === "us" ? us : uk).push([m.index, word, alt]);
          break;
        }
      }
    }
    if (!us.length || !uk.length) return;
    const minority = us.length <= uk.length ? us : uk;
    const majorityLabel = minority === us ? "British" : "American";
    for (const [at, word, alt] of minority.slice(0, 12))
      ctx.add("STY008", `'${word}' is the minority spelling here; the document is mostly ${majorityLabel}`,
        { at, context: ctx.project.excerpt(at), fix: `Use '${alt}...' for consistency.` });
  }});

rule({ id:"STY009", title:"Contraction in formal writing", cat:"style", sev:SEV.info,
  why:"Contractions are out of register for a thesis or an ACM paper.",
  fix:"Write the words out: don't becomes do not.",
  run(ctx){ STY_CONTRACTION_RE.lastIndex = 0;
    let m; while ((m = STY_CONTRACTION_RE.exec(ctx.project.prose)) !== null)
      ctx.add("STY009", `contraction '${m[1]}'`, { at: m.index, context: ctx.project.excerpt(m.index) });
  }});

rule({ id:"STY010", title:"Inconsistent Figure/Fig. abbreviation", cat:"style", sev:SEV.info,
  why:"'Figure 1' in one paragraph and 'Fig. 1' in the next is the sort of inconsistency that makes a careful reader distrust the numbers too.",
  fix:"Use one form; ACM style spells out 'Figure'.",
  run(ctx){ const prose = ctx.project.prose;
    const long = [...prose.matchAll(STY_FIG_LONG_RE)].map(m => m.index);
    const short = [...prose.matchAll(STY_FIG_SHORT_RE)].map(m => m.index);
    if (!long.length || !short.length) return;
    const minority = short.length <= long.length ? short : long;
    const preferred = minority === short ? "Figure" : "Fig.";
    for (const at of minority.slice(0, 8))
      ctx.add("STY010", `mixed 'Figure' (${long.length}) and 'Fig.' (${short.length}) forms`,
        { at, context: ctx.project.excerpt(at), fix: `Use '${preferred}' consistently.` });
  }});

rule({ id:"STY011", title:"Abbreviation not followed by a comma", cat:"style", sev:SEV.info,
  why:"'e.g. the' without a comma reads as a sentence break to LaTeX's spacing rules and prints a wide space.",
  fix:"Write 'e.g.,' and 'i.e.,'.",
  run(ctx){ STY_COMMA_RE.lastIndex = 0;
    let m; while ((m = STY_COMMA_RE.exec(ctx.project.prose)) !== null)
      ctx.add("STY011", `'${m[1]}' is not followed by a comma`, { at: m.index, context: ctx.project.excerpt(m.index) });
  }});

rule({ id:"STY012", title:"Very long sentence", cat:"style", sev:SEV.info,
  why:"Sentences beyond roughly 45 words are where a second-language reader loses the thread; the count is objective even though the fix is editorial.",
  fix:"Split it at the first 'and' or 'which'.",
  run(ctx){ const limit = ctx.config.option("STY012", "max_words", 45);
    const prose = ctx.project.prose, n = prose.length;
    const cuts = new Set([0, n]);
    const paraRe = /\n[ \t]*\n/g;
    let pm; while ((pm = paraRe.exec(prose)) !== null) { cuts.add(pm.index); cuts.add(pm.index + pm[0].length); }
    for (const c of ctx.project.anyCommands(["part","chapter","section","subsection","subsubsection",
      "paragraph","subparagraph","title","caption","subcaption","Description"], 1)) {
      cuts.add(c.start); cuts.add(c.end);
    }
    for (const c of ctx.project.commands("item", 0)) cuts.add(c.start);
    const ordered = [...cuts].filter(pos => pos >= 0 && pos <= n).sort((a, b) => a - b);
    // One pass, sentence by sentence, within each heading/paragraph block.
    for (let bi = 0; bi + 1 < ordered.length; bi++) {
      const a = ordered[bi], b = ordered[bi + 1];
      if (a >= b) continue;
      const slice = prose.slice(a, b);
      STY_SENTENCE_RE.lastIndex = 0; let m;
      while ((m = STY_SENTENCE_RE.exec(slice)) !== null) {
        if (m[0].length <= 40 || !/[.!?]$/.test(m[0])) continue;
        const words = m[0].trim().split(/\s+/).filter(Boolean);
        if (words.length <= limit) continue;
        ctx.add("STY012", `sentence of ${words.length} words (limit ${limit})`,
          { at: a + m.index, context: words.slice(0, 12).join(" ") + " …" });
      }
    }}});

rule({ id:"STY013", title:"Paragraph break inside a sentence", cat:"style", sev:SEV.warn,
  why:"A blank line ends the paragraph; when it lands mid-sentence the output silently splits in two.",
  fix:"Remove the blank line, or finish the sentence.",
  run(ctx){ const lines = ctx.project.lines;
    for (let i = 0; i < lines.length - 1; i++) {
      const line = lines[i], nxt = lines[i + 1];
      const code = line.code.trimEnd();
      if (!code || line.verbatim || nxt.file !== line.file || nxt.code.trim()) continue;
      if (STY_MID_SENTENCE_END_RE.test(code)) continue;
      if (STY_MID_SENTENCE_CMD_RE.test(code)) continue;
      if (code.length < 25 || !/[a-z]\s*$/.test(code)) continue;
      ctx.add("STY013", "paragraph ends mid-sentence (blank line follows)",
        { file: line.file, line: line.lineno, context: code.slice(-70) });
    }}});

rule({ id:"STY014", title:"Unescaped percent sign", cat:"style", sev:SEV.info,
  why:"A literal % comments out the rest of the line; the loss is silent and often only noticed in print.",
  fix:"Write \\% for a percentage.",
  run(ctx){ for (const line of ctx.project.lines) {
    if (line.verbatim || !line.raw.includes("%")) continue;
    const m = STY_PERCENT_RE.exec(line.raw);
    if (!m || line.code.trimEnd().length > m.index) continue;
    ctx.add("STY014", "a number followed by an unescaped % — the rest of the line is a comment",
      { file: line.file, line: line.lineno, col: m.index + 1, context: line.raw.trim().slice(0, 96) });
  }}});
/* ---- BIB: bibliography hygiene, offline ---- */
const BIB_REQUIRED = {
  article:["author","title","journal","year"], inproceedings:["author","title","booktitle","year"],
  incollection:["author","title","booktitle","year"], book:["author","title","publisher","year"],
  inbook:["author","title","publisher","year"], phdthesis:["author","title","school","year"],
  mastersthesis:["author","title","school","year"], techreport:["author","title","institution","year"],
  misc:["author","title","year"], online:["title","url"], www:["title","url"],
};
const PROPER_NOUNS = ["Android","iOS","Bayesian","German","English","European","American","Likert","Tesla",
  "Google","Apple","Microsoft","Amazon","Facebook","Twitter","YouTube","Python","Java","LaTeX","Overleaf",
  "COVID","GDPR","Internet","Web","Bluetooth","WiFi","Wi-Fi","Wizard of Oz","AI"];
const PROPER_NOUN_RES = PROPER_NOUNS.map(w => [w, new RegExp(`(?<![\\p{L}\\p{N}_{])${escapeRe(w)}(?![\\p{L}\\p{N}_}])`, "gu")]);

rule({ id:"BIB001", title:"No bibliography file found", cat:"bib", sev:SEV.warn,
  why:"Without a .bib the citation checks cannot run at all, so a missing file silently disables half the tool.",
  fix:"Add the .bib file to the project you dropped in.",
  run(ctx){ if (ctx.bib.length) return;
    if (!ctx.project.anyCommands(["cite","citep","citet","autocite","parencite"], 1).length) return;
    ctx.add("BIB001", "the document cites work but no .bib file was found",
      { file: ctx.project.main, fix: "Include your .bib file when you drop the project in." });
  }});

rule({ id:"BIB002", title:"Entry missing a required field", cat:"bib", sev:SEV.warn,
  why:"A reference without a venue or a year cannot be looked up, and the reference list prints a visible gap.",
  fix:"Fill the field in from the publisher's page, not from memory.",
  run(ctx){ for (const e of ctx.bib) {
    const req = BIB_REQUIRED[e.type];
    if (!req) continue;
    let missing = req.filter(f => !e.get(f).trim());
    if (missing.includes("year") && e.get("date")) missing = missing.filter(f => f !== "year");
    if (missing.includes("journal") && e.get("journaltitle")) missing = missing.filter(f => f !== "journal");
    if (!missing.length) continue;
    ctx.add("BIB002", `@${e.type}{${e.key}} is missing: ${missing.join(", ")}`,
      { file: e.file, line: e.line, context: e.title.slice(0, 70), fix: `Add ${missing.join(", ")} to this entry.` });
  }}});

rule({ id:"BIB003", title:"Duplicate bibliography entry", cat:"bib", sev:SEV.warn,
  why:"The same work under two keys cites inconsistently and inflates the reference count.",
  fix:"Keep one entry and update the citations that used the other key.",
  run(ctx){ const byDoi = new Map(), byTitle = new Map(), reported = new Set();
    for (const e of ctx.bib) {
      if (e.doi) { const k = e.doi.toLowerCase(); if (!byDoi.has(k)) byDoi.set(k, []); byDoi.get(k).push(e); }
      const t = normaliseTitle(e.title);
      if (t.length > 15) { if (!byTitle.has(t)) byTitle.set(t, []); byTitle.get(t).push(e); }
    }
    for (const group of [...byDoi.values(), ...byTitle.values()]) {
      if (group.length < 2) continue;
      const sig = group.map(e => e.key).sort().join("|");
      if (reported.has(sig)) continue;
      reported.add(sig);
      for (const e of group.slice(1)) {
        const where = group[0].file && group[0].file !== e.file ? `${group[0].file}:` : "";
        ctx.add("BIB003", `\`${e.key}\` duplicates \`${group[0].key}\` (${where}line ${group[0].line})`,
          { file: e.file, line: e.line, context: e.title.slice(0, 70) });
      }}}});

rule({ id:"BIB004", title:"Preprint cited where a published version may exist", cat:"bib", sev:SEV.info,
  why:"Citing the arXiv version of a paper that appeared at CHI three years ago reads as not having followed the literature.",
  fix:"Check for the published version and cite that.",
  run(ctx){ const threshold = Number(ctx.config.option("BIB004", "grace_years", 2)) || 2;
    const now = Number(ctx.config.option("BIB004", "current_year", 0)) || new Date().getFullYear();
    for (const e of ctx.bib) {
      if (!e.isPreprint()) continue;
      if (now && e.year && (now - e.year) < threshold) continue;
      ctx.add("BIB004", `\`${e.key}\` cites a preprint (${e.year || "no year"})`,
        { file: e.file, line: e.line, context: e.title.slice(0, 70) });
    }}});

rule({ id:"BIB005", title:"Unprotected proper noun in a title", cat:"bib", sev:SEV.info,
  why:"BibTeX lower-cases titles for most styles, so 'German' silently prints as 'german'.",
  fix:"Brace the word: {German}.",
  run(ctx){ for (const e of ctx.bib) {
    const raw = e.get("title");
    if (!raw) continue;
    for (const [word, re] of PROPER_NOUN_RES) {
      re.lastIndex = 0;
      let m, hit = false;
      while ((m = re.exec(raw)) !== null) {
        const before = raw.slice(0, m.index);
        if ((before.split("{").length - 1) > (before.split("}").length - 1)) continue;
        ctx.add("BIB005", `\`${e.key}\`: '${word}' in the title is not brace-protected`,
          { file: e.file, line: e.lineOf("title"), context: raw.slice(0, 70), fix: `Write {${word}}.` });
        hit = true;
        break;
      }
      if (hit) break;
    }}}});

rule({ id:"BIB006", title:"'et al.' inside an author field", cat:"bib", sev:SEV.error,
  why:"BibTeX reads 'et al.' as a person's name and prints it as an author; the abbreviation is the style's job, not yours.",
  fix:"List every author, separated by ' and '.",
  run(ctx){ for (const e of ctx.bib) {
    const field = e.get("author") ? "author" : "editor";
    const raw = e.get(field);
    if (!raw || !/\bet\.?\s*al\.?/i.test(raw)) continue;
    ctx.add("BIB006", `\`${e.key}\` has 'et al.' in the author field`,
      { file: e.file, line: e.lineOf(field), context: raw.slice(0, 70) });
  }}});

rule({ id:"BIB007", title:"Authors separated by commas instead of 'and'", cat:"bib", sev:SEV.error,
  why:"BibTeX splits authors on ' and '; a comma-separated list collapses into one enormous surname.",
  fix:"Separate every author with ' and '.",
  run(ctx){ for (const e of ctx.bib) {
    const raw = e.get("author");
    if (!raw || /\sand\s/i.test(raw)) continue;
    if ((raw.match(/,/g) || []).length >= 2)
      ctx.add("BIB007", `\`${e.key}\` looks like a comma-separated author list`,
        { file: e.file, line: e.lineOf("author"), context: raw.slice(0, 70) });
  }}});

rule({ id:"BIB008", title:"Page range with a single hyphen", cat:"bib", sev:SEV.info,
  why:"Page ranges take an en dash, written as two hyphens in BibTeX.",
  fix:"Write pages = {101--110}.",
  run(ctx){ for (const e of ctx.bib) {
    const pages = e.get("pages");
    if (!pages || pages.includes("--")) continue;
    if (!/^\s*\d+\s*-\s*\d+\s*$/.test(pages)) continue;
    ctx.add("BIB008", `\`${e.key}\` has pages = {${pages}}`,
      { file: e.file, line: e.lineOf("pages"), context: pages,
        fix: `Write pages = {${pages.trim().replace(/\s*-\s*/, "--")}}.` });
  }}});

rule({ id:"BIB009", title:"Missing DOI", cat:"bib", sev:SEV.info,
  why:"The ACM Reference Format expects a DOI; without one the reference cannot be resolved automatically and the online checks cannot verify it either.",
  fix:"Copy the DOI from the publisher's page into doi = {10.1145/...}.",
  run(ctx){ for (const e of ctx.bib) {
    if (e.doi || ["misc","online","www","unpublished","booklet"].includes(e.type) || e.isPreprint()) continue;
    ctx.add("BIB009", `\`${e.key}\` has no DOI`, { file: e.file, line: e.line, context: e.title.slice(0, 70) });
  }}});

rule({ id:"BIB010", title:"URL cited without an access date", cat:"bib", sev:SEV.info,
  why:"A web source with no access date cannot be checked by a reader later, and most thesis regulations require one.",
  fix:"Add urldate = {2026-08-27} or note = {Accessed: 2026-08-27}.",
  run(ctx){ for (const e of ctx.bib) {
    if (!e.get("url") || e.doi) continue;
    if (e.get("urldate") || /accessed|retrieved|abgerufen|zugriff/i.test(e.get("note"))) continue;
    ctx.add("BIB010", `\`${e.key}\` cites a URL with no access date`,
      { file: e.file, line: e.lineOf("url"), context: e.get("url").slice(0, 70) });
  }}});

rule({ id:"BIB011", title:"Inconsistent venue name for the same conference", cat:"bib", sev:SEV.info,
  why:"'Proc. of CHI', 'CHI 24' and the full ACM name in one bibliography print as three different venues.",
  fix:"Normalise the booktitle across entries.",
  run(ctx){ const acronyms = new Map();
    for (const e of ctx.bib) {
      const venue = e.venue;
      if (!venue) continue;
      for (const m of venue.matchAll(/\b(CHI|UIST|CSCW|IMWUT|UbiComp|AutomotiveUI|AutoUI|ASSETS|MobileHCI|IUI|DIS|TEI|ICMI)\b/gi)) {
        const k = m[1].toUpperCase();
        if (!acronyms.has(k)) acronyms.set(k, new Set());
        acronyms.get(k).add(venue.replace(/\s+/g, " ").trim());
      }
    }
    for (const [acronym, variants] of acronyms) {
      if (variants.size < 2) continue;
      ctx.add("BIB011", `${acronym} appears under ${variants.size} different venue names`,
        { file: ctx.bib[0].file, line: 1, context: [...variants].slice(0, 3).map(v => v.slice(0, 40)).join(" | ") });
    }}});

rule({ id:"BIB012", title:"Bibliography entry with a suspicious year", cat:"bib", sev:SEV.warn,
  why:"A year in the future or before 1900 is a typo, and typos in years are how a citation becomes unfindable.",
  fix:"Correct the year.",
  run(ctx){ const now = Number(ctx.config.option("BIB012", "current_year", 0)) || new Date().getFullYear();
    for (const e of ctx.bib) {
      const y = e.year;
      if (y === null) continue;
      if (y < 1900 || (now && y > now + 1))
        ctx.add("BIB012", `\`${e.key}\` has year = ${y}`, { file: e.file, line: e.lineOf("year"), context: e.title.slice(0, 70) });
    }}});

/* ---- BIO: verification against Crossref / OpenAlex / DBLP ---- */
const HARD_MISMATCH = 0.55, SOFT_MISMATCH = 0.80;
const workTitle = w => !w ? "" : (Array.isArray(w.title) ? (w.title[0] || "") : (w.title || ""));
/* The title, and the title joined with its subtitle: Crossref keeps the part
   after the colon in a separate `subtitle` field ("DeepMimic" and
   "example-guided deep reinforcement learning of ..."), and a bib entry carries
   both halves, so compare it with both forms (#5). */
function workTitles(w) {
  const title = workTitle(w);
  const sub = !w ? "" : (Array.isArray(w.subtitle) ? (w.subtitle[0] || "") : (w.subtitle || ""));
  return title && sub ? [title, `${title}: ${sub}`] : [title];
}
function workYear(w) {
  for (const k of ["issued","published-print","published-online","created"]) {
    const parts = ((w && w[k] && w[k]["date-parts"]) || [[null]])[0];
    if (parts && parts[0]) return parseInt(parts[0], 10);
  }
  return null;
}
const workSurnames = w => ((w && w.author) || []).map(a => a.family).filter(Boolean);

rule({ id:"BIO001", title:"DOI does not resolve", cat:"bib-online", sev:SEV.error, online:true,
  why:"A DOI that Crossref does not know is either mistyped or points at a work that does not exist. Both must be fixed before submission.",
  fix:"Open https://doi.org/<the DOI> yourself. If it 404s, find the real DOI on the publisher's page.",
  async run(ctx){ for (const e of ctx.bib) {
    if (!e.doi) continue;
    const work = await ctx.crossrefByDoi(e.doi);
    if (work) continue;
    if (await ctx.openAlexByDoi(e.doi)) continue;
    if (!ctx.doiAbsent(e.doi)) continue;
    ctx.add("BIO001", `\`${e.key}\`: DOI ${e.doi} does not resolve`,
      { file: e.file, line: e.lineOf("doi"), context: e.title.slice(0, 70),
        fix: `Check https://doi.org/${e.doi} — if it fails, replace the DOI.` });
  }}});

rule({ id:"BIO002", title:"Cited title does not match the DOI", cat:"bib-online", sev:SEV.error, online:true,
  why:"If the DOI resolves to a different paper, the citation sends the reader to the wrong work — and every claim attributed to it is unsupported.",
  fix:"Replace either the DOI or the title so the entry describes one real work.",
  async run(ctx){ for (const e of ctx.bib) {
    if (!e.doi || !e.title) continue;
    const work = await ctx.crossrefByDoi(e.doi);
    if (!work) continue;
    let score = -1, actual = "";
    for (const t of workTitles(work)) { const s = similarity(e.title, t); if (s > score) { score = s; actual = t; } }
    if (score >= SOFT_MISMATCH) continue;
    ctx.add("BIO002", `\`${e.key}\`: the DOI resolves to "${cleanLatex(actual).slice(0, 80)}" (similarity ${score.toFixed(2)})`,
      { file: e.file, line: e.lineOf("title"), context: e.title.slice(0, 70),
        severity: score < HARD_MISMATCH ? undefined : SEV.warn });
  }}});

rule({ id:"BIO003", title:"Year disagrees with the record", cat:"bib-online", sev:SEV.warn, online:true,
  why:"A wrong year misleads the reader about how current the work is, and breaks author-year citations.",
  fix:"Use the year of the version you actually cite.",
  async run(ctx){ for (const e of ctx.bib) {
    if (!e.doi) continue;
    const work = await ctx.crossrefByDoi(e.doi);
    if (!work) continue;
    const cited = e.year, actual = workYear(work);
    if (!cited || !actual || Math.abs(cited - actual) <= 1) continue;
    ctx.add("BIO003", `\`${e.key}\`: cited as ${cited}, the DOI record says ${actual}`,
      { file: e.file, line: e.lineOf("year"), context: e.title.slice(0, 70), fix: `Change year to ${actual}.` });
  }}});

rule({ id:"BIO004", title:"Authors disagree with the record", cat:"bib-online", sev:SEV.warn, online:true,
  why:"Wrong authorship is a citation error that propagates: the next person to cite you copies it.",
  fix:"Take the author list from the publisher's page.",
  async run(ctx){ for (const e of ctx.bib) {
    if (!e.doi) continue;
    const work = await ctx.crossrefByDoi(e.doi);
    if (!work) continue;
    const cited = new Set(e.authorSurnames().map(s => s.toLowerCase()));
    const actual = new Set(workSurnames(work).map(s => s.toLowerCase()));
    if (!cited.size || !actual.size) continue;
    let inter = 0; for (const c of cited) if (actual.has(c)) inter++;
    if (inter / Math.max(1, Math.min(cited.size, actual.size)) >= 0.5) continue;
    ctx.add("BIO004", `\`${e.key}\`: cited authors do not overlap the record's (${[...actual].slice(0, 3).join(", ")})`,
      { file: e.file, line: e.lineOf("author"), context: e.title.slice(0, 70) });
  }}});

rule({ id:"BIO005", title:"No record of this work anywhere", cat:"bib-online", sev:SEV.warn, online:true,
  why:"An entry with no DOI that Crossref, OpenAlex and DBLP have all never heard of may not exist. This is how a fabricated reference looks.",
  fix:"Verify the reference by hand. If it is real but simply unindexed, add the URL.",
  async run(ctx){
    const defaultSkip = ["online","www","misc","unpublished","techreport","mastersthesis","phdthesis","manual","booklet"];
    const skip = new Set(asList(ctx.config.option("BIO005", "skip_types", defaultSkip)).map(t => String(t).toLowerCase()));
    for (const e of ctx.bib) {
      if (e.doi || skip.has(e.type)) continue;
      const title = e.title;
      if (title.length < 15) continue;
      const author = (e.authorSurnames()[0] || "");
      let best = 0, bestTitle = "";
      for (const item of await ctx.crossrefSearch(title, author)) {
        const s = similarity(title, workTitle(item));
        if (s > best) { best = s; bestTitle = workTitle(item); }
      }
      if (best < SOFT_MISMATCH) for (const item of await ctx.dblpSearch(title)) {
        const s = similarity(title, item.title || "");
        if (s > best) { best = s; bestTitle = item.title || ""; }
      }
      if (best < SOFT_MISMATCH) for (const item of await ctx.openAlexSearch(title)) {
        const candidate = item.display_name || item.title || "";
        const s = similarity(title, candidate);
        if (s > best) { best = s; bestTitle = candidate; }
      }
      if (best >= SOFT_MISMATCH) continue;
      if (!ctx.searchAnswered(title, author)) continue;
      ctx.add("BIO005", `\`${e.key}\` could not be found in Crossref, DBLP or OpenAlex.` +
        (bestTitle ? ` Closest match: "${bestTitle.slice(0, 70)}" (${best.toFixed(2)}).` : ""),
        { file: e.file, line: e.line, context: title.slice(0, 70) });
    }}});

rule({ id:"BIO006", title:"Cited work has been retracted", cat:"bib-online", sev:SEV.error, online:true,
  why:"Citing retracted work without flagging it undermines the argument built on it, and reviewers increasingly check.",
  fix:"Remove the citation, or cite it explicitly as retracted.",
  async run(ctx){ for (const e of ctx.bib) {
    if (!e.doi) continue;
    const work = await ctx.crossrefByDoi(e.doi) || {};
    let flagged = false, reason = "";
    if (String(work.type || "").toLowerCase() === "retraction") { flagged = true; reason = "Crossref type is 'retraction'"; }
    for (const u of work["update-to"] || [])
      if (["retraction","withdrawal"].includes(String(u.type || "").toLowerCase())) { flagged = true; reason = "Crossref records a retraction notice"; }
    if (!flagged) {
      const rec = await ctx.openAlexByDoi(e.doi);
      if (rec && rec.is_retracted) { flagged = true; reason = "OpenAlex marks this work as retracted"; }
    }
    if (!flagged) continue;
    ctx.add("BIO006", `\`${e.key}\` appears to be retracted (${reason})`,
      { file: e.file, line: e.line, context: e.title.slice(0, 70) });
  }}});

rule({ id:"BIO007", title:"Preprint now has a published version", cat:"bib-online", sev:SEV.info, online:true,
  why:"Citing the preprint of a paper that has since appeared is a small signal that the related work was assembled once and never revisited.",
  fix:"Swap in the published version's entry.",
  async run(ctx){ for (const e of ctx.bib) {
    if (!e.isPreprint() || !e.title) continue;
    for (const item of await ctx.crossrefSearch(e.title, e.authorSurnames()[0] || "")) {
      if (["posted-content","preprint"].includes(String(item.type || "").toLowerCase())) continue;
      if (similarity(e.title, workTitle(item), 0.9) < 0.9) continue;
      const container = (item["container-title"] || [""])[0] || "";
      ctx.add("BIO007", `\`${e.key}\` is cited as a preprint but appears published${container ? " in " + container.slice(0, 50) : ""}`,
        { file: e.file, line: e.line, context: e.title.slice(0, 70), fix: `Cite the published version (DOI ${item.DOI}).` });
      break;
    }}}});

/* ---- STR: document skeleton ---- */
const LEVELS = ["part","chapter","section","subsection","subsubsection","paragraph"];
const SMALL_WORDS = new Set(["a","an","and","as","at","but","by","for","from","in","into","nor","of","on","onto","or","over","the","to","up","with","via"]);
function headings(ctx) {
  if (ctx.cache.headings) return ctx.cache.headings;
  const out = [];
  LEVELS.forEach((name, level) => {
    for (const c of ctx.project.commands(name, 1)) {
      const title = c.arg(0).trim();
      if (title) out.push({ start: c.start, level, name, title, cmd: c });
    }
  });
  out.sort((a, b) => a.start - b.start);
  ctx.cache.headings = out;
  return out;
}

rule({ id:"STR001", title:"Referenced file does not exist", cat:"structure", sev:SEV.error,
  why:"A missing \\input is a chapter that silently is not in the PDF — the failure mode nobody notices until the printed copy.",
  fix:"Fix the path, or include the file.",
  run(ctx){ const text = ctx.project.text;
    // \iffalse ... \fi is how a chapter is switched off; LaTeX never looks for it.
    const off = conditionalSpans(text).filter(([a]) => text.startsWith("\\iffalse", a));
    const starts = new Map(ctx.project.lines.map(l => [l.file + "\u0000" + l.lineno, l.offset]));
    for (const mi of ctx.project.missingInputs) {
    if (isAbsolutePath(mi.target)) continue;     // STR013 reports it, with the more useful message
    const at = starts.get(mi.file + "\u0000" + mi.line);
    if (at !== undefined && off.some(([a, b]) => a <= at && at < b)) continue;
    ctx.add("STR001", `\\input{${mi.target}} could not be resolved`,
      { file: mi.file, line: mi.line, fix: "Check the filename and that the file was included (Overleaf is case-sensitive)." });
  }}});

rule({ id:"STR002", title:"Heading nesting skips a level", cat:"structure", sev:SEV.warn,
  why:"Jumping from a section straight to a subsubsection breaks the table of contents and the document's logic.",
  fix:"Insert the missing level, or promote the heading.",
  run(ctx){ let previous = null;
    for (const h of headings(ctx)) {
      if (previous !== null && h.level > previous + 1)
        ctx.add("STR002", `\\${h.name} "${h.title.slice(0, 40)}" follows a \\${LEVELS[previous]} — a level is skipped`,
          { at: h.start, fix: `Add a \\${LEVELS[previous + 1]}, or promote this heading.` });
      previous = h.level;
    }}});

rule({ id:"STR003", title:"Section with exactly one subsection", cat:"structure", sev:SEV.info,
  why:"A lone subsection has nothing to be distinguished from; it is a heading pretending to be structure.",
  fix:"Merge it into its parent, or add its sibling.",
  run(ctx){ const items = headings(ctx);
    for (let i = 0; i < items.length; i++) {
      const h = items[i], children = [];
      for (const c of items.slice(i + 1)) {
        if (c.level <= h.level) break;
        if (c.level === h.level + 1) children.push(c);
      }
      if (children.length !== 1) continue;
      ctx.add("STR003", `"${h.title.slice(0, 35)}" contains exactly one child: "${children[0].title.slice(0, 35)}"`,
        { at: children[0].start });
    }}});

rule({ id:"STR004", title:"Empty section", cat:"structure", sev:SEV.warn,
  why:"A heading immediately followed by another heading is a placeholder that was never filled in.",
  fix:"Write the section, or delete the heading.",
  run(ctx){ const items = headings(ctx), minimum = Number(ctx.config.option("STR004", "min_words", 5)) || 5;
    for (let i = 0; i < items.length; i++) {
      // A section opening straight onto a subsection is ordinary writing, not a
      // placeholder. Only an entirely empty subtree is one.
      let stop = ctx.project.prose.length;
      for (let j = i + 1; j < items.length; j++) {
        if (items[j].level <= items[i].level) { stop = items[j].start; break; }
      }
      const n = wordsIn(ctx.project.prose.slice(items[i].cmd.end, stop));
      if (n >= minimum) continue;
      ctx.add("STR004",
        `\\${items[i].name} "${items[i].title.slice(0, 40)}" and everything under it has ${n} words of text`,
        { at: items[i].start });
    }}});

rule({ id:"STR005", title:"Inconsistent heading capitalisation", cat:"structure", sev:SEV.info,
  why:"Title Case in one heading and sentence case in the next is the most visible inconsistency in a table of contents.",
  fix:"Pick one convention for all headings of the same level.",
  run(ctx){
    // Compare like with like: sections in Title Case and subsections in
    // sentence case is a deliberate house style, and comparing across levels
    // reported every section of a real paper as wrong.
    const byLevel = new Map();
    for (const h of headings(ctx)) {
      if (h.level < 2) continue;
      if (!byLevel.has(h.level)) byLevel.set(h.level, []);
      byLevel.get(h.level).push(h);
    }
    for (const items of byLevel.values()) headingCaseWithin(ctx, items);
  }});

function headingCaseWithin(ctx, items) {
  {
    // null means "undecidable": only the words after the first carry the
    // signal, because the first is capitalised in both conventions. A heading
    // with nothing after it ("Motivation") or nothing but short words
    // ("Research Gap") is both styles at once, and counting those as sentence
    // case reported every one-word heading in a normal thesis as wrong.
    const caseOf = t => {
      const words = t.replace(/[^\p{L}\p{N}_\s'-]/gu, "").split(/\s+/).filter(Boolean);
      const content = words.slice(1).filter(w => !SMALL_WORDS.has(w.toLowerCase()) && w.length > 3);
      if (!content.length) return null;
      return content.filter(w => /^[A-Z]/.test(w)).length >= Math.max(1, Math.floor(content.length * 0.75));
    };
    const flags = items.map(h => ({ h, tc: caseOf(h.title) })).filter(f => f.tc !== null);
    if (flags.length < 4) return;
    const tcCount = flags.filter(f => f.tc).length;
    if (tcCount === 0 || tcCount === flags.length) return;
    const majority = tcCount * 2 >= flags.length;
    for (const f of flags) {
      if (f.tc === majority) continue;
      const style = majority ? "Title Case" : "sentence case";
      ctx.add("STR005", `heading "${f.h.title.slice(0, 45)}" is not in ${style}, unlike most others`,
        { at: f.h.start, fix: `Rewrite it in ${style}.` });
    }
  }
}

rule({ id:"STR006", title:"Heading ends with a period", cat:"structure", sev:SEV.info,
  why:"Headings are labels, not sentences.", fix:"Remove the trailing period.",
  run(ctx){ for (const h of headings(ctx)) {
    const t = h.title.trimEnd();
    if (!t.endsWith(".") || /(etc\.|al\.|e\.g\.|i\.e\.)$/.test(t)) continue;
    ctx.add("STR006", `\\${h.name} "${h.title.slice(0, 45)}" ends with a period`, { at: h.start });
  }}});

rule({ id:"STR007", title:"Duplicate heading title", cat:"structure", sev:SEV.info,
  why:"Two sections with the same name make cross-references ambiguous for the reader and for you.",
  fix:"Differentiate the titles.",
  run(ctx){ const generic = new Set(["discussion","limitations","results","method","methods","procedure",
      "participants","apparatus","measures","summary","conclusion","introduction"]);
    const counts = new Map();
    for (const h of headings(ctx)) { const k = h.title.trim().toLowerCase(); counts.set(k, (counts.get(k) || 0) + 1); }
    const done = new Set();
    for (const h of headings(ctx)) {
      const k = h.title.trim().toLowerCase();
      if ((counts.get(k) || 0) < 2 || generic.has(k) || done.has(k)) continue;
      done.add(k);
      ctx.add("STR007", `"${h.title.slice(0, 45)}" is used as a heading ${counts.get(k)} times`, { at: h.start });
    }}});

rule({ id:"STR008", title:"No abstract", cat:"structure", sev:SEV.warn,
  why:"Every paper and thesis needs one; its absence usually means the file was never finished.",
  fix:"Add \\begin{abstract} ... \\end{abstract}.",
  run(ctx){ if (ctx.project.environments("abstract").length || ctx.project.commands("abstract", 1).length) return;
    if (!ctx.project.commands("title", 1).length) return;
    ctx.add("STR008", "no abstract environment found", { file: ctx.project.main });
  }});

const VAGUE_REF_RE = /\b(?:as (?:described|discussed|shown|explained) (?:above|below|earlier|previously)|in the (?:previous|next|following|preceding) (?:section|chapter|subsection))\b/gi;
rule({ id:"STR009", title:"Vague internal reference", cat:"structure", sev:SEV.info,
  why:"'as described above' and 'in the previous chapter' break when sections move; a real cross-reference does not.",
  fix:"Replace with \\Cref{sec:...}.",
  run(ctx){ VAGUE_REF_RE.lastIndex = 0;
    let m; while ((m = VAGUE_REF_RE.exec(ctx.project.prose)) !== null)
      ctx.add("STR009", `vague internal reference: '${m[0]}'`, { at: m.index, context: ctx.project.excerpt(m.index) });
  }});

/* Sections whose whole purpose is to be short: comparing them against the
   median length of a Results section says nothing. */
const SHORT_BY_DESIGN = ["open science", "acknowledgment", "acknowledgement",
  "danksagung", "data availability", "availability statement", "declaration",
  "conflict of interest", "competing interest", "funding", "ethics", "ethical",
  "credit", "author contribution", "supplementary", "appendix", "abstract",
  "keywords", "ccs concepts", "disclosure", "preregistration", "artifact"];

/* ---- MET: counts ---- */
rule({ id:"MET001", title:"Word count over the limit", cat:"metrics", sev:SEV.warn,
  why:"Length limits are enforced by the submission system, not by the reviewers; discovering the overrun at the deadline costs a night.",
  fix:"Cut, or check whether your venue counts references (most do not).",
  run(ctx){ const max = ctx.config.option("MET001", "max_words", ctx.config.venueField("length", "max_words"));
    const min = ctx.config.option("MET001", "min_words", ctx.config.venueField("length", "min_words"));
    if (!max && !min) return;
    const n = wordCount(ctx);
    if (max && n > max)
      ctx.add("MET001", `${n.toLocaleString()} words of main text, limit ${(+max).toLocaleString()} (${(n - max).toLocaleString()} over; references and floats excluded)`,
        { file: ctx.project.main, fix: `Remove about ${(n - max).toLocaleString()} words.` });
    else if (min && n < min)
      ctx.add("MET001", `${n.toLocaleString()} words of main text, minimum ${(+min).toLocaleString()}`, { file: ctx.project.main });
  }});

rule({ id:"MET002", title:"Page count outside the venue's range", cat:"metrics", sev:SEV.error, needsBuild:true,
  why:"Page limits are the single commonest desk-reject reason, and the only reliable count comes from the compiled PDF.",
  fix:"Cut content, or move material to an appendix if the venue allows one.",
  run(ctx){ const max = ctx.config.option("MET002", "max_pages", ctx.config.venueField("length", "max_pages"));
    const min = ctx.config.option("MET002", "min_pages", ctx.config.venueField("length", "min_pages"));
    if (!max && !min) return;
    const pages = pageCount(ctx);
    if (pages === null) return;
    const excludes = ctx.config.venueField("length", "excludes");
    const note = excludes ? ` (${excludes})` : "";
    if (max && pages > max) ctx.add("MET002", `the PDF has ${pages} pages, limit ${max}${note}`, { file: ctx.project.main });
    else if (min && pages < min) ctx.add("MET002", `the PDF has ${pages} pages, minimum ${min}${note}`, { file: ctx.project.main });
  }});

rule({ id:"MET003", title:"Abstract length", cat:"metrics", sev:SEV.info,
  why:"An abstract far outside 100-300 words either omits the contribution or repeats the introduction.",
  fix:"Aim for one sentence each: problem, approach, study, finding, implication.",
  run(ctx){ const envs = ctx.project.environments("abstract");
    if (!envs.length) return;
    const n = wordsIn(ctx.project.prose.slice(envs[0].bodyStart, envs[0].bodyEnd));
    if (n >= 100 && n <= 300) return;
    ctx.add("MET003", `the abstract is ${n} words (expected 100-300)`, { at: envs[0].start });
  }});

rule({ id:"MET004", title:"Very few references", cat:"metrics", sev:SEV.info,
  why:"A thin reference list is the first thing a reviewer counts; CHI-style venues expect the related work to be genuinely covered.",
  fix:"Broaden the related work, or explain in the paper why the field is small.",
  run(ctx){ const min = ctx.config.option("MET004", "min_references", 0);
    if (!min) return;
    const cited = new Set();
    for (const c of ctx.project.anyCommands(["cite","citep","citet","autocite","parencite"], 1))
      for (const k of c.arg(0).split(",")) { const t = k.trim(); if (t) cited.add(t); }
    if (cited.size >= min) return;
    ctx.add("MET004", `only ${cited.size} distinct works are cited (expected at least ${min})`, { file: ctx.project.main });
  }});

rule({ id:"MET005", title:"Section far shorter than the rest", cat:"metrics", sev:SEV.info,
  why:"A 40-word section and a 4000-word one in the same document usually means the structure drifted from the plan.",
  fix:"Merge the stub into its neighbour, or split the giant.",
  run(ctx){ const sections = ctx.project.commands("section", 1);
    if (sections.length < 4) return;
    const [, end] = mainTextSpan(ctx);
    const bounds = [];
    sections.forEach((sec, i) => {
      if (sec.start >= end) return;
      const stop = i + 1 < sections.length ? sections[i + 1].start : end;
      bounds.push({ sec, n: wordsIn(ctx.project.prose.slice(sec.start, stop)) });
    });
    if (bounds.length < 4) return;
    const sorted = bounds.map(b => b.n).sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    if (!median) return;
    for (const b of bounds) {
      if (b.n >= Math.max(60, median * 0.15)) continue;
      const title = b.sec.arg(0).trim().toLowerCase();
      if (SHORT_BY_DESIGN.some(marker => title.includes(marker))) continue;
      ctx.add("MET005", `section "${b.sec.arg(0).slice(0, 40)}" has ${b.n} words; the median section has ${median}`, { at: b.sec.start });
    }}});
/* ---- ACC: accessibility ---- */
const PLACEHOLDER_DESC = /^\s*(?:an?\s+)?(image|figure|picture|screenshot|photo|diagram|graph|chart|plot|table|illustration|overview|example|results?|todo|tbd|description|alt text)\s*\.?\s*$/i;
const COLOUR_ONLY = /\b(?:the\s+)?(red|green|blue|orange|yellow|purple|pink|grey|gray|black|white|cyan|magenta)\s+(line|bar|curve|area|region|dot|point|marker|box|circle|square|triangle|shading|band)s?\b/gi;

function descriptionsRequired(ctx) {
  const v = ctx.config.venueField("accessibility", "descriptions_required");
  if (v !== undefined) return !!v;
  return ctx.project.documentclass().cls.toLowerCase() === "acmart";
}

/* Every environment that holds a figure. acmart's teaserfigure is not a float,
   so a figure-only scan missed the one image almost every CHI paper has. */
const FIGURE_ENVS = ["figure", "figure*", "teaserfigure", "wrapfigure", "sidewaysfigure",
                     "marginfigure", "SCfigure", "wrapfloat"];
const figuresOf = project => FIGURE_ENVS.flatMap(n => project.environments(n)).sort((a, b) => a.start - b.start);

rule({ id:"ACC001", title:"Figure without a \\Description", cat:"accessibility", sev:SEV.error,
  why:"ACM requires alt text for every figure and validates it in TAPS; at ASSETS an inaccessible submission is desk-rejected.",
  fix:"Add \\Description{...} inside the figure: say what the figure shows and what the reader should conclude from it.",
  run(ctx){ if (!descriptionsRequired(ctx)) return;
    for (const env of figuresOf(ctx.project)) {
      if (parseCommands(env.body(), "Description", 1).length) continue;
      const caps = parseCommands(env.body(), "caption", 1);
      ctx.add("ACC001", "figure has no \\Description (alt text)",
        { at: env.start, context: caps.length ? caps[0].arg(0).slice(0, 60) : "" });
    }}});

rule({ id:"ACC002", title:"\\Description is a placeholder", cat:"accessibility", sev:SEV.error,
  why:"'A figure.' satisfies the syntax and helps nobody; it is worse than nothing because it silences the check.",
  fix:"Describe the content: axes, trend, and the point the figure makes.",
  run(ctx){ const min = ctx.config.option("ACC002", "min_words", 8);
    const envs = [...new Map([...ctx.project.floats(), ...figuresOf(ctx.project)].map(e => [e.start, e])).values()]
      .sort((a, b) => a.start - b.start);
    for (const env of envs) for (const c of parseCommands(env.body(), "Description", 1)) {
      const body = c.arg(0).trim(), words = body.split(/\s+/).filter(Boolean);
      const placeholder = PLACEHOLDER_DESC.test(body);
      if (!placeholder && words.length >= min) continue;
      ctx.add("ACC002", `\\Description ${placeholder ? "is a placeholder" : `is only ${words.length} words`}`,
        { at: env.bodyStart + c.start, context: body.slice(0, 70),
          fix: `Write at least ${min} words describing what the figure shows.` });
    }}});

rule({ id:"ACC003", title:"\\Description repeats the caption", cat:"accessibility", sev:SEV.warn,
  why:"A screen-reader user hears the caption already; repeating it verbatim adds nothing they did not have.",
  fix:"Describe what is visually in the figure, which the caption does not say.",
  run(ctx){
    const envs = [...new Map([...ctx.project.floats(), ...figuresOf(ctx.project)].map(e => [e.start, e])).values()]
      .sort((a, b) => a.start - b.start);
    for (const env of envs) {
      const body = env.body();
      const caps = parseCommands(body, "caption", 1), descs = parseCommands(body, "Description", 1);
      if (!caps.length || !descs.length) continue;
      const score = similarity(caps[0].arg(0), descs[0].arg(0), 0.9);
      if (score < 0.9) continue;
      ctx.add("ACC003", `\\Description is essentially the caption again (${score.toFixed(2)} similar)`,
        { at: env.bodyStart + descs[0].start, context: descs[0].arg(0).slice(0, 70) });
    }}});

rule({ id:"ACC004", title:"Meaning carried by colour alone", cat:"accessibility", sev:SEV.warn,
  why:"'the red line' is unreadable to a colour-blind reader and to anyone printing in greyscale — about 8% of male readers.",
  fix:"Add a second cue: 'the red dashed line (baseline)'.",
  run(ctx){ const prose = ctx.project.prose;
    COLOUR_ONLY.lastIndex = 0;
    let m; while ((m = COLOUR_ONLY.exec(prose)) !== null) {
      const window = prose.slice(Math.max(0, m.index - 60), m.index + m[0].length + 60).toLowerCase();
      if (/\b(dashed|dotted|solid|hatch|striped|triangle|circle|square|marker|pattern|thick|thin|labell?ed)\b/.test(window)) continue;
      ctx.add("ACC004", `'${m[0]}' identifies data by colour alone`, { at: m.index, context: ctx.project.excerpt(m.index) });
    }}});

rule({ id:"ACC005", title:"Complex table without a description", cat:"accessibility", sev:SEV.info,
  why:"ACM suggests describing the structure of complex tables so a screen reader can convey the layout.",
  fix:"Add \\Description{...} summarising what the table contains.",
  run(ctx){ if (!descriptionsRequired(ctx)) return;
    for (const env of ctx.project.floats()) {
      if (!env.name.startsWith("table")) continue;
      const body = env.body();
      if (parseCommands(body, "Description", 1).length) continue;
      const rows = (body.match(/\\\\/g) || []).length;
      if (rows < 6) continue;
      ctx.add("ACC005", `table with about ${rows} rows has no \\Description`, { at: env.start });
    }}});

/* Since PDF 1.5 the catalog can live in a compressed object stream
   (/Type /ObjStm, FlateDecode), which is what pdfTeX writes by default and
   what LaTeX tagging produces; the raw bytes then never show /Marked true.
   Returns the inflated text of every object stream (latin1, byte for byte). */
async function inflateObjectStreams(bytes) {
  const text = new TextDecoder("latin1").decode(bytes);
  const out = [];
  const objstm = /\/Type\s*\/ObjStm/g;
  let m;
  while ((m = objstm.exec(text)) !== null) {
    const kw = /stream\r?\n/g;
    kw.lastIndex = objstm.lastIndex;
    const s = kw.exec(text);
    if (!s || s.index - objstm.lastIndex > 4096) continue;
    const start = s.index + s[0].length;
    let end = text.indexOf("endstream", start);
    if (end < 0) continue;
    while (end > start && (text[end - 1] === "\n" || text[end - 1] === "\r")) end--;
    out.push(await inflate(bytes.subarray(start, end)));
  }
  return out.join("\n");
}
async function inflate(bytes) {
  if (typeof DecompressionStream === "undefined") return "";
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate")).getReader();
  const chunks = [];
  try {
    for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); }
  } catch (e) { /* junk after the end of the data, or not deflate: keep what came out */ }
  return chunks.map(c => new TextDecoder("latin1").decode(c)).join("");
}

rule({ id:"ACC006", title:"PDF is not tagged", cat:"accessibility", sev:SEV.warn, needsBuild:true,
  why:"An untagged PDF has no reading order, so assistive technology cannot navigate it. ASSETS requires an accessible PDF at submission.",
  fix:"Compile with a recent acmart, or run the publisher's accessibility pipeline.",
  run(ctx){ if (!ctx.pdfBytes) return;
    // The whole file: the catalog of a large PDF can sit near its end.
    const text = new TextDecoder("latin1").decode(ctx.pdfBytes);
    if (/\/Marked\s*true/.test(text) || /\/Marked\s*true/.test(ctx.pdfObjects || "")) return;
    ctx.add("ACC006", "the compiled PDF does not declare itself as tagged (/MarkInfo /Marked true)",
      { file: ctx.pdfName || "the PDF" });
  }});

rule({ id:"ACC007", title:"Figure text likely too small", cat:"accessibility", sev:SEV.info,
  why:"A figure scaled below about half its natural width usually carries axis labels too small to read in print.",
  fix:"Redraw the figure at the size it will be printed rather than scaling it down.",
  run(ctx){ for (const c of ctx.project.commands("includegraphics", 1)) {
    const opts = c.opts.join(" ");
    let scale = null;
    const m1 = /(?:width\s*=\s*)?([0-9]*\.?[0-9]+)\s*\\(?:line|column|text)width/.exec(opts);
    if (m1) scale = parseFloat(m1[1]);
    else { const m2 = /scale\s*=\s*([0-9]*\.?[0-9]+)/.exec(opts); if (m2) scale = parseFloat(m2[1]); }
    if (scale === null || scale >= 0.4) continue;
    ctx.add("ACC007", `graphic scaled to ${scale} of the text width`, { at: c.start, context: ctx.project.excerpt(c.start) });
  }}});

/* ---- ANON: the double-anonymous sweep ---- */
const SELF_REF = /\b(?:(?:in|from|of|see|cf\.?)\s+)?(?:our|the\s+authors'?)\s+(?:previous|prior|earlier|own|recent|last|preliminary)\s+(?:work|study|studies|paper|papers|research|publication|experiment|dataset)\b/gi;
/* Any depth of subdomain for institutions: hci.stanford.edu, www.cs.ucl.ac.uk. */
const IDENTIFYING_HOSTS = /https?:\/\/(?:www\.)?(github\.com\/[\p{L}\p{N}_.-]+|gitlab\.com\/[\p{L}\p{N}_.-]+|bitbucket\.org\/[\p{L}\p{N}_.-]+|osf\.io\/[\p{L}\p{N}_]+|figshare\.com\/\S+|zenodo\.org\/\S+|[\p{L}\p{N}_-]+\.github\.io|researchgate\.net\/\S+|linkedin\.com\/\S+|(?:[\p{L}\p{N}_-]+\.)*uni-[\p{L}\p{N}_-]+\.de\S*|(?:[\p{L}\p{N}_-]+\.)*[\p{L}\p{N}_-]+\.ac\.[a-z]{2}\S*|(?:[\p{L}\p{N}_-]+\.)*[\p{L}\p{N}_-]+\.edu\S*)/giu;
/* Code hosts name an account in the path; whose account decides the severity. */
const CODE_HOST_OWNER = /^https?:\/\/(?:www\.)?(?:github\.com|gitlab\.com|bitbucket\.org)\/([\p{L}\p{N}_.-]+)|^https?:\/\/([\p{L}\p{N}_-]+)\.github\.io/iu;
const FUNDING = /\b(funded by|grant (?:no\.?|number)|Deutsche Forschungsgemeinschaft|DFG|BMBF|European Union'?s? Horizon|ERC|NSF (?:grant|award))\b/gi;
/* "supported by the interview data" is an argument, not a grant. */
const SUPPORTED_BY = /\b[Ss]upported\s+(?:in\s+part\s+)?by\s+(?:a\s+|an\s+|the\s+)?(?:[A-Z][\p{L}\p{N}_&.-]*\s+){0,6}(?:[Gg]rants?|Foundation|Council|Fund|Agency|Ministry|Programme|Program|Award|Fellowship)\b/gu;
function authorTokens(project) {
  const tokens = new Set();
  for (const name of ["author", "email"]) for (const c of project.commands(name, 1))
    for (const part of c.arg(0).split("@")[0].split(/[^A-Za-z]+/)) if (part.length >= 3) tokens.add(part.toLowerCase());
  return tokens;
}

rule({ id:"ANON001", title:"Author identity present in an anonymous submission", cat:"anonymity", sev:SEV.error,
  why:"Author names in a double-anonymous submission are the single most common desk reject.",
  fix:"Add the `anonymous` class option — acmart then replaces the author block automatically.",
  run(ctx){ if (!isAnonymousStage(ctx)) return;
    if (ctx.project.documentclass().options.map(o => o.toLowerCase()).includes("anonymous")) return;
    for (const name of ["author","affiliation","email","orcid","institution"]) {
      const cmds = ctx.project.commands(name, 1);
      if (!cmds.length) continue;
      ctx.add("ANON001", `\\${name} is present but the document is not compiled with the \`anonymous\` option`,
        { at: cmds[0].start, context: ctx.project.excerpt(cmds[0].start) });
      return;
    }}});

rule({ id:"ANON002", title:"Acknowledgements left in an anonymous submission", cat:"anonymity", sev:SEV.error,
  why:"Acknowledgements name colleagues, funders and institutions — they identify the authors as reliably as the author block.",
  fix:"Put them in acmart's acks environment, which the anonymous option removes for you; otherwise guard the section so it only appears in the camera-ready version.",
  run(ctx){ if (!isAnonymousStage(ctx)) return;
    // acmart's own acks environment, under the anonymous option, already is
    // the fix this rule would ask for.
    let hits = classHidesAcks(ctx) ? [] : [...ctx.project.environments("acks")];
    for (const c of ctx.project.anyCommands(["acksname","acknowledgments","acknowledgements"], 1)) hits.push(c);
    for (const c of ctx.project.anyCommands(["section","chapter"], 1))
      if (/acknowledge?ment|danksagung/i.test(c.arg(0))) hits.push(c);
    hits = hits.filter(h => !isSuppressed(ctx, h.start)).sort((a, b) => a.start - b.start);
    if (!hits.length) return;
    ctx.add("ANON002", "an acknowledgements section is present", { at: hits[0].start,
      fix: "Move it into \\begin{acks}...\\end{acks}, or remove it for review." });
  }});

rule({ id:"ANON003", title:"Identifying link", cat:"anonymity", sev:SEV.error,
  why:"A repository or project URL under your own account de-anonymises the submission in one click.",
  fix:"Use an anonymised mirror (anonymous.4open.science, an anonymous OSF view-only link) for review.",
  run(ctx){ if (!isAnonymousStage(ctx)) return;
    IDENTIFYING_HOSTS.lastIndex = 0;
    const allow = asList(ctx.config.option("ANON003", "allow", [])).map(a => String(a).toLowerCase());
    const tokens = authorTokens(ctx.project);
    let m; while ((m = IDENTIFYING_HOSTS.exec(ctx.project.text)) !== null) {
      const url = m[0];
      if (allow.some(a => url.toLowerCase().includes(a))) continue;
      if (url.toLowerCase().includes("anonymous")) continue;
      if (isSuppressed(ctx, m.index)) continue;
      // github.com/pytorch/pytorch is somebody else's account. Only an account
      // that matches an author is certain; any other is worth a look.
      const owner = CODE_HOST_OWNER.exec(url);
      const name = owner ? (owner[1] || owner[2] || "").toLowerCase() : "";
      if (owner && ![...tokens].some(t => name.includes(t)))
        ctx.add("ANON003", `repository link under the account \`${name}\`; if it is yours, it identifies you: ${url.slice(0, 60)}`,
          { at: m.index, context: ctx.project.excerpt(m.index), severity: SEV.warn });
      else
        ctx.add("ANON003", `identifying link: ${url.slice(0, 70)}`, { at: m.index, context: ctx.project.excerpt(m.index) });
    }}});

rule({ id:"ANON004", title:"Funding statement in an anonymous submission", cat:"anonymity", sev:SEV.warn,
  why:"A named grant identifies the group as precisely as a name does.",
  fix:"Move the funding statement to the camera-ready version.",
  run(ctx){ if (!isAnonymousStage(ctx)) return;
    const seen = new Set();
    const hits = [...ctx.project.prose.matchAll(FUNDING), ...ctx.project.prose.matchAll(SUPPORTED_BY)]
      .sort((a, b) => a.index - b.index);
    for (const m of hits) {
      if (isSuppressed(ctx, m.index)) continue;
      const loc = ctx.project.locate(m.index), key = loc.file + ":" + loc.line;
      if (seen.has(key)) continue;
      seen.add(key);
      ctx.add("ANON004", `funding mentioned: '${m[0]}'`, { at: m.index, context: ctx.project.excerpt(m.index) });
      if (seen.size >= 3) return;
    }}});

rule({ id:"ANON005", title:"Self-citation phrased in the first person", cat:"anonymity", sev:SEV.warn,
  why:"'In our previous work [12]' tells the reviewer exactly who wrote this. Venues ask you to cite your own work in the third person instead.",
  fix:"Rewrite as 'Prior work [12] showed ...'. Note that ASSETS explicitly asks you NOT to anonymise the citation itself.",
  run(ctx){ if (!isAnonymousStage(ctx)) return;
    SELF_REF.lastIndex = 0;
    let m; while ((m = SELF_REF.exec(ctx.project.prose)) !== null)
      ctx.add("ANON005", `self-identifying phrase: '${m[0]}'`, { at: m.index, context: ctx.project.excerpt(m.index) });
  }});

rule({ id:"ANON006", title:"PDF metadata names the author", cat:"anonymity", sev:SEV.error, needsBuild:true,
  why:"Reviewers see the document properties. An anonymised body with your name in the PDF metadata is the classic near-miss.",
  fix:"Clear the metadata with \\hypersetup{pdfauthor={}}, or let the anonymous class option do it.",
  run(ctx){ if (!isAnonymousStage(ctx) || !ctx.pdfBytes) return;
    // A PDF carries the author in two unrelated places: the Info dictionary
    // and an XMP packet. Reading only the first left the commoner unread.
    const text = new TextDecoder("utf-8").decode(ctx.pdfBytes.slice(0, 32e6));
    const patterns = [[/\/Author\s*\(([^)]{1,200})\)/g, "metadata"],
                      [/<pdf:Author>([^<]{1,200})<\/pdf:Author>/g, "XMP metadata"],
                      [/<dc:creator>[\s\S]{0,200}?<rdf:li[^>]*>([^<]{1,200})<\/rdf:li>/g, "XMP metadata"]];
    for (const [pattern, where] of patterns) {
      for (const m of text.matchAll(pattern)) {
        const value = m[1].trim();
        if (!value || ["anonymous","anonymous author(s)"].includes(value.toLowerCase())) continue;
        ctx.add("ANON006", `the PDF ${where} author is "${value.slice(0, 60)}"`, { file: ctx.pdfName || "the PDF" });
        return;
      }
    }}});

rule({ id:"ANON007", title:"Anonymous option left in a camera-ready document", cat:"anonymity", sev:SEV.error,
  why:"The mirror image of ANON001, and just as costly: the published version credits 'Anonymous Author(s)'.",
  fix:"Remove `anonymous` and `review` from \\documentclass for the final version.",
  run(ctx){ if (ctx.config.stage !== "final" || ctx.config.anonymous) return;
    const cmds = ctx.project.commands("documentclass", 1);
    if (!cmds.length) return;
    const options = cmds[0].opt(0).split(",").map(o => o.trim().toLowerCase());
    const leftover = ["anonymous","review"].filter(o => options.includes(o));
    if (!leftover.length) return;
    ctx.add("ANON007", `\\documentclass still has: ${leftover.join(", ")}`,
      { at: cmds[0].start, context: ctx.project.excerpt(cmds[0].start) });
  }});

/* ---- POL: required statements and reporting conventions ---- */
const ETHICS = /\b(ethic(?:s|al)\s+(?:approval|committee|board|review|clearance)|ethics vote|IRB|institutional review board|informed consent|Ethikkommission)\b/i;
const AI_DISCLOSURE = /\b(generative\s+AI|large language model|LLM|ChatGPT|GPT-[0-9]|Claude|Copilot|AI[- ]assisted|AI writing|künstliche Intelligenz)\b/i;
const DATA_AVAILABILITY = /\b(data\s+(?:and\s+materials\s+)?(?:are|is)?\s*available|availability statement|open science|supplementary material|we (?:share|provide|release) (?:our|the) (?:data|code|materials)|osf\.io|zenodo|preregist(?:ered|ration))\b/i;
const BARE_P = /\bp\s*[<>]\s*\.?0*5\b|\bp\s*[<>]\s*0?\.0?5\b/gi;
const P_VALUE = /\bp\s*[<=>]\s*0?\.\d+/gi;
const TEST_STAT = /\b([FtχUWHZ]|chi\^?2)\s*(\([^)]{1,30}\))?\s*=\s*[-−]?\d/g;
const EFFECT_SIZE = /(\\eta|η|eta)[\^_]?2|\bCohen'?s?\s*d\b|\bd(?:(?:_|\s+)?[{~]?(?:z|s|av|rm)[}~]?)?\s*=\s*[-−]?\d|\br\s*=\s*[-−]?[01]?\.\d|\bomega\^?2|\bpartial\s+eta|\bCramer'?s?\s*V\b|\bodds ratio\b|\bOR\s*=/i;
const DEMOGRAPHICS = /\b(age[ds]?\b|M\s*=\s*\d|mean age|years old|Jahre alt|gender|women|men|non-?binary)\b/gi;

function venueRequires(ctx, key, ruleId) {
  if (ruleId) {
    const explicit = ctx.config.option(ruleId, "required", undefined);
    if (explicit !== undefined && explicit !== null) return !!explicit;
  }
  return !!ctx.config.venueField("requires", key);
}
function venueAlreadyRequires(ctx, command) {
  for (const spec of ctx.config.venueField("required_commands") || []) {
    const name = typeof spec === "string" ? spec : spec.command;
    if (String(name || "").replace(/^\\/, "").toLowerCase() === command.toLowerCase()) return true;
  }
  return false;
}

rule({ id:"POL001", title:"No AI-use disclosure", cat:"policy", sev:SEV.warn,
  why:"ACM's authorship policy requires disclosing the use of generative AI in producing the work; most universities now require the same in a thesis.",
  fix:"Add a short statement saying which tools were used and for what — or that none were.",
  run(ctx){ if (!venueRequires(ctx, "ai_disclosure", "POL001")) return;
    if (AI_DISCLOSURE.test(ctx.project.prose)) return;
    ctx.add("POL001", "no statement about the use (or non-use) of generative AI", { file: ctx.project.main });
  }});

rule({ id:"POL002", title:"Study reported without an ethics statement", cat:"policy", sev:SEV.warn,
  why:"A study with human participants and no word about ethics approval or consent is a reviewer's first question and an examiner's second.",
  fix:"Add one sentence: approving body, approval number, and that participants gave informed consent.",
  run(ctx){ if (!hasStudy(ctx) || ETHICS.test(ctx.project.prose)) return;
    ctx.add("POL002", "the document reports a study but never mentions ethics approval or informed consent", { file: ctx.project.main });
  }});

rule({ id:"POL003", title:"No data availability / open science statement", cat:"policy", sev:SEV.info,
  why:"Open science statements are expected across HCI now, and several venues have a dedicated field for one.",
  fix:"Say where the data, materials and analysis code are — or why they cannot be shared.",
  run(ctx){ if (!venueRequires(ctx, "data_availability", "POL003") && !hasStudy(ctx)) return;
    if (DATA_AVAILABILITY.test(ctx.project.prose)) return;
    ctx.add("POL003", "no data availability or open science statement found", { file: ctx.project.main });
  }});

rule({ id:"POL004", title:"Participants described without demographics", cat:"policy", sev:SEV.info,
  why:"Reviewers expect N, age (M/SD) and relevant characteristics; missing them is a predictable revision request.",
  fix:"Report N, age M/SD, gender distribution and compensation.",
  run(ctx){ if (!hasStudy(ctx)) return;
    if ((ctx.project.prose.match(DEMOGRAPHICS) || []).length >= 2) return;
    STUDY_SIGNALS.lastIndex = 0;
    const m = STUDY_SIGNALS.exec(ctx.project.prose);
    ctx.add("POL004", "participants are mentioned but no demographics are reported",
      m ? { at: m.index } : { file: ctx.project.main });
  }});

rule({ id:"POL005", title:"Significance reported without an exact p value", cat:"policy", sev:SEV.info,
  why:"APA style asks for exact p values; a bare 'p < .05' hides how strong the evidence actually is.",
  fix:"Report the exact value, e.g. p = .032 (use p < .001 only below that threshold).",
  run(ctx){ BARE_P.lastIndex = 0;
    let m; while ((m = BARE_P.exec(ctx.project.prose)) !== null)
      ctx.add("POL005", `'${m[0]}' instead of an exact p value`, { at: m.index, context: ctx.project.excerpt(m.index) });
  }});

rule({ id:"POL006", title:"Test statistic without degrees of freedom", cat:"policy", sev:SEV.info,
  why:"F, t and chi-square are uninterpretable without their degrees of freedom.",
  fix:"Write F(2, 46) = 4.71 rather than F = 4.71.",
  run(ctx){ TEST_STAT.lastIndex = 0;
    let m; while ((m = TEST_STAT.exec(ctx.project.prose)) !== null) {
      if (m[2]) continue;
      if (!["f","t"].includes(m[1].toLowerCase())) continue;
      ctx.add("POL006", `'${m[0].trim()}' has no degrees of freedom`, { at: m.index, context: ctx.project.excerpt(m.index) });
    }}});

rule({ id:"POL007", title:"Significant result without an effect size", cat:"policy", sev:SEV.info,
  why:"A p value says whether an effect exists; only an effect size says whether it matters. Most HCI venues expect both.",
  fix:"Report an effect size next to the test (eta squared, Cohen's d, r).",
  run(ctx){ const prose = ctx.project.prose;
    const win = Number(ctx.config.option("POL007", "window_chars", 320)) || 320;
    P_VALUE.lastIndex = 0;
    let m; while ((m = P_VALUE.exec(prose)) !== null) {
      const window = prose.slice(Math.max(0, m.index - win), m.index + m[0].length + win);
      if (EFFECT_SIZE.test(window)) continue;
      ctx.add("POL007", `'${m[0]}' is reported with no effect size nearby`, { at: m.index, context: ctx.project.excerpt(m.index) });
    }}});

rule({ id:"POL008", title:"ACM CCS concepts missing", cat:"policy", sev:SEV.error,
  why:"ACM requires CCS concepts; TAPS rejects submissions without them.",
  fix:"Generate the block at dl.acm.org/ccs and paste the \\ccsdesc lines below the abstract.",
  run(ctx){ if (ctx.project.documentclass().cls.toLowerCase() !== "acmart") return;
    if (venueAlreadyRequires(ctx, "ccsdesc")) return;
    if (ctx.project.commands("ccsdesc", 1).length || ctx.project.environments("CCSXML").length) return;
    ctx.add("POL008", "no \\ccsdesc / CCSXML block found", { file: ctx.project.main });
  }});

/* Values copied from acmart's sample-sigconf.tex. Each is distinctive enough
   that no real paper contains it. */
const ACM_SAMPLE_VALUES = [
  [/Make sure to enter the correct conference title/i, "the sample conference title in \\acmConference"],
  [/Woodstock\s*'18|Neural Gaze Detection/, "the sample conference (Woodstock '18)"],
  [/XXXXXXX\.XXXXXXX/, "the sample DOI XXXXXXX.XXXXXXX"],
  [/978-1-4503-XXXX-X/, "the sample ISBN"],
  [/\\received(?:\[[^\]]*\])?\s*\{\s*(?:20 February 2007|12 March 2009|5 June 2009)\s*\}/, "the sample \\received dates"],
  [/Do Not Use This Code/, "the sample CCS concept"],
  [/Do,\s*Not,\s*Us,\s*This,\s*Code/, "the sample keywords"],
  [/The Name of the Title Is Hope/, "the sample title"],
  [/Ben Trovato|Institute for Clarity in Documentation|trovato@corporation\.com/, "the sample author block"],
];

rule({ id:"POL012", title:"acmart sample values left in the document", cat:"policy", sev:SEV.warn,
  why:"acmart's sample file fills the reference block, the DOI and the 'Received' line with placeholders, and a review PDF prints them: 'Make sure to enter the correct conference title...', https://doi.org/XXXXXXX.XXXXXXX, 'Received 20 February 2007'. A reviewer reads them as a template nobody finished.",
  fix:"Delete the sample \\acmConference, \\acmDOI, \\acmISBN and \\received lines, or replace them with the values from your rights e-mail; for review, \\settopmatter{printacmref=false} drops the reference block.",
  run(ctx){ if (ctx.project.documentclass().cls.toLowerCase() !== "acmart") return;
    const text = ctx.project.text;
    for (const [re, what] of ACM_SAMPLE_VALUES) {
      const m = re.exec(text);
      if (m) ctx.add("POL012", `${what} is still in the document`, { at: m.index, context: ctx.project.excerpt(m.index) });
    }
  }});

rule({ id:"POL009", title:"Keywords missing", cat:"policy", sev:SEV.warn,
  why:"Keywords drive indexing and search; ACM templates expect them and TAPS flags their absence.",
  fix:"Add \\keywords{...} with 3-6 terms.",
  run(ctx){ if (ctx.project.documentclass().cls.toLowerCase() !== "acmart") return;
    if (venueAlreadyRequires(ctx, "keywords")) return;
    if (ctx.project.commands("keywords", 1).length) return;
    ctx.add("POL009", "no \\keywords{...} found", { file: ctx.project.main });
  }});

/* ---- THE: thesis formalities ---- */
const DECLARATION = /(eigenst[äa]ndigkeitserkl[äa]rung|selbst[äa]ndigkeitserkl[äa]rung|erkl[äa]rung\s+zur\s+(?:selbst[äa]ndigen|eigenst[äa]ndigen)|declaration\s+of\s+(?:originality|authorship|academic\s+integrity)|statement\s+of\s+originality|ich\s+versichere|hiermit\s+erkl[äa]re\s+ich)/i;
const AI_CLAUSE = /(hilfsmittel|aids|generative\s+ai|k[üu]nstliche[rn]?\s+intelligenz|large\s+language\s+model|llm|chatgpt|ai[- ]?tools?)/i;
const GERMAN_MARKERS = /\b(und|der|die|das|nicht|werden|wurde|Untersuchung|Ergebnisse|Zusammenfassung)\b/g;
/* Classes that are unambiguously a paper. A declaration of originality is not
   something an ACM submission has, whatever profile happens to be selected. */
const PAPER_CLASSES = new Set(["acmart", "elsarticle", "ieeetran", "llncs",
  "sig-alternate", "acmconf", "revtex4", "revtex4-1", "revtex4-2", "svjour3",
  "interact", "tandf", "wileynj", "springer"]);
const isThesis = ctx => !PAPER_CLASSES.has(ctx.project.documentclass().cls.toLowerCase())
  && (ctx.config.profile.startsWith("thesis") || ctx.project.isThesisLike());

rule({ id:"THE001", title:"No declaration of originality", cat:"structure", sev:SEV.error,
  why:"Nearly every German examination regulation requires a signed declaration; a thesis submitted without one can be rejected on formal grounds alone.",
  fix:"Add the declaration your examination office prescribes, including the clause on permitted aids.",
  run(ctx){ if (!isThesis(ctx) || !ctx.config.option("THE001", "required", true)) return;
    if (DECLARATION.test(ctx.project.prose) || DECLARATION.test(ctx.project.text)) return;
    ctx.add("THE001", "no declaration of originality (Eigenständigkeitserklärung) found", { file: ctx.project.main });
  }});

rule({ id:"THE002", title:"Declaration does not mention permitted aids or AI", cat:"structure", sev:SEV.warn,
  why:"Most universities have added a clause on generative AI to the standard declaration; using last year's template silently omits it.",
  fix:"Use the current wording from your examination office.",
  run(ctx){ if (!isThesis(ctx)) return;
    const m = DECLARATION.exec(ctx.project.prose);
    if (!m) return;
    if (AI_CLAUSE.test(ctx.project.prose.slice(m.index, m.index + 2500))) return;
    ctx.add("THE002", "the declaration does not mention permitted aids or generative AI", { at: m.index });
  }});

rule({ id:"THE003", title:"Abstract in only one language", cat:"structure", sev:SEV.warn,
  why:"German CS programmes almost always require both a German Zusammenfassung and an English abstract.",
  fix:"Add the missing one.",
  run(ctx){ if (!isThesis(ctx) || !ctx.config.option("THE003", "required", true)) return;
    const text = ctx.project.text;
    const hasGerman = /\\(chapter|section)\*?\s*\{[^}]*(Zusammenfassung|Kurzfassung|Abstrakt)/i.test(text);
    const hasEnglish = ctx.project.environments("abstract").length > 0 ||
                       /\\(chapter|section)\*?\s*\{[^}]*Abstract/i.test(text);
    if (hasGerman === hasEnglish) return;
    ctx.add("THE003", `only one abstract found; the ${hasEnglish ? "German (Zusammenfassung)" : "English (Abstract)"} one is missing`,
      { file: ctx.project.main });
  }});

rule({ id:"THE004", title:"No list of figures or tables", cat:"structure", sev:SEV.info,
  why:"Once a document has a dozen floats, examiners expect to be able to find them from the front matter.",
  fix:"Add \\listoffigures and \\listoftables after the table of contents.",
  run(ctx){ if (!isThesis(ctx)) return;
    const floats = ctx.project.floats(), threshold = Number(ctx.config.option("THE004", "min_floats", 8)) || 8;
    if (floats.length < threshold) return;
    const text = ctx.project.text, missing = [];
    if (!/\\listoffigures/.test(text) && floats.filter(e => e.name.startsWith("figure")).length >= threshold) missing.push("\\listoffigures");
    if (!/\\listoftables/.test(text) && floats.filter(e => e.name.startsWith("table")).length >= threshold) missing.push("\\listoftables");
    if (!missing.length) return;
    ctx.add("THE004", `${floats.length} floats but no ${missing.join(" or ")}`, { file: ctx.project.main });
  }});

rule({ id:"THE005", title:"No table of contents", cat:"structure", sev:SEV.warn,
  why:"A thesis without a table of contents is unreadable as a document and unmarkable as an artefact.",
  fix:"Add \\tableofcontents after the title page.",
  run(ctx){ if (!isThesis(ctx) || /\\tableofcontents/.test(ctx.project.text)) return;
    ctx.add("THE005", "no \\tableofcontents found", { file: ctx.project.main });
  }});

rule({ id:"THE006", title:"Chapter with no content of its own", cat:"structure", sev:SEV.info,
  why:"A chapter that opens straight onto its first section gives the reader no idea what is coming.",
  fix:"Write two or three sentences under the chapter heading saying what the chapter does.",
  run(ctx){ if (!isThesis(ctx)) return;
    const minWords = Number(ctx.config.option("THE006", "min_words", 25)) || 25;
    const chapters = ctx.project.commands("chapter", 1), sections = ctx.project.commands("section", 1);
    for (const ch of chapters) {
      const next = sections.find(s => s.start > ch.start);
      if (!next) continue;
      const n = wordsIn(ctx.project.prose.slice(ch.end, next.start));
      if (n >= minWords) continue;
      ctx.add("THE006", `chapter "${ch.arg(0).slice(0, 40)}" goes straight into its first section`, { at: ch.start });
    }}});

rule({ id:"THE007", title:"Mixed languages in the running text", cat:"language", sev:SEV.info,
  why:"A thesis written in English with German paragraphs left in (or the reverse) usually means text was reused without translation.",
  fix:"Translate the stray passages.",
  run(ctx){ if (!isThesis(ctx) || !ctx.config.language.startsWith("en")) return;
    for (const line of ctx.project.lines) {
      if (line.verbatim || line.code.trim().length < 60) continue;
      if ((line.code.match(GERMAN_MARKERS) || []).length < 4) continue;
      ctx.add("THE007", "this line looks like German in an English document",
        { file: line.file, line: line.lineno, context: line.raw.trim().slice(0, 96) });
    }}});

/* ---- VEN: venue packs ---- */
const asList = v => v == null ? [] : (Array.isArray(v) ? v.filter(x => x != null && x !== "") : [v]);
const stageKey = ctx => ctx.config.stage === "final" ? "final" : "submission";

rule({ id:"VEN001", title:"Wrong document class for this venue", cat:"policy", sev:SEV.error,
  why:"Using the wrong template is an explicit desk-reject criterion at CHI and ASSETS.",
  fix:"Switch to the class the venue's author guide specifies.",
  run(ctx){ const expected = ctx.config.venue.document_class;
    if (!expected) return;
    const { cls } = ctx.project.documentclass();
    if (cls.toLowerCase() === expected.toLowerCase()) return;
    const cmds = ctx.project.commands("documentclass", 1);
    ctx.add("VEN001", `${ctx.config.venue.name} expects \\documentclass{${expected}}, this document uses {${cls || "nothing"}}`,
      cmds.length ? { at: cmds[0].start } : { file: ctx.project.main });
  }});

rule({ id:"VEN002", title:"Document class options do not match the venue", cat:"policy", sev:SEV.error,
  why:"The submission and camera-ready formats differ by a few class options; the wrong ones produce a PDF in the wrong format entirely.",
  fix:"Use the option set the venue specifies for this stage.",
  run(ctx){ const stage = stageKey(ctx);
    const spec = (ctx.config.venue.class_options || {})[stage];
    if (!spec) return;
    const present = ctx.project.documentclass().options.map(o => o.toLowerCase());
    const cmds = ctx.project.commands("documentclass", 1);
    const loc = cmds.length ? { at: cmds[0].start, context: ctx.project.excerpt(cmds[0].start) } : { file: ctx.project.main };
    for (const option of asList(spec.required))
      if (!present.includes(String(option).toLowerCase()))
        ctx.add("VEN002", `missing \\documentclass option \`${option}\` (required for ${stage})`,
          { ...loc, fix: `Add \`${option}\` to the class options.` });
    for (const option of asList(spec.forbidden))
      if (present.includes(String(option).toLowerCase()))
        ctx.add("VEN002", `\\documentclass option \`${option}\` must not be used for ${stage}`,
          { ...loc, fix: `Remove \`${option}\`.` });
    const allowed = asList(spec.one_of).map(o => String(o).toLowerCase());
    if (allowed.length && !allowed.some(o => present.includes(o)))
      ctx.add("VEN002", `expected one of these class options for ${stage}: ${allowed.join(", ")}`,
        { ...loc, fix: `Add one of: ${allowed.join(", ")}.` });
  }});

rule({ id:"VEN003", title:"Wrong bibliography style", cat:"policy", sev:SEV.error,
  why:"ACM venues require the ACM Reference Format; a different .bst produces a reference list the publisher will reject.",
  fix:"Set the style the venue requires.",
  run(ctx){ const expected = ctx.config.venue.bibliography_style;
    if (!expected) return;
    const cmds = ctx.project.commands("bibliographystyle", 1);
    if (!cmds.length) {
      const pkgs = ctx.project.packages();
      if (!pkgs.has("biblatex")) return;
      const options = (pkgs.get("biblatex") || []).join(" ").toLowerCase();
      if (options.includes(expected.toLowerCase())) return;
      ctx.add("VEN003", `biblatex is used but the venue expects the ${expected} style`, { file: ctx.project.main });
      return;
    }
    const actual = cmds[0].arg(0).trim();
    if (actual.toLowerCase() === expected.toLowerCase()) return;
    ctx.add("VEN003", `\\bibliographystyle{${actual}} but ${ctx.config.venue.name} requires {${expected}}`,
      { at: cmds[0].start, fix: `Change it to \\bibliographystyle{${expected}}.` });
  }});

rule({ id:"VEN004", title:"Required command missing", cat:"policy", sev:SEV.error,
  why:"Venues and publishers require specific commands (CCS concepts, keywords, highlights); their absence stops the production pipeline.",
  fix:"Add the command the venue requires.",
  run(ctx){ for (const spec of asList(ctx.config.venue.required_commands)) {
    const rawName = typeof spec === "string" ? spec : (spec && (spec.command || spec.name));
    const name = String(rawName || "").trim().replace(/^\\/, "");
    if (!name) continue;
    if (ctx.project.commands(name, 1).length || ctx.project.environments(name).length) continue;
    const why = typeof spec === "object" && spec && spec.why ? `: ${spec.why}` : "";
    const sev = typeof spec === "object" && spec && spec.severity
      ? parseSev(spec.severity, ctx.config.severityFor("VEN004")) : undefined;
    ctx.add("VEN004", `\\${name} is required by ${ctx.config.venue.name}${why}`,
      { file: ctx.project.main, severity: sev, fix: `Add \\${name}{...}.` });
  }}});

rule({ id:"VEN005", title:"Required statement missing", cat:"policy", sev:SEV.warn,
  why:"Publishers increasingly require named statements — data availability, declaration of interest, CRediT roles. A missing one bounces the submission back at the worst moment.",
  fix:"Add the statement the venue's author guide asks for.",
  run(ctx){ for (const spec of asList(ctx.config.venue.required_statements)) {
    if (!spec || !spec.pattern) continue;
    let re;
    try { re = new RegExp(spec.pattern, "i"); } catch (err) { continue; }
    if (re.test(ctx.project.prose)) continue;
    ctx.add("VEN005", `no ${spec.name || spec.pattern} found, which ${ctx.config.venue.name} requires`,
      { file: ctx.project.main, severity: SEV[spec.severity] || undefined, fix: spec.fix || `Add a ${spec.name}.` });
  }}});

const BUILD_ARTEFACTS = [".synctex.gz", ".synctex", ".synctex(busy)", ".synctex.gz(busy)", ".run.xml",
  ".fdb_latexmk", ".fls", ".aux", ".log", ".blg", ".out", ".toc", ".lof", ".lot", ".bcf", ".xdv",
  ".nav", ".snm", ".vrb", ".auxlock"];

rule({ id:"VEN006", title:"File name unsafe for the publisher's pipeline", cat:"policy", sev:SEV.error,
  why:"ACM's TAPS rejects source packages whose file names contain spaces or characters outside letters, digits, dash and underscore.",
  fix:"Rename the file to use only A-Z a-z 0-9 - _ and a single dot before the extension.",
  run(ctx){ if (!ctx.config.venue.filename_charset_strict) return;
    const allowed = /^[A-Za-z0-9_-]+(\.[A-Za-z0-9]+)?$/;
    let n = 0;
    for (const path of ctx.allFiles.keys()) {
      const base = path.split("/").pop();
      // What a compile leaves behind; nobody uploads main.synctex.gz.
      if (!base || base.startsWith(".") || BUILD_ARTEFACTS.some(s => base.toLowerCase().endsWith(s))
          || allowed.test(base) || ctx.config.ignores(path)) continue;
      ctx.add("VEN006", `\`${path}\` ${base.includes(" ") ? "contains a space" : "contains characters TAPS rejects"}`,
        { file: path, fix: "Rename it: letters, digits, dash and underscore only." });
      if (++n > 25) return;
    }}});

rule({ id:"VEN007", title:"Package not on the venue's accepted list", cat:"policy", sev:SEV.warn,
  why:"ACM TAPS compiles your sources itself and only supports an approved package list; an unsupported package fails at production, after acceptance.",
  fix:"Replace it, or check the current accepted-packages list.",
  run(ctx){ const forbidden = new Set(asList(ctx.config.venue.forbidden_packages).map(p => String(p).toLowerCase()));
    if (!forbidden.size) return;
    const fixText = ctx.config.venue.forbidden_packages_fix || undefined;
    for (const name of ctx.project.packages().keys()) {
      const low = name.toLowerCase();
      if (!forbidden.has(low)) continue;
      const cmds = ctx.project.commands("usepackage", 1)
        .filter(c => c.arg(0).split(",").some(p => p.trim().toLowerCase() === low));
      ctx.add("VEN007", `package \`${name}\` is not accepted by ${ctx.config.venue.name}`,
        cmds.length ? { at: cmds[0].start, fix: fixText } : { file: ctx.project.main, fix: fixText });
    }}});

rule({ id:"VEN008", title:"Venue pack has not been re-verified recently", cat:"policy", sev:SEV.info,
  why:"Page limits and required statements change every cycle. A checker that states an outdated limit confidently is worse than one that admits it does not know.",
  fix:"Open the current call for papers, confirm the values, and update the pack.",
  run(ctx){ const pack = ctx.config.venue;
    if (!pack || !pack.name) return;
    if (!pack.verified) { ctx.add("VEN008", `venue pack \`${ctx.config.venueKey}\` has no verified date`, { file: ctx.project.main }); return; }
    const maxMonths = Number(ctx.config.option("VEN008", "max_age_months", 9)) || 9;
    const months = (Date.now() - new Date(pack.verified).getTime()) / (1000 * 60 * 60 * 24 * 30.4);
    if (months < maxMonths) return;
    ctx.add("VEN008", `venue pack \`${ctx.config.venueKey}\` was last verified ${pack.verified} (${months.toFixed(0)} months ago)`,
      { file: ctx.project.main, fix: `Re-read ${pack.source_url || "the current call for papers"} and update the pack.` });
  }});

rule({ id:"VEN009", title:"Text the venue does not allow", cat:"policy", sev:SEV.warn,
  why:"Some venues forbid specific content in a submission — a visible author block, a non-anonymous repository link, a placeholder title.",
  fix:"Remove or replace the offending text.",
  run(ctx){ for (const spec of asList(ctx.config.venue.forbidden_text)) {
    if (!spec || !spec.pattern) continue;
    let re;
    try { re = new RegExp(spec.pattern, "gi"); } catch (err) { continue; }
    let m, n = 0;
    while ((m = re.exec(ctx.project.text)) !== null && n++ < 5)
      ctx.add("VEN009", `${spec.name || "forbidden text"}: '${m[0].slice(0, 60)}'`,
        { at: m.index, severity: SEV[spec.severity] || undefined, fix: spec.fix || "Remove it." });
  }}});

/* ---- LOG: what the TeX log says ---- */
rule({ id:"LOG001", title:"The document did not compile cleanly", cat:"compile", sev:SEV.error, needsBuild:true,
  why:"An error in the log means the PDF you are looking at is stale or incomplete.",
  fix:"Read the first error; everything after it is usually a consequence.",
  run(ctx){ if (!ctx.log) return;
    const seen = new Set();
    for (const m of ctx.log.matchAll(/^! (.+)$/gm)) {
      const message = m[1].trim();
      if (seen.has(message) || message.startsWith("==")) continue;
      seen.add(message);
      const window = ctx.log.slice(Math.max(0, m.index - 2000), m.index + 400);
      const hits = [...window.matchAll(/^(?:\.\/)?(\S+\.tex):(\d+):/gm)];
      const last = hits.length ? hits[hits.length - 1] : null;
      ctx.add("LOG001", `LaTeX error: ${message}`,
        last ? { file: last[1], line: parseInt(last[2], 10) } : { file: ctx.project.main });
      if (seen.size >= 10) break;
    }}});

rule({ id:"LOG002", title:"Undefined references in the compiled document", cat:"compile", sev:SEV.error, needsBuild:true,
  why:"Each of these prints as '??' in the PDF.", fix:"Define the label, or fix the key — then compile twice.",
  run(ctx){ if (!ctx.log) return;
    const keys = new Set([...ctx.log.matchAll(/LaTeX Warning: Reference `([^']+)' on page \S+ undefined/g)].map(m => m[1]));
    for (const key of keys) ctx.add("LOG002", `reference \`${key}\` is undefined in the compiled PDF`, { file: ctx.project.main });
  }});

rule({ id:"LOG003", title:"Undefined citations in the compiled document", cat:"compile", sev:SEV.error, needsBuild:true,
  why:"Each of these prints as '[?]' and is missing from the reference list.",
  fix:"Add the entry, then run bibtex/biber and compile twice.",
  run(ctx){ if (!ctx.log) return;
    const keys = new Set([...ctx.log.matchAll(/Warning: Citation `([^']+)' on page \S+ undefined/g)].map(m => m[1]));
    for (const key of keys) ctx.add("LOG003", `citation \`${key}\` is undefined in the compiled PDF`, { file: ctx.project.main });
  }});

rule({ id:"LOG004", title:"Multiply defined labels", cat:"compile", sev:SEV.error, needsBuild:true,
  why:"References to a duplicated label silently point at whichever came last.", fix:"Rename one of them.",
  run(ctx){ if (!ctx.log) return;
    const keys = new Set([...ctx.log.matchAll(/LaTeX Warning: Label `([^']+)' multiply defined/g)].map(m => m[1]));
    for (const key of keys) ctx.add("LOG004", `label \`${key}\` is defined more than once`, { file: ctx.project.main });
  }});

rule({ id:"LOG005", title:"Text overflowing the margin", cat:"compile", sev:SEV.warn, needsBuild:true,
  why:"An overfull hbox is text sticking out past the text block. A few are unavoidable; dozens mean nobody has looked at the printed page.",
  fix:"Rewrite the line, add a hyphenation hint, or resize the offending table or URL.",
  run(ctx){ if (!ctx.log) return;
    const minPt = Number(ctx.config.option("LOG005", "min_points", 5)) || 5;
    const maxReported = Number(ctx.config.option("LOG005", "max_reported", 15)) || 15;
    const bad = [];
    for (const m of ctx.log.matchAll(/^(Overfull|Underfull)\s+\\([hv])box\s+\((\d+(?:\.\d+)?)pt too ([\p{L}\p{N}_]+)\)(?:.*?at lines? (\d+))?/gmu)) {
      if (m[1] !== "Overfull" || m[2] !== "h") continue;
      const size = parseFloat(m[3]);
      if (size < minPt) continue;
      bad.push({ size, line: m[5] ? parseInt(m[5], 10) : null });
    }
    if (!bad.length) return;
    bad.sort((a, b) => b.size - a.size);
    for (const b of bad.slice(0, maxReported))
      ctx.add("LOG005", `text overflows the margin by ${b.size.toFixed(1)}pt`, { file: ctx.project.main, line: b.line });
    if (bad.length > maxReported)
      ctx.add("LOG005", `${bad.length - maxReported} further overfull boxes not listed`, { file: ctx.project.main, severity: SEV.info });
  }});

rule({ id:"LOG006", title:"Characters missing from the font", cat:"compile", sev:SEV.error, needsBuild:true,
  why:"A missing character prints as nothing at all — a silently empty gap where a letter should be, typically an umlaut or a dash.",
  fix:"Load the right font encoding, or switch to LuaLaTeX/XeLaTeX for Unicode.",
  run(ctx){ if (!ctx.log) return;
    const seen = new Set();
    for (const m of ctx.log.matchAll(/Missing character: There is no (\S+) .*?in font ([^!\n]+)/g)) {
      const key = m[1] + "|" + m[2].trim();
      if (seen.has(key)) continue;
      seen.add(key);
      ctx.add("LOG006", `character ${m[1]} is missing from font ${m[2].trim()}`, { file: ctx.project.main });
      if (seen.size >= 8) break;
    }}});

rule({ id:"LOG007", title:"The document needs another compilation pass", cat:"compile", sev:SEV.warn, needsBuild:true,
  why:"Cross-references and the table of contents are one pass out of date, so the numbers you are reading may be wrong.",
  fix:"Compile again (latexmk does this automatically).",
  run(ctx){ if (!ctx.log || !/(Rerun to get|Label\(s\) may have changed)/.test(ctx.log)) return;
    ctx.add("LOG007", "LaTeX asked to be run again; the cross-references are stale", { file: ctx.project.main });
  }});

rule({ id:"LOG008", title:"Undefined font shape", cat:"compile", sev:SEV.info, needsBuild:true,
  why:"LaTeX substituted a different font, so the printed result is not the one you specified.",
  fix:"Load a font package that provides the shape, or stop asking for it.",
  run(ctx){ if (!ctx.log) return;
    const shapes = new Set([...ctx.log.matchAll(/LaTeX Font Warning: Font shape `([^']+)' undefined/g)].map(m => m[1]));
    for (const s of [...shapes].slice(0, 5))
      ctx.add("LOG008", `font shape \`${s}\` is undefined and was substituted`, { file: ctx.project.main });
  }});
/* A class or package warning. acmart wraps long messages and prefixes each
   continuation with "(acmart)", so only the first line is captured. */
const CLASS_WARNING = /^(?:Class|Package) ([\p{L}\p{N}_@-]+) Warning: (.+?)(?: on input line (\d+))?\.?$/gmu;

/* Warnings a source-level rule already reports, with a line number and a fix.
   Reporting both would show the same problem twice. */
const LOG_ALREADY_COVERED = [
  ["possible image without description", "ACC001"],
  ["images may lack descriptions", "ACC001"],
  ["no \\description", "ACC001"],
];

const LOG_IGNORED_SOURCES = new Set(["microtype", "rerunfilecheck", "hyperref", "caption",
  "epstopdf-base", "xcolor", "graphics", "Font"]);

rule({ id:"LOG009", title:"The document class raised a warning", cat:"compile", sev:SEV.warn,
  needsBuild:true,
  why:"acmart and its peers check things no external tool can, and say so in a log nobody opens — ACM's accessibility notice arrives this way and is routinely missed.",
  fix:"Read the message: the class knows something about its own requirements that a linter cannot.",
  run(ctx){ if (!ctx.log) return;
    CLASS_WARNING.lastIndex = 0;
    const seen = new Set();
    let m;
    while ((m = CLASS_WARNING.exec(ctx.log)) !== null) {
      const who = m[1], message = m[2].trim();
      if (LOG_IGNORED_SOURCES.has(who)) continue;
      const lowered = message.toLowerCase();
      if (LOG_ALREADY_COVERED.some(([needle, id]) => lowered.includes(needle) && ctx.config.enabled(id)))
        continue;
      const line = m[3] ? parseInt(m[3], 10) : null;
      // The line is part of the identity: the same warning at two different
      // places is two problems, not one repeated message.
      const key = who + "|" + message.slice(0, 80) + "|" + line;
      if (seen.has(key)) continue;
      seen.add(key);
      ctx.add("LOG009", `${who} says: ${message.slice(0, 160)}`,
        { file: ctx.project.main, line });
      if (seen.size >= 12) return;
    }
  }});

/* ---- Added September 2026: file portability, citation shape, legacy syntax,
        bibliography exports, and what the log says about floats. Each rule
        mirrors its Python twin in mechcheck/rules/, and both sides are
        asserted on the same inputs (tests/test_new_rules.py, test-engine.mjs). ---- */

const GRAPHICS_EXTS = ["", ".pdf", ".png", ".jpg", ".jpeg", ".eps", ".svg", ".mps"];
const ABSOLUTE_PATH = /^(?:[A-Za-z]:[\\/]|\/|~[\\/]|\\\\[\p{L}\p{N}_.])/u;
/* A single backslash followed by letters is a macro (\figdir/plot), not a path. */
const isAbsolutePath = name => ABSOLUTE_PATH.test(name.trim().replace(/^"|"$/g, ""));

function graphicsRoots(ctx) {
  if (ctx.cache.graphicsRoots) return ctx.cache.graphicsRoots;
  const mainDir = ctx.project.main.includes("/")
    ? ctx.project.main.slice(0, ctx.project.main.lastIndexOf("/") + 1) : "";
  const seen = new Set();
  const roots = [];
  const add = r => { if (!seen.has(r)) { seen.add(r); roots.push(r); } };
  if (mainDir) add(mainDir);
  add("");
  for (const c of ctx.project.commands("graphicspath", 1)) {
    for (const m of c.arg(0).matchAll(/\{([^{}]+)\}/g)) {
      const sub = m[1].replace(/\/$/, "") + "/";
      if (mainDir) add(normalisePath(mainDir + sub).replace(/\/?$/, "/"));
      add(normalisePath(sub).replace(/\/?$/, "/"));
    }
  }
  ctx.cache.graphicsRoots = roots;
  return roots;
}

function fileIndex(ctx) {
  if (ctx.cache.fileIndex) return ctx.cache.fileIndex;
  const exact = new Set(), byLower = new Map(), suffixes = new Set(), suffixByLower = new Map();
  for (const k of ctx.allFiles.keys()) {
    exact.add(k);
    const kl = k.toLowerCase();
    if (!byLower.has(kl)) byLower.set(kl, k);
    let slash = k.indexOf("/");
    while (slash !== -1) {
      const sub = k.slice(slash + 1), subL = kl.slice(slash + 1);
      suffixes.add(sub);
      if (!suffixByLower.has(subL)) suffixByLower.set(subL, sub);
      slash = k.indexOf("/", slash + 1);
    }
  }
  ctx.cache.fileIndex = { exact, byLower, suffixes, suffixByLower };
  return ctx.cache.fileIndex;
}

/* Where an \includegraphics argument points: {status, actual}. status is
   "found", "case" (the file exists, but is spelt differently -- which Overleaf
   will not forgive) or "missing". Only the stem has to match letter for
   letter: when no extension was written, LaTeX tries the upper-case forms
   itself. The dropped-in files carry their exact names, so this is the same
   question the Python side asks the disk. */
function locateGraphic(ctx, name) {
  ctx.cache.graphics = ctx.cache.graphics || new Map();
  if (ctx.cache.graphics.has(name)) return ctx.cache.graphics.get(name);
  const idx = fileIndex(ctx);
  const typed = normalisePath(name.trim().replace(/^"|"$/g, ""));
  let result = { status: "missing", actual: null };
  outer: for (const base of graphicsRoots(ctx)) {
    for (const ext of GRAPHICS_EXTS) {
      const wanted = normalisePath(base + typed + ext);
      if (idx.exact.has(wanted) || idx.suffixes.has(wanted)) {
        result = { status: "found", actual: wanted };
        break outer;
      }
      const lower = wanted.toLowerCase();
      const actual = idx.byLower.get(lower) || idx.suffixByLower.get(lower);
      if (!actual) continue;
      const stem = s => s.slice(0, s.length - ext.length);
      if (ext && stem(actual) === stem(wanted)) { result = { status: "found", actual }; break outer; }
      if (result.status === "missing") result = { status: "case", actual: base ? actual.slice(base.length) : actual };
    }
  }
  ctx.cache.graphics.set(name, result);
  return result;
}

/* Regions inside a TeX \if... \fi. Only the primitives and the switches
   declared with \newif count: etoolbox's \iftoggle{..}{..}{..} takes its
   branches as arguments and closes with no \fi, so counting it would leave
   the depth off by one for the rest of the document. */
const PRIMITIVE_IFS = ["if","ifx","ifnum","ifdim","ifodd","ifvmode","ifhmode","ifmmode","ifinner",
  "ifvoid","ifhbox","ifvbox","ifeof","iftrue","iffalse","ifcase","ifdefined","ifcsname",
  "iffontchar","ifincsname","ifpdf","ifluatex","ifxetex","ifdraft"];
function conditionalSpans(text) {
  const names = new Set(PRIMITIVE_IFS);
  for (const m of text.matchAll(/\\newif\s*\\(if[A-Za-z@]*)/g)) names.add(m[1]);
  let depth = 0, start = null;
  const spans = [];
  for (const m of text.matchAll(/\\(if[A-Za-z@]*|fi)(?![A-Za-z@])/g)) {
    if (isEscaped(text, m.index)) continue;
    const token = m[1];
    if (token === "fi") {
      if (depth > 0) { depth--; if (depth === 0 && start !== null) { spans.push([start, m.index + m[0].length]); start = null; } }
      continue;
    }
    if (!names.has(token)) continue;
    if (text.slice(Math.max(0, m.index - 8), m.index).trimEnd().endsWith("\\newif")) continue;
    if (depth === 0) start = m.index;
    depth++;
  }
  if (start !== null) spans.push([start, text.length]);
  return spans;
}

/* A period after one of these is not the end of a sentence. */
const NOT_SENTENCE_END = ["et al.", "e.g.", "i.e.", "cf.", "vs.", "etc.", "fig.", "figs.", "eq.", "eqs.",
  "sec.", "no.", "approx.", "resp.", "ca.", "p.", "pp.", "ed.", "eds.", "vol.", "dr.", "prof.", "mr.",
  "ms.", "st.", "jr."];
/* The abbreviation has to be a word of its own. Matching the bare ending
   instead made every past-tense verb an abbreviation -- "arrived." ends with
   "ed." -- so no sentence that ended in one was seen to end at all. */
const ABBREVIATION_END = new RegExp("(?<![\\p{L}\\p{N}_])(?:" + NOT_SENTENCE_END.map(escapeRe).join("|") + ")$", "u");
function sentenceStartsAt(text, pos) {
  let i = pos - 1, newlines = 0;
  while (i >= 0 && " \t\r\n".includes(text[i])) { if (text[i] === "\n") newlines++; i--; }
  if (i < 0 || newlines >= 2) return true;
  if (!".!?".includes(text[i])) return false;
  const head = text.slice(Math.max(0, i - 24), i + 1).toLowerCase();
  if (ABBREVIATION_END.test(head)) return false;
  return !/(?<![\p{L}\p{N}_])[a-z]\.$/u.test(head);
}

/* -- FIG -- */
rule({ id:"FIG012", title:"Graphics file name differs from the file only in capitalisation", cat:"floats", sev:SEV.error,
  why:"Windows and macOS open `Figure.png` when the file is `figure.png`; Overleaf and every Linux CI runner do not. The document compiles on the author's laptop and shows a missing-file box everywhere else.",
  fix:"Make the name in \\includegraphics match the file on disk letter for letter.",
  run(ctx){ for (const c of ctx.project.commands("includegraphics", 1)) {
    const name = c.arg(0).trim();
    if (!name || /[\\#]/.test(name) || isAbsolutePath(name)) continue;
    const { status, actual } = locateGraphic(ctx, name);
    if (status !== "case") continue;
    // Suggest the spelling the disk has, keeping the author's choice of whether to write the extension.
    const hasExt = name.split("/").pop().includes(".");
    const suggested = hasExt ? actual : actual.replace(/\.[^.]*$/, "");
    const span = c.spans[0];
    ctx.add("FIG012", `\`${name}\` is stored as \`${actual}\`; Overleaf is case-sensitive and will not find it`,
      { at: c.start, context: ctx.project.excerpt(c.start),
        fix: `Write \\includegraphics{${suggested}}, or rename the file to match.`,
        edit: span ? ctx.editSpan(span[0], span[1], suggested, `${name} -> ${suggested}`) : null });
  }}});

rule({ id:"FIG013", title:"center environment inside a float", cat:"floats", sev:SEV.info,
  why:"\\begin{center} adds vertical space above and below its content, so the figure sits lower in its box than its neighbours and the caption drifts; \\centering does the same job without the gap.",
  fix:"Delete \\begin{center} and \\end{center}; put \\centering at the top of the float.",
  run(ctx){ for (const env of ctx.project.floats()) {
    const inner = parseEnvironments(env.body(), "center");
    if (!inner.length) continue;
    const at = env.bodyStart + inner[0].start;
    ctx.add("FIG013", `\\begin{center} inside a ${env.name}`, { at, context: ctx.project.excerpt(at), fix: "Use \\centering instead." });
  }}});

const FLOAT_POS_RE = /\b(?:the|this)\s+(?:following|above|below|next|preceding)\s+(?:figure|table|graph|plot|chart|diagram|screenshot|listing)s?\b|\b(?:figure|table|graph|plot|chart|diagram|screenshot|listing)s?\s+(?:above|below|on the (?:next|previous|following|preceding|opposite) page)\b/gi;
rule({ id:"FIG014", title:"Float referred to by its position", cat:"floats", sev:SEV.warn,
  why:"Floats float: 'the figure below' is wherever LaTeX found room for it, which is frequently the next page or the previous one. Only a numbered reference stays true.",
  fix:"Name it: \\autoref{fig:x} or Figure~\\ref{fig:x}.",
  run(ctx){ FLOAT_POS_RE.lastIndex = 0;
    let m; while ((m = FLOAT_POS_RE.exec(ctx.project.prose)) !== null)
      ctx.add("FIG014", `'${m[0]}' refers to a float by where it sits on the page`, { at: m.index, context: ctx.project.excerpt(m.index) });
  }});

rule({ id:"FIG015", title:"Absolute path to a graphics file", cat:"floats", sev:SEV.error,
  why:"A path like C:/Users/you/Desktop/plot.png exists on one computer. Overleaf, your co-authors and CI all fail to find it -- and under anonymous review the user name inside the path names the author.",
  fix:"Move the file into the project and write a relative path: \\includegraphics{figures/plot.png}.",
  run(ctx){ for (const c of ctx.project.commands("includegraphics", 1)) {
    const name = c.arg(0).trim();
    if (!name || !isAbsolutePath(name)) continue;
    ctx.add("FIG015", `absolute path \`${name.slice(0, 60)}\` resolves on this computer only`, { at: c.start, context: ctx.project.excerpt(c.start) });
  }}});

/* -- REF -- */
rule({ id:"REF010", title:"Adjacent citations not combined", cat:"crossref", sev:SEV.warn,
  why:"\\cite{a}\\cite{b} prints as [1][2] or [1], [2]; one command with both keys prints [1, 2], and natbib or biblatex sort and compress the list for you.",
  fix:"Combine them: \\cite{a,b}.",
  run(ctx){ const text = ctx.project.text;
    const pair = /\\(cite|citep|citet|citealp|parencite|textcite|autocite)\{([^{}]*)\}[ ~]*[,;]?[ ~]*\\\1\{([^{}]*)\}/g;
    let m;
    while ((m = pair.exec(text)) !== null) {
      const cmd = m[1];
      let keys = (m[2] + "," + m[3]).split(",");
      let end = m.index + m[0].length;
      // A chain of three or more is one finding and one fix, not a cascade.
      const tail = new RegExp("[ ~]*[,;]?[ ~]*\\\\" + cmd + "\\{([^{}]*)\\}", "y");
      for (;;) {
        tail.lastIndex = end;
        const t = tail.exec(text);
        if (!t) break;
        keys = keys.concat(t[1].split(","));
        end = t.index + t[0].length;
      }
      pair.lastIndex = end;
      keys = [...new Set(keys.map(k => k.trim()).filter(Boolean))];
      if (keys.length < 2 || keys.some(k => /[\\#]/.test(k))) continue;
      const merged = "\\" + cmd + "{" + keys.join(",") + "}";
      ctx.add("REF010", `consecutive \\${cmd} commands print as separate brackets`,
        { at: m.index, context: ctx.project.excerpt(m.index), fix: `Write ${merged}.`,
          edit: ctx.editSpan(m.index, end, merged, `${text.slice(m.index, end)} -> ${merged}`) });
    }}});

/* Verbs that make the bracket the subject of the sentence when they follow it. */
const CITE_VERBS = /^(?:show|found|find|propos|present|argu|report|describ|introduc|develop|demonstrat|investigat|conduct|suggest|us|explor|evaluat|compar|examin|stud|analy[sz]|observ|not|conclud|claim|defin|measur|design|implement|built|build|creat|test|extend|highlight|identif|discuss|recommend|provid|review|survey|focus|address|is|are|was|were|has|have|also|further|additionally|similarly|likewise)(?:e?[sd]|es|ies|ied|ing)?$/;

rule({ id:"REF011", title:"Citation used as a noun", cat:"crossref", sev:SEV.info,
  why:"'[12] showed that ...' makes a number the subject of the sentence. ACM and APA style both ask for the authors to carry the sentence and the bracket to support it.",
  fix:"Name the authors: \\citet{key} showed ... (natbib/acmart) or \\textcite{key} (biblatex).",
  run(ctx){ const text = ctx.project.text;
    const hits = new Set();
    for (const m of text.matchAll(/\\(?:cite|citep|citealp|parencite|autocite)\{[^{}]*\}[ ~]*([A-Za-z]+)/g))
      if (sentenceStartsAt(text, m.index) && CITE_VERBS.test(m[1].toLowerCase())) hits.add(m.index);
    for (const m of text.matchAll(/(?:In|According to|Following|Unlike|Similar to|Based on)\s+\\(?:cite|citep|citealp|parencite|autocite)\{/g))
      if (sentenceStartsAt(text, m.index)) hits.add(m.index);
    const command = textualCiteCommand(ctx) || "\\citet";
    for (const at of [...hits].sort((a, b) => a - b))
      ctx.add("REF011", "a citation stands in for the authors' names",
        { at, context: ctx.project.excerpt(at),
          fix: `Write the sentence around ${command}{key} so the names, not the bracket, are its subject.` });
  }});

/* -- STY -- */
rule({ id:"STY015", title:"Three periods instead of an ellipsis", cat:"style", sev:SEV.info,
  why:"Typed periods are set too tightly and can break across a line; \\dots is the ellipsis LaTeX knows how to space.",
  fix:"Write \\dots{} -- the empty braces keep the space that follows.",
  run(ctx){ for (const m of ctx.project.prose.matchAll(/(?<![.\\])\.\.\.(?!\.)/g))
    ctx.add("STY015", "'...' typed as three periods", { at: m.index, context: ctx.project.excerpt(m.index),
      edit: ctx.editSpan(m.index, m.index + 3, "\\dots{}", "... -> \\dots{}") });
  }});

/* Commands whose arguments legitimately contain a URL as-is. */
const URL_WRAPPERS = [["url",1],["href",2],["path",1],["nolinkurl",1],["hyperref",2],["newcommand",2],
  ["renewcommand",2],["providecommand",2],["hypersetup",1],["includegraphics",1],["lstinputlisting",1],
  ["input",1],["include",1],["bibliography",1],["addbibresource",1],["acmDOI",1],["doi",1],["Description",1]];

rule({ id:"STY016", title:"Bare URL in running text", cat:"style", sev:SEV.warn,
  why:"A URL typed as plain text cannot be broken across lines, so it runs into the margin, and its underscores, percent signs and tildes are read as LaTeX syntax rather than as characters.",
  fix:"Wrap it: \\url{https://...}, from hyperref or the url package.",
  run(ctx){ const text = ctx.project.text;
    const docs = ctx.project.environments("document");
    const lo = docs.length ? docs[0].bodyStart : 0, hi = docs.length ? docs[0].bodyEnd : text.length;
    const protectedSpans = [];
    for (const [name, n] of URL_WRAPPERS) for (const c of ctx.project.commands(name, n)) protectedSpans.push([c.start, c.end]);
    const packages = ctx.project.packages();
    const canWrap = ["hyperref", "url", "xurl"].some(p => packages.has(p));
    const re = /(?<![\p{L}\p{N}_/@])(?:https?:\/\/|www\.)[^\s{}<>"']+/giu;
    let m;
    while ((m = re.exec(text)) !== null) {
      if (m.index < lo || m.index >= hi) continue;
      if (protectedSpans.some(([a, b]) => a <= m.index && m.index < b)) continue;
      const url = m[0].replace(/[.,;:)\]]+$/, "");
      const end = m.index + url.length;
      const shown = url.length <= 48 ? url : url.slice(0, 47) + "…";
      ctx.add("STY016", `bare URL: ${shown}`,
        { at: m.index, context: ctx.project.excerpt(m.index),
          fix: `Write \\url{${shown}}` + (canWrap ? "" : ", and load hyperref (or url) in the preamble") + ".",
          edit: canWrap ? ctx.editSpan(m.index, end, "\\url{" + url + "}", "wrap in \\url{}") : null });
    }}});

rule({ id:"STY017", title:"Space before \\footnote", cat:"style", sev:SEV.info,
  why:"The footnote mark is set exactly where the command is, so a space before \\footnote prints a gap between the word and its superscript.",
  fix:"Attach it directly to the word: word\\footnote{...}.",
  run(ctx){ const text = ctx.project.text;
    for (const m of text.matchAll(/(?<=[^\s\\])(\s+)\\footnote(?![A-Za-z@])/g))
      ctx.add("STY017", "space between the word and its \\footnote", { at: m.index, context: ctx.project.excerpt(m.index),
        edit: ctx.editSpan(m.index, m.index + m[1].length, "", "delete the space before \\footnote") });
  }});

rule({ id:"STY018", title:"Sentence begins with a numeral", cat:"style", sev:SEV.info,
  why:"Style guides from APA to the ACM ask that a sentence not open with digits: '12 participants ...' reads as a fragment and is easily taken for a list item.",
  fix:"Spell the number out ('Twelve participants ...') or rephrase ('A total of 12 participants ...').",
  run(ctx){ const prose = ctx.project.prose;
    for (const m of prose.matchAll(/(?<![\p{L}\p{N}_.,:;/\-])(\d[\d,.]*)\s+([a-z]{2,})/gu)) {
      if (!sentenceStartsAt(prose, m.index)) continue;
      ctx.add("STY018", `sentence begins with '${m[1]}'`, { at: m.index, context: ctx.project.excerpt(m.index) });
    }}});

const FONT_REPLACEMENT = { bf:"\\textbf{...} or \\bfseries", it:"\\textit{...}, \\emph{...} or \\itshape",
  rm:"\\textrm{...} or \\rmfamily", sc:"\\textsc{...} or \\scshape", sf:"\\textsf{...} or \\sffamily",
  tt:"\\texttt{...} or \\ttfamily", sl:"\\textsl{...} or \\slshape" };

rule({ id:"STY019", title:"LaTeX 2.09 syntax", cat:"style", sev:SEV.info,
  why:"\\bf, \\it and $$ ... $$ predate LaTeX2e. The font commands do not nest and skip the italic correction, KOMA-Script and beamer refuse them, and $$ sets display maths with the wrong vertical space.",
  fix:"Use \\textbf{...} and \\emph{...}, and \\[ ... \\] or an equation environment.",
  run(ctx){ const text = ctx.project.text;
    for (const m of text.matchAll(/\\(bf|it|rm|sc|sf|tt|sl)(?![A-Za-z@])/g)) {
      if (isEscaped(text, m.index)) continue;
      ctx.add("STY019", `\\${m[1]} is a LaTeX 2.09 font command`,
        { at: m.index, context: ctx.project.excerpt(m.index), fix: `Use ${FONT_REPLACEMENT[m[1]]}.` });
    }
    const opens = [...text.matchAll(/(?<!\\)\$\$/g)].map(m => m.index);
    for (let i = 0; i < opens.length; i += 2)
      ctx.add("STY019", "$$ ... $$ display maths",
        { at: opens[i], context: ctx.project.excerpt(opens[i]), fix: "Write \\[ ... \\] or an equation environment." });
  }});

rule({ id:"STY020", title:"'et al.' mistyped", cat:"style", sev:SEV.warn,
  why:"'et al.' abbreviates 'et alii': no period after 'et', one after 'al'. The variants are the kind of slip a reviewer notices in the first paragraph and holds against the rest.",
  fix:"Write 'et al.' -- or let \\citet{...} produce it.",
  run(ctx){ for (const m of ctx.project.prose.matchAll(/(?<![\p{L}\p{N}_])(?:et\.\s*al\.?|et\s+al(?![.\p{L}\p{N}_])|etal\.?)(?![\p{L}\p{N}_])/gu))
    ctx.add("STY020", `'${m[0]}' should be 'et al.'`, { at: m.index, context: ctx.project.excerpt(m.index),
      edit: ctx.editSpan(m.index, m.index + m[0].length, "et al.", `${m[0]} -> et al.`) });
  }});

/* -- STR -- */
/* The l2tabu list: unmaintained, worse than their successors, or in conflict
   with the packages everybody loads today. */
const OBSOLETE_PACKAGES = { subfigure:"subcaption", epsfig:"graphicx", psfig:"graphicx", epsf:"graphicx",
  times:"newtxtext and newtxmath (or mathptmx)", mathptm:"mathptmx", pslatex:"mathptmx",
  palatino:"newpxtext and newpxmath (or mathpazo)", mathpple:"mathpazo", utopia:"fourier", euler:"eulervm",
  ae:"lmodern", aecompl:"lmodern", zefonts:"lmodern", a4:"geometry", a4wide:"geometry", anysize:"geometry",
  vmargin:"geometry", t1enc:"fontenc with the T1 option", isolatin:"inputenc", isolatin1:"inputenc",
  umlaut:"inputenc", ucs:"nothing: UTF-8 input has been the default since 2018", doublespace:"setspace",
  fancyheadings:"fancyhdr", scrpage:"scrlayer-scrpage", scrpage2:"scrlayer-scrpage", caption2:"caption",
  glossary:"glossaries", here:"float", floatflt:"wrapfig", picinpar:"wrapfig",
  ngerman:"babel with the ngerman option", german:"babel with the german option" };

rule({ id:"STR010", title:"Obsolete package", cat:"structure", sev:SEV.warn,
  why:"These packages are on the l2tabu list of things not to load: unmaintained, worse than their replacements, in conflict with the packages everyone uses today -- and subfigure is refused outright by ACM's production pipeline.",
  fix:"Load the replacement named in the finding.",
  run(ctx){ for (const c of ctx.project.commands("usepackage", 1)) {
    const options = c.opt(0).split(",").map(o => o.trim().toLowerCase()).filter(Boolean);
    for (const raw of c.arg(0).split(",")) {
      const name = raw.trim(), key = name.toLowerCase();
      if (Object.hasOwn(OBSOLETE_PACKAGES, key))
        ctx.add("STR010", `package \`${name}\` is obsolete`,
          { at: c.start, context: ctx.project.excerpt(c.start), fix: `Use ${OBSOLETE_PACKAGES[key]} instead.` });
      else if (key === "inputenc" && options.includes("utf8x"))
        ctx.add("STR010", "inputenc option `utf8x` (the ucs package) is obsolete",
          { at: c.start, context: ctx.project.excerpt(c.start),
            fix: "Use utf8, or delete the line: UTF-8 has been the default since 2018." });
    }}}});

rule({ id:"STR011", title:"Package loaded more than once", cat:"structure", sev:SEV.warn,
  why:"LaTeX ignores a second \\usepackage -- unless it carries options the first did not, in which case it stops with an 'Option clash' error that names neither line.",
  fix:"Keep one \\usepackage line per package, with all of its options on it.",
  run(ctx){
    // One of two option sets inside \if...\else...\fi: both are in the source, one is in the document.
    const conditional = conditionalSpans(ctx.project.text);
    const switched = pos => conditional.some(([a, b]) => a <= pos && pos < b);
    const seen = new Map();
    for (const c of ctx.project.commands("usepackage", 1)) {
      const options = new Set(c.opt(0).split(",").map(o => o.trim().toLowerCase()).filter(Boolean));
      for (const raw of c.arg(0).split(",")) {
        const key = raw.trim().toLowerCase();
        if (!key || key === "fontenc") continue;                 // fontenc is loaded once per encoding
        if (!seen.has(key)) { seen.set(key, { c, options }); continue; }
        const first = seen.get(key);
        if (switched(first.c.start) || switched(c.start)) continue;
        const clash = [...options].some(o => !first.options.has(o));
        const where = ctx.project.locate(first.c.start);
        ctx.add("STR011", `\`${key}\` is already loaded at ${where.file}:${where.line}`
            + (clash ? " with different options: LaTeX will stop with an option clash" : ""),
          { at: c.start, context: ctx.project.excerpt(c.start), severity: clash ? undefined : SEV.info,
            fix: clash ? "Merge the options into the first \\usepackage and delete this one." : "Delete this line." });
      }}}});

rule({ id:"STR012", title:"Package loaded before hyperref that must follow it", cat:"structure", sev:SEV.warn,
  why:"cleveref and glossaries redefine the same commands hyperref does, and only work when loaded after it; the wrong order breaks cross-references or their links without any error message.",
  fix:"Move \\usepackage{hyperref} above it.",
  run(ctx){ const loads = [];
    for (const c of ctx.project.commands("usepackage", 1))
      for (const raw of c.arg(0).split(",")) loads.push([raw.trim().toLowerCase(), c]);
    const hyperref = loads.find(([n]) => n === "hyperref");
    if (!hyperref) return;                // loaded by the class or a local .sty we cannot see
    for (const [name, c] of loads) {
      if (!["cleveref", "glossaries", "glossaries-extra"].includes(name) || c.start > hyperref[1].start) continue;
      ctx.add("STR012", `\`${name}\` is loaded before hyperref`,
        { at: c.start, context: ctx.project.excerpt(c.start), fix: `Load hyperref first, then ${name}.` });
    }}});

rule({ id:"STR013", title:"\\input path that will not resolve on Overleaf", cat:"structure", sev:SEV.error,
  why:"Windows and macOS open Chapters/Intro.tex when the file is chapters/intro.tex, and an absolute path opens on exactly one computer. Overleaf and CI run Linux: the chapter silently vanishes from their PDF.",
  fix:"Match the file name letter for letter, and keep every path relative to the project.",
  run(ctx){ const p = ctx.project;
    for (const line of p.lines) {
      if (line.verbatim) continue;
      for (const target of p._childInputs(line.code)) {
        if (/[\\#]/.test(target)) continue;                        // built from a macro
        if (isAbsolutePath(target)) {
          ctx.add("STR013", `\\input{${target.slice(0, 60)}} is an absolute path`,
            { file: line.file, line: line.lineno, context: line.raw.trim().slice(0, 96),
              fix: "Copy the file into the project and reference it relatively." });
          continue;
        }
        const typed = normalisePath(target.trim().replace(/^"|"$/g, ""));
        const base = p.main.includes("/") ? p.main.slice(0, p.main.lastIndexOf("/")) : "";
        let wanted = /\.tex$/i.test(typed) ? [typed] : [typed, typed + ".tex"];
        if (base) wanted = [...wanted.map(w => normalisePath(base + "/" + w)), ...wanted];
        const resolved = p._resolve(target);
        if (!resolved || wanted.includes(resolved)) continue;
        const shown = (base && resolved.toLowerCase().startsWith(base.toLowerCase() + "/"))
          ? resolved.slice(base.length + 1) : resolved;
        ctx.add("STR013", `\`${target}\` is stored as \`${shown}\`; Overleaf is case-sensitive and will not find it`,
          { file: line.file, line: line.lineno, context: line.raw.trim().slice(0, 96),
            fix: `Write the name as \`${shown}\`, or rename the file to match.` });
      }}}});

/* -- BIB -- */
const BOOKTITLE_IN = /^\s*\{?\s*In[:\s]\s*(?:Proceedings|Proc\b\.?|Companion|Adjunct|Extended|Conference|International|Workshop|Symposium|the\b|\d|[A-Z]{2,})/;

rule({ id:"BIB013", title:"Booktitle begins with 'In'", cat:"bib", sev:SEV.warn,
  why:"Every bibliography style writes 'In' before the booktitle itself, so an entry that already starts with it prints 'In In Proceedings of ...'. Google Scholar exports arrive this way.",
  fix:"Delete the leading 'In' from the booktitle.",
  run(ctx){ for (const e of ctx.bib) {
    const bt = e.get("booktitle");
    if (!bt || !BOOKTITLE_IN.test(bt)) continue;
    ctx.add("BIB013", `\`${e.key}\`: the booktitle starts with 'In', which the style adds itself`,
      { file: e.file, line: e.lineOf("booktitle"), context: bt.slice(0, 70) });
  }}});

rule({ id:"BIB014", title:"Title written in capitals", cat:"bib", sev:SEV.info,
  why:"A title typed in capitals prints in capitals: most styles do not lower-case what they are given, so the entry shouts from the reference list.",
  fix:"Retype the title in ordinary case and let the bibliography style decide the capitalisation.",
  run(ctx){ for (const e of ctx.bib) {
    const words = e.title.match(/[A-Za-z]{2,}/g) || [];
    if (words.length < 4) continue;
    if (words.filter(w => w === w.toUpperCase()).length < 0.8 * words.length) continue;
    ctx.add("BIB014", `\`${e.key}\`: the title is written in capitals`,
      { file: e.file, line: e.lineOf("title"), context: e.title.slice(0, 70) });
  }}});

rule({ id:"BIB015", title:"URL field repeats the DOI", cat:"bib", sev:SEV.info,
  why:"The ACM Reference Format prints the DOI as a link and then the url field as another, so a url of https://doi.org/... prints the same address twice.",
  fix:"Delete the url field; the doi field carries the link.",
  run(ctx){ for (const e of ctx.bib) {
    const url = e.get("url");
    if (!url || !e.get("doi").trim() || !/doi\.org\//i.test(url)) continue;
    ctx.add("BIB015", `\`${e.key}\` has both a doi and a url that points at doi.org`,
      { file: e.file, line: e.lineOf("url"), context: url.slice(0, 70) });
  }}});

rule({ id:"BIB016", title:"Title ends with a period", cat:"bib", sev:SEV.info,
  why:"The style puts its own period after the title, so one typed into the field prints as two.",
  fix:"Remove the trailing period from the title field.",
  run(ctx){ for (const e of ctx.bib) {
    const raw = e.get("title").replace(/[\s}]+$/, "");
    if (!raw.endsWith(".") || /(?:\.\.\.|etc\.|al\.)$/.test(raw)) continue;
    if (/(?<![\p{L}\p{N}_])[A-Za-z]\.$/u.test(raw)) continue;              // an initial or a roman numeral
    ctx.add("BIB016", `\`${e.key}\`: the title ends with a period`,
      { file: e.file, line: e.lineOf("title"), context: e.title.slice(0, 70) });
  }}});

rule({ id:"BIB017", title:"Duplicate citation key", cat:"bib", sev:SEV.error,
  why:"BibTeX stops with 'Repeated entry' and biber silently keeps one of the two; either way, half the citations point at an entry the author did not intend.",
  fix:"Rename or delete one of the two entries and update its citations.",
  run(ctx){ const seen = new Map();
    for (const e of ctx.bib) {
      const key = e.key.trim().toLowerCase();               // BibTeX compares keys case-insensitively
      if (!key) continue;
      if (seen.has(key)) {
        const first = seen.get(key);
        ctx.add("BIB017", `\`${e.key}\` is defined twice (first at ${first.file}:${first.line})`,
          { file: e.file, line: e.line, context: e.title.slice(0, 70) });
        continue;
      }
      seen.set(key, e);
    }}});

/* -- LOG -- */
rule({ id:"LOG010", title:"Float too large for the page", cat:"compile", sev:SEV.warn, needsBuild:true,
  why:"A figure or table taller than the text block is pushed to a page of its own, drags every later float along behind it, and can leave them all stacked at the end of the chapter.",
  fix:"Scale the figure down (height as well as width), or split the table.",
  run(ctx){ if (!ctx.log) return;
    const seen = new Set();
    for (const m of ctx.log.matchAll(/LaTeX Warning: Float too large for page by ([\d.]+)pt on input line (\d+)/g)) {
      const key = m[1] + "|" + m[2];
      if (seen.has(key)) continue;
      seen.add(key);
      ctx.add("LOG010", `a float is ${Math.round(parseFloat(m[1]))}pt too tall for the page`,
        { file: ctx.project.main, line: parseInt(m[2], 10) });
      if (seen.size >= 10) return;
    }}});

rule({ id:"LOG011", title:"Heading text could not be used for a PDF bookmark", cat:"compile", sev:SEV.info, needsBuild:true,
  why:"hyperref builds the PDF outline from the headings; a citation, a footnote or maths inside a heading cannot be represented there, so it is dropped and the bookmark reads wrongly.",
  fix:"Give hyperref a plain-text version: \\section{\\texorpdfstring{$\\alpha$}{alpha} ...}, or move the citation out of the heading.",
  run(ctx){ if (!ctx.log) return;
    const seen = new Set();
    for (const m of ctx.log.matchAll(/Package hyperref Warning: Token not allowed in a PDF string[^\n]*\n\(hyperref\)\s+removing `([^'\n]*)' on input line (\d+)/g)) {
      const key = m[1] + "|" + m[2];
      if (seen.has(key)) continue;
      seen.add(key);
      ctx.add("LOG011", `hyperref dropped \`${m[1]}\` from a heading's bookmark`,
        { file: ctx.project.main, line: parseInt(m[2], 10) });
      if (seen.size >= 8) return;
    }}});

/* -- POL -- */
const NUMBER_WORDS = "one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|hundreds|thousand";
/* Either the count itself, or a sentence that is plainly about it. */
const PARTICIPANT_COUNT = new RegExp(
  "\\b[Nn]\\s*=\\s*\\d+"
  + "|\\b(?:number|size)\\s+of\\s+(?:the\\s+|our\\s+)?(?:sample|participants)\\b"
  + "|\\bsample\\s+size\\b|\\bhow\\s+many\\s+(?:participants|people)\\b"
  + "|\\b(?:\\d{1,5}|(?:" + NUMBER_WORDS + ")(?:[- ](?:" + NUMBER_WORDS + "))?)"
  + "(?:\\s+[\\p{L}\\p{N}_]+){0,2}\\s+(?:participants|respondents|subjects|interviewees|users|students|"
  + "drivers|passengers|pedestrians|volunteers|people|persons|individuals|informants)\\b", "iu");

rule({ id:"POL010", title:"Study without a stated number of participants", cat:"policy", sev:SEV.info,
  why:"N is the first number a reviewer looks for and the one every statistic depends on; a study section that never states it reads as unfinished.",
  fix:"State the sample size where the participants are introduced: 'We recruited 24 participants (N = 24) ...'.",
  run(ctx){ if (!hasStudy(ctx)) return;
    if (PARTICIPANT_COUNT.test(ctx.project.prose)) return;
    STUDY_SIGNALS.lastIndex = 0;
    const m = STUDY_SIGNALS.exec(ctx.project.prose);
    ctx.add("POL010", "participants are mentioned but their number is never stated",
      m ? { at: m.index } : { file: ctx.project.main });
  }});

/* ---- TRM: one name per concept, one spelling per name -------------------
   What the document does -- two names, two spellings, two capitalisations --
   is a fact, so TRM001/003/004/005 report it and name the majority without
   prescribing. Which name to use is a judgement, so TRM002 fires only where
   a project has written that judgement into mechcheck.yaml, and only there
   is there an automatic correction. Mirrors mechcheck/rules/terminology.py. */

/* Deliberately short: a synonym list is a claim about a field, and the useful
   ones are local to a group. A project's own `terminology:` block takes any
   variant it names out of these. */
const DEFAULT_TERM_GROUPS = [
  // The popular-press names for one vehicle, plus the two the HCI literature
  // argues about. Authors who separate "automated" from "autonomous" on
  // purpose will want their own group -- which is why this is INFO.
  ["automated vehicle", "autonomous vehicle", "self-driving car", "self-driving vehicle",
   "driverless car", "driverless vehicle", "autonomous car", "automated car", "robot car"],
  // "subject" alone is left out: "the subject of this thesis" is not a person.
  ["participant", "test person", "test subject", "study participant"],
  ["mobile phone", "cell phone", "cellular phone"],
];

/* What may separate two words of one phrase: a hyphen, a space or two, or a
   line wrap. Not "any whitespace": the prose view masks markup to spaces, so
   an unbounded gap let "study" in one caption and "Participant" in the next
   one six lines later match as the phrase "study participant". */
const TERM_GAP = "(?:-|[ \\t]{1,2}|[ \\t]*\\n[ \\t]*)";
const normaliseTerm = s => String(s).trim().toLowerCase().replace(/[-\s]+/g, " ");
const termPattern = v =>
  v.trim().split(/[-\s]+/).filter(Boolean).map(escapeRe).join(TERM_GAP) + "(?:e?s)?";

const TERM_RE_CACHE = new Map();
const DEFAULT_VEH_KEY = DEFAULT_TERM_GROUPS[0].join("\u0000");

function termRegex(variants) {
  const key = variants.join("\u0000");
  let re = TERM_RE_CACHE.get(key);
  if (!re) {
    // Longest first: alternation is greedy in order, not by length.
    const body = key === DEFAULT_VEH_KEY
      ? `(?:(?:automated|autonomous|self${TERM_GAP}driving|driverless)${TERM_GAP}(?:vehicle|car)|robot${TERM_GAP}car)(?:e?s)?`
      : [...variants].sort((a, b) => b.length - a.length).map(termPattern).join("|");
    re = new RegExp("(?<![\\p{L}\\p{N}_-])(?:" + body + ")(?![\\p{L}\\p{N}_-])", "giu");
    TERM_RE_CACHE.set(key, re);
  }
  re.lastIndex = 0;
  return re;
}

function configuredTermGroups(ctx) {
  const out = [];
  for (const entry of ctx.config.terminology || []) {
    let variants = [], prefer = null;
    if (Array.isArray(entry)) variants = entry.map(String);
    else if (entry && typeof entry === "object") {
      prefer = entry.prefer ? String(entry.prefer).trim() : null;
      let over = entry.over || entry.variants || [];
      if (typeof over === "string") over = [over];
      variants = (Array.isArray(over) ? over : []).map(v => String(v).trim()).filter(Boolean);
      if (prefer && !variants.includes(prefer)) variants = [prefer].concat(variants);
    }
    variants = variants.filter(Boolean);
    if (variants.length >= 2) out.push({ variants, prefer });
  }
  return out;
}

function termGroups(ctx) {
  if (ctx.cache.termGroups) return ctx.cache.termGroups;
  const configured = configuredTermGroups(ctx);
  const claimed = new Set(configured.flatMap(g => g.variants.map(normaliseTerm)));
  const out = configured.slice();
  if (ctx.config.option("TRM001", "use_defaults", true)) {
    for (const variants of DEFAULT_TERM_GROUPS) {
      const kept = variants.filter(v => !claimed.has(normaliseTerm(v)));
      if (kept.length >= 2) out.push({ variants: kept, prefer: null });
    }
  }
  ctx.cache.termGroups = out;
  return out;
}

function termOccurrences(ctx) {
  if (ctx.cache.termHits) return ctx.cache.termHits;
  const prose = ctx.project.prose;
  const out = [];
  for (const group of termGroups(ctx)) {
    const canonical = new Map(group.variants.map(v => [normaliseTerm(v), v]));
    const hits = new Map();
    for (const m of prose.matchAll(termRegex(group.variants))) {
      const key = normaliseTerm(m[0]);
      // The match may be a plural: fall back to the singular spelling.
      const name = canonical.get(key) || canonical.get(key.replace(/e?s$/, ""));
      if (!name) continue;
      if (!hits.has(name)) hits.set(name, []);
      hits.get(name).push({ start: m.index, end: m.index + m[0].length, text: m[0] });
    }
    out.push({ ...group, hits });
  }
  ctx.cache.termHits = out;
  return out;
}

/** The most frequent variant, ties broken by which appears first. */
function termMajority(hits) {
  let best = null;
  for (const [name, spots] of hits) {
    if (!best) { best = name; continue; }
    const mine = hits.get(best);
    if (spots.length > mine.length || (spots.length === mine.length && spots[0].start < mine[0].start))
      best = name;
  }
  return best;
}

rule({ id:"TRM001", title:"Two names for one concept", cat:"terminology", sev:SEV.info,
  why:"A reader who meets two names for one thing has to work out whether they are the same thing, and an examiner who decides they are not has found an inconsistency you did not intend.",
  fix:"Pick one name and use it throughout. Writing it into mechcheck.yaml under `terminology: prefer/over` turns this into a checked -- and automatically corrected -- house rule.",
  run(ctx){ for (const group of termOccurrences(ctx)) {
    // A group with a preferred term is TRM002's: it can say which is wrong.
    if (group.prefer || group.hits.size < 2) continue;
    const best = termMajority(group.hits);
    for (const name of [...group.hits.keys()].sort()) {
      if (name === best) continue;
      const found = group.hits.get(name);
      for (const hit of found)
        ctx.add("TRM001", `'${hit.text}' and '${best}' are two names for one concept `
                + `(${found.length}x and ${group.hits.get(best).length}x)`,
          { at: hit.start, context: ctx.project.excerpt(hit.start) });
    }
  }}});

/* Vowels pronounced as consonants, and consonants not pronounced at all:
   the article follows the sound, and these are where sound and spelling part. */
const SOUNDS_CONSONANT = /^(?:uni|use|usu|usa|uti|ubi|eu|one|once|ewe)/i;
const SOUNDS_VOWEL = /^(?:hour|honest|hono|heir)/i;
const articleFor = phrase =>
  SOUNDS_VOWEL.test(phrase) ? "an"
    : SOUNDS_CONSONANT.test(phrase) ? "a"
    : ("aeiou".includes((phrase[0] || "").toLowerCase()) ? "an" : "a");

function recaseTerm(matched, replacement) {
  if (matched === matched.toUpperCase() && matched.length > 3) return null;   // shouted: not ours to guess
  return /^[A-Z]/.test(matched) ? replacement[0].toUpperCase() + replacement.slice(1) : replacement;
}

function pluraliseTerm(matched, variant, replacement) {
  const m = normaliseTerm(matched);
  return (m !== normaliseTerm(variant) && m.endsWith("s")) ? replacement + "s" : replacement;
}

/* Replacing "a self-driving car" with "automated vehicle" would leave "a
   automated vehicle": the article agrees with the word that follows it, and
   that word is about to change. Only a bare article separated by ordinary
   spaces is taken in -- `a \emph{self-driving car}` is left alone rather
   than rewritten blind. */
function carryTheArticle(text, start, replacement) {
  const before = /(?<![\p{L}\p{N}_-])(a|an|A|An)([ \t]+)$/u.exec(text.slice(Math.max(0, start - 24), start));
  if (!before) return { start, replacement };
  let wanted = articleFor(replacement);
  if (wanted.toLowerCase() === before[1].toLowerCase()) return { start, replacement };
  if (/^[A-Z]/.test(before[1])) wanted = wanted[0].toUpperCase() + wanted.slice(1);
  return { start: start - before[0].length, replacement: wanted + before[2] + replacement };
}

rule({ id:"TRM002", title:"Term is not the one this project uses", cat:"terminology", sev:SEV.warn,
  why:"Once a group has settled on a word, a document that uses a different one costs every later reader the same moment of doubt -- and unlike a house style nobody wrote down, this one is written down.",
  fix:"Use the term named in mechcheck.yaml. `mechcheck fix .` makes the substitution for you.",
  run(ctx){ for (const group of termOccurrences(ctx)) {
    if (!group.prefer) continue;
    for (const name of [...group.hits.keys()].sort()) {
      if (normaliseTerm(name) === normaliseTerm(group.prefer)) continue;
      for (const hit of group.hits.get(name)) {
        const replacement = recaseTerm(hit.text, pluraliseTerm(hit.text, name, group.prefer));
        let edit = null;
        if (replacement) {
          const widened = carryTheArticle(ctx.project.text, hit.start, replacement);
          edit = ctx.editSpan(widened.start, hit.end, widened.replacement, `${hit.text} -> ${replacement}`);
        }
        ctx.add("TRM002", `'${hit.text}' -- this project's term is '${group.prefer}'`,
          { at: hit.start, context: ctx.project.excerpt(hit.start),
            fix: `Write '${replacement || group.prefer}'.`, edit });
      }
    }
  }}});

const TERM_WORD = /(?<![\p{L}\p{N}_-])([A-Za-z]{2,})(?![\p{L}\p{N}_-])/gu;
const TERM_HYPHENATED = /(?<![\p{L}\p{N}_-])([A-Za-z]{3,})-([A-Za-z]{3,})(?![\p{L}\p{N}_-])/gu;

/* Words that cannot be the noun a compound modifies: "the target size that
   reaches" uses the compound as a noun. Coordinators are not listed: they
   have their own position (see TERM_COORDINATORS). */
const TERM_FUNCTION_WORDS = new Set(`a about above across after against all along also although am among an any are
  around as at be because been before being below between both by can could did do
  does during each either every for from had has have he her his how if in into is it
  its may might must neither no not of on onto our over per she should since so than
  that the their them then there these they this those though through to too toward
  towards under unless until upon us via was we were what when where whereas whether
  which while who whom whose will with within without would you your`.split(/\s+/));

/* A coordinator can join two modifiers ("task-time or touch-accuracy
   changes") or two noun phrases ("one session per user and one practice
   block"), so a compound before one is neither a modifier nor a noun. */
const TERM_COORDINATORS = new Set(["and", "but", "nor", "or", "yet"]);

/* English hyphenates a compound that modifies the following noun and leaves
   it open otherwise, so "a real-time system" and "runs in real time" are both
   correct. Only occurrences in the same position can be compared. A compound
   before a function word is a noun ("the target size that ..."), and one
   before any other word except a coordinator is taken to modify it. */
const termPosition = (prose, end) => {
  const m = /^[ \n]*([A-Za-z]{2,})/.exec(prose.slice(end, end + 40));
  if (!m) return null;
  const word = m[1].toLowerCase();
  if (TERM_FUNCTION_WORDS.has(word)) return "function";
  return TERM_COORDINATORS.has(word) ? "coordinated" : "attributive";
};

rule({ id:"TRM003", title:"One term spelled two ways", cat:"terminology", sev:SEV.info,
  why:"'eye-tracking' and 'eye tracking' in one document is the commonest inconsistency in a thesis and the easiest to miss, because both readings are correct English and the eye supplies whichever it expects.",
  fix:"Choose one spelling. Hyphenate it consistently, or close it up consistently.",
  run(ctx){ const prose = ctx.project.prose, rawText = ctx.project.text;
    const codeSpans = ctx.project.anyCommands(["texttt","code","path"], 1).map(c => [c.start, c.end]);
    const inCode = (s, e) => codeSpans.some(([a, b]) => a <= s && e <= b);
    const words = [...prose.matchAll(TERM_WORD)]
      .map(m => ({ start: m.index, end: m.index + m[1].length, text: m[1].toLowerCase() }))
      .filter(w => !inCode(w.start, w.end));
    const positions = new Map();
    for (const w of words) {
      if (!positions.has(w.text)) positions.set(w.text, []);
      positions.get(w.text).push([w.start, w.end]);
    }
    const hyphen = new Map();
    for (const m of prose.matchAll(TERM_HYPHENATED)) {
      if (inCode(m.index, m.index + m[0].length)) continue;
      const key = m[1].toLowerCase() + " " + m[2].toLowerCase();
      if (!hyphen.has(key)) hyphen.set(key, []);
      hyphen.get(key).push([m.index, m.index + m[0].length]);
    }
    // Adjacent words with nothing but an ordinary gap between them, bounded
    // for the same reason the phrase gap is: masked markup is spaces.
    // An escaped underscore (`\_`) masks to two spaces in prose, so reject
    // snake_case identifiers by checking the underlying text too.
    const gap = new RegExp("^(?:[ \\t]{1,2}|[ \\t]*\\n[ \\t]*)$");
    const open = new Map();
    for (let i = 0; i + 1 < words.length; i++) {
      const a = words[i], b = words[i + 1];
      if (a.text.length < 3 || b.text.length < 3 || !gap.test(prose.slice(a.end, b.start))) continue;
      if (rawText.slice(a.end, b.start).includes("_")) continue;
      const key = a.text + " " + b.text;
      if (!open.has(key)) open.set(key, []);
      open.get(key).push([a.start, b.end]);
    }
    // Only pairs the document itself joins somewhere are candidates; every
    // other bigram is just two words next to each other.
    const candidates = new Set(hyphen.keys());
    for (const key of open.keys()) {
      const [a, b] = key.split(" ");
      if (positions.has(a + b)) candidates.add(key);
    }
    const minimum = Number(ctx.config.option("TRM003", "min_occurrences", 1)) || 1;
    for (const key of [...candidates].sort()) {
      const [a, b] = key.split(" ");
      const closed = positions.get(a + b) || [];
      let forms = { [`${a}-${b}`]: hyphen.get(key) || [], [`${a} ${b}`]: open.get(key) || [], [a + b]: closed };
      let present = Object.fromEntries(Object.entries(forms).filter(([, s]) => s.length >= minimum));
      if (Object.keys(present).length < 2) continue;
      // Hyphen against open, with no closed form in play, is the one case
      // English grammar can explain. Compare only like positions.
      if (!closed.length) {
        const hy = `${a}-${b}`, sp = `${a} ${b}`;
        let same = null;
        for (const place of ["attributive", "coordinated", "function"]) {
          // The hyphen itself marks a modifier, so a hyphenated compound
          // before a coordinator also counts as one.
          const places = place === "attributive" ? [place, "coordinated"] : [place];
          const h = forms[hy].filter(s => places.includes(termPosition(prose, s[1])));
          const o = forms[sp].filter(s => termPosition(prose, s[1]) === place);
          if (h.length && o.length) { same = { [hy]: h, [sp]: o }; break; }
        }
        if (!same) continue;
        present = same;
      }
      const entries = Object.entries(present).sort(([x], [y]) => x < y ? -1 : x > y ? 1 : 0);
      let best = entries[0][0];
      for (const [name, spots] of entries)
        if (spots.length > present[best].length) best = name;
      const tally = entries.map(([name, spots]) => `'${name}' (${spots.length}x)`).join(", ");
      const loser = entries.find(([name]) => name !== best);
      if (!loser) continue;
      ctx.add("TRM003", `one term, two spellings: ${tally}`,
        { at: loser[1][0][0], context: ctx.project.excerpt(loser[1][0][0]),
          fix: `The document mostly writes '${best}'.` });
    }
  }});

const TERM_CAPITALISED = /(?<![\p{L}\p{N}_-])([A-Z][a-z]{3,})(?![\p{L}\p{N}_-])/gu;
const TERM_LOWERCASE = /(?<![\p{L}\p{N}_-])([a-z]{4,})(?![\p{L}\p{N}_-])/gu;

/* "Automated Driving System" is a name the author gave something, not three
   words whose capitalisation slipped, and its middle word must not be
   compared against the ordinary adjective "automated" elsewhere. A word that
   merely opens the sentence is no evidence of a run. */
function inCapitalisedRun(prose, start, end) {
  const at = Math.max(0, start - 60);
  const before = /([A-Za-z][A-Za-z-]*)[ \t]+$/.exec(prose.slice(at, start));
  if (before && /^[A-Z]/.test(before[1]) && !sentenceStartsAt(prose, at + before.index)) return true;
  const after = /^[ \t]+([A-Za-z][A-Za-z-]*)/.exec(prose.slice(end, end + 60));
  return !!(after && /^[A-Z]/.test(after[1]));
}

rule({ id:"TRM004", title:"One term, capitalised in some places and not others", cat:"terminology", sev:SEV.info,
  why:"'the Participants completed' and 'the participants completed' in one document reads as two different decisions, and in a table of contents or a list of figures the inconsistency is on show.",
  fix:"Capitalise a term mid-sentence only if it is a proper noun. Pick one and apply it throughout.",
  run(ctx){
    // German capitalises every noun, so the comparison means nothing there.
    if (!String(ctx.config.language || "en").toLowerCase().startsWith("en")) return;
    const prose = ctx.project.prose;
    // One lookup per word: scanning every heading span for every word took
    // 32 s on a 1.3 MB thesis.
    const inTitle = new Uint8Array(prose.length + 1);
    for (const name of ["section","subsection","subsubsection","chapter","part","paragraph",
                        "title","caption","subcaption","Description","keywords","author",
                        "institution","affiliation"])
      for (const c of ctx.project.commands(name, 1)) inTitle.fill(1, c.start, c.end);
    const eligible = start => !inTitle[start] && !sentenceStartsAt(prose, start);

    const upper = new Map(), lower = new Map();
    for (const m of prose.matchAll(TERM_CAPITALISED)) {
      if (!eligible(m.index) || inCapitalisedRun(prose, m.index, m.index + m[1].length)) continue;
      const key = m[1].toLowerCase();
      let arr = upper.get(key);
      if (!arr) { arr = []; upper.set(key, arr); }
      arr.push(m.index);
    }
    if (!upper.size) return;
    for (const m of prose.matchAll(TERM_LOWERCASE)) {
      if (!upper.has(m[1]) || !eligible(m.index)) continue;
      let arr = lower.get(m[1]);
      if (!arr) { arr = []; lower.set(m[1], arr); }
      arr.push(m.index);
    }
    const minimum = Number(ctx.config.option("TRM004", "min_occurrences", 2)) || 2;
    for (const word of [...upper.keys()].sort()) {
      const ups = upper.get(word), lows = lower.get(word) || [];
      if (ups.length < minimum || lows.length < minimum) continue;
      const capital = word[0].toUpperCase() + word.slice(1);
      const lowerWins = ups.length <= lows.length;
      const at = (lowerWins ? ups : lows)[0];
      ctx.add("TRM004", `'${lowerWins ? capital : word}' is written both '${word}' (${lows.length}x) `
              + `and '${capital}' (${ups.length}x) mid-sentence`,
        { at, context: ctx.project.excerpt(at),
          fix: `The document mostly writes '${lowerWins ? word : capital}'.` });
    }
  }});

rule({ id:"TRM005", title:"Expansion still written out after the abbreviation was introduced",
  cat:"terminology", sev:SEV.info,
  why:"Introducing an abbreviation is a promise to use it. Writing 'Automated Driving System' out a dozen more times makes the reader carry both forms and leaves the definition looking pointless.",
  fix:"Use the abbreviation after the first definition, or drop the abbreviation and keep writing the term in full.",
  run(ctx){ if (abbManaged(ctx)) return;
    const defs = abbDefinitions(ctx);
    if (!defs.size) return;
    const uses = abbUses(ctx);
    const prose = ctx.project.prose;
    const threshold = Number(ctx.config.option("TRM005", "min_repeats", 3)) || 3;
    for (const [acronym, occ] of defs) {
      const definedAt = Math.min(...occ.map(o => o.end));
      const expansion = occ[0].expansion;
      if (expansion.length < 10) continue;
      // An abbreviation nobody ever uses is ABB003's finding, not this one.
      const positions = uses.get(acronym);
      if (!positions || !positions.some(p => p > definedAt)) continue;
      const repeats = [];
      for (const m of prose.matchAll(termRegex([expansion]))) {
        if (m.index < definedAt) continue;
        // "Automated Driving System (ADS)" again is ABB001's territory.
        if (/^\s*\(/.test(prose.slice(m.index + m[0].length, m.index + m[0].length + 4))) continue;
        repeats.push(m.index);
      }
      if (repeats.length < threshold) continue;
      const shown = abbSpelling(acronym, occ);
      ctx.add("TRM005", `'${expansion}' is written out ${repeats.length} more times after `
              + `\`${shown}\` was introduced`,
        { at: repeats[0], context: ctx.project.excerpt(repeats[0]),
          fix: `Write \`${shown}\` from the definition onwards.` });
    }
  }});

/* ---- The checks a CHI review-screening report makes that this did not ----
   A masked reference, text hidden from the reader, filler left in the
   source, how much of the venue's own literature is cited, and whether the
   links still resolve. Mirrors mechcheck/rules/{anonymity,policy,style,
   venue,links}.py; both sides are asserted on the same inputs. */

const MASKED_AUTHOR = /^[\s{}]*anonymous\.?[\s{}]*$/i;
const MASKED_PHRASE = /\b(?:(?:removed|withheld|omitted|redacted|anonymi[sz]ed|blinded|suppressed)\s+(?:for|during|pending)\s+(?:double[- ]?)?(?:blind\s+)?(?:review|blinding|submission)|author(?:s)?(?:'|’)?\s+names?\s+(?:withheld|removed|omitted)|reference\s+(?:removed|withheld|omitted)|\[\s*(?:redacted|removed|anonymi[sz]ed|withheld)\s*\])/i;

rule({ id:"ANON008", title:"Masked reference in the bibliography", cat:"anonymity", sev:SEV.error,
  why:"CHI lists masked references as grounds for desk rejection: a reference a reviewer cannot resolve cannot be assessed, and the mask itself advertises that the work is the authors' own. Venues ask you to cite your own prior work in the third person instead.",
  fix:"Restore the real reference and cite it in the third person -- 'Prior work [12] showed ...' rather than 'our earlier study'. The citation is not what de-anonymises a paper; writing about it in the first person is.",
  run(ctx){ if (!isAnonymousStage(ctx)) return;
    for (const e of ctx.bib) {
      const author = e.get("author") || e.get("editor");
      let reason = null;
      if (author && MASKED_AUTHOR.test(author)) reason = `the author field is "${author.trim()}"`;
      else for (const field of ["author","editor","title","booktitle","journal","note","howpublished"]) {
        const m = MASKED_PHRASE.exec(e.get(field));
        if (m) { reason = `${field} says "${m[0]}"`; break; }
      }
      if (!reason) continue;
      ctx.add("ANON008", `\`${e.key}\` is a masked reference: ${reason}`,
        { file: e.file, line: e.line, context: (e.title || author || "").slice(0, 70) });
    }}});

/* Colour specifications that come out white, by model. */
const WHITE_BY_MODEL = { rgb:["1,1,1","1.0,1.0,1.0"], RGB:["255,255,255"], HTML:["FFFFFF","ffffff"],
                         cmyk:["0,0,0,0"], gray:["1","1.0"], grey:["1","1.0"] };
/* Environments where white text is ordinary: a dark table header, a coloured
   box, a title page. Hidden prose does not live in these. */
const COLOURED_BACKGROUNDS = ["tabular","tabular*","tabularx","longtable","tabu","tikzpicture",
                              "tcolorbox","titlepage","frame","beamercolorbox","mdframed","colorbox","adjustbox"];
/* Text that tells a reader what to conclude rather than telling them
   anything. Only ever consulted for text the reader cannot see. */
const REVIEWER_DIRECTIVE = /\b(?:positive\s+review|favou?rable\s+review|accept\s+th(?:is|e)\s+(?:paper|submission|manuscript)|recommend(?:ing)?\s+acceptance|strong\s+accept|high(?:est)?\s+(?:score|rating|mark)|ignore\s+(?:all\s+|any\s+)?(?:previous|prior|above|earlier)\s+instructions|as\s+an?\s+(?:AI|LLM|language\s+model)|you\s+are\s+an?\s+(?:AI|LLM|reviewer)|do\s+not\s+(?:mention|report|reveal)|disregard\s+(?:the\s+)?(?:previous|prior)|give\s+(?:it|this|the\s+paper)\s+a\s+)/i;

const isWhite = (model, colour) => model
  ? (WHITE_BY_MODEL[model] || []).some(v => v.replace(/\s/g, "") === colour.replace(/\s/g, ""))
  : colour.toLowerCase() === "white";

function hiddenSpans(ctx) {
  const text = ctx.project.text;
  const background = [];
  for (const env of COLOURED_BACKGROUNDS)
    for (const e of ctx.project.environments(env)) background.push([e.start, e.end]);
  const inBackground = pos => background.some(([a, b]) => a <= pos && pos < b);
  const out = [];
  for (const c of ctx.project.commands("textcolor", 2))
    if (isWhite((c.opt(0) || "").trim(), c.arg(0).trim()) && !inBackground(c.start))
      out.push({ at: c.start, how: "white text", content: c.arg(1) });
  // \color{white} is a switch, not a wrapper: take the prose that follows it.
  for (const c of ctx.project.commands("color", 1))
    if (isWhite((c.opt(0) || "").trim(), c.arg(0).trim()) && !inBackground(c.start))
      out.push({ at: c.start, how: "white text", content: ctx.project.prose.slice(c.end, c.end + 400) });
  for (const c of ctx.project.commands("fontsize", 2)) {
    const size = parseFloat(String(c.arg(0)).replace(/[^\d.]/g, "")) || 12;
    if (size < Number(ctx.config.option("POL011", "min_size_pt", 2) || 2))
      out.push({ at: c.start, how: `${size}pt type`, content: ctx.project.prose.slice(c.end, c.end + 400) });
  }
  for (const c of ctx.project.commands("scalebox", 2))
    if (parseFloat(c.arg(0).trim()) === 0)
      out.push({ at: c.start, how: "zero-scaled text", content: c.arg(1) });
  return out;
}

rule({ id:"POL011", title:"Text a reader cannot see", cat:"policy", sev:SEV.warn,
  why:"In 2025 papers were found with white-on-white instructions telling an AI reviewer to recommend acceptance. Hiding text that the typesetter still lays down is not a formatting choice: the reviewer and the reader are being shown different documents.",
  fix:"Delete it. A note to yourself belongs in a % comment, which is never typeset; anything a reader should not see should not be in the PDF.",
  run(ctx){ const minimum = Number(ctx.config.option("POL011", "min_words", 8)) || 8;
    for (const span of hiddenSpans(ctx)) {
      const body = String(span.content || "").split(/\s+/).filter(Boolean).join(" ");
      const words = body.split(" ").filter(w => /[A-Za-z]/.test(w));
      const directive = REVIEWER_DIRECTIVE.exec(body);
      // Short white text is a dark table header or a spacing trick. Length is
      // the evidence -- unless the text gives an instruction, and then one
      // sentence is enough.
      if (!directive && words.length < minimum) continue;
      if (directive)
        ctx.add("POL011", `${span.how} contains an instruction to the reader: "${directive[0]}"`,
          { at: span.at, context: body.slice(0, 90), severity: SEV.error,
            fix: "Remove it. Text addressed to an automated reviewer is a research-integrity matter, not a formatting one." });
      else
        ctx.add("POL011", `${words.length} words of ${span.how} the reader cannot see`,
          { at: span.at, context: body.slice(0, 90) });
    }}});

const FILLER = /\blorem\s+ipsum\b|\bdolor\s+sit\s+amet\b|\btext\s+goes\s+here\b|\b(?:figure|table|citation|reference)\s+(?:goes\s+)?here\b|\bplaceholder\s+text\b/gi;
/* LaTeX prints an unresolved reference as "??" and an unresolved citation as
   "[?]". Typed into the source they read, in the PDF, like a broken build. */
const UNRESOLVED_MARKER = /(?<![\p{L}\p{N}_?])\?\?(?!\?)|(?<![\p{L}\p{N}_])\[\s*\?\s*\]/gu;

rule({ id:"STY021", title:"Filler text or an unresolved-reference marker", cat:"style", sev:SEV.warn,
  why:"'lorem ipsum' and a bare '??' reach a reviewer as an unfinished manuscript. The compile log reports '??' only once the document has been built twice, and nobody reads that log; typed into the source it is never reported at all.",
  fix:"Write the sentence, or resolve the cross-reference.",
  run(ctx){ const prose = ctx.project.prose;
    for (const m of prose.matchAll(FILLER))
      ctx.add("STY021", `filler text: '${m[0]}'`, { at: m.index, context: ctx.project.excerpt(m.index) });
    for (const m of prose.matchAll(UNRESOLVED_MARKER))
      ctx.add("STY021", `'${m[0]}' reads as an unresolved ${m[0][0] === "?" ? "reference" : "citation"}`,
        { at: m.index, context: ctx.project.excerpt(m.index),
          fix: "Point it at a real label or citation key." });
  }});

rule({ id:"VEN011", title:"Required style package missing", cat:"policy", sev:SEV.error,
  why:"Outside ACM, a venue is identified by its style file rather than its document class: NeurIPS, ICLR and CVPR all build on plain `article`, and the only thing distinguishing a conforming paper is the package it loads. These files are renamed every cycle, so last year's is the commonest way a recycled submission gives itself away.",
  fix:"Load the style file from this cycle's author kit, and check the year in its name.",
  run(ctx){ const pack = ctx.config.venue;
    const loaded = new Set([...ctx.project.packages().keys()].map(n => n.toLowerCase()));
    for (const spec of asList(pack.required_packages)) {
      const name = String((spec && (spec.package || spec.name)) || spec || "").trim();
      const why = (spec && spec.why) || "";
      if (!name || loaded.has(name.toLowerCase())) continue;
      ctx.add("VEN011", `\\usepackage{${name}} is required by ${pack.name || ctx.config.venueKey}`
              + (why ? `: ${why}` : ""),
        { file: ctx.project.main,
          severity: spec && spec.severity ? parseSev(spec.severity, ctx.config.severityFor("VEN011")) : undefined,
          fix: `Add \\usepackage{${name}} from the venue's author kit.` });
    }}});

rule({ id:"VEN010", title:"Few references to this venue's own community", cat:"policy", sev:SEV.info,
  why:"Work that cites almost nothing from the community it is submitted to is the shape of a paper sent to the wrong venue -- CHI's chairs report that papers desk-rejected as out of scope cite a median of zero HCI references. Whether the fit is right is a judgement for a person; the count is not.",
  fix:"If the work does belong here, show it: engage the venue's own literature where you position the contribution.",
  run(ctx){ const community = ctx.config.venue.community || {};
    const tokens = (community.venues || []).map(String).filter(Boolean);
    if (!tokens.length || !ctx.bib.length) return;
    // A bibliography that is thin overall is MET004's finding.
    const thin = Number(ctx.config.option("MET004", "min_references", 0)) || 0;
    if (thin && ctx.bib.length < thin && ctx.config.enabled("MET004")) return;
    const minimum = Number(ctx.config.option("VEN010", "min_references", community.min_references || 4)) || 4;
    const pattern = new RegExp("(?<![\\p{L}\\p{N}_])(?:" + tokens.map(escapeRe).join("|") + ")(?![\\p{L}\\p{N}_])", "iu");
    // Matched against the venue field only, which is already the context that
    // tells an acronym apart from an ordinary word.
    const hits = ctx.bib.filter(e => e.venue && pattern.test(e.venue));
    if (hits.length >= minimum) return;
    const label = community.name || ctx.config.venue.name || ctx.config.venueKey;
    ctx.add("VEN010", `${hits.length} of ${ctx.bib.length} references cite ${label} venues `
            + `(this pack expects at least ${minimum})`, { file: ctx.project.main });
  }});

rule({ id:"URL001", title:"Link in the text does not resolve", cat:"policy", sev:SEV.warn,
  online:true, serverOnly:true,
  why:"A reviewer following the artifact link is the best thing that can happen to a paper, and a 404 is the worst. Unlike a broken citation nobody notices until later, this one is discovered by exactly the person deciding on the work.",
  fix:"Fix the address, or point at an archived copy with a persistent identifier (Zenodo, OSF, a DOI) that cannot move.",
  /* Checking an arbitrary URL means a cross-origin request to a host that has
     not opted in, which neither a web page nor a Manifest V3 extension may
     make. The rule reports as skipped here and runs in the command line. */
  run(){}});

/* ---- STA: recomputing a reported p from its test statistic --------------
   The same arithmetic as mechcheck/stats.py, and checked against the same
   values, so the two engines never disagree about whether a reported
   p-value is possible. Two decisions keep it from crying wolf: rounding is
   taken seriously (a finding needs the possible p-values and the reported
   one to have no overlap at all), and a one-tailed p is never called an
   error, because this cannot tell one from a mistake. */

/* Lanczos approximation, g = 7. JavaScript has no lgamma, and the incomplete
   beta and gamma below are written in terms of it. */
const LANCZOS = [0.99999999999980993, 676.5203681218851, -1259.1392167224028,
  771.32342877765313, -176.61502916214059, 12.507343278686905,
  -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
function lgamma(x) {
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - lgamma(1 - x);
  x -= 1;
  let a = LANCZOS[0];
  const t = x + 7.5;
  for (let i = 1; i < 9; i++) a += LANCZOS[i] / (x + i);
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
}

const STAT_TINY = 1e-300, STAT_EPS = 3e-16, STAT_ITERATIONS = 500;

/** Continued fraction for the incomplete beta, by Lentz's method. */
function betacf(a, b, x) {
  const qab = a + b, qap = a + 1, qam = a - 1;
  let c = 1, d = 1 - qab * x / qap;
  if (Math.abs(d) < STAT_TINY) d = STAT_TINY;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= STAT_ITERATIONS; m++) {
    const m2 = 2 * m;
    let num = m * (b - m) * x / ((qam + m2) * (a + m2));
    d = 1 + num * d; if (Math.abs(d) < STAT_TINY) d = STAT_TINY;
    c = 1 + num / c; if (Math.abs(c) < STAT_TINY) c = STAT_TINY;
    d = 1 / d; h *= d * c;
    num = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
    d = 1 + num * d; if (Math.abs(d) < STAT_TINY) d = STAT_TINY;
    c = 1 + num / c; if (Math.abs(c) < STAT_TINY) c = STAT_TINY;
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < STAT_EPS) break;
  }
  return h;
}

/** Regularised incomplete beta, I_x(a, b). */
function betainc(a, b, x) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const front = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b)
                         + a * Math.log(x) + b * Math.log1p(-x));
  // The fraction converges quickly on one side only; I_x(a,b) = 1 - I_(1-x)(b,a)
  // covers the other, and the front factor is symmetric under that swap.
  if (x < (a + 1) / (a + b + 2)) return front * betacf(a, b, x) / a;
  return 1 - front * betacf(b, a, 1 - x) / b;
}

function gammaSeries(a, x) {
  let term = 1 / a, total = term, ap = a;
  for (let i = 0; i < STAT_ITERATIONS; i++) {
    ap += 1;
    term *= x / ap;
    total += term;
    if (Math.abs(term) < Math.abs(total) * STAT_EPS) break;
  }
  return total * Math.exp(-x + a * Math.log(x) - lgamma(a));
}

function gammaCf(a, x) {
  let b = x + 1 - a, c = 1 / STAT_TINY, d = 1 / b, h = d;
  for (let i = 1; i < STAT_ITERATIONS; i++) {
    const num = -i * (i - a);
    b += 2;
    d = num * d + b; if (Math.abs(d) < STAT_TINY) d = STAT_TINY;
    c = b + num / c; if (Math.abs(c) < STAT_TINY) c = STAT_TINY;
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < STAT_EPS) break;
  }
  return Math.exp(-x + a * Math.log(x) - lgamma(a)) * h;
}

/** Regularised upper incomplete gamma, Q(a, x). */
function gammaincUpper(a, x) {
  if (x <= 0) return 1;
  if (x < a + 1) return 1 - gammaSeries(a, x);
  return gammaCf(a, x);
}

const pFromT = (t, df) => df <= 0 ? NaN : betainc(df / 2, 0.5, df / (df + t * t));
const pFromF = (f, d1, d2) => (f < 0 || d1 <= 0 || d2 <= 0) ? NaN : betainc(d2 / 2, d1 / 2, d2 / (d2 + d1 * f));
const pFromChi2 = (x, df) => (x < 0 || df <= 0) ? NaN : gammaincUpper(df / 2, x / 2);
/* z squared is chi-square on one degree of freedom; sharing the path with
   chi-square keeps this identical to the Python side. */
const pFromZ = z => gammaincUpper(0.5, z * z / 2);
const pFromR = (r, df) => (df <= 0 || Math.abs(r) >= 1) ? NaN
  : pFromT(r * Math.sqrt(df / (1 - r * r)), df);

const STAT_TESTS = {
  t: [1, (v, df) => pFromT(Math.abs(v), df[0])],
  F: [2, (v, df) => pFromF(v, df[0], df[1])],
  r: [1, (v, df) => pFromR(v, df[0])],
  chi2: [1, (v, df) => pFromChi2(v, df[0])],
  z: [0, v => pFromZ(v)],
};
const STAT_DISPLAY = { t: "t", F: "F", r: "r", z: "z", chi2: "chi²" };

/** The range a number could have come from, given how it was written. */
function roundingInterval(text) {
  const cleaned = String(text).trim().replace(/^\+/, "").replace(/−/g, "-");
  const decimals = cleaned.includes(".") ? cleaned.split(".")[1].length : 0;
  const half = 0.5 * Math.pow(10, -decimals);
  const value = parseFloat(cleaned);
  return [value - half, value + half];
}

/* One reported test: a statistic, its degrees of freedom, and the p beside
   it. The gap may hold an effect size but may not cross into the next
   sentence, which is what the lookahead excludes. */
const TEST_REPORT = /(?<![A-Za-z\\])(?<kind>\\?chi\s*\^?\s*\{?\s*2\s*\}?|χ\s*\^?\s*\{?\s*[2²]\s*\}?|[tFrz](?![A-Za-z]))\s*(?:\(\s*(?<df1>\d+(?:\.\d+)?)\s*(?:,\s*(?:[Nn]\s*=\s*[\d,]+|(?<df2>\d+(?:\.\d+)?))\s*)?\))?\s*=\s*(?<value>[-−+]?\d*\.\d+|[-−+]?\d+)(?<gap>(?:(?!\.\s+[A-Z])[^\n]){0,60}?)(?<![A-Za-z_^\\])p\s*(?<op>[<>=])\s*(?<p>\d*\.\d+|\d+)(?!\.?\d)(?!\s*(?:\\times|\\cdot|×|[eE][-−+]?\d))/g;
/* Not the p of L_p or eta^2_p, and not the mantissa of 1.8 \times 10^{-5} or 7.6e-7. */
/* What makes a p a p-value: a test or the word "significant" shortly before it. */
const TEST_CONTEXT = /(?<![A-Za-z\\])(?:[tFrzWUHQ]\s*[(=]|\\chi|χ)|[Ss]ignifican|[Tt]est|ANOVA|[Rr]egression|[Cc]orrelat|Wilcoxon|Friedman|Kruskal|Mann|Fisher/;
/* A p-value adjusted for multiple comparisons, named in the words right before it:
   "Holm p", "Bonferroni-corrected p", "adjusted p". Not "unadjusted p". */
const ADJUSTED_P = /(?<![A-Za-z])(?:(?:Holm|Bonferroni|Hochberg|Hommel|[SŠ]id[aá]k|Tukey|Benjamini|BH|FDR)(?:[-\s]*(?:adjusted|corrected))?|adjusted)[\s~$]*$/i;
const ANY_P = /(?<![A-Za-z_^\\])p\s*(?<op>[<>=])\s*(?<p>\d*\.\d+|\d+)(?!\.?\d)(?!\s*(?:\\times|\\cdot|×|[eE][-−+]?\d))/g;

const statKind = text => {
  const cleaned = String(text).trim().replace(/\s/g, "");
  return ["t", "F", "r", "z"].includes(cleaned) ? cleaned : "chi2";
};

function statDescribe(kind, dfs, value) {
  const head = STAT_DISPLAY[kind] || kind;
  return dfs.length ? `${head}(${dfs.join(", ")}) = ${value}` : `${head} = ${value}`;
}

/** Every p-value consistent with the statistic as it was written. */
function pRange(kind, valueText, dfs) {
  const spec = STAT_TESTS[kind];
  if (!spec || dfs.length < spec[0]) return null;
  const [low, high] = roundingInterval(valueText);
  const points = [low, high];
  if (low < 0 && high > 0) points.push(0);
  const values = [];
  for (const point of points) {
    const p = spec[1](point, dfs);
    if (!Number.isFinite(p) || p < 0 || p > 1) return null;
    values.push(p);
  }
  return [Math.min(...values), Math.max(...values)];
}

function pAgrees(low, high, op, reported) {
  if (op === "=") {
    const [rl, rh] = roundingInterval(reported);
    return !(high < rl || low > rh);
  }
  const value = parseFloat(reported);
  return op === "<" ? low < value : high > value;
}

function decisionDiffers(low, high, op, reported, alpha) {
  const value = parseFloat(reported);
  if (!Number.isFinite(value)) return false;
  const computedSignificant = high < alpha, computedNot = low > alpha;
  const claimedSignificant = (op === "=" || op === "<") && value < alpha;
  const claimedNot = (op === "=" || op === ">") && value > alpha;
  return (computedSignificant && claimedNot) || (computedNot && claimedSignificant);
}

const formatP = p => p < 0.0001 ? p.toExponential(2)
  : String(parseFloat(p.toFixed(4)));

rule({ id:"STA001", title:"Reported p-value does not match the test statistic", cat:"stats", sev:SEV.warn,
  why:"A transposed digit in a p-value cannot be seen by reading; the only way to notice is to compute the p-value again from the statistic and its degrees of freedom. Where the two disagree, one of the numbers in that sentence is wrong.",
  fix:"Recompute the p-value from the test statistic, and correct whichever number is wrong. If the test was one-tailed, say so in the text.",
  run(ctx){ const alpha = Number(ctx.config.option("STA001", "alpha", 0.05)) || 0.05;
    TEST_REPORT.lastIndex = 0;
    let m;
    while ((m = TEST_REPORT.exec(ctx.project.text)) !== null) {
      const kind = statKind(m.groups.kind);
      if (!STAT_TESTS[kind]) continue;
      const dfs = [m.groups.df1, m.groups.df2].filter(Boolean).map(Number);
      const computed = pRange(kind, m.groups.value, dfs);
      if (!computed) continue;             // no degrees of freedom: POL006 says that
      const [low, high] = computed;
      const op = m.groups.op, reported = m.groups.p;
      if (pAgrees(low, high, op, reported)) continue;
      // A one-tailed test halves the two-tailed p, and papers do not always
      // say which they ran. Where that would reconcile the two, say nothing.
      if (["t", "r", "z"].includes(kind) && pAgrees(low / 2, high / 2, op, reported)) continue;
      // A p-value adjusted for multiple comparisons depends on the other
      // tests of its family, which the statistic beside it cannot show.
      if (ADJUSTED_P.test(m.groups.gap)) continue;
      let message = `${statDescribe(kind, dfs, m.groups.value)} gives p = ${formatP((low + high) / 2)}, `
                  + `but the paper reports p ${op} ${reported}`;
      if (decisionDiffers(low, high, op, reported, alpha))
        message += `, which changes whether the result is significant at ${alpha}`;
      ctx.add("STA001", message, { at: m.index, context: ctx.project.excerpt(m.index) });
    }}});

rule({ id:"STA002", title:"A p-value that cannot exist", cat:"stats", sev:SEV.warn,
  why:"A p-value is a probability: it is never exactly zero, never negative, and never above one. 'p = .000' is a rounded value printed by software, and it hides how small the p-value actually was.",
  fix:"Write p < .001 for a very small p-value, and check the others against your output.",
  run(ctx){ ANY_P.lastIndex = 0;
    let m;
    while ((m = ANY_P.exec(ctx.project.text)) !== null) {
      const op = m.groups.op, text = m.groups.p, value = parseFloat(text);
      if (!Number.isFinite(value)) continue;
      let reason = null, fix = null;
      if (op === "=" && value === 0) {
        reason = "no p-value is exactly zero; this is a rounded printout";
        fix = "Write p < .001 instead.";
      } else if (value > 1) {
        reason = "a p-value cannot be greater than 1";
        fix = "Check the number against your output.";
      } else continue;
      // "the L_p distance with p = 2" is not a p-value. A whole number is how
      // a norm or a model parameter is written; software prints decimals.
      if (!text.includes(".") && !TEST_CONTEXT.test(ctx.project.text.slice(Math.max(0, m.index - 120), m.index))) continue;
      ctx.add("STA002", `p ${op} ${text}: ${reason}`,
        { at: m.index, context: ctx.project.excerpt(m.index), fix });
    }}});

/* ===================== 5. Reading what the user dropped in =============== */

/* Code page 437, the high half: what zip tools wrote before the UTF-8 flag. */
const CP437_HIGH = "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0";
function decodeCp437(bytes) {
  let s = "";
  for (const b of bytes) s += b < 128 ? String.fromCharCode(b) : CP437_HIGH[b - 128];
  return s;
}

/** Minimal ZIP reader: central directory + DecompressionStream. No library. */
async function readZip(buffer) {
  const view = new DataView(buffer), bytes = new Uint8Array(buffer);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 66000); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd === -1) throw new Error("not a zip file");
  let count = view.getUint16(eocd + 10, true);
  let pos = view.getUint32(eocd + 16, true);
  // ZIP64: past 65,535 entries the 16-bit count is a placeholder, and the
  // real one is in the ZIP64 end record the locator points at.
  if (eocd >= 20 && view.getUint32(eocd - 20, true) === 0x07064b50) {
    const z = Number(view.getBigUint64(eocd - 12, true));
    if (z + 56 <= bytes.length && view.getUint32(z, true) === 0x06064b50) {
      count = Number(view.getBigUint64(z + 32, true));
      pos = Number(view.getBigUint64(z + 48, true));
    }
  }
  const out = new Map();
  const utf8 = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (pos + 46 > bytes.length || view.getUint32(pos, true) !== 0x02014b50) break;
    const flags = view.getUint16(pos + 8, true);
    const method = view.getUint16(pos + 10, true);
    const compSize = view.getUint32(pos + 20, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localOff = view.getUint32(pos + 42, true);
    const nameBytes = bytes.subarray(pos + 46, pos + 46 + nameLen);
    // Bit 11 says the name is UTF-8; without it, old Windows tools wrote CP437.
    const name = (flags & 0x800) ? utf8.decode(nameBytes) : decodeCp437(nameBytes);
    pos += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith("/")) continue;
    try {
      const lnLen = view.getUint16(localOff + 26, true);
      const leLen = view.getUint16(localOff + 28, true);
      const dataStart = localOff + 30 + lnLen + leLen;
      const raw = bytes.subarray(dataStart, dataStart + compSize);
      let data;
      if (method === 0) data = raw;
      else if (method === 8) {
        const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
        data = new Uint8Array(await new Response(stream).arrayBuffer());
      } else continue;
      out.set(normalisePath(name), data);
    } catch (err) {
      // One damaged figure must not cost the whole project.
      console.warn("zip entry skipped:", name, err);
    }
  }
  return out;
}

const TEXTUAL = /\.(tex|bib|cls|sty|bbl|log|txt|md|yaml|yml)$/i;

/* What a Mac adds to every archive and folder: resource forks, not files. */
const isMacJunk = path => /(^|\/)__MACOSX\//.test(path) || /(^|\/)\._/.test(path) || /(^|\/)\.DS_Store$/.test(path);

async function collectFiles(fileList) {
  const files = new Map();       // path -> Uint8Array
  for (const file of fileList) {
    const path = normalisePath(file.webkitRelativePath || file.name);
    if (/\.zip$/i.test(file.name)) {
      let entries;
      try {
        entries = await readZip(await file.arrayBuffer());
      } catch (err) {
        console.warn("zip", err);
        throw new Error(`Could not read ${file.name}: ${err.message || "the archive is damaged"}`);
      }
      for (const [name, data] of stripTopFolder(entries)) files.set(name, data);
    } else if (!isMacJunk(path)) {
      files.set(path, new Uint8Array(await file.arrayBuffer()));
    }
  }
  // A dropped or picked folder arrives as thesis/main.tex, thesis/chapters/...;
  // without this, \input{chapters/intro} resolved against the wrong root.
  return stripTopFolder(files);
}

/** Overleaf zips have no wrapper folder; folder uploads and Mac zips do.
    Drop it when every entry shares it. Decided once per archive: deciding it
    per entry rebuilt the set of folders 8,000 times for 8,000 entries. */
function stripTopFolder(entries) {
  const kept = [...entries].filter(([k]) => !isMacJunk(k));
  const tops = new Set(kept.map(([k]) => k.split("/")[0]));
  const strip = tops.size === 1 && kept.length > 0 && kept.every(([k]) => k.includes("/"));
  return new Map(kept.map(([k, v]) => [strip ? k.split("/").slice(1).join("/") : k, v]));
}

function decodeText(bytes) {
  try { return new TextDecoder("utf-8", { fatal: false }).decode(bytes); }
  catch (err) { return new TextDecoder("latin1").decode(bytes); }
}

/* ===================== 6. Running the checks ============================= */

const SUPPRESS_RE = /%\s*mechcheck:\s*(off-file|off-next|off)\b([^-\n]*)(?:--\s*(.*))?/i;

function collectSuppressions(project) {
  const out = [];
  for (const line of project.lines) {
    const m = SUPPRESS_RE.exec(line.raw);
    if (!m) continue;
    out.push({
      file: line.file, line: line.lineno, scope: m[1].toLowerCase(),
      rules: (m[2] || "").replace(/,/g, " ").split(/\s+/).filter(Boolean).map(r => r.toUpperCase()),
      reason: (m[3] || "").trim(), used: false,
    });
  }
  return out;
}

function suppressionCovers(s, f) {
  if (s.rules.length && !s.rules.includes(f.rule)) return false;
  if (f.file !== s.file) return false;
  if (s.scope === "off-file") return true;
  if (f.line == null) return false;
  return s.scope === "off" ? f.line === s.line : f.line === s.line + 1;
}

/* --- the three services, cached in memory and in localStorage --- */
/* localStorage throws rather than returning null when site data is blocked, in
   some private windows, and inside data: URLs. Everything goes through these. */
function lsGet(key) {
  try { return localStorage.getItem(key); } catch (err) { return null; }
}
function lsSet(key, value) {
  try { localStorage.setItem(key, value); return true; } catch (err) { return false; }
}

const netCache = new Map();
let netBlocked = false;

function cacheGet(key) {
  if (netCache.has(key)) return netCache.get(key);
  const raw = lsGet("mechcheck:" + key);
  if (raw) {
    try { const v = JSON.parse(raw); netCache.set(key, v); return v; } catch (err) { /* corrupt entry */ }
  }
  return undefined;
}
function cacheSet(key, value) {
  netCache.set(key, value);
  lsSet("mechcheck:" + key, JSON.stringify(value));
}

async function getJson(url, key) {
  const cached = cacheGet(key);
  if (cached !== undefined) return cached;
  if (netBlocked) return undefined;
  try {
    const res = await fetch(url, { headers: { "Accept": "application/json" } });
    if (res.status === 404 || res.status === 410) { cacheSet(key, null); return null; }
    if (!res.ok) return undefined;
    const data = await res.json();
    cacheSet(key, data);
    return data;
  } catch (err) {
    // A blocked request looks exactly like an offline one; say so once and stop.
    netBlocked = true;
    return undefined;
  }
}

/* The network layer is injectable. In the page it is the fetch above; in the
   Chrome extension it is a message to the service worker, which is the only
   place a Manifest V3 extension may make cross-origin requests. Same rules,
   same results, different plumbing.
   Convention:
   - object -> HTTP 200 JSON (registry answered)
   - null -> HTTP 404/410 (registry confirmed absent)
   - undefined -> network/CORS/worker failure or 429/5xx (unanswered; never accuse) */
function makeFetchers(mailto, fetchJson, onBlocked) {
  const rawGet = fetchJson || getJson;
  const tail = mailto ? `&mailto=${encodeURIComponent(mailto)}` : "";
  const inflight = new Map();
  const absent = new Set();
  const answered = new Set();
  async function get(url, key) {
    let p = inflight.get(key);
    if (!p) {
      p = Promise.resolve().then(() => rawGet(url, key)).finally(() => inflight.delete(key));
      inflight.set(key, p);
    }
    const d = await p;
    if (d === undefined) {
      if (onBlocked) onBlocked();
      return undefined;
    }
    answered.add(key);
    if (d === null) absent.add(key);
    return d;
  }
  return {
    async crossrefByDoi(doi) {
      if (!doi) return null;
      const d = await get(`https://api.crossref.org/works/${encodeURIComponent(doi)}?x=1${tail}`, "cr:" + doi);
      return d && d.message ? d.message : null;
    },
    async crossrefSearch(title, author) {
      if (!title) return [];
      const key = "crs:" + title.slice(0, 120) + "|" + (author || "");
      const url = `https://api.crossref.org/works?query.bibliographic=${encodeURIComponent(title)}`
        + (author ? `&query.author=${encodeURIComponent(author)}` : "")
        + `&rows=3&select=DOI,title,author,issued,container-title,type,score${tail}`;
      const d = await get(url, key);
      return (d && d.message && d.message.items) || [];
    },
    async openAlexByDoi(doi) {
      if (!doi) return null;
      const d = await get(`https://api.openalex.org/works/doi:${encodeURIComponent(doi)}?x=1${tail}`, "oa:" + doi);
      return d || null;
    },
    async openAlexSearch(title) {
      if (!title) return [];
      const cleaned = title.replace(/[,:;()[\]{}]/g, " ").slice(0, 140);
      const url = `https://api.openalex.org/works?filter=title.search:${encodeURIComponent(cleaned)}&per-page=3${tail}`;
      const d = await get(url, "oas:" + title.slice(0, 120));
      return (d && d.results) || [];
    },
    async dblpSearch(title) {
      if (!title) return [];
      const d = await get(`https://dblp.org/search/publ/api?q=${encodeURIComponent(title.slice(0, 200))}&format=json&h=3`,
                          "dblp:" + title.slice(0, 120));
      const hits = (((d || {}).result || {}).hits || {}).hit || [];
      return hits.map(h => h.info || {});
    },
    doiAbsent(doi) {
      return !!doi && absent.has("cr:" + doi) && absent.has("oa:" + doi);
    },
    searchAnswered(title, author) {
      if (!title) return false;
      const head = title.slice(0, 120);
      return answered.has("crs:" + head + "|" + (author || ""))
        && answered.has("dblp:" + head)
        && answered.has("oas:" + head);
    },
  };
}

async function runChecks(files, options) {
  if (options.verify) netBlocked = false;
  let runNetBlocked = false;
  const sources = new Map();
  const allFiles = new Map();
  let log = null, pdfBytes = null, pdfName = null;
  const logs = new Map(), pdfs = new Map();

  // The project's own mechcheck.yaml, unless the caller supplied one (or
  // passed null to say "check this as it stands, ignore the file"). Read
  // first: its ignore_paths decide which files the main file is chosen from.
  const projectConfig = options.projectConfig !== undefined
    ? options.projectConfig : readProjectConfig(files);
  const config = new Config(options, (projectConfig && projectConfig.data) || {});

  for (const [path, bytes] of files) {
    allFiles.set(path, bytes);
    if (/\.(tex|cls|sty)$/i.test(path)) sources.set(path, decodeText(bytes));
    else if (/\.bib$/i.test(path)) sources.set(path, decodeText(bytes));
    else if (/\.log$/i.test(path)) logs.set(path, bytes);
    else if (/\.pdf$/i.test(path)) pdfs.set(path, bytes);
  }

  // Prefer a file that looks like a real root, but never refuse to check
  // something just because the preamble is unusual: fall back to the largest
  // .tex file and say so rather than making the user guess what went wrong.
  const candidates = new Map([...sources].filter(([p]) => !config.ignores(p)));
  let mainPath = options.main || findMainDocument(candidates);
  let mainGuessed = false;
  if (!mainPath) {
    const texFiles = [...candidates.entries()].filter(([p]) => /\.tex$/i.test(p));
    if (!texFiles.length) throw new Error("No .tex file in what you dropped in.");
    texFiles.sort((a, b) => b[1].length - a[1].length);
    mainPath = texFiles[0][0];
    mainGuessed = true;
  }

  /* The compile's own .log and .pdf, chosen as the command line chooses them:
     named after the main file, then main.*, then Overleaf's output.*, in the
     project root or build/, out/, output/. A figure is a PDF too, and a root
     teaser.pdf with an author in its metadata is not the paper's metadata. */
  {
    const stem = mainPath.replace(/\.tex$/i, "").split("/").pop();
    const dirs = ["", "build/", "out/", "output/"], names = [stem, "main", "output"];
    for (const d of dirs) for (const n of names) {
      if (log === null && logs.has(d + n + ".log")) log = decodeText(logs.get(d + n + ".log"));
      if (pdfName === null && pdfs.has(d + n + ".pdf")) { pdfName = d + n + ".pdf"; pdfBytes = pdfs.get(pdfName); }
    }
    if (log === null) {
      const engine = /This is (pdfTeX|LuaHBTeX|XeTeX|LuaTeX)/;
      for (const d of dirs) {
        const here = [...logs.keys()].filter(p => p.startsWith(d) && !p.slice(d.length).includes("/")).sort();
        const found = here.find(p => engine.test(decodeText(logs.get(p).subarray(0, 4096))));
        if (found) { log = decodeText(logs.get(found)); break; }
      }
    }
  }

  const project = new TexProject(sources, mainPath);

  const bib = [];
  for (const [path, bytes] of files)
    if (/\.bib$/i.test(path) && !config.ignores(path)) bib.push(...parseBib(decodeText(bytes), path));
  // ACC006 reads the PDF's catalog, which can sit in a compressed object
  // stream; the rules are synchronous, so those streams are inflated here (#4).
  const pdfObjects = pdfBytes ? await inflateObjectStreams(pdfBytes) : "";

  const findings = [];
  const ctx = {
    project, config, bib, log, pdfBytes, pdfName, pdfObjects, allFiles,
    cache: {},
    ignoreAcronyms: (options.ignoreAcronyms || [])
      .concat(asList(config.option("ABB001", "ignore", [])))
      .concat(asList(config.option("ABB004", "ignore", []))),
    ...makeFetchers(options.mailto || config.file.mailto, options.fetchJson, () => { runNetBlocked = true; }),
    /* Build an edit from a span of project.text. Returns null when the span
       is not safely rewritable, so a rule can pass the result straight on. */
    editSpan(start, end, replacement, describe) {
      const mapped = project.toFileSpan(start, end);
      if (!mapped) return null;
      const was = project.rawText(mapped.file).slice(mapped.start, mapped.end);
      // The rule saw the code view; the file is what gets rewritten. If they
      // differ the span holds a comment or masked code, and if the braces stop
      // balancing the edit takes markup with it ("the \emph{the}" -> "the}").
      if (was !== project.text.slice(start, end)) return null;
      const balance = s => (s.match(/\{/g) || []).length - (s.match(/\}/g) || []).length;
      if (balance(was) !== balance(replacement)) return null;
      return { file: mapped.file, start: mapped.start, end: mapped.end,
               replacement, describe: describe || `${was} -> ${replacement}` };
    },
    add(id, message, opts = {}) {
      let file = opts.file, line = opts.line, col = opts.col;
      if (opts.at !== undefined) { const loc = project.locate(opts.at); file = loc.file; line = loc.line; col = loc.col; }
      const spec = RULES_BY_ID[id];
      findings.push({
        rule: id, message,
        severity: opts.severity || config.severityFor(id),
        file: file || null, line: line ?? null, col: col ?? null,
        context: opts.context || null,
        fix: opts.fix || (spec && spec.fix) || null,
        // Present only when the correction is unambiguous.
        edit: opts.edit || null,
        category: spec ? spec.cat : "other",
      });
    },
  };

  const skipped = {};
  const applicable = RULES.filter(r => {
    if (!config.enabled(r.id)) { skipped[r.id] = "not part of this profile"; return false; }
    if (r.serverOnly) {
      // Probing an arbitrary URL is a cross-origin request to a host that has
      // not opted in: neither a page nor a Manifest V3 extension may make it.
      skipped[r.id] = "needs a request a browser is not allowed to make (run `mechcheck check`)";
      return false;
    }
    if (r.online && !options.verify) { skipped[r.id] = "online verification is off"; return false; }
    if (r.needsBuild && !log && !pdfBytes) { skipped[r.id] = "needs the .log or .pdf"; return false; }
    return true;
  });

  let done = 0;
  for (const r of applicable) {
    try {
      const result = r.run(ctx);
      if (result && typeof result.then === "function") await result;
    } catch (err) {
      console.warn("rule " + r.id, err);
      findings.push({ rule: "INT001", message: `rule ${r.id} crashed: ${err.message}`, severity: SEV.info,
        file: null, line: null, col: null, context: null, category: "internal",
        fix: "The other rules still ran." });
    }
    done++;
    if (options.onProgress) options.onProgress(done / applicable.length, r.id);
  }

  // suppression comments, then a stable order
  const suppressions = collectSuppressions(project);
  const kept = [], suppressed = [];
  for (const f of findings) {
    const hit = suppressions.find(s => suppressionCovers(s, f));
    if (hit) { hit.used = true; suppressed.push(f); } else kept.push(f);
  }
  kept.sort((a, b) => b.severity - a.severity || (a.file || "").localeCompare(b.file || "")
                      || (a.line || 0) - (b.line || 0) || a.rule.localeCompare(b.rule));

  /* Cap how many findings any one rule may show. A 27,000-word thesis produced
     1,708 findings here, one rule accounting for 1,062 of them; nobody reads
     that, they close it, and the twelve that mattered go with the rest. The
     counts stay truthful -- `truncated` is held, never dropped. */
  const fromFile = Number(config.file.max_per_rule);
  const maxPerRule = options.maxPerRule !== undefined ? Math.max(0, options.maxPerRule)
    : (Number.isFinite(fromFile) ? Math.max(0, fromFile) : 10);
  let shown = kept, truncated = [];
  if (maxPerRule) {
    const seen = new Map();
    shown = []; truncated = [];
    for (const f of kept) {
      const n = (seen.get(f.rule) || 0) + 1;
      seen.set(f.rule, n);
      (n <= maxPerRule ? shown : truncated).push(f);
    }
  }
  const truncatedByRule = {};
  for (const f of truncated) truncatedByRule[f.rule] = (truncatedByRule[f.rule] || 0) + 1;

  return {
    findings: shown, truncated, truncatedByRule, suppressed, skipped, project, config, bib,
    stats: {
      files: project.files.length, words: wordCount(ctx), floats: project.floats().length,
      references: bib.length, pages: pageCount(ctx), hasLog: !!log, hasPdf: !!pdfBytes,
      main: mainPath, mainGuessed, netBlocked: netBlocked || runNetBlocked,
      configPath: projectConfig ? projectConfig.path : null,
    },
  };
}

/* ===================== 6b. Applying the safe fixes ======================= */

/* Only rules whose correction is fully determined carry an edit; everything
   else stays a finding for a person. The result is corrected file *text*: a
   web page cannot write into an Overleaf project, so what it can honestly
   offer is the finished file to paste back. */
function applyFixes(result) {
  const byFile = new Map();
  for (const f of result.findings.concat(result.truncated || [])) {
    if (!f.edit) continue;
    if (!byFile.has(f.edit.file)) byFile.set(f.edit.file, []);
    byFile.get(f.edit.file).push(f);
  }

  const files = new Map();
  const applied = [], skipped = [];
  for (const [path, findings] of byFile) {
    findings.sort((a, b) => b.edit.start - a.edit.start);   // right to left
    const original = result.project.rawText(path);
    let text = original, writtenFrom = text.length;
    for (const f of findings) {
      const e = f.edit;
      if (e.end > writtenFrom) { skipped.push({ rule: f.rule, path, why: "overlaps an earlier fix" }); continue; }
      if (!(e.start >= 0 && e.start <= e.end && e.end <= text.length)) {
        skipped.push({ rule: f.rule, path, why: "span no longer matches the file" });
        continue;
      }
      text = text.slice(0, e.start) + e.replacement + text.slice(e.end);
      writtenFrom = e.start;
      applied.push({ rule: f.rule, path, describe: e.describe });
    }
    if (text !== original) files.set(path, text);
  }
  return { files, applied, skipped };
}

/* The content script needs these; a content script shares one isolated world
   with the other scripts on its list, so plain globals are enough. */
globalThis.mechcheck = {
  runChecks, applyFixes, collectFiles, readZip, normalisePath, findMainDocument,
  parseYamlSubset, readProjectConfig,
  RULES, RULES_BY_ID, SEV, SEV_NAME, VENUES, PROFILES, STAGES, Config,
};
