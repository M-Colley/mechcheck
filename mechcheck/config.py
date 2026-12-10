"""Configuration: defaults, profiles, venue packs, user overrides.

Precedence, lowest to highest::

    built-in defaults  <  profile  <  venue pack  <  mechcheck.yaml  <  CLI flags

A venue pack (``mechcheck/venues/chi.yaml`` and friends) is pure data: adding a
venue must never require touching Python.  That is deliberate -- submission
requirements change every year, and a data file can be updated by whoever reads
the new call for papers.
"""

from __future__ import annotations

import copy
import functools
import os
import re
from dataclasses import dataclass, field

from mechcheck import minyaml
from mechcheck.mdsource import document_format
from mechcheck.model import Severity

CONFIG_NAMES = ("mechcheck.yaml", "mechcheck.yml", ".mechcheck.yaml", ".mechcheck.yml")

VENUE_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "venues")

#: Profiles select *which* rules make sense for a document, not how strict they
#: are.  Strictness is the ``stage`` (draft / submission / final).
PROFILES: dict = {
    "thesis": {
        "description": "Bachelor's/Master's thesis: structure, cross-references, abbreviations, bibliography.",
        "disable": ["VEN*", "ANON*"],
        #: A thesis is not submitted to a venue, so choosing this profile also
        #: turns the default venue off. Naming one explicitly still wins.
        "venue": None,
    },
    "paper": {
        "description": "Conference or journal paper without a specific venue pack.",
        "disable": ["THE*"],
    },
    "paper-anonymous": {
        "description": "Paper under double-anonymous review: adds the anonymity sweep.",
        "disable": ["THE*"],
        "anonymous": True,
    },
    "camera-ready": {
        "description": "Final version: everything, including PDF-level and policy checks.",
        "disable": ["THE*"],
        "stage": "final",
    },
    "all": {
        "description": "Every rule, for developing the checker itself.",
        "disable": [],
    },
}

#: Stages tighten severities without changing the rule set.
STAGES: dict = {
    "draft": {"promote": [], "demote": ["*"]},          # nothing blocks an early draft
    "submission": {"promote": [], "demote": []},        # rules' own severities
    "final": {"promote": ["*"], "demote": []},          # every warning becomes an error
}

#: What a document is assumed to be when nothing says otherwise: a paper
#: being submitted to CHI. A thesis sets `profile: thesis` (which turns the
#: venue off with it) in its mechcheck.yaml, or passes --profile thesis;
#: `mechcheck init` writes that file, so a project only chooses once.
DEFAULTS: dict = {
    "profile": "paper",
    "stage": "submission",
    "venue": "chi",
    "language": "en",
    "main": None,
    "fail_on": "error",
    #: Most findings shown per rule; 0 shows everything. A systematic
    #: habit should cost one entry and a count, not three hundred.
    "max_per_rule": 10,
    "anonymous": False,
    "disable": [],
    "enable": [],
    "severity": {},
    "rules": {},
    #: The project's own vocabulary: groups of words that name one concept,
    #: optionally with the one this project uses. See mechcheck/rules/terminology.py.
    "terminology": [],
    #: Files the rules that walk the project tree leave out (file names, finding
    #: the main document, the .bib fallback). A file the document itself inputs
    #: is still read. Patterns are matched against the project-relative path.
    "ignore_paths": ["build/**", "out/**", ".git/**", "**/node_modules/**", "**/__pycache__/**"],
}


@functools.lru_cache(maxsize=256)
def _ignore_regex(pattern: str):
    r"""A glob as ``.gitignore`` reads it: ``*`` stays inside one directory,
    ``**/`` is any number of directories (none included), a trailing ``/``
    means everything under it."""
    p = pattern.strip().replace("\\", "/")
    while p.startswith("./"):
        p = p[2:]
    if p.endswith("/"):
        p += "**"
    out, i = [], 0
    while i < len(p):
        if p.startswith("**/", i):
            out.append("(?:.*/)?")
            i += 3
        elif p.startswith("**", i):
            out.append(".*")
            i += 2
        elif p[i] == "*":
            out.append("[^/]*")
            i += 1
        elif p[i] == "?":
            out.append("[^/]")
            i += 1
        else:
            out.append(re.escape(p[i]))
            i += 1
    return re.compile("".join(out))


