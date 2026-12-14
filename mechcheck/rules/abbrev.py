"""Abbreviations and acronyms.

The rule everyone breaks: define once, at first use, then never again.  Finding
the second definition by eye means holding 60 pages in your head, which is
exactly why it survives into submitted theses.

Detection works on the pattern ``Long Form (LF)`` -- an expansion immediately
followed by its parenthesised initials -- plus bare all-caps tokens.  Anything
declared through the ``acronym``/``glossaries`` packages is handled by the
package itself and skipped, since those make the mistake impossible.

Definitions are keyed by the upper-cased abbreviation, so a definition written
``IoU`` and one written ``IOU`` meet under ``IOU``.  An abbreviation with
lower-case letters (``IoU``, ``LoA``, ``MuJoCo``) is never an all-caps token,
so its uses are looked up by the spelling of its definition.  Undefined
mixed-case names (``IPv6``, ``NoSQL``) stay outside ABB004.
"""

from __future__ import annotations

import re
from collections import defaultdict

from mechcheck.model import ALL_FORMATS, Category, Severity, rule

#: Written out in full, these are never "abbreviations a reader must be taught".
#: Names of technologies, formats and standards. These function as proper
#: nouns: nobody writes "Portable Document Format (PDF)" or "User Datagram
#: Protocol (UDP)", and a reader who does not recognise the name is not helped
#: by the expansion either.
#:
#: The test for membership is deliberately narrow -- would writing it out look
#: odd to a competent reader from another area? Domain jargon fails that test
#: even when it is ubiquitous inside its own field: ADAS, eHMI, LSTM and TOR
#: are exactly what an outside examiner stumbles over, which is the whole
#: reason ABB004 exists. Keep those in your project's own ignore list, where
#: the choice is visible.
#:
#: Only runs of 2--9 capitals ever reach this rule, so mixed-case and
#: digit-bearing names -- IPv6, MP4, Wi-Fi, PCIe, NoSQL -- need no entry.
_TECHNOLOGY = {
    # network and protocols
    "TCP", "UDP", "IP", "FTP", "SFTP", "SSH", "SMTP", "IMAP", "DNS", "DHCP",
    "TLS", "SSL", "VPN", "LAN", "WAN", "WLAN", "MQTT", "REST", "SOAP", "RPC",
    "CDN", "NAT", "OSI", "ICMP", "ARP", "SIP", "RTP", "URI", "URN",
    "NFC", "RFID", "BLE", "GSM", "LTE",
    # file formats, encodings and markup
    "CSS", "XHTML", "TSV", "TOML", "PNG", "JPEG", "GIF", "SVG", "TIFF", "BMP",
    "WAV", "AVI", "MOV", "MKV", "ZIP", "TAR", "ASCII", "UTF", "RDF", "EPS",
    # hardware and interfaces
    "SSD", "HDD", "HDMI", "VGA", "DVI", "PCI", "SATA", "TPU", "LCD", "OLED",
    "DPI", "PPI", "RGBA", "CMYK", "HSV",
    # software platforms and tooling
    "SDK", "IDE", "GUI", "CLI", "VM", "JVM", "JDK", "JRE", "UML",
    # standards bodies and identifiers
    "IEC", "ANSI", "IETF", "RFC", "NIST", "DIN", "SAE", "ITU",
    "ISBN", "ISSN", "ORCID", "APA",
}

