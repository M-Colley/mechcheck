"""Command line interface.

    mechcheck check .                     # what CI runs
    mechcheck check docs/protocol.md      # one Markdown or plain-text document
    mechcheck check . --stage draft       # nothing blocks, everything is reported
    mechcheck check . --venue chi         # + CHI's submission requirements
    mechcheck rules --markdown            # regenerate docs/rules.md
    mechcheck explain FIG002              # what one rule means and why
    mechcheck init . --venue autoui       # drop a config + workflow into a project
    mechcheck baseline .                  # freeze today's findings, enforce from here on
"""

from __future__ import annotations

import argparse
import os
import sys

from mechcheck import report as reporters
from mechcheck.config import PROFILES, STAGES, Config, available_venues
from mechcheck.mdsource import FORMATS, MissingParser
from mechcheck.model import REGISTRY
from mechcheck.runner import run, write_baseline

EXIT_OK = 0
EXIT_FINDINGS = 1
EXIT_USAGE = 2
EXIT_INTERNAL = 3

#: File types the command line accepts as the document to check.
DOCUMENT_TYPES = {".tex"} | set(FORMATS)

PATH_HELP = "project root, or one .tex, .md or .txt document (default: .)"
ENABLE_HELP = "also run a rule that is off by default, e.g. --enable STY022 (repeatable)"


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="mechcheck",
        description="Mechanical checks for LaTeX theses and papers, and for Markdown and plain-text documents.",
    )
    sub = p.add_subparsers(dest="command")

    check = sub.add_parser("check", help="run the checks")
    check.add_argument("path", nargs="?", default=".", help=PATH_HELP)
    check.add_argument("--main", help="main document: .tex, .md or .txt (default: auto-detect a .tex)")
    check.add_argument("--config", help="path to mechcheck.yaml")
    check.add_argument("--profile", choices=sorted(PROFILES), help="which rule set applies")
    check.add_argument("--stage", choices=sorted(STAGES),
                       help="draft = report only, submission = normal, final = warnings become errors")
    check.add_argument("--venue", help=f"venue pack: {', '.join(available_venues()) or 'none installed'}")
    check.add_argument("--format", "-f", default="text", choices=sorted(reporters.RENDERERS),
                       help="output format")
    check.add_argument("--output", "-o", help="write the report to a file instead of stdout")
    check.add_argument("--also", action="append", default=[], metavar="FORMAT=PATH",
                       help="additionally write another format, e.g. --also sarif=mechcheck.sarif")
    check.add_argument("--only", action="append", default=[], metavar="RULE",
                       help="run only these rules (repeatable)")
    check.add_argument("--enable", action="append", default=[], metavar="RULE", help=ENABLE_HELP)
    check.add_argument("--offline", action="store_true", help="skip rules that need the network")
    check.add_argument("--build-dir", help="directory holding the compiled .pdf/.log")
    check.add_argument("--baseline", default=".mechcheck-baseline.json",
                       help="findings to ignore (created by `mechcheck baseline`)")
    check.add_argument("--no-baseline", action="store_true", help="ignore the baseline file")
    check.add_argument("--max-per-rule", type=int, metavar="N",
                       help="show at most N findings per rule (0 = all; default 10)")
    check.add_argument("--fail-on", choices=["error", "warn", "info", "never"],
                       help="exit non-zero at this severity (default: error)")
    check.add_argument("--show-skipped", action="store_true",
                       help="list the rules that did not run in this check, and why")

    rules = sub.add_parser("rules", help="list the rules")
    rules.add_argument("--markdown", action="store_true", help="emit docs/rules.md")
    rules.add_argument("--category", help="filter by category")

    explain = sub.add_parser("explain", help="explain one rule")
    explain.add_argument("rule")

    init = sub.add_parser("init", help="write a starter mechcheck.yaml (and optionally CI + .sty)")
    init.add_argument("path", nargs="?", default=".")
    init.add_argument("--venue")
    init.add_argument("--profile", choices=sorted(PROFILES), default="paper")
    init.add_argument("--with-ci", action="store_true", help="also write .github/workflows/mechcheck.yml")
    init.add_argument("--with-sty", action="store_true", help="also copy mechcheck.sty into the project")
    init.add_argument("--force", action="store_true")

    fixp = sub.add_parser("fix", help="apply the fixes that are unambiguous")
    fixp.add_argument("path", nargs="?", default=".", help=PATH_HELP)
    fixp.add_argument("--main", help="main document: .tex, .md or .txt (default: auto-detect a .tex)")
    fixp.add_argument("--config")
    fixp.add_argument("--profile", choices=sorted(PROFILES))
    fixp.add_argument("--stage", choices=sorted(STAGES))
    fixp.add_argument("--venue")
    fixp.add_argument("--only", action="append", default=[], metavar="RULE",
                      help="fix only these rules (repeatable)")
    fixp.add_argument("--enable", action="append", default=[], metavar="RULE", help=ENABLE_HELP)
    fixp.add_argument("--dry-run", action="store_true",
                      help="show what would change and write nothing")

    base = sub.add_parser("baseline", help="freeze current findings so only new ones fail")
    base.add_argument("path", nargs="?", default=".", help=PATH_HELP)
    base.add_argument("--config")
    base.add_argument("--profile", choices=sorted(PROFILES))
    base.add_argument("--venue")
    base.add_argument("--offline", action="store_true")
    base.add_argument("--out", default=".mechcheck-baseline.json")

    terms = sub.add_parser("terms", help="the concepts this document has more than one name for")
    terms.add_argument("path", nargs="?", default=".", help=PATH_HELP)
    terms.add_argument("--config")
    terms.add_argument("--main")
    terms.add_argument("--profile", choices=sorted(PROFILES))
    terms.add_argument("--venue")

    sub.add_parser("venues", help="list the installed venue packs")
    return p