def path_ignored(rel: str, patterns) -> bool:
    """Does a project-relative path match one of ``patterns``?

    A pattern without a ``/`` matches the file name in any directory, as in
    ``.gitignore``: ``*.pyc`` and ``authors.tex`` mean the file wherever it is.
    """
    rel = rel.replace("\\", "/")
    while rel.startswith("./"):
        rel = rel[2:]
    name = rel.rsplit("/", 1)[-1]
    for pattern in patterns or ():
        pattern = str(pattern).strip()
        if not pattern:
            continue
        rx = _ignore_regex(pattern)
        if rx.fullmatch(rel) or ("/" not in pattern.rstrip("/") and rx.fullmatch(name)):
            return True
    return False


def _coerce_shapes(data: dict) -> None:
    """Force the keys whose shape the rest of the code relies on.

    A configuration file is user input, and it is read by a parser that is
    documented never to raise. Something has to stand between "the file says
    something odd" and "every rule crashes halfway through the run", and this
    is it: a wrong type degrades to the empty default, and a bare scalar where
    a list belongs is read as a list of one, which is what was meant.
    """
    for key in ("disable", "enable", "ignore_paths", "terminology"):
        value = data.get(key)
        if isinstance(value, str):
            value = value.strip()
            data[key] = [value] if value and value not in ("[]", "{}") else []
        elif not isinstance(value, list):
            data[key] = []
    for key in ("severity", "rules"):
        if not isinstance(data.get(key), dict):
            data[key] = {}