COMMON = {
    "AI", "API", "CPU", "GPU", "CSV", "PDF", "HTML", "HTTP", "HTTPS", "URL", "USB",
    "RAM", "ROM", "OS", "PC", "ID", "IT", "UK", "USA", "US", "EU", "GDPR", "ISO",
    "IEEE", "ACM", "CHI", "DOI", "FAQ", "README", "GPS", "LED", "PIN", "RGB", "SQL", "XML",
    "JSON", "YAML", "OK", "TV", "3D", "2D", "1D", "AM", "PM", "CI", "CD", "IRB",
    "ANOVA", "SD", "SE", "CI95", "RQ", "H1", "H2", "H3", "LLM", "ML", "DL", "NLP",
    # widely understood in HCI and computing writing
    "NASA", "HCI", "VR", "AR", "XR", "MR", "UI", "UX", "HMD", "GB", "MB",
    "TB", "KB", "HZ", "FPS", "SUS", "TLX", "IQR", "SPSS", "DOI",
    # editing markers, reported by STY001 instead
    "TODO", "FIXME", "XXX", "TBD", "HACK", "NOTE",
} | _TECHNOLOGY

#: Roman numerals, units and other all-caps sequences that are not acronyms.
_NOT_ACRONYM = re.compile(r"^(?:[IVXLCDM]+|[A-Z]|\d+[A-Z]*|[A-Z]{2}\d+)$")

#: Up to eight words directly before a parenthesised abbreviation. The first
#: word may be in lower case, as in "restricted maximum likelihood (REML)".
#: _minimal_expansion drops the leading words that give no letter. The
#: parentheses may go on after a semicolon or comma, as in "Car Learning to
#: Act (CARLA; Dosovitskiy et al., 2017)". That rest is the ``tail``.
_DEFINITION = re.compile(
    r"(?<![\w-])(?P<expansion>[A-Za-z][\w\-]*(?:[ \-][A-Za-z][\w\-]*){0,7})"
    r"\s*\((?P<acronym>[A-Z][A-Za-z]{1,9}s?)(?P<tail>[;,][^()]*)?\)")

_ACRONYM_USE = re.compile(r"(?<![\w\\])([A-Z]{2,9})(s|es)?(?![\w])")

#: A Creative Commons licence name: 'CC BY 4.0', 'CC BY-NC-SA' or the SPDX id
#: 'CC-BY-3.0-IGO'. Its parts name licence terms, which a reader does not need
#: expanded. 'CC0' never reaches the rule, because a digit follows the capitals.
_CC_LICENCE = re.compile(
    r"(?<![\w-])CC[ \t~-]+(?:BY|NC|ND|SA)(?:[ \t~-]+(?:BY|NC|ND|SA))*"
    r"(?:[ \t~-]+[0-9]+(?:\.[0-9]+)*(?:-[A-Z]{2,3})?)?(?!\w)")

#: Where a CamelCase word divides: between a lower-case letter or digit and a
#: capital ("Open|Street|Map"), and before the last capital of a run that
#: starts a word of its own ("HTTP|Server"). The second case needs two
#: lower-case letters after the capital, so an acronym with a plural s ("APIs")
#: stays whole. An "es" plural ("OSes") divides, which only adds an initial.
_CAMEL_BOUNDARY = re.compile(r"(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z]{2})")


def _managed_by_package(ctx) -> bool:
    packages = ctx.project.packages()
    return any(p in packages for p in ("acronym", "glossaries", "glossaries-extra",
                                       "acro", "nomencl", "abbrevs"))


def _ignored(ctx) -> set:
    extra = ctx.opt("ABB001", "ignore", []) or []
    extra += ctx.opt("ABB004", "ignore", []) or []
    return COMMON | {str(x).strip().upper() for x in extra}