def _overrides(args) -> dict:
    out = {}
    for key in ("profile", "stage", "venue", "main"):
        value = getattr(args, key, None)
        if value:
            out[key] = value
    if getattr(args, "max_per_rule", None) is not None:
        out["max_per_rule"] = args.max_per_rule
    fail_on = getattr(args, "fail_on", None)
    if fail_on:
        out["fail_on"] = fail_on
    return out


def _target(args) -> str | None:
    """The project root. A document given as the path becomes ``--main``.

    ``mechcheck check docs/protocol.md`` reads that one document, and its
    folder is the root, so a mechcheck.yaml next to it applies.
    """
    path = os.path.abspath(args.path)
    if os.path.isfile(path):
        if os.path.splitext(path)[1].lower() not in DOCUMENT_TYPES:
            print(f"mechcheck: cannot read {os.path.basename(path)}: "
                  f"documents are {', '.join(sorted(DOCUMENT_TYPES))}", file=sys.stderr)
            return None
        if getattr(args, "main", None):
            print("mechcheck: name the document as the path or with --main, not both", file=sys.stderr)
            return None
        args.main = os.path.basename(path)
        return os.path.dirname(path)
    if not os.path.isdir(path):
        print(f"mechcheck: not a directory: {path}", file=sys.stderr)
        return None
    return path


def _with_enabled(config, args):
    """``--enable`` adds to the project's ``enable:`` list instead of replacing it."""
    extra = [r.strip().upper() for r in getattr(args, "enable", None) or [] if r.strip()]
    if extra:
        config.data["enable"] = list(config.data.get("enable") or []) + extra
    return config