@dataclass
class Config:
    data: dict = field(default_factory=dict)
    path: str | None = None
    venue_data: dict = field(default_factory=dict)

    # -- loading ----------------------------------------------------------- #

    @classmethod
    def load(cls, root: str, explicit: str | None = None, overrides: dict | None = None) -> Config:
        # deepcopy, not dict(): _merge writes into nested dicts, so a shallow
        # copy would let one project's severity overrides leak into every later
        # Config in the same process -- which is exactly what the weekly digest
        # does when it checks twenty repositories in one run.
        data = copy.deepcopy(DEFAULTS)
        user_path = explicit or cls.find(root)
        user: dict = minyaml.load(user_path) if user_path else {}

        profile_name = (overrides or {}).get("profile") or user.get("profile") or data["profile"]
        profile = PROFILES.get(profile_name, {})

        # By key, not by truthiness: `venue: null` in a project's file is an
        # explicit "no venue" and has to beat the default, which a chain of
        # `or` would silently skip over. A venue pack describes a LaTeX
        # submission, so a Markdown or plain-text document has none unless
        # one is named: CHI's double-anonymous review would otherwise report
        # every repository link in a README.
        main = (overrides or {}).get("main") or user.get("main")
        venue_name = data["venue"] if document_format(main) == "tex" else None
        for layer in ((overrides or {}), user, profile):
            if "venue" in layer:
                venue_name = layer["venue"]
                break
        venue_data: dict = {}
        if venue_name:
            venue_data = load_venue(venue_name)

        # A profile's own disable list is part of what the profile *is*, so it
        # is added to the project's rather than replaced by it. Lists replace
        # on merge, and `mechcheck init` scaffolds `disable: []` -- which used
        # to erase the profile's selection and quietly switch VEN*/ANON* back
        # on for every project created that way. `enable:` undoes one.
        profile_disable = [str(p) for p in (profile.get("disable") or [])]

        for layer in (profile, venue_data.get("config", {}), user, overrides or {}):
            _merge(data, {k: v for k, v in (layer or {}).items() if v is not None})

        data["profile"] = profile_name
        data["venue"] = venue_name
        # Shapes first: a project may write `disable: ACC006` as a bare scalar,
        # and iterating that string would disable the letters of it.
        _coerce_shapes(data)
        chosen = [str(p) for p in data["disable"]]
        data["disable"] = profile_disable + [p for p in chosen if p not in profile_disable]
        cfg = cls(data=data, path=user_path, venue_data=venue_data)
        return cfg

    @staticmethod
    def find(root: str) -> str | None:
        for name in CONFIG_NAMES:
            cand = os.path.join(root, name)
            if os.path.isfile(cand):
                return cand
        return None

    # -- accessors --------------------------------------------------------- #

    @property
    def profile(self) -> str:
        return str(self.data.get("profile") or "thesis")

    @property
    def stage(self) -> str:
        return str(self.data.get("stage") or "submission")

    @property
    def venue(self):
        return self.data.get("venue")

    @property
    def language(self) -> str:
        return str(self.data.get("language") or "en")

    @property
    def anonymous(self) -> bool:
        return bool(self.data.get("anonymous"))

    @property
    def max_per_rule(self) -> int:
        try:
            return max(0, int(self.data.get("max_per_rule", 10)))
        except (TypeError, ValueError):
            return 10

    @property
    def fail_on(self) -> Severity:
        return Severity.parse(self.data.get("fail_on", "error"), Severity.ERROR)

    def rule_option(self, rule_id: str, key: str, default=None):
        """Per-rule option, with venue packs able to supply defaults."""
        rules = self.data.get("rules") or {}
        entry = rules.get(rule_id) or {}
        if isinstance(entry, dict) and key in entry:
            return entry[key]
        venue_rules = (self.venue_data.get("rules") or {})
        ventry = venue_rules.get(rule_id) or {}
        if isinstance(ventry, dict) and key in ventry:
            return ventry[key]
        return default

    def ignores(self, rel: str) -> bool:
        """Is this project-relative path one of the project's ``ignore_paths``?"""
        return path_ignored(rel, self.data.get("ignore_paths"))

    def severity_for(self, rule_id: str) -> Severity:
        from mechcheck.model import REGISTRY

        rule = REGISTRY.get(rule_id)
        base = rule.meta.severity if rule else Severity.WARN

        own = self._own_severity(rule_id)
        if own is not None:
            base = Severity.parse(own, base)

        # A venue pack may raise the stakes on a rule -- ASSETS desk-rejects an
        # inaccessible submission, so it makes the accessibility rules errors.
        # This was read by the browser engine and not here, which meant the two
        # gave different answers for the same venue. The project's own file
        # still wins, and the stage still applies on top of either: a rule
        # the project made an error still blocks nothing in a draft.
        venue_severity = self.venue_data.get("severity")
        if own is None and isinstance(venue_severity, dict) and venue_severity:
            if rule_id in venue_severity:
                base = Severity.parse(venue_severity[rule_id], base)
            else:
                for pattern, value in venue_severity.items():
                    if _glob(rule_id, str(pattern)):
                        base = Severity.parse(value, base)
                        break

        stage = STAGES.get(self.stage, {})
        if any(_glob(rule_id, p) for p in stage.get("promote", [])):
            return Severity.ERROR if base >= Severity.WARN else base
        if any(_glob(rule_id, p) for p in stage.get("demote", [])):
            return Severity.INFO if base >= Severity.WARN else base
        return base

    def _own_severity(self, rule_id: str):
        """The project's `severity:` entry for a rule; an exact id beats a pattern."""
        overrides = self.data.get("severity") or {}
        if not isinstance(overrides, dict):
            return None
        if rule_id in overrides:
            return overrides[rule_id]
        for pattern, value in overrides.items():
            if _glob(rule_id, str(pattern)):
                return value
        return None

    def enabled(self, rule_id: str, default: bool = True) -> bool:
        """``default`` is False for a rule that is off unless a project enables it."""
        enable = [str(p) for p in (self.data.get("enable") or [])]
        disable = [str(p) for p in (self.data.get("disable") or [])]
        if any(_glob(rule_id, p) for p in enable):
            return True
        if any(_glob(rule_id, p) for p in disable):
            return False
        # `severity: {STY003: off}` is a way of saying "never report this".
        own = self._own_severity(rule_id)
        if own is not None and Severity.parse(own, Severity.WARN) is Severity.NEVER:
            return False
        return default

    def venue_field(self, *path, default=None):
        """Read a nested value out of the venue pack, e.g. ``('length', 'pages')``."""
        node = self.venue_data
        for key in path:
            if not isinstance(node, dict) or key not in node:
                return default
            node = node[key]
        return node


def _glob(value: str, pattern: str) -> bool:
    import fnmatch

    # Case-sensitive on every platform: fnmatch() follows the OS, so on
    # Windows `[ref001]` switched off REF001 and the page disagreed.
    return fnmatch.fnmatchcase(value, pattern) or value == pattern


def _merge(base: dict, extra: dict) -> dict:
    """Deep-merge ``extra`` into ``base``; lists replace, dicts merge."""
    for key, value in extra.items():
        if isinstance(value, dict) and isinstance(base.get(key), dict):
            _merge(base[key], value)
        else:
            base[key] = value
    return base


def load_venue(name: str) -> dict:
    """Load a venue pack by name or path. Unknown names yield ``{}``."""
    if not name:
        return {}
    if os.path.isfile(name):
        return minyaml.load(name)
    safe = str(name).strip().lower().replace(" ", "-")
    cand = os.path.join(VENUE_DIR, safe + ".yaml")
    if os.path.isfile(cand):
        return minyaml.load(cand)
    return {}


def available_venues() -> list:
    try:
        return sorted(
            f[:-5] for f in os.listdir(VENUE_DIR)
            if f.endswith(".yaml") and not f.startswith("_")
        )
    except OSError:
        return []