def _definitions(ctx) -> dict:
    """Map acronym -> list of (acronym_at, expansion, start, end, as_written, tail)."""
    cached = ctx.cache.get("abbrev_definitions")
    if cached is not None:
        return cached
    found = defaultdict(list)
    for m in _DEFINITION.finditer(ctx.project.prose):
        acronym = m.group("acronym").strip()
        expansion = " ".join(m.group("expansion").split())
        # A lower-case s after a capital is a plural: LLMs, IoUs, LoAs.
        plural = acronym.endswith("s") and acronym[-2].isupper()
        core = acronym[:-1] if plural else acronym
        # Require the expansion to actually produce the acronym, allowing for
        # dropped articles ("Level of Automation (LoA)"), case differences and
        # runs of letters ("restricted maximum likelihood (REML)").
        if not _spells(expansion, core):
            continue
        # Keep only the words that actually produce the acronym. Without this,
        # "Later the Automated Driving System (ADS)" counts "Later the" as part
        # of the term -- and the auto-fix would delete those words.
        expansion, trimmed_by = _minimal_expansion(expansion, core)
        tail = (m.group("tail") or "").lstrip(";,").strip()
        found[core.upper()].append(
            (m.start("acronym"), expansion, m.start() + trimmed_by, m.end(), acronym, tail))
    ctx.cache["abbrev_definitions"] = found
    return found


def _core(key: str, as_written: str) -> str:
    """``as_written`` without a plural s: ``IoU`` for the key ``IOU``."""
    return as_written[:len(key)]


def _spelling(key: str, occurrences) -> str:
    """The abbreviation as its first definition writes it."""
    return _core(key, occurrences[0][4])


def _initials(words: str) -> str:
    """First letter of each word, and of each part of a CamelCase word.

    ``OpenStreetMap`` gives O, S and M, so "OpenStreetMap (OSM)" is a
    definition. Spaces and hyphens separate words, as before.
    """
    return "".join(part[0] for part in _parts(words))


def _parts(words: str) -> list[str]:
    """Words of an expansion. Spaces, hyphens and CamelCase boundaries divide them."""
    return _CAMEL_BOUNDARY.sub(" ", words).replace("-", " ").split()


def _minimal_expansion(expansion: str, acronym: str):
    """Shortest trailing run of words that still yields the acronym.

    Returns ``(expansion, characters_trimmed_from_the_front)`` so a caller can
    correct the span as well as the text.
    """
    words = expansion.split(" ")
    # Search from the shortest suffix upwards. Going the other way always
    # matches the whole string first -- the initials of "Later the Automated
    # Driving System" still contain A, D and S in order -- and nothing is
    # trimmed at all.
    for start in range(len(words) - 1, -1, -1):
        candidate = words[start:]
        if _spells(" ".join(candidate), acronym):
            trimmed = " ".join(candidate)
            return trimmed, len(expansion) - len(trimmed)
    return expansion, 0


def _initials_match(initials: str, acronym: str) -> bool:
    a = acronym.upper()
    i = initials.upper()
    if i == a:
        return True
    # allow skipped stop-words: LoA from "Level of Automation" gives LOA
    stripped = "".join(c for c in i if c.isalpha())
    if stripped == a:
        return True
    # subsequence: every acronym letter appears in order among the initials
    it = iter(stripped)
    return all(ch in it for ch in a) and len(a) >= 2


def _spells(expansion: str, acronym: str) -> bool:
    """Whether the words of ``expansion`` give ``acronym``, in order.

    Initials may skip words: "Level of Automation" gives LoA. A word may also
    give a run of letters from its start: "REstricted Maximum Likelihood" gives
    REML, and "ANalysis of COVAriance" gives ANCOVA.
    """
    if _initials_match(_initials(expansion), acronym):
        return True
    target = acronym.upper()
    if len(target) < 2:
        return False
    # The positions in the acronym that the words so far can reach. A word
    # gives nothing, or a run from its start that continues the acronym.
    reached = {0}
    for part in _parts(expansion):
        word = part.upper()
        longer = set()
        for j in reached:
            k = 0
            while k < len(word) and j + k < len(target) and word[k] == target[j + k]:
                k += 1
                longer.add(j + k)
        reached |= longer
        if len(target) in reached:
            return True
    return False


@rule("ABB001", "Abbreviation introduced more than once", Category.LANGUAGE, Severity.WARN,
      rationale="An abbreviation is taught once, at first use. A second 'Automated Driving System (ADS)' fifty pages later tells the reader you lost track of your own document.",
      fix="Keep the first definition, delete the later ones.",
      formats=ALL_FORMATS)