def cmd_check(args) -> int:
    root = _target(args)
    if root is None:
        return EXIT_USAGE

    config = _with_enabled(Config.load(root, explicit=args.config, overrides=_overrides(args)), args)
    baseline = None if args.no_baseline else os.path.join(root, args.baseline)
    if _bad_usage(root, args, config):
        return EXIT_USAGE

    result = run(root, config, only=args.only, offline=args.offline,
                 build_dir=args.build_dir, baseline=baseline, main=args.main)
    if not result.project.files or result.project.files[0].missing:
        print(f"mechcheck: no main document found in {root} (looked for {result.project.main}); "
              "pass --main", file=sys.stderr)
        return EXIT_USAGE

    text = reporters.RENDERERS[args.format](result)
    if args.output:
        _write(args.output, text)
    else:
        print(text)
    if getattr(args, "show_skipped", False) and result.skipped:
        # On stdout it would follow the JSON or SARIF document and break it.
        machine = args.format in ("json", "sarif", "github") and not args.output
        print(reporters.render_skipped(result), file=sys.stderr if machine else sys.stdout)

    for spec in args.also:
        fmt, _, path = spec.partition("=")
        fmt = fmt.strip()
        if fmt not in reporters.RENDERERS or not path:
            print(f"mechcheck: ignoring --also {spec!r}", file=sys.stderr)
            continue
        _write(path, reporters.RENDERERS[fmt](result))

    # GitHub job summary, when we are inside Actions.
    summary_path = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary_path and args.format != "markdown":
        try:
            with open(summary_path, "a", encoding="utf-8") as fh:
                fh.write(reporters.render_markdown(result) + "\n")
        except OSError:
            pass

    if getattr(args, "fail_on", None) == "never":
        return EXIT_OK
    return EXIT_FINDINGS if result.should_fail() else EXIT_OK


def _bad_usage(root: str, args, config) -> bool:
    """An unknown --only rule or a --main that does not exist used to run nothing and pass."""
    named = (getattr(args, "only", None) or []) + (getattr(args, "enable", None) or [])
    unknown = [r for r in named if REGISTRY.get(r.strip().upper()) is None]
    if unknown:
        print(f"mechcheck: no such rule: {', '.join(unknown)} (see `mechcheck rules`)", file=sys.stderr)
        return True
    main = getattr(args, "main", None) or config.data.get("main")
    if main and not os.path.isfile(os.path.join(root, main)):
        print(f"mechcheck: main document not found: {main}", file=sys.stderr)
        return True
    return False


def _write(path: str, text: str) -> None:
    directory = os.path.dirname(os.path.abspath(path))
    if directory:
        os.makedirs(directory, exist_ok=True)
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(text + "\n")


def cmd_rules(args) -> int:
    if args.markdown:
        print(reporters.render_rules_md())
        return EXIT_OK
    for rule in REGISTRY:
        m = rule.meta
        if args.category and m.category.value != args.category:
            continue
        flags = []
        if m.online:
            flags.append("net")
        if m.needs_build:
            flags.append("build")
        if m.needs_tool:
            flags.append(m.needs_tool)
        if "md" in m.formats:
            flags.append("md, txt")
        if m.opt_in:
            flags.append("opt-in")
        suffix = f"  [{', '.join(flags)}]" if flags else ""
        print(f"{m.id:<8} {m.severity.label:<5} {m.category.value:<14} {m.title}{suffix}")
    print(f"\n{len(REGISTRY)} rules; [md, txt] also read Markdown and plain text; "
          "[opt-in] runs only when enabled")
    return EXIT_OK


def cmd_explain(args) -> int:
    rule = REGISTRY.get(args.rule.strip().upper())
    if not rule:
        print(f"mechcheck: no such rule: {args.rule}", file=sys.stderr)
        return EXIT_USAGE
    m = rule.meta
    print(f"{m.id}  {m.title}")
    print(f"  category   {m.category.value}")
    print(f"  severity   {m.severity.label}")
    print(f"  applies to {m.applies_to}")
    if m.online:
        print("  network    yes (skipped with --offline)")
    if m.needs_build:
        print("  needs      a compiled PDF/log")
    if m.needs_tool:
        print(f"  needs      `{m.needs_tool}` on PATH")
    names = {"tex": "LaTeX", "md": "Markdown", "txt": "plain text"}
    print(f"  formats    {', '.join(names.get(f, f) for f in m.formats)}")
    if m.opt_in:
        print(f"  off        unless enabled: `enable: [{m.id}]` or --enable {m.id}")
    print(f"\n  why    {m.rationale}")
    if m.fix:
        print(f"  fix    {m.fix}")
    print(f"\n  silence one occurrence:  % mechcheck: off {m.id} -- your reason")
    print(f"  silence a whole file:    % mechcheck: off-file {m.id} -- your reason")
    if "md" in m.formats:
        print(f"  in Markdown or text:     <!-- mechcheck: off {m.id} -- your reason -->")
    return EXIT_OK