def redefined_abbreviation(ctx):
    if _managed_by_package(ctx):
        return
    # The abstract is read on its own, so style guides ask for abbreviations
    # to be introduced again in the body. Doing so is not a second definition,
    # and the auto-fix deleted the body's.
    abstract = [(e.start, e.end) for e in ctx.project.environments("abstract")]
    for acronym, occurrences in _definitions(ctx).items():
        body = [o for o in occurrences if not any(a <= o[0] < b for a, b in abstract)]
        if len(body) < len(occurrences):
            occurrences = body
        if len(occurrences) < 2:
            continue
        first_offset = occurrences[0][0]
        first_f, first_line, _ = ctx.project.locate(first_offset)
        for offset, expansion, start, end, as_written, tail in occurrences[1:]:
            f, line, col = ctx.project.locate(offset)
            shown = _core(acronym, as_written)
            # A citation or note after the abbreviation stays in its parentheses.
            short = f"{as_written} ({tail})" if tail else as_written
            yield ctx.finding("ABB001",
                              f"`{shown}` was already introduced at {first_f}:{first_line}",
                              file=f, line=line, col=col,
                              context=f"{expansion} ({shown})",
                              fix=f"Delete this expansion and write just `{shown}`.",
                              edit=ctx.edit_span(start, end, short,
                                                 f"{expansion} ({as_written}) -> {short}"),
                              data={"acronym": acronym})


def _mixed_case_uses(prose: str, definitions: dict) -> dict:
    """Map key -> sorted offsets of the spellings with lower-case letters in them.

    Only abbreviations the document defines are looked up, by the exact
    spelling of the definition. Looking for every mixed-case word would turn
    names such as IPv6 and NoSQL into abbreviations that need an expansion.
    """
    found = {}
    for key, occurrences in definitions.items():
        spellings = sorted({_core(key, o[4]) for o in occurrences} - {key})
        if not spellings:
            continue
        pattern = re.compile(r"(?<![\w\\])(?:" + "|".join(map(re.escape, spellings))
                             + r")(?:s|es)?(?!\w)")
        offsets = [m.start() for m in pattern.finditer(prose)]
        if offsets:
            found[key] = offsets
    return found


def _acronym_uses(ctx) -> dict:
    """Map upper-cased abbreviation -> sorted match start offsets in prose.

    All-caps tokens are collected wherever they occur. Defined abbreviations
    with lower-case letters are added under the same upper-cased key.
    """
    cached = ctx.cache.get("abbrev_uses")
    if cached is not None:
        return cached
    uses = defaultdict(list)
    prose = ctx.project.prose
    licences = [m.span() for m in _CC_LICENCE.finditer(prose)]
    for m in _ACRONYM_USE.finditer(prose):
        if any(a <= m.start() < b for a, b in licences):
            continue
        uses[m.group(1).upper()].append(m.start())
    for key, offsets in _mixed_case_uses(prose, _definitions(ctx)).items():
        uses[key] = sorted(uses[key] + offsets)
    ctx.cache["abbrev_uses"] = uses
    return uses


@rule("ABB002", "Abbreviation used before it is introduced", Category.LANGUAGE, Severity.WARN,
      rationale="A reader meeting 'ADS' before its expansion has to guess or search.",
      fix="Move the definition to the first use, or expand it there.",
      formats=ALL_FORMATS)