def cmd_venues(_args) -> int:
    from mechcheck.config import load_venue

    names = available_venues()
    if not names:
        print("no venue packs installed")
        return EXIT_OK
    for name in names:
        data = load_venue(name)
        print(f"{name:<10} {data.get('name', '')}")
        # The packs record this as `verified`; the older key was never written,
        # so the provenance line never printed for any of them.
        checked = data.get("verified") or data.get("updated")
        if checked:
            print(f"{'':<10} checked against the CFP on {checked} — reverify before you submit")
    return EXIT_OK


def cmd_init(args) -> int:
    from mechcheck.scaffold import init_project

    return init_project(args.path, profile=args.profile, venue=args.venue,
                        with_ci=args.with_ci, with_sty=args.with_sty, force=args.force)


def cmd_fix(args) -> int:
    from mechcheck import fixer

    root = _target(args)
    if root is None:
        return EXIT_USAGE
    config = _with_enabled(Config.load(root, explicit=args.config, overrides=_overrides(args)), args)
    if _bad_usage(root, args, config):
        return EXIT_USAGE
    report = fixer.fix(root, config, run, only=args.only, offline=True,
                       dry_run=args.dry_run)
    print(fixer.render(report))
    return EXIT_OK if report.ok else EXIT_FINDINGS


def cmd_terms(args) -> int:
    """Survey the vocabulary, so a group can write its own from a real thesis."""
    from mechcheck.rules.terminology import render_survey

    root = _target(args)
    if root is None:
        return EXIT_USAGE
    config = Config.load(root, explicit=args.config, overrides=_overrides(args))
    # One rule is enough to build the project; the survey does its own reading.
    result = run(root, config, only=["TRM001"], offline=True, baseline=None, main=args.main)
    print(render_survey(result))
    return EXIT_OK


def cmd_baseline(args) -> int:
    root = _target(args)
    if root is None:
        return EXIT_USAGE
    config = Config.load(root, explicit=args.config, overrides=_overrides(args))
    result = run(root, config, offline=args.offline, baseline=None)
    path = os.path.join(root, args.out)
    n = write_baseline(path, result)
    print(f"froze {n} finding(s) into {args.out}")
    print("New problems will now fail; the frozen ones stay silent until you delete their lines.")
    return EXIT_OK


def main(argv=None) -> int:
    import mechcheck.rules  # noqa: F401  (registers every rule)

    # Windows consoles still default to cp1252; the reports contain dashes and
    # arrows, and a UnicodeEncodeError here would look like a tool crash.
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except (AttributeError, ValueError):
            pass

    parser = build_parser()
    args = parser.parse_args(argv)
    if not args.command:
        parser.print_help()
        return EXIT_USAGE
    handlers = {
        "check": cmd_check,
        "rules": cmd_rules,
        "explain": cmd_explain,
        "init": cmd_init,
        "fix": cmd_fix,
        "baseline": cmd_baseline,
        "terms": cmd_terms,
        "venues": cmd_venues,
    }
    try:
        return handlers[args.command](args)
    except KeyboardInterrupt:
        return EXIT_USAGE
    except MissingParser as exc:
        print(f"mechcheck: {exc}", file=sys.stderr)
        return EXIT_USAGE
    except Exception as exc:  # exit 1 means "findings"; a crash must not look like that
        import traceback

        traceback.print_exc()
        print(f"mechcheck: internal error: {type(exc).__name__}: {exc}", file=sys.stderr)
        return EXIT_INTERNAL


if __name__ == "__main__":
    sys.exit(main())