def used_before_defined(ctx):
    if _managed_by_package(ctx):
        return
    definitions = _definitions(ctx)
    if not definitions:
        return
    ignored = _ignored(ctx)
    uses = _acronym_uses(ctx)
    for acronym, occurrences in definitions.items():
        if acronym in ignored:
            continue
        define_at = min(o[2] for o in occurrences)
        positions = uses.get(acronym)
        if not positions or positions[0] >= define_at:
            continue
        first_use = positions[0]
        f, line, col = ctx.project.locate(first_use)
        def_f, def_line, _ = ctx.project.locate(define_at)
        yield ctx.finding("ABB002",
                          f"`{_spelling(acronym, occurrences)}` is used here but only "
                          f"introduced later, at {def_f}:{def_line}",
                          file=f, line=line, col=col, context=ctx.project.excerpt(first_use),
                          fix="Expand it at this first use and shorten the later one.",
                          data={"acronym": acronym})


@rule("ABB003", "Abbreviation introduced but never used", Category.LANGUAGE, Severity.INFO,
      rationale="Introducing an abbreviation you then never use costs the reader effort for nothing.",
      fix="Drop the parenthesised abbreviation and keep writing the term in full.",
      formats=ALL_FORMATS)
def defined_but_unused(ctx):
    if _managed_by_package(ctx):
        return
    uses = _acronym_uses(ctx)
    min_uses = int(ctx.opt("ABB003", "min_uses", 2) or 2)
    for acronym, occurrences in _definitions(ctx).items():
        # The definition itself counts as one occurrence of the token.
        count = len(uses.get(acronym, ()))
        if count >= min_uses:
            continue
        offset, expansion, _start = occurrences[0][:3]
        f, line, col = ctx.project.locate(offset)
        shown = _spelling(acronym, occurrences)
        yield ctx.finding("ABB003",
                          f"`{shown}` is introduced but then used {max(0, (count or 1) - 1)} time(s)",
                          file=f, line=line, col=col, context=f"{expansion} ({shown})",
                          fix="Either use the abbreviation from here on, or do not introduce it.")


@rule("ABB004", "Abbreviation used without ever being introduced", Category.LANGUAGE, Severity.INFO,
      rationale="Field-specific abbreviations that were never expanded are the commonest reason an outside examiner stumbles.",
      fix="Expand it at first use, or add it to the ignore list in mechcheck.yaml if it is genuinely common knowledge.",
      formats=ALL_FORMATS)
def used_never_defined(ctx):
    if _managed_by_package(ctx):
        return
    definitions = _definitions(ctx)
    ignored = _ignored(ctx)
    uses = _acronym_uses(ctx)
    for token, positions in uses.items():
        if token in definitions or token in ignored:
            continue
        if _NOT_ACRONYM.match(token):
            continue
        start = positions[0]
        f, line, col = ctx.project.locate(start)
        yield ctx.finding("ABB004", f"`{token}` is used but never introduced",
                          file=f, line=line, col=col, context=ctx.project.excerpt(start),
                          fix=f"Write it out at first use: Full Term ({token}). "
                              f"If it needs no expansion, add it to rules.ABB004.ignore.",
                          data={"acronym": token})


@rule("ABB005", "Same abbreviation, different expansions", Category.LANGUAGE, Severity.WARN,
      rationale="Two expansions of one abbreviation means either a typo or two different concepts sharing a name.",
      fix="Settle on one expansion, or rename one of the concepts.",
      formats=ALL_FORMATS)
def inconsistent_expansion(ctx):
    if _managed_by_package(ctx):
        return
    for acronym, occurrences in _definitions(ctx).items():
        variants = {}
        for offset, expansion, _start, _end, _as_written, _tail in occurrences:
            key = re.sub(r"[^a-z ]", "", expansion.lower()).strip()
            variants.setdefault(key, (offset, expansion))
        if len(variants) < 2:
            continue
        items = list(variants.values())
        offset, expansion = items[1]
        f, line, col = ctx.project.locate(offset)
        first = items[0][1]
        shown = _spelling(acronym, occurrences)
        yield ctx.finding("ABB005",
                          f"`{shown}` is expanded as both \"{first}\" and \"{expansion}\"",
                          file=f, line=line, col=col, context=f"{expansion} ({shown})",
                          fix="Use a single expansion throughout.")
