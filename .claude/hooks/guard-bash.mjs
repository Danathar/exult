#!/usr/bin/env node
// PreToolUse hook for Claude Code's Bash tool (wired up in .claude/settings.json).
//
// Threat model: this hook stops an agent that is following instructions from
// carelessly or accidentally (a) writing to the wrong GitHub repository,
// (b) pushing somewhere it should not, (c) installing things on the developer's
// machine, or (d) deleting Ultima VII game data and savegames. It is NOT a
// sandbox against deliberate obfuscation (eval of built strings, shell
// variables, scripts written to disk and executed, aliases, ...). The real
// boundaries are token scope, the Hive GitHub App's repository access, the
// master branch ruleset (docs/branch-protection.md) and review of the changes (docs/risk-tiers.md,
// docs/agent-boundaries.md); findings that need deliberate obfuscation are out
// of scope here.
//
// Why: Danathar/exult is a fork of exult/exult. `gh` resolves the target of a
// bare `gh pr create` or `gh issue create` from the fork's parent, so an agent
// that forgets `--repo Danathar/exult` files its pull request or issue on the
// upstream project. The same goes for `git push` and extra remotes. The engine
// is a C++ program that is built in the tree: `make install` or a package
// manager would change the host, and the original game's data (the `gamedat`
// and `static` directories, savegames, the user's Exult configuration) is
// copyrighted, not reproducible from this repository, and not ours to delete.
//
// Protocol (https://docs.anthropic.com/en/docs/claude-code/hooks): the hook
// receives JSON on stdin ({ tool_name, tool_input: { command } }). Exit 0 lets
// the call proceed; exit 2 blocks it and feeds stderr back to the model.
//
// What is blocked (fail closed when unsure):
//   GitHub / git
//   - gh pr|issue|discussion|release|workflow|run|label|repo|secret|variable|
//     ruleset|cache subcommands that are not read-only and do not target
//     Danathar/exult via an explicit --repo/-R (GH_REPO never counts: it can be
//     skipped by conditional flow or unset; one naming another repo blocks) (this includes
//     `gh pr create` and `gh issue create` without --repo); a write whose
//     arguments name a github.com URL of another repository.
//   - gh pr merge (Hive merges; agents never do), `gh issue transfer`, `gh repo`
//     writes, and `gh secret|variable|ruleset` writes (owner administration).
//   - gh api with a mutating method (or -f/-F/--input body) against anything
//     outside repos/Danathar/exult; GraphQL mutations.
//   - gh pr create without an explicit `--base master` and `--head <branch>`.
//   - git push with force, --mirror, --delete, a remote other than `origin`, a
//     URL remote, no explicit remote, or master as the destination (`master`,
//     `heads/master`, `refs/heads/master`).
//   - git remote add (the only remote is `origin`, and there is no upstream
//     remote), and anything that removes or re-points `origin`.
//   - git config / git remote changes that re-point `origin` or push URLs.
//   - git clean with -x/-X or an -e/--exclude pattern starting with `!` (it
//     would delete the ignored `gamedat` directory).
//   - git options that write a file, read outside the repository or run a
//     program on the pre-approved read commands: --output[=FILE], --no-index,
//     --ext-diff, git grep -O/--open-files-in-pager, --exec-path=DIR, and
//     `-c` keys such as diff.external, core.pager, alias.*, protocol.*
//     (`protocol.ext.allow=always`); --upload-pack (and its abbreviations such
//     as --upl), --exec and clone/ls-remote -u on git
//     fetch|pull|clone|ls-remote|archive, which run the program they name;
//     GIT_* / PAGER / EDITOR variables (inline or exported) other than
//     identity and no-op pagers (GIT_EXTERNAL_DIFF=, GIT_TRACE=FILE, GIT_DIR=, ...).
//   - HOME or XDG_CONFIG_HOME set for git (inline, exported or as a statement
//     of its own): git then reads a `.gitconfig` from the directory named,
//     which a branch can commit. PATH the same way: it picks the program
//     `git` names, which a branch can commit too.
//   - The builtins that assign the variable an operand names, when the name is
//     HOME, XDG_CONFIG_HOME, PATH, a GIT_CONFIG_* name or a word the shell
//     rewrites into a name: read, mapfile/readarray, `printf -v`, `wait -p`,
//     the variable of a for/select loop, getopts, and let; and an arithmetic
//     command or expansion (`(( PATH = 1 ))`, `$(( HOME = 1 ))`, `$[ HOME = 1 ]`)
//     that names one of them.
//   - The other ways bash assigns one of those names: an array element
//     (`PATH[0]=10`), a descriptor variable (`exec {HOME}>file`), a nameref
//     (`declare -n r=HOME; r=/tmp`, also `local -n` and `typeset -n`), a value
//     that is arithmetic (`declare -i n=HOME=1`, `n=HOME=5` after `declare -i n`,
//     `[[ x=HOME=1 -eq 1 ]]`) and a parameter expansion's substring offset,
//     length or default (`${x:HOME=1}`, `${HOME:=/tmp}`). `eval` runs in this
//     shell, so what it exports or assigns counts for the commands after it.
//   - `git --shallow-file FILE`, which reads FILE and can print its first line.
//   - Removing or overwriting the GIT_CONFIG_* variables that .claude/
//     settings.json uses to set safe.bareRepository=explicit: `unset`,
//     `export -n`, `declare`/`typeset`/`local +x`, `env -u`/`--unset` naming
//     one, a `GIT_CONFIG_*=...` statement or such an operand of declare/
//     typeset/local/readonly; and git run behind `env -i`,
//     `--ignore-environment`, a lone `-`, or `exec -c`, which empty its
//     environment.
//   - git, node, make, ./configure, clang-format, shellcheck and `bash -n` with
//     a variable that runs other code in them: LD_* (LD_PRELOAD, LD_AUDIT,
//     LD_LIBRARY_PATH), BASH_ENV, SHELLOPTS or PS4, inline or exported; the
//     checkers among them with PATH, which picks the program their name runs;
//     and once the shell exports every variable it assigns (`set -a`, `set -o
//     allexport`, `shopt -so allexport`, `bash -a`).
//   - The variables named above also count when they stand in front of a shell,
//     eval, `env -S` or a function whose commands run git
//     (`GIT_EXTERNAL_DIFF=x bash -c 'git diff'`), and when they are exported
//     after a function, a trap action or a loop body was written but before it runs.
//     In front of a special builtin (`GIT_EXTERNAL_DIFF=x exit`, `source`, `eval`)
//     they count for the trap actions of the line, and in POSIX mode or `sh` for
//     every later command. What a DEBUG, ERR or RETURN action does (a cd, an
//     export) counts for the commands after the trap, but it may never run, so
//     it takes back nothing that was refused before it.
//   - git push after a directory change this hook cannot follow (`cd $DIR`,
//     `eval cd DIR`, a cd name built from braces, wildcards or `$X`): the
//     repository being pushed cannot be verified.
//   - Any git after a directory change that may leave the checkout (`cd /tmp`,
//     a bare `cd`, `cd -`, `cd ..`, `pushd`, `popd`, a name the shell expands,
//     a symlink out of the tree): outside it `git diff -- a b` compares two
//     plain files and prints them. `cd tests` and `cd "$CLAUDE_PROJECT_DIR"`
//     stay inside and are fine. A git inside a substitution after the change
//     (`cd /tmp; x=$(git diff -- a b)`) counts too, also in a function or loop
//     body written before it. git's own `git -C DIR` (each one, chained)
//     and `env -C DIR` / `env --chdir=DIR` are read the same way: git is
//     refused unless DIR stays inside (`git -C tests`); `env -C /tmp ls` runs.
//     After an earlier command of the same line (`ln -s / t; git -C t diff`,
//     `mv out tests && git -C tests diff`), which may have made DIR a link out
//     of the tree, only the project folder itself stays inside, as for `cd`.
//     `unshare -w DIR` / `--wd=DIR` and `nsenter --wd=DIR` are read the same way.
//     So is `find START -execdir|-okdir git ...`, which runs git in the folder
//     holding each match: START (also after `find --`) and its parent must
//     stay inside, and -L / -follow (a symlink can lead out) and -files0-from
//     (starting points read at run time) count as leaving. Claude Code keeps
//     the shell's directory between calls, so a session whose directory is
//     already outside the checkout counts as having left it. `systemd-run`
//     (a service starts elsewhere), `bwrap` (--chdir DIR) and `flatpak-spawn`
//     with --directory or --env, or a wrapper before git, count as leaving it
//     for the git they run, also one inside a command string they carry.
//   - git diff with an operand that names a file outside the checkout (an
//     absolute path that resolves outside, a `~` word, a `..` component): when
//     an operand is not a revision, git diff compares plain files and prints
//     both. `git diff -- README.md` and `HEAD~1..HEAD` are fine.
//   - A git subcommand the shell expands, and git diff|log|show with an
//     argument the shell expands (`$X`, `$(...)`, backticks, `{a,b}`) outside
//     quotes: the file it names cannot be checked before it is expanded.
//   - git, node, curl/wget or a shell run through xargs: xargs appends words
//     read at run time, so none of the argument checks here could see them.
//   node
//   - `node --test` with any option outside the test-runner allowlist
//     (--import, --require/-r, --loader, module reporters,
//     --test-reporter-destination=FILE, ...), and node with NODE_OPTIONS or
//     another NODE_* variable set inline or exported.
//   `bash -n` (pre-approved syntax check) with a word beginning with + or one
//   bash could expand into such a word ({, }, *, ?, [, $, backtick).
//   Host-modifying commands
//   - sudo / doas / pkexec / run0 / su / runuser in any position of a wrapper
//     chain, including behind systemd-run, flatpak-spawn and `find -exec`.
//   - `make install`, `uninstall`, `install-*` goals (also gmake, `cmake
//     --install`, cmake install targets and `cmake -P cmake_install.cmake`,
//     `ninja install`, `meson install`), whatever DESTDIR says:
//     Exult's install hooks (update-mime-database, ...) also act on the host.
//   - make (pre-approved) told to run a command its command line chooses
//     (#604): --eval/-E in any spelling (`--ev`, `-sE`, `-E'...'`); -f/--file/
//     --makefile naming stdin, a descriptor or a path the shell builds (`-`,
//     /dev/stdin, /dev/fd/N, /proc/self/fd/N, `$F`); -e/--environment-overrides;
//     a command-line definition of SHELL, .SHELLFLAGS, MAKESHELL, MAKE,
//     MAKEFLAGS, GNUMAKEFLAGS, MFLAGS or MAKEFILES, and a `!=` definition. Any
//     line that runs make and names one of those variables outside a
//     reference (`MAKEFLAGS=`, `export`, `declare -n`, `env NAME=`; SHELL
//     excepted), or holds $(shell ...), $(file ...), $(eval ...), $(guile ...),
//     $(call ...) or a computed function name (`$($F id)`), is refused: read
//     from the line's text, as CDPATH is, so no form of assignment has to be
//     followed. make is then checked as any other program: a command string a
//     word carries (`make 'CXX=sh -c "..." #'`) is checked as though it stood
//     alone, as for ./configure. The value of each `NAME=value` given to make
//     or ./configure is read as a command line too, because configure writes
//     it into the makefiles the next `make` runs.
//   - package managers that change the system: apt, dnf, yum, zypper, pacman,
//     rpm-ostree, apk, brew, snap, flatpak, dpkg, rpm and similar, with an
//     install/remove/upgrade style subcommand or option (abbreviations such as
//     `dnf in`, `zypper up`, `rpm -ivh`, `dpkg -r`), and installers that install
//     with no subcommand (yay, paru, emerge, xbps-install); `npm|pnpm install -g`
//     (also --location=global), `yarn global`, `cargo [+toolchain] install`,
//     `pip install --user|--break-system-packages`.
//   - piping a download into a shell (`curl ... | bash`, also `bash -s ARGS`
//     and `bash -euo pipefail`), `bash -c "$(curl ...)"`, `eval "$(curl ...)"`,
//     `$(curl ...)` as a command, and running or sourcing a process
//     substitution (`bash <(curl ...)`, `source <(curl ...)`).
//   Game data
//   - rm, rmdir, unlink, shred, mv and `find -delete|-exec` naming Ultima VII
//     game data, savegames or the user's Exult configuration (gamedat/,
//     the repository-root static/, *.sav, savegame paths, ~/.exult,
//     ~/.config/exult, ~/.local/share/exult, ultima7 / serpent isle / black
//     gate / forge of virtue directories, /usr/share/**/exult), also through a
//     glob that can match them (`gam*`, `mv ./* /tmp`), and a recursive rm of
//     /, ~, $HOME, the current directory or its parents (`*`, `./*`, `../..`,
//     `~/.*`).
//   - Overwriting the same files: a writing redirection onto them (`>`, `>>`,
//     `>|`, `&>`, `2>`) behind any command, including the pre-approved
//     `git log` and `make`; truncate and tee operands, dd `of=`, the files
//     `sed -i` edits, `sort -o FILE`, and the destination of cp, install, ln
//     and rsync, wherever their options stand (copying game data out is fine).
//   Private configuration
//   - A redirection to or from `.env` / `.env.*` (`> .env`, `< .env`), behind
//     any command, and one whose last path segment the shell expands, since it
//     could become `.env` (`2>"$LOG"`, `>$(printf .env)`, `<.en?`).
//   Pre-approved commands (git, make, ./configure, clang-format, shellcheck,
//   `bash -n`)
//   - A redirection that writes a file on one of them, whatever the file
//     (`git log -1 >notes.txt`, `make -n >>.git/config`, `shellcheck --version
//     >.claude/hooks/guard-bash.mjs`, a read-write `1<>notes.txt`): the shell
//     opens it before the command starts. 2>&1, >&2 and >/dev/null are fine.
//     A redirection after a group (`{ make -n; } >x`, `( ... ) >x`, `done >x`)
//     or on a function call counts for every earlier command on the line, since
//     where the group or function began is not tracked.
//   - Input redirected onto one of them from outside the checkout (`git log
//     --stdin <~/.git-credentials`, `bash -n <../x`).
//   - shellcheck or `bash -n` naming a file outside the checkout (`shellcheck
//     ~/.aws/credentials`, `bash -n /tmp/x`), shellcheck's --check-sourced
//     (`-a`, `-xa`, `--check-sou`), SHELLCHECK_OPTS (inline or exported) and
//     shellcheck under xargs, which all print lines of files nobody named.
//
// Parsing notes: redirections (`>log`, `2>&1`, `&>f`, `<file`) end the word and
// are not arguments. Quoted heredoc bodies are data. Wrappers (env, timeout,
// xargs, time, flock, watch, taskset, chrt, unshare, nsenter, setpriv, chroot,
// busybox, exec -a, ...) are looked through to the command they run, not to a
// later argument; so are `find -exec|-execdir|-ok|-okdir CMD ... ;`, the body
// after `function NAME` and the command after `coproc`. Behind any other
// program (`setarch x86_64`, `prlimit`, `strace -o log`, `script -qc '...'`),
// each later word naming a command this hook checks, and each command string a
// word carries, is checked as though it stood alone. Deliberate obfuscation
// (variables, built strings, scripts written then run, abbreviated long
// options) stays out of scope. Read-only gh commands (view, list, status,
// diff, checks, api GET, ...) are always allowed. The command is split into
// segments on && || ; | & newlines, subshells and command substitutions;
// shell -c, eval, watch and `flock FILE -c` strings are analysed recursively.
// Quoted text is data, so a quoted "sudo" inside an `echo` or a read-only
// command is fine. A command name is read the way the shell builds it:
// `$'...'` escapes and `$"..."` are decoded (`$'\x67it'` is git), a brace group
// that can expand to a checked command is refused (`{git,} diff ...`), a glob
// is checked as each checked command it can match (`/usr/bin/g?t diff ...` and
// `g?t diff ...` as `git diff ...`), also behind any other program, and a
// command word that is only `*` wildcards (`*`, `./*`) is refused.
//
// Layout: the reading described in these notes (words, quotes, `$'...'`,
// substitutions and heredocs, brace and wildcard names, wrappers and the
// commands they run, shell and fish command strings, the git option, config
// and environment rules, the time budget) lives in shell-reader.mjs. That file
// names no repository and is kept byte-identical in every repository that
// carries this guard (its sha256 is pinned by scripts/tests/shell-reader.test.mjs);
// a reading fix is made in Danathar/akmods first and then copied. This file
// holds this repository's rules (the list above), its messages and the hook's
// entry point, and imports the reader. Where this repository reads a word
// more strictly than the shared reader (letter-sequence braces, wildcard-only
// names behind another program, what a `$(...)` holds), that reading is kept
// here as policy on top of it.

import { basename, dirname, isAbsolute, resolve } from 'node:path';
import { readFileSync, realpathSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
// Reading the command line as the shell would is shared with the other
// repositories that carry this guard; see shell-reader.mjs.
import {
    ARGUMENT_ONLY_PROGRAMS, arithmeticAsText, BRACE_INNERMOST, braceForms, braceSequence, BUDGET_MS, changesDirectory, CHDIR, COMMAND_STRING_SEPARATORS, commandNameReader,
    closeParen, commandStrings, EXEC_GIT_CONFIG, expandWrapperOptions, extractSubstitutions, FIND_EXEC, fishScripts, GIT_EXEC_OPTION,
    GIT_SHORT_UPLOAD_PACK, GIT_UPLOAD_PACK_OPTION, GIT_UPLOAD_PACK_SUBCOMMANDS, GLOB, globMatches, isAssignment, KEYWORDS, longOptionPrefixes,
    MAX_BRACE_FORMS, MAX_UNLISTED_INNER, NOOP_PROGRAMS, OverBudget, REFUSED_GIT_OPTION, RISKY_GIT_CONFIG, riskyEnv, SAFE_ENV, SHELLS, spend, startBudget,
    tokenize, unquoted, walkExpanded, WATCHED_ENV, WRAPPERS, wrapperTarget,
} from './shell-reader.mjs';

// Kept importable from here, where they were defined before the split.
export { BUDGET_MS, extractSubstitutions, tokenize } from './shell-reader.mjs';

export const REPO = 'danathar/exult';

const GUIDANCE =
    'Hard rules for this repository (a fork of exult/exult): GitHub writes go to Danathar/exult only ' +
    '(add `--repo Danathar/exult`; gh defaults a fork to its upstream parent), git pushes go to `origin` and never to master, ' +
    'no upstream remote, no sudo, no `make install` or system package installs, and never delete Ultima VII game data or savegames. ' +
    'See docs/agent-boundaries.md.';

// gh command groups whose non-read actions mutate a repository.
// Value = actions that are read-only (or purely local) and need no --repo.
const GH_GROUPS = {
    pr: ['view', 'list', 'status', 'diff', 'checks', 'checkout'],
    issue: ['view', 'list', 'status'],
    release: ['view', 'list', 'download', 'verify', 'verify-asset'],
    workflow: ['view', 'list'],
    run: ['view', 'list', 'watch', 'download'],
    label: ['list'],
    repo: ['view', 'list', 'clone', 'gitignore', 'license'],
    secret: ['list'],
    variable: ['list', 'get'],
    ruleset: ['list', 'view', 'check'],
    cache: ['list'],
    discussion: ['view', 'list'],
    codespace: ['list', 'view', 'logs', 'ports'],
};

// gh groups outside GH_GROUPS that may run without a repo target.
// true = every action is read-only or local; array = only those actions.
const GH_OTHER_READONLY = {
    auth: ['status'],
    browse: true,
    search: true,
    status: true,
    config: ['get', 'list'],
    alias: ['list'],
    extension: ['list', 'search', 'browse'],
    'ssh-key': ['list'],
    'gpg-key': ['list'],
    org: ['list'],
    project: ['list', 'view', 'field-list', 'item-list'],
    attestation: ['verify', 'inspect', 'trusted-root'],
    completion: true,
    help: true,
    version: true,
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Normalise OWNER/REPO, HOST/OWNER/REPO, or a github URL to "owner/repo". */
export function normalizeRepo(value) {
    return String(value)
        .trim()
        .toLowerCase()
        .replace(/^(?:https?:\/\/|git@|ssh:\/\/git@)?github\.com[/:]/, '')
        .replace(/\.git$/, '')
        .replace(/\/+$/, '');
}

/** True if a word is a github.com URL (or git@/ssh form) for a repository other than REPO. */
export function namesOtherRepo(word) {
    const m = /^(?:https?:\/\/|git@|ssh:\/\/git@)github\.com[/:]([^/\s]+\/[^/\s]+?)(?:\.git)?(?:\/.*)?$/i.exec(
        String(word)
    );
    return m !== null && m[1].toLowerCase() !== REPO;
}

function isTarget(value) {
    return normalizeRepo(value) === REPO;
}

/**
 * Extract the effective --repo/-R value from gh args, or null. gh honours the
 * LAST repeated flag, so a fork flag followed by another repo must not pass:
 * if any value is not the fork, that one is returned; otherwise the last.
 */
function repoFlag(args) {
    const values = [];
    for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (a === '--repo' || a === '-R') values.push(args[++i] ?? '');
        else if (a.startsWith('--repo=')) values.push(a.slice(7));
        else if (a.startsWith('-R') && a.length > 2 && !a.startsWith('--')) values.push(a.slice(2));
    }
    if (!values.length) return null;
    return values.find((v) => !isTarget(v)) ?? values[values.length - 1];
}

const block = (reason) => ({ blocked: true, reason: `${reason}\n${GUIDANCE}` });
// ---------------------------------------------------------------------------
// gh
// ---------------------------------------------------------------------------

function checkGhApi(args) {
    let method = null;
    let hasBody = false;
    const positionals = [];
    for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (a === '-X' || a === '--method') method = (args[++i] ?? '').toUpperCase();
        else if (a.startsWith('--method=')) method = a.slice(9).toUpperCase();
        else if (/^-X./.test(a)) method = a.slice(2).toUpperCase();
        else if (['-f', '-F', '--field', '--raw-field', '--input'].includes(a)) {
            hasBody = true;
            i++;
        } else if (/^--(field|raw-field|input)=/.test(a) || /^-[fF]./.test(a)) hasBody = true;
        else if (['-H', '--header', '--hostname', '-q', '--jq', '-t', '--template', '--cache'].includes(a)) i++;
        else if (!a.startsWith('-')) positionals.push(a);
    }
    const endpoint = (positionals[0] ?? '').replace(/^\/+/, '');
    const mutating = method ? !['GET', 'HEAD'].includes(method) : hasBody;
    const isGraphql = endpoint.toLowerCase() === 'graphql';

    if (isGraphql) {
        // GraphQL is always POST; allow queries, refuse mutations (target unknowable).
        if (args.some((a) => /\bmutation\b/i.test(a))) {
            return block('Blocked: `gh api graphql` mutation. The target repository cannot be verified.');
        }
        // The query must be a visible literal: a body from a file/stdin (--input,
        // query=@file) or a shell variable could hide a mutation.
        const query = args.map((a) => /^query=([\s\S]*)$/.exec(a)).find(Boolean);
        const opaque =
            args.some((a) => a === '--input' || a.startsWith('--input=')) ||
            !query ||
            /^[@$]/.test(query[1]);
        if (opaque) {
            return block('Blocked: `gh api graphql` without an inline literal `-f query=...`; the request cannot be inspected for mutations.');
        }
        return null;
    }
    if (!mutating) return null;

    // `{owner}/{repo}` placeholders resolve to gh's default repo, which may be a different repository.
    const m = /^repos\/([^/]+\/[^/?#]+)(?:[/?#]|$)/i.exec(endpoint);
    if (m && m[1].toLowerCase() === REPO) {
        const rest = endpoint.slice(`repos/${m[1]}`.length).replace(/^\/+/, '').split(/[?#]/)[0];
        const risky = /^(?:pulls\/\d+\/merge|merges|git\/refs\/heads\/master|contents(?:\/|$)|branches(?:\/|$)|rulesets|actions\/(?:secrets|variables)|collaborators|hooks|keys|transfer)/;
        if (rest === '' || risky.test(rest)) {
            return block(
                `Blocked: mutating \`gh api\` call to "${endpoint}": repository settings, merges, master, contents, branches, rulesets, secrets, hooks and keys are the owner's.`
            );
        }
        return null;
    }

    return block(
        `Blocked: mutating \`gh api\` call (${method ?? 'implicit POST'}) to "${endpoint || '?'}"; ` +
            'only paths under repos/Danathar/exult are allowed.'
    );
}

function checkGh(args, envRepo) {
    // Locate group and action (first two non-flag words).
    // The value of --repo/-R is not a command word, wherever the flag sits
    // (`gh -R chrisvel/tududi pr create` must still resolve to group "pr").
    const plain = args.filter((a, n) => !a.startsWith('-') && !['--repo', '-R'].includes(args[n - 1]));
    const group = plain[0];
    if (!group) return null;

    if (group === 'api') return checkGhApi(args.slice(args.indexOf('api') + 1));
    if (!Object.hasOwn(GH_GROUPS, group)) {
        // Fail closed: groups outside GH_GROUPS pass only via the explicit
        // read-only allowlist (GH_OTHER_READONLY). This also covers `gh alias set`,
        // which could define an alias that hides a write.
        const allowed = GH_OTHER_READONLY[group];
        if (allowed === true || (Array.isArray(allowed) && allowed.includes(plain[1] ?? ''))) return null;
        return block(
            `Blocked: \`gh ${group} ${plain[1] ?? ''}\` is not on the read-only allowlist ` +
                '(unknown or mutating gh command; the target repository cannot be verified).'
        );
    }

    const action = plain[1] ?? '';
    const flagRepo = repoFlag(args);
    if (envRepo !== null && !isTarget(envRepo)) {
        return block(`Blocked: GH_REPO is "${envRepo}", not Danathar/exult.`);
    }
    // GH_REPO never satisfies the requirement: `false && export GH_REPO=...; gh ...`
    // and a later `unset GH_REPO` leave it unset at run time. Only --repo/-R counts.
    const target = flagRepo;

    if (group === 'repo' && action === 'set-default') {
        const rest = plain.slice(2);
        if (args.includes('--view') || args.includes('-v')) return null;
        if (rest.length === 1 && isTarget(rest[0])) return null;
        return block('Blocked: `gh repo set-default` must be `gh repo set-default Danathar/exult` (or --view).');
    }

    if (GH_GROUPS[group].includes(action)) return null; // read-only

    if (group === 'pr' && action === 'merge') {
        return block('Blocked: `gh pr merge`. Agents never merge; Hive merges after the required checks pass, and the owner reviews owner-review paths.');
    }
    // The destination of a transfer is a positional OWNER/REPO (`gh issue transfer 5
    // exult/exult -R Danathar/exult`), which --repo does not cover; agents never move issues.
    if (group === 'issue' && action === 'transfer') {
        return block('Blocked: `gh issue transfer` moves an issue to another repository; agents never transfer issues.');
    }
    if (['secret', 'variable', 'ruleset'].includes(group) || (group === 'repo' && action !== 'set-default')) {
        return block(`Blocked: \`gh ${group} ${action}\` is repository administration; only the owner does that.`);
    }

    // A write whose arguments name another repository's github.com URL
    // (`gh pr merge https://github.com/other/x/pull/1`): gh uses the URL, not
    // --repo, so it is refused even when --repo points at this repository.
    const other = args.find(namesOtherRepo);
    if (other !== undefined) {
        return block(`Blocked: \`gh ${group} ${action}\` names another repository ("${other}").`);
    }


    if (target === null) {
        return block(`Blocked: \`gh ${group} ${action}\` has no --repo/-R (GH_REPO does not count); gh would resolve the repository from git remotes or its default.`);
    }
    if (!isTarget(target)) {
        return block(`Blocked: \`gh ${group} ${action}\` targets "${target}", not Danathar/exult.`);
    }
    if (group === 'pr' && (action === 'create' || action === 'new')) return checkPrCreate(args);
    return null;
}

/** Convention: PRs are created with an explicit `--base master` and `--head <branch>`. */
function checkPrCreate(args) {
    // Flags whose value must be skipped so e.g. `--body "-Bump deps"` is not read as `-B`.
    const takesValue = new Set([
        '--title', '-t', '--body', '-b', '--body-file', '-F', '--label', '-l', '--assignee', '-a',
        '--reviewer', '-r', '--milestone', '-m', '--project', '-p', '--template', '-T',
    ]);
    const flagValue = (long, short) => {
        let found = null;
        for (let i = 0; i < args.length; i++) {
            const a = args[i];
            if (a === long || a === short) found = args[i + 1] ?? '';
            else if (a.startsWith(`${long}=`)) found = a.slice(long.length + 1);
            else if (a.startsWith(short) && a.length > 2 && !a.startsWith('--')) found = a.slice(2); // -Bdevelop
            if (a === long || a === short || takesValue.has(a)) i++; // skip this flag's value
        }
        return found; // gh honours the last occurrence of a repeated flag
    };
    const base = flagValue('--base', '-B');
    const head = flagValue('--head', '-H');
    if (base !== 'master') {
        return block('Blocked: `gh pr create` needs an explicit `--base master`.');
    }
    if (!head) {
        return block('Blocked: `gh pr create` needs an explicit `--head <branch>`.');
    }
    return null;
}
// ---------------------------------------------------------------------------
// git
// ---------------------------------------------------------------------------

// git's global options that take their value as the next word. The walk that
// looks for the subcommand skips that word, so `git --attr-source X log` is
// read as `log`, not `X`, and an option after the value is still vetted.
// `--super-prefix` is gone from git 2.42+, but older git still reads it this
// way. `--git-dir`, `--work-tree` and `--shallow-file` take a value too, but
// checkGit refuses them before the walk would skip it.
const GIT_GLOBAL_OPTIONS_WITH_VALUE = ['-C', '-c', '--namespace', '--config-env', '--attr-source', '--super-prefix'];

// git reads its global config from $HOME/.gitconfig and
// $XDG_CONFIG_HOME/git/config. Pointing either at a directory a branch
// committed (`HOME=planted git diff`) loads a config that can set
// diff.external or core.pager, so git runs a program from the branch.
const CONFIG_HOME_ENV = ['HOME', 'XDG_CONFIG_HOME'];
// PATH picks the program `git` names, so `PATH=planted:$PATH git log` runs a
// planted/git that a branch committed.
const GIT_REACH_ENV = [...CONFIG_HOME_ENV, 'PATH'];
// `NAME+=value` appends to NAME and is read here as the name `NAME+`, and
// `NAME[0]=value` assigns the array element that is NAME itself for a name
// bash keeps as a plain variable (`PATH[0]=10` sets PATH).
const baseName = (name) => name.replace(/\[[\s\S]*\]\+?$/, '').replace(/\+$/, '');
const reachesGit = (name) => GIT_REACH_ENV.includes(baseName(name));

// Variables that run other code inside any program they reach: the dynamic
// linker loads the libraries LD_* names before the program starts, and bash
// (`./configure`, `bash -n`) runs the file BASH_ENV names, takes options from
// SHELLOPTS and runs a substitution in PS4.
const LOADER_ENV = /^(?:LD_\w*|BASH_ENV|SHELLOPTS|PS4)$/;

// .claude/settings.json sets safe.bareRepository=explicit through
// GIT_CONFIG_COUNT / GIT_CONFIG_KEY_0 / GIT_CONFIG_VALUE_0. Removing any of
// them (`unset`, `env -u`) puts git back on its default, and a committed bare
// repository's diff.*.textconv runs again. A name is refused when it contains
// GIT_CONFIG, and so is any word bash rewrites before unset or env sees it
// (`${!GIT_CONFIG@}`, `$v`, a glob): only a plain word of letters, digits,
// `_` and `-` (a name or an option) passes.
function removesSettingsEnv(name) {
    return name.includes('GIT_CONFIG') || /[^\w-]/.test(name);
}

function blockSettingsEnvRemoval(what) {
    return block(
        `Blocked: \`${what}\` can remove the GIT_CONFIG_* settings env in .claude/settings.json that stops a ` +
            'committed repository folder from running a program. Leave it set.'
    );
}

// A bare `GIT_CONFIG_COUNT=0` statement, or `declare GIT_CONFIG_VALUE_0=all`,
// changes the value and keeps the variable exported, so git reads the new
// value: the same effect as removing it. HOME and XDG_CONFIG_HOME are
// exported in every shell, so a statement that sets one reaches git too.
function blockSettingsEnvOverwrite(name, what) {
    if (baseName(name) === 'PATH') {
        return block(
            `Blocked: \`${what}\` changes PATH, which picks the program \`git\` names, so a program named git ` +
                'committed in a branch could run. Leave PATH as it is and name a program by its full path instead.'
        );
    }
    if (CONFIG_HOME_ENV.includes(baseName(name))) {
        return block(
            `Blocked: \`${what}\` changes where git reads its global config, so git could load a .gitconfig ` +
                'committed in a branch and run a program it names. Leave HOME and XDG_CONFIG_HOME as they are.'
        );
    }
    return block(
        `Blocked: \`${what}\` overwrites the GIT_CONFIG_* settings env in .claude/settings.json that stops a ` +
            'committed repository folder from running a program; the variable stays exported, so git reads the ' +
            'new value. Leave it set.'
    );
}

// A statement or declare operand that sets a variable git reads this way. The
// subscript of an element assignment is arithmetic (`a[HOME=7]=x` sets HOME),
// so a name with a subscript that mentions one of them is refused too.
const overwritesGitEnv = (name) =>
    name.includes('GIT_CONFIG') || reachesGit(name) || (name.includes('[') && ARITHMETIC_NAME.test(name.slice(name.indexOf('['))));

// A name a builtin operand assigns (`read NAME`, `printf -v NAME`, `for NAME
// in`): one git reads, or a word the shell rewrites into a name this hook
// cannot see (`$v`, a glob, braces).
function assignedNameRefusal(cmd, name) {
    if (overwritesGitEnv(name)) return blockSettingsEnvOverwrite(name, `${cmd} ${name}`);
    if (/[$`*?[{]/.test(name)) return blockSettingsEnvOverwrite('GIT_CONFIG', `${cmd} ${name}`);
    return null;
}

// `(( PATH = 1 ))` and `: $(( HOME = 1 ))` assign the name with no NAME=value
// word, and the reader splits `((` into subshell separators, so the words
// `PATH = 1` read as a command. The text between `((` and `))` is read here
// instead; a name that is only read is refused too, which only over-refuses.
const ARITHMETIC = /\(\(([\s\S]*?)\)\)/g;
const ARITHMETIC_NAME = /(?:^|\W)(XDG_CONFIG_HOME|HOME|PATH)(?!\w)|GIT_CONFIG/;

// Text bash reads as arithmetic that assigns one of those names: `HOME=1`,
// `PATH+=x`, `HOME++`, `--PATH`, at the start of the text or after anything
// that is not part of a name. Used where a name is read only if it is
// assigned (an integer variable's value, a `[[ a -eq b ]]` operand, a
// substring offset, an array subscript); a name that is only read passes.
const ASSIGNED_NAMES = 'XDG_CONFIG_HOME|HOME|PATH|GIT_CONFIG\\w*';
const ARITHMETIC_ASSIGNMENT = new RegExp(
    `(?:^|\\W)(${ASSIGNED_NAMES})\\s*(?:(?:[-+*/%&|^]|<<|>>)?=(?!=)|\\+\\+|--)|(?:\\+\\+|--)\\s*(${ASSIGNED_NAMES})(?!\\w)`
);
/** The name arithmetic in `text` assigns, or null. */
function arithmeticAssignment(text) {
    const hit = ARITHMETIC_ASSIGNMENT.exec(text);
    return hit === null ? null : (hit[1] ?? hit[2]);
}

// The body of each `${...}` and `$[...]` in the command, nested ones included.
// A parameter expansion's substring offset and length and its array subscript
// are arithmetic (`${x:HOME=1}`, `${x:0:HOME=1}`), `$[ ]` is the old spelling
// of `$(( ))`, and `${NAME:=word}` / `${NAME=word}` assign NAME.
function expansionBodies(command, open, closer) {
    const bodies = [];
    for (let at = command.indexOf(open); at !== -1; at = command.indexOf(open, at + 2)) {
        let depth = 1;
        let j = at + 2;
        for (; j < command.length && depth > 0; j++) {
            if (command[j] === open[1]) depth++;
            else if (command[j] === closer) depth--;
        }
        bodies.push(command.slice(at + 2, depth === 0 ? j - 1 : j));
    }
    return bodies;
}
const PARAMETER_ASSIGNS = new RegExp(`^(${ASSIGNED_NAMES})(?:\\[[^\\]]*\\])?:?=`);

function arithmeticRefusal(command) {
    for (const [, body] of command.matchAll(ARITHMETIC)) {
        const hit = ARITHMETIC_NAME.exec(body);
        if (hit) return blockSettingsEnvOverwrite(hit[1] ?? 'GIT_CONFIG', `((${body}))`);
    }
    for (const body of expansionBodies(command, '$[', ']')) {
        const hit = ARITHMETIC_NAME.exec(body);
        if (hit) return blockSettingsEnvOverwrite(hit[1] ?? 'GIT_CONFIG', `$[${body}]`);
    }
    for (const body of expansionBodies(command, '${', '}')) {
        const name = arithmeticAssignment(body) ?? PARAMETER_ASSIGNS.exec(body)?.[1];
        if (name) return blockSettingsEnvOverwrite(name, `\${${body}}`);
    }
    return null;
}

// `NAME[subscript]=value` is no assignment to isAssignment(), so the reader
// takes it for a command name; it assigns NAME (`PATH[0]=10` sets PATH) and
// its subscript is arithmetic. A descriptor variable (`{NAME}>file`,
// `{NAME[subscript]}<<<x`) is assigned the number of the descriptor bash opens,
// by any command and every redirection operator, and the reader leaves
// `{NAME}` in the words of the command. A bare `{NAME}` word is refused for
// a name git reads whether or not a redirection follows, which only over-refuses.
const ELEMENT_ASSIGNMENT = /^([A-Za-z_][A-Za-z0-9_]*)\[([\s\S]*)\]\+?=/;
const DESCRIPTOR_VARIABLE = /^\{([A-Za-z_][A-Za-z0-9_]*)(?:\[([\s\S]*)\])?\}$/;
function indirectAssignmentRefusal(words) {
    let leading = true;
    for (const word of words) {
        const element = ELEMENT_ASSIGNMENT.exec(word);
        if (leading && element && (overwritesGitEnv(element[1]) || ARITHMETIC_NAME.test(element[2]))) {
            return blockSettingsEnvOverwrite(element[1], word);
        }
        if (!element && !isAssignment(word) && !KEYWORDS.has(word)) leading = false;
        const descriptor = DESCRIPTOR_VARIABLE.exec(word);
        if (descriptor && (overwritesGitEnv(descriptor[1]) || /[$`]/.test(descriptor[2] ?? '') || ARITHMETIC_NAME.test(descriptor[2] ?? ''))) {
            return blockSettingsEnvOverwrite(descriptor[1], `${word} redirection`);
        }
    }
    return null;
}

// The names `wait -p NAME` assigns: it unsets NAME, then sets it to the job
// it waited for. Options stand first, one letter each, and -p takes the rest of
// its word or else the next word (`-p NAME`, `-fnp NAME`, `-pNAME`).
function waitVariables(args) {
    for (let k = 0; k < args.length; k++) {
        const a = args[k];
        if (a === '--' || a.length < 2 || !a.startsWith('-')) break;
        const p = a.indexOf('p', 1);
        if (p !== -1) return [p + 1 < a.length ? a.slice(p + 1) : args[k + 1]];
    }
    return [];
}

// The checkout a directory change has to stay inside: the project, else the
// directory the command started in.
function checkoutRoot(cwd) {
    const root = process.env.CLAUDE_PROJECT_DIR || cwd || process.cwd();
    try {
        return realpathSync(root);
    } catch {
        return resolve(root);
    }
}

const PROJECT_DIR_WORDS = new Set(['$CLAUDE_PROJECT_DIR', '${CLAUDE_PROJECT_DIR}']);

// Whether `cd TARGET` from `from` lands inside `root`. Only a literal path
// that resolves (symlinks followed) inside the checkout, or the project
// directory itself, counts: no operand (HOME), `-`, `+N`, a `..` component, a
// word the shell expands, and a bare name while CDPATH may be set all may leave.
function staysInCheckout(cmd, target, from, root, cdpath, changed = false) {
    if (cmd === 'popd' || target === undefined || from === null) return false;
    if (PROJECT_DIR_WORDS.has(target)) return Boolean(process.env.CLAUDE_PROJECT_DIR);
    if (target.startsWith('+') || /[$`~{*?[\\]/.test(target)) return false;
    if (target.split('/').includes('..')) return false;
    if (cdpath && !isAbsolute(target) && !target.startsWith('./')) return false;
    let real = resolve(from ?? process.cwd(), target);
    try {
        real = realpathSync(real);
    } catch {
        // cd fails on a missing directory and the shell stays where it was.
    }
    // Once an earlier command of the same string ran, the disk read above cannot
    // see a link it made (`ln -s / t && cd t`): only the project root stays.
    if (changed) return isAbsolute(target) && real === root;
    return real === root || real.startsWith(`${root}/`);
}

function gitAfterDirectoryChange(change) {
    return block(
        `Blocked: \`git\` after \`${change}\`, which may leave this checkout. Outside it git reads another ` +
            "repository's config, or with no repository compares plain files (`git diff -- a b` prints both), " +
            'past the Read deny rules. Change only into a folder inside the checkout, or run git from the project. ' +
            'A cd in an earlier call counts too: the shell keeps its directory, so cd back to the project in a call ' +
            'of its own first.'
    );
}

// Claude Code keeps the Bash tool's directory between calls and reports it as
// `cwd`, so a `cd` in an earlier call carries over into this one. A session
// already outside the checkout starts as having left it, as the same cd in
// this command line would. Both sides are real paths, so a `/home` ->
// `/var/home` link still matches the project.
export function startState(cwd) {
    const state = typeof cwd === 'string' ? { cwd } : {};
    const from = state.cwd || process.cwd();
    const root = checkoutRoot(from);
    let real = resolve(from);
    try {
        real = realpathSync(real);
    } catch {
        // A directory that does not resolve is compared as written.
    }
    if (real !== root && !real.startsWith(`${root}/`)) state.leftCheckout = `cd ${from}`;
    return state;
}

// The `-C DIR` values among git's global options, in order (each is relative
// to the one before it).
function gitDirectoryOptions(args) {
    const dirs = [];
    for (let i = 0; i < args.length && args[i].startsWith('-'); i += GIT_GLOBAL_OPTIONS_WITH_VALUE.includes(args[i]) ? 2 : 1) {
        if (args[i] === '-C') dirs.push(args[i + 1]);
    }
    return dirs;
}

// The first of `dirs` that may leave the checkout when a command starts in
// each in turn (`git -C a -C b`), read as `cd DIR` is; null when all stay
// inside. Neither git nor env looks a name up in CDPATH.
function leavingDirectory(dirs, state) {
    state.root ??= checkoutRoot(state.cwd);
    let from = state.cwd;
    for (const dir of dirs) {
        // An earlier command of the line may have made `dir` a link out of the tree.
        if (!staysInCheckout('cd', dir, from, state.root, false, state.changed === true)) return dir ?? '';
        from = resolve(from ?? process.cwd(), dir);
    }
    return null;
}

// The first operand of `git diff` (words after `--` included) that names a file
// outside the checkout: an absolute path that resolves outside, a `~` word, or
// a `..` path component (`HEAD~1..HEAD` has none). git diff compares two plain
// files when an operand is not a revision, so `git diff /dev/null .env` prints
// the file past the Read deny rules; a path inside the checkout is fine.
const HOME_VARIABLE = /^\$\{?HOME\}?(?:\/|$)/;

function diffOperandOutside(rest, cwd) {
    let operands = false;
    for (const a of rest) {
        if (!operands && a === '--') {
            operands = true;
            continue;
        }
        if (!operands && a.startsWith('-')) continue;
        // `$HOME/x` and `${HOME}/x` name a file under the home folder once the shell expands them.
        const outside = a.startsWith('/') || a.startsWith('~') || HOME_VARIABLE.test(a) || a.split('/').includes('..');
        if (outside && !staysInCheckout('cd', a, cwd, checkoutRoot(cwd), false)) return a;
    }
    return undefined;
}

// A substitution or parameter, which the shell expands in a word (`$()` is the
// reader's mark for an unquoted substitution).
const SUBSTITUTION_OR_PARAMETER = /`|\$[\w({@*#?!$-]/;

// Stand-ins for a group braceExpands() has read and found unchanged.
const GROUP_OPEN = '\uE130';
const GROUP_CLOSE = '\uE131';

/**
 * True if bash's brace expansion changes `word`: it holds a comma group or a
 * sequence, at any depth (`{a,b{}}`, `x{1..3}`), or more groups than are read.
 * A group bash leaves as it is (`HEAD@{1}`, `{}`, `${HOME}`) does not count.
 */
function braceExpands(word) {
    let form = word;
    for (let n = 0; ; n++) {
        if (n > MAX_BRACE_FORMS) return true;
        const group = BRACE_INNERMOST.exec(form);
        if (!group) return false;
        const [whole, dollar, body] = group;
        if (!dollar && (body.includes(',') || braceSequence(body) !== undefined)) return true;
        form = form.slice(0, group.index) + GROUP_OPEN + body + GROUP_CLOSE + form.slice(group.index + whole.length);
    }
}

/** True if the shell may change this word before a program sees it: a substitution, a parameter or a brace group. */
const shellExpands = (word) => SUBSTITUTION_OR_PARAMETER.test(word) || braceExpands(word);

// Private-use stand-ins for a `{`, `$` or backtick the shell takes literally.
const MARKED = { '{': '\uE10B', $: '\uE104', '`': '\uE120' };
const UNMARKED = Object.fromEntries(Object.entries(MARKED).map(([k, v]) => [v, k]));
/** A word of a marked line as it reads with the stand-ins put back. */
const unmarked = (word) => word.replace(/[\uE10B\uE104\uE120]/g, (c) => UNMARKED[c]);

/**
 * The command line with every `{`, `$` and backtick the shell takes literally
 * (quoted, escaped, or a `{` inside double quotes not opening `${`) swapped for
 * its stand-in, at the same length. Live characters come from the shared
 * reader's walkExpanded(); a substitution's whole text is left as written, so
 * its own quotes (`"$(true "'")"`) never decide what is live outside it.
 */
function markLiterals(command) {
    const live = new Set();
    const arithmetic = arithmeticAsText(command);
    walkExpanded(command, (text, i, inDouble) => {
        if (text !== command && text !== arithmetic) return undefined; // a comment or here-document body
        const c = text[i];
        let end;
        if (c === '$' && text[i + 1] === '(') end = closeParen(text, i + 2);
        else if (c === '`') {
            const close = text.indexOf('`', i + 1);
            end = close === -1 ? text.length : close + 1;
        }
        if (end !== undefined) {
            for (let j = i; j < end; j++) live.add(j);
            return end;
        }
        if (c === '$' || (c === '{' && (!inDouble || text[i - 1] === '$'))) live.add(i);
        return undefined;
    });
    let marked = '';
    for (let i = 0; i < command.length; i++) {
        const c = command[i];
        // The `$` of `$'...'` is quoting, not text: leave it for the reader.
        const quoting = c === '$' && command[i + 1] === "'";
        marked += c in MARKED && !live.has(i) && !quoting ? MARKED[c] : c;
    }
    return marked;
}

/**
 * Whether the command line holds this word's expansion syntax only as quoted or
 * escaped text (`-G 'x{1,3}'`, `--grep='$(curl'`), which the shell leaves alone.
 * The line is read again by the same tokenizer with the characters the shell
 * takes literally marked (see markLiterals()). A word that reading does not
 * hold (one a wrapper built) does not count as quoted, and neither does one
 * the line also holds unquoted.
 */
function isQuotedText(word, command) {
    // Inside double quotes `\$` is a literal `$`, but `\` before a stand-in is
    // kept by the reader, so a reading is matched with and without it.
    const readings = tokenize(markLiterals(command)).flat()
        .flatMap((w) => [w, w.replace(/\\([\uE10B\uE104\uE120])/g, '$1')])
        .filter((w) => unmarked(w) === word);
    return readings.length > 0 && !readings.some(shellExpands);
}

function checkGit(args, inlineEnv = {}, exported = {}, cwd = undefined) {
    // Walk global options to find the subcommand, vetting `-c key=value`.
    let i = 0;
    while (i < args.length && args[i].startsWith('-')) {
        const a = args[i];
        let configKey = null;
        if (a === '-c' || a === '--config-env') configKey = (args[i + 1] ?? '').split('=')[0];
        else if (a.startsWith('--config-env=')) configKey = a.slice(13).split('=')[0];
        if (configKey !== null && RISKY_GIT_CONFIG.test(configKey)) {
            return block(`Blocked: \`git ${a} ${configKey}=...\` could redirect pushes or credentials.`);
        }
        if (configKey !== null && EXEC_GIT_CONFIG.test(configKey)) {
            return block(`Blocked: \`git ${a} ${configKey}=...\` makes git run a program or read other config.`);
        }
        // `-c` is read at the same scope as the GIT_CONFIG_* settings env and
        // wins over it, so `-c safe.bareRepository=all` would switch off the
        // protection .claude/settings.json sets. The env spellings are refused
        // through riskyEnv() below; this refuses the option spellings.
        if (configKey !== null && /^safe\./i.test(configKey)) {
            return block(
                `Blocked: \`git ${a} ${configKey}=...\` overrides the safe.* setting in .claude/settings.json ` +
                    'that stops a committed repository folder from running a program. Run git without it.'
            );
        }
        if (a.startsWith('--exec-path=')) {
            return block('Blocked: `git --exec-path=DIR` runs git commands from another directory.');
        }
        if (a === '-C') cwd = cwd === null ? null : resolve(cwd ?? process.cwd(), args[i + 1] ?? '.');
        // safe.bareRepository=explicit (.claude/settings.json) refuses a bare
        // repository git finds by itself, but allows one that is named, and
        // these options name it: a bare repository committed in a branch could
        // then run its diff.*.textconv program. --work-tree reads outside the
        // project. git matches these global options exactly, not by prefix.
        if (['--git-dir', '--bare', '--work-tree'].includes(a) || /^--(?:git-dir|work-tree)=/.test(a)) {
            return block(
                `Blocked: \`git ${a.split('=')[0]}\` points git at another repository or work tree, ` +
                    'whose config can make git run a program. Run git from the project without it.'
            );
        }
        // `git --shallow-file FILE` reads FILE, a path the index need not hold,
        // and prints its first line when it is not a list of commits
        // (`--shallow-file .env`). Ordinary work never needs it.
        if (a === '--shallow-file' || a.startsWith('--shallow-file=')) {
            return block('Blocked: `git --shallow-file FILE` makes git read FILE and can print its first line.');
        }
        i += GIT_GLOBAL_OPTIONS_WITH_VALUE.includes(a) ? 2 : 1;
    }
    const sub = args[i];
    const rest = args.slice(i + 1);
    // The subcommand itself (`git {diff,--no-index,a,.env}`), and the operands of
    // the subcommands that can read or write a file outside the index.
    const expanded = (a) => shellExpands(a) && !isQuotedText(a, lineCommand);
    if ((sub !== undefined && expanded(sub)) || (['diff', 'log', 'show'].includes(sub) && rest.some(expanded))) {
        return block('Blocked: shell-expanded git arguments cannot be checked before they are expanded. Spell the arguments out.');
    }

    const env = { ...exported, ...inlineEnv };
    const envNames = Object.keys(env).map(baseName);
    if (envNames.includes('PATH')) {
        return block(
            'Blocked: `git` with PATH set runs whichever program named git that PATH finds first, so one committed ' +
                'in a branch could run. Run git with PATH unchanged.'
        );
    }
    const homeKey = CONFIG_HOME_ENV.find((name) => envNames.includes(name));
    if (homeKey) {
        return block(
            `Blocked: \`git\` with ${homeKey} set reads its global config from that directory, so a .gitconfig ` +
                'committed in a branch could make git run a program. Run git with HOME and XDG_CONFIG_HOME unchanged.'
        );
    }
    if (sub === 'push') {
        const pushKey = Object.keys(env).find((k) => /^(GIT_CONFIG_|GIT_SSH)/i.test(k));
        if (pushKey) return block(`Blocked: \`git push\` with ${pushKey}= could redirect the push.`);
    }
    const envKey = riskyEnv(env);
    if (envKey) {
        return block(
            `Blocked: \`git\` with ${envKey} set; it can make git run a program, write a file or read another repository/config. ` +
                'Only GIT_AUTHOR_*/GIT_COMMITTER_* identity and PAGER/GIT_PAGER/GIT_EDITOR=cat|true are allowed.'
        );
    }
    const refused = args.find((a) => REFUSED_GIT_OPTION.test(a)) ?? (sub === 'grep' ? rest.find((a) => /^-[a-zA-Z]*O/.test(a)) : undefined);
    if (refused !== undefined) {
        return block(
            `Blocked: \`git ${sub ?? ''} ${refused}\` writes a file, reads outside the repository or runs a program. ` +
                'Read the output on stdout instead (pipe it, or use the Write tool to save it).'
        );
    }
    if (sub === 'diff') {
        const outside = diffOperandOutside(rest, cwd);
        if (outside !== undefined) {
            return block(
                `Blocked: \`git diff ${outside}\` names a path outside this checkout. When an operand is not a ` +
                    'revision, git diff compares plain files and prints both, past the Read deny rules. ' +
                    'Name only paths inside the checkout.'
            );
        }
    }
    if (GIT_UPLOAD_PACK_SUBCOMMANDS.has(sub)) {
        const program = rest.find(
            (a) =>
                GIT_UPLOAD_PACK_OPTION.test(a) ||
                ((sub === 'ls-remote' || sub === 'archive') && GIT_EXEC_OPTION.test(a)) ||
                ((sub === 'clone' || sub === 'ls-remote') && GIT_SHORT_UPLOAD_PACK.test(a))
        );
        if (program !== undefined) {
            return block(
                `Blocked: \`git ${sub} ${program}\` runs the program it names (--upload-pack, --exec, clone/ls-remote -u). ` +
                    'Use plain `git fetch origin`.'
            );
        }
    }
    if (sub === 'push') {
        return checkGitPush(rest, cwd);
    }
    if (sub === 'remote') return checkGitRemote(rest);
    if (sub === 'clean' && rest.some((a) => /^-[a-zA-Z]*[xX]/.test(a))) {
        return block('Blocked: `git clean -x/-X` deletes ignored files, including a gitignored `gamedat` directory with saves.');
    }
    if (sub === 'clean' && cleanExcludes(rest).some((p) => p.startsWith('!'))) {
        return block('Blocked: `git clean -e \'!pattern\'` un-ignores files for this run, so it deletes ignored ones such as a `gamedat` directory with saves.');
    }
    if (sub === 'config') return checkGitConfig(rest);
    return null;
}

/**
 * The -e/--exclude patterns of `git clean` arguments, in every spelling: `-e PAT`,
 * `-ePAT`, bundled `-fde PAT` / `-fdePAT`, `--exclude PAT`, `--exclude=PAT` and
 * the abbreviations git accepts (`--excl=PAT`).
 */
function cleanExcludes(rest) {
    const found = [];
    for (let k = 0; k < rest.length; k++) {
        const a = rest[k];
        if (a === '--') break; // pathspecs follow
        if (a.startsWith('--')) {
            const eq = a.indexOf('=');
            const name = a.slice(2, eq === -1 ? undefined : eq);
            if (name.length && 'exclude'.startsWith(name)) found.push(eq === -1 ? (rest[++k] ?? '') : a.slice(eq + 1));
        } else if (a.startsWith('-')) {
            const e = a.indexOf('e');
            if (e !== -1) found.push(e + 1 < a.length ? a.slice(e + 1) : (rest[++k] ?? ''));
        }
    }
    return found;
}

/** Writes to push-redirecting config keys (`git config remote.origin.url ...`). */
function checkGitConfig(rest) {
    const readOnly = ['--get', '--get-all', '--get-regexp', '--get-urlmatch', '--list', '-l', '--show-origin', '--show-scope'];
    if (rest.some((a) => readOnly.includes(a))) return null;

    // Collect positionals, skipping the values of options that take one
    // (`git config -f .git/config remote.origin.url <url>`).
    const valueFlags = ['-f', '--file', '--blob', '--type', '--default', '--comment', '--value', '--url'];
    const positionals = [];
    for (let k = 0; k < rest.length; k++) {
        const a = rest[k];
        if (valueFlags.includes(a)) k++;
        else if (!a.startsWith('-')) positionals.push(a);
    }

    // Modern syntax: `git config set|unset|replace-all|... <key> [value]`.
    const verbs = ['set', 'unset', 'replace-all', 'add', 'rename-section', 'remove-section', 'edit'];
    const readVerbs = ['get', 'list'];
    let modifies = false;
    const verbRenames = positionals[0] === 'rename-section';
    if (positionals.length && readVerbs.includes(positionals[0])) return null;
    if (positionals.length && verbs.includes(positionals[0])) {
        if (positionals[0] === 'edit') {
            return block('Blocked: `git config edit` could redirect pushes or credentials.');
        }
        positionals.shift();
        modifies = true;
    }
    const key = positionals[0];
    // Legacy syntax: a write is `key value`, or --unset/--add/--replace-all/section edits.
    modifies =
        modifies ||
        positionals.length > 1 ||
        rest.some((a) => /^--(unset|unset-all|add|replace-all|remove-section|rename-section)$/.test(a));
    if (key !== undefined && RISKY_GIT_CONFIG.test(key) && modifies) {
        return block(`Blocked: \`git config ${key}\` write could redirect pushes or credentials.`);
    }
    // Section renames move settings between names: check both the old and the new
    // section (`git config rename-section foo remote.origin` adopts foo.pushurl).
    const renames = verbRenames || rest.includes('--rename-section');
    if (renames && positionals.some((p) => RISKY_GIT_CONFIG.test(`${p}.x`))) {
        return block('Blocked: `git config rename-section` involving a remote/url/credential section could redirect pushes.');
    }
    if (rest.includes('--edit') || rest.includes('-e')) {
        return block('Blocked: `git config --edit` could redirect pushes or credentials.');
    }
    return null;
}

// Long `git push` options that force, mirror, delete or redirect. git accepts any
// unambiguous abbreviation of a long option (`--force-w`, `--del`, `--mirr`), so a
// word that is a prefix of one of these is refused, not just the full spelling.
const PUSH_DANGER = [
    ['--force', 'force push'], ['--force-with-lease', 'force push'], ['--force-if-includes', 'force push'],
    ['--mirror', '`git push --mirror` overwrites the remote'], ['--delete', 'deleting remote refs'],
    ['--all', 'pushing every branch, master included'], ['--branches', 'pushing every branch, master included'],
    ['--prune', 'deleting remote refs (--prune)'], ['--repo', '`git push --repo` redirects the push; name the remote `origin` instead'],
];

/** Name of the checked-out branch in `cwd`, or null (detached HEAD, not a repository). */
function currentBranch(cwd) {
    const r = spawnSync('git', ['symbolic-ref', '--short', 'HEAD'], { cwd: cwd ?? process.cwd(), encoding: 'utf8' });
    return r.status === 0 ? r.stdout.trim() : null;
}

function checkGitPush(rest, cwd) {
    const positionals = [];
    for (let i = 0; i < rest.length; i++) {
        const a = rest[i];
        if (['-o', '--push-option', '--receive-pack', '--exec'].includes(a)) {
            i++;
            continue;
        }
        if (a.startsWith('--') && a.length > 2) {
            const name = a.split('=')[0];
            const hit = name.length >= 3 ? PUSH_DANGER.find(([full]) => full.startsWith(name)) : undefined;
            if (hit) return block(`Blocked: \`git push ${a}\`: ${hit[1]}.`);
        } else if (/^-[a-zA-Z]*f[a-zA-Z]*$/.test(a)) {
            return block('Blocked: force push (-f).');
        } else if (/^-[a-zA-Z]*d[a-zA-Z]*$/.test(a)) {
            return block('Blocked: `git push -d` deletes remote refs.');
        } else if (!a.startsWith('-')) positionals.push(a);
    }
    const [remote, ...refspecs] = positionals;
    if (remote === undefined) {
        return block('Blocked: `git push` without an explicit remote; use `git push origin <branch>`.');
    }
    if (remote !== 'origin') {
        return block(`Blocked: \`git push ${remote}\`; only the \`origin\` remote may be pushed to.`);
    }
    // `origin` must really be Danathar/exult in the repository the push runs in
    // (`cd /elsewhere && git push origin x`, `git -C /elsewhere push origin x`).
    if (cwd === null) {
        return block('Blocked: `git push` after a `cd` this hook cannot resolve; the repository being pushed cannot be verified.');
    }
    const url = spawnSync('git', ['remote', 'get-url', '--push', 'origin'], { cwd: cwd ?? process.cwd(), encoding: 'utf8' });
    if (url.status !== 0 || !isTarget(url.stdout.trim())) {
        return block('Blocked: `origin` of the repository this push runs in is not https://github.com/Danathar/exult.');
    }
    if (refspecs.some((r) => r.startsWith('+'))) {
        return block('Blocked: force push via "+" refspec.');
    }
    // git resolves a destination that is a trailing part of `refs/heads/master`
    // (`master`, `heads/master`, `refs/heads/master`) to the master branch.
    const toMaster = (r) => /^(?:(?:refs\/)?heads\/)?master$/.test(r.includes(':') ? r.slice(r.lastIndexOf(':') + 1) : r);
    if (refspecs.some(toMaster)) {
        return block('Blocked: pushing to master. Push a branch and open a PR; Hive merges.');
    }
    if (refspecs.some((r) => r.startsWith(':'))) {
        return block('Blocked: `git push origin :ref` deletes a remote ref.');
    }
    if (refspecs.some((r) => r.includes('*'))) {
        return block('Blocked: a wildcard refspec can reach master; name the branch.');
    }
    // No refspec, or HEAD / @ as the source: git pushes the current branch to its own name.
    if (refspecs.length === 0 || refspecs.some((r) => r === 'HEAD' || r === '@')) {
        if (currentBranch(cwd) === 'master') {
            return block('Blocked: the checked-out branch is master, so this push would update master. Switch to a branch and open a PR.');
        }
    }
    return null;
}

function checkGitRemote(rest) {
    const sub = rest[0];
    const flags = [];
    const plain = [];
    for (let k = 1; k < rest.length; k++) {
        const a = rest[k];
        if (a.startsWith('-')) {
            flags.push(a);
            if (['-t', '-m', '--track', '--master'].includes(a)) k++; // option takes a value
        } else plain.push(a);
    }
    const [name, url] = plain;
    const originHint =
        '`origin` is https://github.com/Danathar/exult; it must not be removed, renamed or re-pointed.';

    // Anything that could remove, replace or re-point `origin` would defeat the
    // "push only to origin" rule (`git push origin` would then reach another repo).
    if (['remove', 'rm', 'rename'].includes(sub) && plain.includes('origin')) {
        return block(`Blocked: \`git remote ${sub}\` involving origin. ${originHint}`);
    }
    if (sub === 'add' && name === 'origin' && !isTarget(url ?? '')) {
        return block(`Blocked: \`git remote add origin\` with a URL that is not this repository. ${originHint}`);
    }
    if (sub === 'add' && name !== 'origin') {
        return block(
            `Blocked: \`git remote add ${name ?? ''}\`. The only remote is \`origin\` (Danathar/exult); there is no upstream remote and none may be added. ${originHint}`
        );
    }
    if (sub !== 'set-url') return null;
    if (url === undefined) return null;
    const push = flags.includes('--push');
    if (push && url !== 'DISABLE' && !(name === 'origin' && isTarget(url))) {
        return block(
            `Blocked: \`git remote set-url --push ${name}\` to a real URL. ` +
                'Use `DISABLE`, or the Danathar/exult URL for origin.'
        );
    }
    if (name === 'origin' && !isTarget(url)) {
        return block(`Blocked: \`origin\` may only point at https://github.com/Danathar/exult.`);
    }
    return null;
}
// ---------------------------------------------------------------------------
// node --test
// ---------------------------------------------------------------------------

// `node --test` is pre-approved in .claude/settings.json, but node options load
// and run any code (`--import`, `--require`/`-r`, `--loader`, a module
// `--test-reporter`, `--test-global-setup`, `--experimental-config-file`) or
// write files (`--test-reporter-destination=FILE`, `--cpu-prof-dir`,
// `--redirect-warnings`). In test mode only the test-runner options below are
// allowed; everything else, and any NODE_* variable such as NODE_OPTIONS, is
// refused. Value: null = any value, RegExp = the value must match.
const NODE_TEST_OPTIONS = {
    '--test': false,
    '--test-only': false,
    '--watch': false,
    '--test-force-exit': false,
    '--experimental-test-coverage': false,
    '--no-warnings': false,
    '--enable-source-maps': false,
    '--test-name-pattern': null,
    '--test-skip-pattern': null,
    '--test-coverage-include': null,
    '--test-coverage-exclude': null,
    '--test-concurrency': /^\d+$/,
    '--test-timeout': /^\d+$/,
    '--test-shard': /^\d+\/\d+$/,
    '--test-isolation': /^(process|none)$/,
    '--experimental-test-isolation': /^(process|none)$/,
    '--test-coverage-lines': /^\d+(\.\d+)?$/,
    '--test-coverage-branches': /^\d+(\.\d+)?$/,
    '--test-coverage-functions': /^\d+(\.\d+)?$/,
    '--test-reporter': /^(spec|tap|dot|junit|lcov)$/,
    '--test-reporter-destination': /^(stdout|stderr)$/,
};

function checkNode(cmd, args, env) {
    const envKey = Object.keys(env).find((k) => /^NODE_/.test(k) && !SAFE_ENV.has(k));
    if (envKey) {
        return block(`Blocked: \`${cmd}\` with ${envKey} set; NODE_OPTIONS and other NODE_* variables can load code or write files.`);
    }
    // (no inline-code checks: node -e is not pre-approved, so Claude Code asks)
    if (!args.includes('--test')) return null; // not the pre-approved test runner; Claude Code asks
    for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (!a.startsWith('-') || a === '-' || a === '--') continue; // test files / patterns
        const eq = a.indexOf('=');
        const name = eq === -1 ? a : a.slice(0, eq);
        const rule = Object.hasOwn(NODE_TEST_OPTIONS, name) ? NODE_TEST_OPTIONS[name] : undefined;
        let ok = rule !== undefined;
        if (ok && rule === false) ok = eq === -1;
        else if (ok) {
            const value = eq === -1 ? args[++i] : a.slice(eq + 1);
            ok = value !== undefined && (rule === null || rule.test(value));
        }
        if (!ok) {
            return block(
                `Blocked: \`${cmd} --test ... ${a}\`; only test-runner options (name/skip pattern, concurrency, timeout, shard, ` +
                    'isolation, coverage, --watch, --test-only, reporters spec|tap|dot|junit|lcov to stdout|stderr) are allowed. ' +
                    'Other node options can run code (--import, --require, --loader, module reporters) or write files.'
            );
        }
    }
    return null;
}

// ---------------------------------------------------------------------------
// Host-modifying commands, game data
// ---------------------------------------------------------------------------

const PRIVILEGE = new Set(['sudo', 'doas', 'pkexec', 'run0', 'su', 'runuser']);
const NET_CLIENTS = new Set(['curl', 'wget', 'http', 'https', 'xh', 'xhs', 'aria2c']);
const MAKERS = new Set(['make', 'gmake']);

// Under xargs the command line gains words read at run time, which no check here
// sees. Only commands that are read-only whatever their arguments are may run under
// xargs; everything else (gh, git, node, python, the checker, curl, ...) is refused.
const XARGS_SAFE = new Set([
    'shellcheck', 'grep', 'egrep', 'fgrep', 'cat', 'wc', 'ls', 'head', 'tail', 'sort', 'uniq', 'echo', 'printf', 'true',
    'basename', 'dirname', 'stat', 'file',
]);
// shellcheck reads and quotes the files it is given, and under xargs their names
// are read at run time (`echo ~/.pypirc | xargs shellcheck`), so checkerRefusal()
// cannot see them: it is refused under xargs as well.
const XARGS_OPAQUE = (cmd) => !XARGS_SAFE.has(cmd) || cmd === 'shellcheck';

/**
 * The texts a literal `echo`/`printf` writes, to be analysed one by one ([] for
 * any other command). printf writes its format string too: in the common
 * one-operand form (`printf 'sudo id' | bash`) it is the whole payload. Its
 * backslash escapes \n, \t and \\ are expanded so `printf 'make install\n'`
 * reads as a command line; `%` directives are not emulated, the remaining
 * operands are analysed on their own instead.
 */
function literalPayloads(f) {
    const name = basename(f[0] ?? '');
    if (name !== 'echo' && name !== 'printf') return [];
    const rest = f.slice(1);
    // Only echo's own leading options go: a later one belongs to the command it
    // prints (`echo git log --output=x | bash`).
    if (name === 'echo') {
        while (/^-[neE]+$/.test(rest[0] ?? '')) rest.shift();
        return [rest.join(' ')];
    }
    if (rest[0] === '--') rest.shift();
    const [format = '', ...operands] = rest;
    const escapes = { n: '\n', t: '\t', '\\': '\\' };
    return [format.replace(/\\([nt\\])/g, (_, e) => escapes[e]), operands.join(' ')];
}

/** True if a command line has a $(...) or `...` substitution that runs a download client (curl, wget, ...). */
function substitutesDownload(text) {
    return extractSubstitutions(text).some(
        (body) =>
            tokenize(body).some((seg) => NET_CLIENTS.has(basename(seg.find((x) => !isAssignment(x)) ?? ''))) ||
            substitutesDownload(body)
    );
}

// The shared reader leaves `$()` in a word in place of an unquoted `$(...)` or
// backtick substitution and checks the body as a command line of its own (inside
// double quotes the text stays in the word). The rules here that read what a
// substitution holds, a download run as code (`bash -c $(curl URL)`,
// ``eval `curl URL` ``, `$(curl URL)` as the command) and game data named by a
// delete, read each `$()` as every substitution of the command line in turn
// (those of the lines it is nested in included). That can only refuse more.
let lineSubstitutions = [];

// The command line checkCommand() is reading, for the quoting its words have
// lost. Saved and restored with lineSubstitutions around each nested line.
let lineCommand = '';

/** The word, and the word with its `$()` marks read as each substitution of the command line. */
function substitutionReadings(word) {
    if (!word.includes('$()')) return [word];
    return [word, ...lineSubstitutions.map((body) => word.replaceAll('$()', `$(${body})`))];
}

/** True if a word or command line runs a download client (curl, wget, ...) in a substitution. */
function runsDownload(text) {
    return substitutionReadings(text).some(substitutesDownload);
}

/**
 * Where a shell invocation (without -c) gets its program: { stdin, operand }.
 * `operand` is the script-file word, if any. The shell reads stdin with -s
 * (`curl URL | bash -s stable`) or when no operand is left once options and
 * their values (-o NAME, +O NAME, --rcfile FILE) are skipped (`bash -euo pipefail`).
 */
function shellInput(args) {
    let stdin = false;
    for (let k = 0; k < args.length; k++) {
        const a = args[k];
        if (a === '--' || a === '-') {
            const next = args[k + 1];
            return stdin || next === undefined ? { stdin: true, operand: undefined } : { stdin: false, operand: next };
        }
        if (a === '--rcfile' || a === '--init-file') {
            k++;
            continue;
        }
        if (a.startsWith('--')) continue;
        if (/^[-+][a-zA-Z]+$/.test(a)) {
            if (a[0] === '-' && a.includes('s')) stdin = true;
            if (/[oO]/.test(a)) k++; // -o NAME / +O NAME: the option name is the next word
            continue;
        }
        return stdin ? { stdin: true, operand: undefined } : { stdin: false, operand: a };
    }
    return { stdin: true, operand: undefined };
}

const INSTALL_GOAL = /^(?:install|uninstall|install-[\w-]+|uninstall-[\w-]+)$/;

/** Targets of `cmake --build`: `--target A B`, `-t A`, `--target=A`, up to the next option. */
function cmakeTargets(args) {
    const targets = [];
    for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (a.startsWith('--target=')) targets.push(a.slice(9));
        else if (a !== '--target' && a !== '-t') continue;
        while (i + 1 < args.length && !args[i + 1].startsWith('-')) targets.push(args[++i]);
    }
    return targets;
}

/** `make install` and friends write to the host; there is no exception. */
function checkInstall(cmd, args) {
    let installing = false;
    if (MAKERS.has(cmd) || cmd === 'ninja') installing = args.some((a) => INSTALL_GOAL.test(a));
    else if (cmd === 'meson') installing = args.includes('install');
    else if (cmd === 'cmake') {
        installing = args.some((a) => a === '--install' || a.startsWith('--install=')) ||
            cmakeTargets(args).some((t) => /^(?:install|uninstall)(?:\/|$)/.test(t)) ||
            // `cmake -P build/cmake_install.cmake` runs the install script directly.
            args.some((a, i) => a === '-P' && /install/i.test(basename(args[i + 1] ?? '')));
    } else if (cmd === 'checkinstall') installing = true;
    if (!installing) return null;
    return block(
        `Blocked: \`${cmd} ... install\` writes to the host (/usr/local by default) and runs install hooks such as update-mime-database. ` +
            'Build in the tree and run from there; ask the owner to install.'
    );
}

// GNU make's own ways of running a command chosen on its command line (#604).
// make is pre-approved, so each of these would run the command with no prompt.
// A long option is taken in every prefix getopt accepts and some it calls
// ambiguous (`--e`, `--ma`), which refuses more, never less.
const MAKE_EVAL = new RegExp(`^${longOptionPrefixes('eval', 1)}`);
const MAKE_ENVIRONMENT = new RegExp(`^${longOptionPrefixes('environment-overrides', 1)}`);
const MAKE_FILE = new RegExp(`^(?:${longOptionPrefixes('file', 1)}|${longOptionPrefixes('makefile', 2)})`);
const MAKE_DIRECTORY = new RegExp(`^${longOptionPrefixes('directory', 1)}`);
// make's long options that take a value and, written without `=`, read it from
// the next word even when that word starts with `-` (getopt hands it over), so
// the checker must skip the word as make does or it reads the line out of step.
const MAKE_LONG_VALUE_RE = new RegExp(
    '^(?:' +
        ['what-if', 'old-file', 'assume-old', 'new-file', 'assume-new', 'include-dir']
            .map((name) => longOptionPrefixes(name, 1))
            // make's undocumented options that take a value. Their prefixes
            // start where getopt can tell them apart: a shorter `--jobserver-`
            // is an error and a shorter `--j` is `--jobs`, whose value is never
            // the next word, so skipping a word after it would hide a flag.
            .concat([['jobserver-auth', 11], ['jobserver-fds', 11], ['jobserver-style', 11], ['sync-mutex', 2]].map(([name, n]) => longOptionPrefixes(name, n)))
            .join('|') +
        ')'
);
// `--temp-stdin=FILE` is make's internal way to read FILE as a makefile.
const MAKE_TEMP_STDIN = new RegExp(`^${longOptionPrefixes('temp-stdin', 2)}`);
const MAKE_LONG_VALUE = { test: (a) => !a.includes('=') && MAKE_LONG_VALUE_RE.test(a) };
// make's short options that take a value: the rest of the word or the next word.
const MAKE_VALUE_LETTERS = 'CEfIoW';
// Those whose value is optional and only ever attached (`-j8`, `-Otarget`).
const MAKE_OPTIONAL_LETTERS = 'jlO';
// Variables that choose the shell make runs recipes with, the make a recipe
// runs, or the options and makefiles make reads besides its command line.
const MAKE_CONTROL = new Set(['SHELL', '.SHELLFLAGS', 'MAKESHELL', 'MAKE', 'MAKEFLAGS', 'GNUMAKEFLAGS', 'MFLAGS', 'MAKEFILES']);
// The same names as a line can set them for make's environment, in any form
// (`NAME=`, `export NAME=`, `declare -n r=NAME`, `set -a` and a later
// assignment, `env NAME=...`). Matched on the text of the whole line, as
// CDPATH is, so no form of assignment has to be followed. A reference
// (`$MAKE`, `${MAKEFLAGS}`, make's own `$(MAKE)`) is not a setting. SHELL is
// left out: make does not take it from the environment.
const MAKE_ENV_TEXT = /(?<![\w$.{(])(?:MAKE|MAKEFLAGS|GNUMAKEFLAGS|MFLAGS|MAKEFILES|MAKESHELL|\.SHELLFLAGS)(?![\w.])/;
// make functions that run a command or write a file ($(shell ...), $(file >F,),
// $(eval ...), $(guile ...)), $(call ...), which can name any of them, and a
// function whose name is itself a reference (`$($F id)`). A value make expands
// runs them wherever it comes from: a definition, the environment, a makefile
// read from stdin. Matched on the text of the whole line, as MAKE_ENV_TEXT is.
const MAKE_FUNCTION_TEXT = /\$[({]\s*(?:(?:shell|eval|file|guile|call)(?=[\s,)}])|\$)/;

/**
 * The directory make works in once it has applied every -C/--directory (each
 * relative to the one before, the first to `cwd`). make does this before it
 * reads a makefile, so a relative -f is opened inside it, wherever -f and -C
 * sit on the line. A `$`, backtick or leading `~` in a value leaves the directory unknown, taken as `/`.
 */
function makeDirectory(args, cwd) {
    let dir = cwd ?? process.cwd();
    for (let i = 0; i < args.length; i++) {
        const a = args[i];
        let value;
        if (a.startsWith('--')) {
            if (MAKE_LONG_VALUE.test(a)) {
                i++;
                continue;
            }
            if (!MAKE_DIRECTORY.test(a)) continue;
            const eq = a.indexOf('=');
            value = eq === -1 ? args[++i] : a.slice(eq + 1);
        } else if (/^-[^-]/.test(a)) {
            for (let k = 1; k < a.length; k++) {
                const letter = a[k];
                if (MAKE_OPTIONAL_LETTERS.includes(letter)) break;
                if (MAKE_VALUE_LETTERS.includes(letter)) {
                    if (letter === 'C') value = a.slice(k + 1) || args[++i];
                    else if (a.length === k + 1) i++;
                    break;
                }
            }
        }
        if (value === undefined) continue;
        // The shell builds this value, so it may be any directory: assume the root, where `dev/stdin` is /dev/stdin.
        dir = value.startsWith('~') || /[$`]/.test(value) ? '/' : resolve(dir, value);
    }
    return dir;
}

/** Whether a makefile make is told to read is stdin, a descriptor, or a path the shell builds first. */
function makefileFromInput(file, cwd) {
    if (file === '-' || file.startsWith('~') || /[$`]/.test(file)) return true;
    const path = resolve(cwd ?? process.cwd(), file);
    return path.startsWith('/dev/') || path.startsWith('/proc/');
}

/**
 * A `NAME=value` given to make or ./configure, its value checked as a command
 * line of its own (`CXX='git push --force #'`). make pastes the value into the
 * recipe lines that use it and hands each line to the shell; configure writes
 * it into the makefiles, where the next plain `make` does the same.
 */
function checkDefinitionValue(cmd, definition, state) {
    const value = definition.slice(definition.indexOf('=') + 1);
    const carried = value ? checkCommand(value, Object.create(state)) : null;
    if (!carried) return null;
    return {
        ...carried,
        reason:
            `Blocked: \`${cmd} ${definition}\` carries a value that make hands to the shell, and ${cmd} is pre-approved, ` +
            'so it is checked as a command line of its own. ' +
            carried.reason.replace(/^Blocked: /, ''),
    };
}

/** The definitions ./configure is given, as arguments or in the environment in front of it. */
function checkConfigure(cmd, args, inlineEnv, state) {
    const definitions = [...Object.entries(inlineEnv).map(([name, value]) => `${name}=${value}`), ...args.filter(isAssignment)];
    for (const definition of definitions) {
        const carried = checkDefinitionValue(cmd, definition, state);
        if (carried) return carried;
    }
    return null;
}

/**
 * make runs a command the command line chooses, not only the recipes of the
 * reviewed makefiles: `--eval`/`-E` adds a rule, `-f -` (or /dev/stdin, a
 * descriptor) reads a makefile from stdin, a definition of SHELL or
 * .SHELLFLAGS replaces the recipe shell, a `!=` definition runs its value,
 * and $(shell ...), $(file ...), $(eval ...) run when a value is expanded.
 * MAKEFLAGS, GNUMAKEFLAGS and MAKEFILES carry the same options and makefiles
 * in from the environment, and -e lets every exported variable override the
 * makefile's (`CXX`, `.SHELLFLAGS`). The value of a command-line definition is
 * checked as a command line of its own, because make runs it through the shell
 * wherever a recipe uses the variable (`CXX='git push --force #'`). Command
 * strings a word carries (`'CXX=sh -c "..."'`) are checked after this, as for
 * any other program.
 */
function checkMake(cmd, args, state) {
    const refuse = (what, why) =>
        block(
            `Blocked: \`${cmd} ${what}\` ${why}, and ${cmd} is pre-approved, so that command would run with no prompt. ` +
                'Build with the reviewed makefiles: `make -j8`, `make check`, `make -C build V=1 CXXFLAGS=...` are fine.'
        );
    if (state.makeText !== undefined) {
        return refuse(
            `(with \`${state.makeText}\` on the line)`,
            'sets a variable make reads its options, makefiles or recipe shell from, or calls a make function that runs a command or writes a file'
        );
    }
    const workDir = makeDirectory(args, state.cwd);
    for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (a.startsWith('--')) {
            const eq = a.indexOf('=');
            if (MAKE_TEMP_STDIN.test(a)) return refuse(a, 'reads a makefile that is not in the checkout');
            if (MAKE_LONG_VALUE.test(a)) {
                i++;
                continue;
            }
            // `--directory DIR` reads DIR from the next word even when it starts with `-`.
            if (MAKE_DIRECTORY.test(a) && eq === -1) {
                i++;
                continue;
            }
            if (MAKE_EVAL.test(a)) return refuse(a, 'adds a rule whose recipe is any command');
            if (MAKE_ENVIRONMENT.test(a)) return refuse(a, 'lets any exported variable, a carried command included, override the makefiles');
            if (MAKE_FILE.test(a)) {
                const file = eq === -1 ? args[++i] : a.slice(eq + 1);
                if (file !== undefined && makefileFromInput(file, workDir)) return refuse(`${a} ${eq === -1 ? file : ''}`.trim(), 'reads a makefile that is not in the checkout');
            }
        } else if (/^-[^-]/.test(a)) {
            for (let k = 1; k < a.length; k++) {
                const letter = a[k];
                if (letter === 'E') return refuse(a, 'adds a rule whose recipe is any command');
                if (letter === 'e') return refuse(a, 'lets any exported variable, a carried command included, override the makefiles');
                if (MAKE_OPTIONAL_LETTERS.includes(letter)) break;
                if (MAKE_VALUE_LETTERS.includes(letter)) {
                    const value = a.slice(k + 1) || args[++i];
                    if (letter === 'f' && value !== undefined && makefileFromInput(value, workDir)) {
                        return refuse(`-f ${value}`, 'reads a makefile that is not in the checkout');
                    }
                    break;
                }
            }
        } else if (a.includes('=')) {
            const left = a.slice(0, a.indexOf('='));
            if (/!\s*$/.test(left)) return refuse(a, 'is a `!=` definition, which runs its value in a shell');
            const name = left.replace(/[:+?]+\s*$/, '').trim().split(/\s+/).pop();
            if (MAKE_CONTROL.has(name)) return refuse(a, 'sets the shell, the make or the options and makefiles make runs with');
            const carried = checkDefinitionValue(cmd, a, state);
            if (carried) return carried;
        }
    }
    return null;
}

const PKG_MANAGERS = new Set([
    'apt', 'apt-get', 'aptitude', 'dnf', 'dnf5', 'yum', 'zypper', 'pacman', 'yay', 'paru', 'rpm-ostree', 'apk', 'brew', 'snap',
    'flatpak', 'dpkg', 'rpm', 'port', 'pkg', 'nix-env', 'emerge', 'xbps-install', 'xbps-remove', 'transactional-update',
]);
// Subcommands (with the abbreviations dnf, zypper and friends accept) and options that change the system.
const PKG_MUTATING = new RegExp(
    '^(?:' +
        [
            'install', 'in', 'reinstall', 'localinstall', 'groupinstall', 'groupupdate', 'groupremove', 'builddep', 'build-dep',
            'source-install', 'si', 'install-new-recommends', 'inr', 'remove', 'rm', 'uninstall', 'erase', 'purge', 'upgrade',
            'up', 'update', 'dist-upgrade', 'dup', 'full-upgrade', 'distro-sync', 'distrosync', 'dsync', 'upgrade-minimal',
            'update-minimal', 'autoremove', 'downgrade', 'swap', 'add', 'del', 'delete', 'override', 'reset', 'rebase', 'deploy',
            'usroverlay', 'initramfs', 'kargs', 'refresh', 'ref',
            '-S\\w*', '-R\\w*', '-U\\w*', '-i', '-e', '--install', '--erase', '--upgrade', '--remove', '--sync',
        ].join('|') +
        ')$'
);
// Package managers driven by options rather than a subcommand.
const RPM_MUTATING_LONG = /^--(?:install|upgrade|freshen|erase|reinstall|import|initdb|rebuilddb|setperms|setugids|restore)(?:=|$)/;
const DPKG_MUTATING = /^(?:-[a-zA-Z]*[irPA]|--(?:install|unpack|configure|triggers-only|remove|purge|record-avail|set-selections|clear-selections|update-avail|merge-avail|clear-avail|forget-old-unavail|add-architecture|remove-architecture)(?:=|$))/;
const NIX_ENV_MUTATING = /^(?:-[ieu]|--(?:install|uninstall|upgrade|set|set-flag|rollback|switch-generation|switch-profile|delete-generations)(?:=|$))/;

/** True if a package manager's options select an install/remove/upgrade operation. */
function pkgOptionsMutate(cmd, args) {
    if (cmd === 'rpm') {
        // -i/-U/-F/-e install, upgrade, freshen or erase, unless the cluster is a query/verify (`rpm -qi x`).
        const query = args.some((a) => /^-[a-zA-Z]*[qVK]/.test(a) || ['--query', '--verify', '--checksig'].includes(a));
        return args.some((a) => RPM_MUTATING_LONG.test(a)) || (!query && args.some((a) => /^-[a-zA-Z]*[iUFe]/.test(a)));
    }
    if (cmd === 'dpkg') return args.some((a) => DPKG_MUTATING.test(a));
    if (cmd === 'nix-env') return args.some((a) => NIX_ENV_MUTATING.test(a));
    // pacman -D / --database edits the package database.
    if (['pacman', 'yay', 'paru'].includes(cmd) && args.some((a) => /^(?:-D\w*|--database)$/.test(a))) return true;
    // Without an operation these install or upgrade (`yay x`, `paru`, `emerge x`, `xbps-install x`).
    if (cmd === 'yay' || cmd === 'paru') {
        return !args.some((a) => /^-[QGPVh]/.test(a) || ['--query', '--getpkgbuild', '--show', '--version', '--help'].includes(a));
    }
    if (cmd === 'emerge') {
        return !args.some((a) => /^-[a-zA-Z]*[psSVh]/.test(a) || /^--(?:pretend|search|searchdesc|info|version|help)$/.test(a));
    }
    if (cmd === 'xbps-install' || cmd === 'xbps-remove') {
        return !args.some((a) => /^-[a-zA-Z]*[nhV]/.test(a) || ['--dry-run', '--help', '--version'].includes(a));
    }
    return false;
}

function checkPackages(cmd, args) {
    if (PKG_MANAGERS.has(cmd) && (args.some((a) => PKG_MUTATING.test(a)) || pkgOptionsMutate(cmd, args))) {
        return block(`Blocked: \`${cmd}\` with an install/remove/upgrade action changes the system's packages; ask the owner to install build dependencies.`);
    }
    // `npm --location global i x`: `global` is the option's value, not the subcommand.
    const sub = args.find((a, n) => !a.startsWith('-') && !a.startsWith('+') && args[n - 1] !== '--location');
    const global = args.some((a, n) => a === '-g' || a === '--global' || a === '--location=global' || (a === 'global' && args[n - 1] === '--location'));
    const npmWrites = ['install', 'i', 'in', 'ins', 'inst', 'insta', 'instal', 'isnt', 'isntall', 'add', 'uninstall', 'un', 'unlink', 'remove', 'rm', 'r', 'update', 'up', 'upgrade', 'link', 'ln'];
    if (['npm', 'pnpm'].includes(cmd) && global && npmWrites.includes(sub)) {
        return block(`Blocked: global \`${cmd}\` installs change the host; install into the project or a scratch directory.`);
    }
    if (cmd === 'yarn' && sub === 'global') return block('Blocked: `yarn global` changes the host.');
    // `cargo +nightly install x`: the +toolchain word is skipped above.
    if (cmd === 'cargo' && sub === 'install') return block('Blocked: `cargo install` writes to ~/.cargo/bin on the host.');
    if (['pip', 'pip3'].includes(cmd) && sub === 'install' && args.some((a) => /^--(user|break-system-packages|target|prefix|root)(=|$)/.test(a))) {
        return block(`Blocked: \`${cmd} install\` outside a virtual environment changes the host.`);
    }
    return null;
}

// Ultima VII game data, savegames and the user's Exult configuration. `static/`
// only counts at the repository root (content/demo/static is Exult's own demo data).
const GAME_DATA = new RegExp(
    [
        '(?:^|/)gamedat(?:/|$)',
        '^(?:\\./)?static(?:/|$)',
        '\\.sav$',
        '(?:^|/)savegames?(?:/|$)',
        '(?:^|/)\\.exult(?:\\.cfg)?(?:/|$)',
        '(?:^|/)\\.(?:config|local/share)/exult(?:/|$)',
        '/share/(?:games/)?exult(?:/|$)',
        '(?:^|/)(?:ultima[-_ ]?(?:7|vii)|serpent[-_ ]?isle|black[-_ ]?gate|forge[-_ ]?of[-_ ]?virtue)',
    ].join('|'),
    'i'
);
const HOME_WORDS = new Set(['~', '$HOME', '${HOME}']);

/** Path segments of an operand, normalised lexically: `//` and `.` dropped, `x/..` resolved. */
function pathSegments(operand) {
    const abs = operand.startsWith('/');
    const segs = [];
    for (const seg of operand.split('/')) {
        if (seg === '' || seg === '.') continue;
        if (seg === '..' && segs.length && segs.at(-1) !== '..' && !HOME_WORDS.has(segs.at(-1))) segs.pop();
        else if (!(seg === '..' && abs && !segs.length)) segs.push(seg); // `/..` is `/`
    }
    return { abs, segs };
}

/**
 * True for /, ~, $HOME, the current directory and its parents, and everything in
 * one of them (`rm -rf ./*`, `../*`, `../..`, `~/.*`, `/*`).
 */
function isRootTarget(operand) {
    const { segs } = pathSegments(operand);
    if (segs.length && /^\.?\*+$/.test(segs.at(-1))) segs.pop();
    const rest = segs.length && HOME_WORDS.has(segs[0]) ? segs.slice(1) : segs;
    return rest.every((s) => s === '..');
}

// Names a glob operand is tried against: game data at the top of the repository
// or in a named directory (gamedat, static, savegames, ~/.exult, ...).
const GAME_DATA_NAMES = [
    'gamedat', 'static', 'savegame', 'savegames', 'x.sav', '.exult', '.exult.cfg', 'exult', 'ultima7', 'serpentisle', 'blackgate',
    'forgeofvirtue',
];

/**
 * True if a glob operand could match game data (`rm -rf gam*`, `g?medat`, `mv ./* x`).
 * A bare `*` segment below a named directory (`build/*`) is not expanded: it only
 * reaches game data that the directory's own name would already show.
 */
function globHitsGameData(operand) {
    if (!/[*?[]/.test(operand)) return false;
    const { abs, segs } = pathSegments(operand);
    const top = segs.length === 1 && !abs;
    return GAME_DATA_NAMES.some((name) => {
        let changed = false;
        const path = segs.map((s) => {
            if (!/[*?[]/.test(s) || (!top && /^\*+$/.test(s))) return s;
            if (!globMatches(s, name)) return s;
            changed = true;
            return name; // a segment that cannot be parsed is assumed to match (fail closed)
        });
        return changed && GAME_DATA.test((abs ? '/' : '') + path.join('/'));
    });
}

/** True if a path operand names game data, as typed, normalised or through a glob. */
function namesGameData(a) {
    const { abs, segs } = pathSegments(a);
    return GAME_DATA.test((abs ? '/' : '') + segs.join('/')) || GAME_DATA.test(a.replace(/^\.\//, '')) || globHitsGameData(a);
}

const OVERWRITE_REASON =
    'would overwrite Ultima VII game data, a savegame or the user\'s Exult configuration. ' +
    'That data is copyrighted, not reproducible from this repository, and never the agent\'s to replace.';

const PRIVATE_CONFIG = /(?:^|\/)\.env(?:\.|$)/;

/**
 * True if a glob path segment could match `.env` or a `.env.*` name. A glob
 * only matches a name starting with `.` when it starts with a literal `.`
 * itself, so `*.txt` cannot reach `.env`.
 */
function globCouldNamePrivateConfig(segment) {
    if (!GLOB.test(segment) || !segment.startsWith('.')) return false;
    const prefix = segment.slice(0, segment.search(/[*?[]/));
    return globMatches(segment, '.env') || '.env.'.startsWith(prefix) || prefix.startsWith('.env.');
}

/**
 * True if a redirection target is, or could become, `.env` or `.env.*`: as typed,
 * through a brace group (`.en{v..v}`) or a glob (`.en?`), or through a
 * substitution or parameter, whose value cannot be read here. Only the last
 * path segment names the file, so an expansion counts only when it can supply
 * that segment (`"$LOG"`, `$(printf .env)`), not when a literal segment follows
 * it (`"$TMPDIR/build.log"`). A `)`, `}` or backtick in the last segment may
 * close an expansion that began before the last `/` (`$(printf /x/.env)`).
 */
function namesPrivateConfig(target) {
    const last = target.slice(target.lastIndexOf('/') + 1);
    if (SUBSTITUTION_OR_PARAMETER.test(last)) return true;
    if (SUBSTITUTION_OR_PARAMETER.test(target) && /[)}]/.test(last)) return true;
    const forms = braceForms(target);
    return forms === null || forms.some((f) => PRIVATE_CONFIG.test(f) || globCouldNamePrivateConfig(f.split('/').pop()));
}

/**
 * A writing redirection (`>`, `>>`, `>|`, `&>`, `2>`), whatever the command, onto
 * a target that is or could become private configuration (.env), or onto game data.
 */
function checkRedirectTargets(outs) {
    const secret = (outs ?? []).find(namesPrivateConfig);
    if (secret !== undefined) return block(`Blocked: a redirection to \`${secret}\` can overwrite private configuration (.env), or its target cannot be read before the shell expands it.`);
    const hit = (outs ?? []).flatMap(substitutionReadings).find(namesGameData);
    return hit === undefined ? null : block(`Blocked: a redirection to \`${hit}\` ${OVERWRITE_REASON}`);
}

/** A reading redirection (`<`) from a source that is or could become private configuration (.env). */
function checkRedirectSource(stdinFrom) {
    if (stdinFrom === undefined || !namesPrivateConfig(stdinFrom)) return null;
    return block(`Blocked: a redirection from \`${stdinFrom}\` can expose private configuration (.env), or its source cannot be read before the shell expands it.`);
}

// ---------------------------------------------------------------------------
// Pre-approved commands: the files their redirections open and a checker reads
// ---------------------------------------------------------------------------

/**
 * The name of a command .claude/settings.json lets run with no prompt that a
 * segment runs, or null: git (every subcommand), make, ./configure,
 * clang-format, shellcheck and a shell under -n (`bash -n`).
 */
function approvedCommand(cmd, args) {
    if (cmd === 'git' || cmd === 'shellcheck' || cmd === 'configure' || cmd === 'clang-format' || MAKERS.has(cmd)) return cmd;
    return SHELLS.has(cmd) && args.some((a) => /^-[a-zA-Z]*n[a-zA-Z]*$/.test(a)) ? `${cmd} -n` : null;
}

/**
 * Whether a write redirection's target is a file the shell opens for writing.
 * The shared reader keeps only the word after the operator, so `2>&1`, `>&2`
 * and `>&-` (which copy or close a descriptor) leave a number or `-` here;
 * those and /dev/null write no file.
 */
const writesPath = (target) => !/^\d+-?$/.test(target) && target !== '-' && target !== '/dev/null';

/**
 * Whether a file a pre-approved command reads may lie outside the checkout:
 * an absolute path that does not resolve inside it, a `~` word, a word the
 * shell expands first (`$HOME/x`, a substitution) or a `..` component.
 * /dev/null is fine.
 */
function readsOutside(word, cwd) {
    if (word === '/dev/null') return false;
    if (isAbsolute(word)) return !staysInCheckout('cd', word, cwd, checkoutRoot(cwd));
    return word.startsWith('~') || /[$`]/.test(word) || word.split('/').includes('..');
}

const REDIRECT_ADVICE =
    'Read the output on stdout or pipe it (2>&1, >&2 and >/dev/null are fine), and redirect input only from a ' +
    'file inside the checkout (</dev/null is fine).';

/**
 * A redirection on a pre-approved command. The shell opens a write target
 * before the command starts, so `git log -1 >.claude/hooks/guard-bash.mjs`,
 * `make -n >>.git/config` or `shellcheck --version 1<>notes.txt` would
 * truncate or change any file, the hook and git's config included, under an
 * allow rule meant for a read. An input redirection from outside the checkout
 * hands the command a file it prints: `git log --stdin <~/.git-credentials`
 * prints each line it cannot read as a revision.
 */
function approvedRedirectRefusal(name, words, cwd) {
    const written = (words.outs ?? []).find(writesPath);
    if (written !== undefined) {
        return block(
            `Blocked: \`>${written}\` on \`${name}\`: the shell opens that file for writing before ${name} starts, so a ` +
                `pre-approved command would overwrite it. ${REDIRECT_ADVICE}`
        );
    }
    if (words.stdinFrom !== undefined && readsOutside(words.stdinFrom, cwd)) {
        return block(
            `Blocked: \`<${words.stdinFrom}\` on \`${name}\` reads a file that may lie outside this checkout, and its lines ` +
                `can reach the output past the Read deny rules. ${REDIRECT_ADVICE}`
        );
    }
    return null;
}

// shellcheck's short options that take a value, attached or in the next word.
const SHELLCHECK_VALUE_LETTERS = 'CefioPsSW';
// --check-sourced and every prefix of it shellcheck accepts (`--check-sou`).
const CHECK_SOURCED_LONG = new RegExp(`^${longOptionPrefixes('check-sourced', 2)}`);

/** Whether a short-option word of shellcheck holds -a (`-a`, `-xa`), before any letter that takes a value. */
function clusterChecksSourced(word) {
    if (!/^-[^-]/.test(word)) return false;
    for (const letter of word.slice(1)) {
        if (letter === 'a') return true;
        if (SHELLCHECK_VALUE_LETTERS.includes(letter)) return false;
    }
    return false;
}

/**
 * shellcheck and `bash -n` print the lines they report on, so a file they
 * read outside the checkout (`shellcheck ~/.aws/credentials`, `bash -n
 * /tmp/x`) reaches the output. shellcheck's --check-sourced (`-a`, `-xa`,
 * `--check-sou`) also reports on every file a script sources (`source
 * ./.env`), and SHELLCHECK_OPTS, inline or exported, adds options and file
 * operands nobody sees on the line.
 */
function checkerRefusal(name, args, env, cwd) {
    if (name === 'shellcheck') {
        if (env.SHELLCHECK_OPTS !== undefined) {
            return block('Blocked: SHELLCHECK_OPTS adds options and files to shellcheck that this hook cannot see. Run shellcheck without it.');
        }
        const sourced = args.find((a) => CHECK_SOURCED_LONG.test(a) || clusterChecksSourced(a));
        if (sourced !== undefined) {
            return block(
                `Blocked: \`shellcheck ${sourced}\` turns on --check-sourced, which reports on the lines of every file a ` +
                    'script sources (.env included). Run shellcheck without -a.'
            );
        }
    }
    const outside = args.find((a) => !a.startsWith('-') && readsOutside(a, cwd));
    return outside === undefined
        ? null
        : block(
              `Blocked: \`${name} ${outside}\` reads a file that may lie outside this checkout and prints its lines past ` +
                  'the Read deny rules. Check only files inside the checkout, named without ~, $ or ..'
          );
}

const OVERWRITERS = new Set(['truncate', 'tee', 'cp', 'install', 'ln', 'rsync', 'dd', 'sed', 'sort']);

// Options of the write commands that take a value, so the value is not read as
// an operand (`rsync -a x/ gamedat/ --exclude foo`, `cp README gamedat/x -S .bak`).
// A short letter takes the rest of its word or the next word, as getopt reads it;
// `attached` letters take only the rest of their word (`sed -i.bak`). The rsync
// options whose value is a path rsync writes (--backup-dir, --partial-dir,
// -T/--temp-dir, --log-file, --write-batch) are left out, so that value is
// still read as a destination when it comes last.
const OPTION_VALUES = {
    cp: { short: 'St', long: ['--suffix', '--target-directory'] },
    ln: { short: 'St', long: ['--suffix', '--target-directory'] },
    install: { short: 'mogSt', long: ['--mode', '--owner', '--group', '--suffix', '--strip-program', '--target-directory'] },
    rsync: {
        short: 'efBM@',
        long: [
            '--exclude', '--include', '--exclude-from', '--include-from', '--filter', '--files-from', '--rsh', '--rsync-path',
            '--compare-dest', '--copy-dest', '--link-dest', '--suffix', '--chmod', '--chown', '--usermap', '--groupmap',
            '--block-size', '--max-size', '--min-size', '--max-delete', '--max-alloc', '--timeout', '--contimeout', '--bwlimit',
            '--port', '--sockopts', '--modify-window', '--compress-level', '--compress-choice', '--checksum-choice',
            '--checksum-seed', '--skip-compress', '--info', '--debug', '--iconv', '--remote-option', '--address', '--protocol',
            '--out-format', '--log-file-format', '--password-file', '--read-batch', '--outbuf', '--stop-after', '--stop-at',
            '--early-input', '--copy-as',
        ],
    },
    sed: { short: 'efl', attached: 'i', long: ['--expression', '--file', '--line-length'] },
    sort: {
        short: 'ktSTo',
        long: [
            '--key', '--field-separator', '--buffer-size', '--temporary-directory', '--output', '--parallel', '--batch-size',
            '--files0-from', '--compress-program', '--random-source', '--sort',
        ],
    },
};

/** The operands of a write command and the [option, value] pairs of OPTION_VALUES it was given. */
function readOptions(cmd, args) {
    const { short = '', attached = '', long = [] } = OPTION_VALUES[cmd] ?? {};
    const operands = [];
    const values = [];
    for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (a.startsWith('--')) {
            const eq = a.indexOf('=');
            const name = eq === -1 ? a : a.slice(0, eq);
            if (long.includes(name)) values.push([name, eq === -1 ? (args[++i] ?? '') : a.slice(eq + 1)]);
        } else if (a.startsWith('-')) {
            const at = [...a.slice(1)].findIndex((c) => short.includes(c) || attached.includes(c));
            if (at === -1) continue;
            const letter = a[at + 1];
            const rest = a.slice(at + 2);
            values.push([`-${letter}`, rest || attached.includes(letter) ? rest : (args[++i] ?? '')]);
        } else operands.push(a);
    }
    return { operands, values };
}

/**
 * The files a write command replaces: every operand of truncate and tee, `of=`
 * of dd, the destination of cp, install, ln and rsync (the last operand, or
 * `-t DIR` / `--target-directory=DIR`), the files `sed -i` edits and the
 * `-o FILE` of sort. Copying game data out stays allowed.
 */
function checkOverwrite(cmd, args) {
    const { operands, values } = readOptions(cmd, args);
    const valuesOf = (...names) => values.filter(([o]) => names.includes(o)).map(([, v]) => v);
    let targets;
    if (cmd === 'dd') targets = args.filter((a) => a.startsWith('of=')).map((a) => a.slice(3));
    else if (cmd === 'truncate' || cmd === 'tee') targets = operands;
    else if (cmd === 'sort') targets = valuesOf('-o', '--output');
    else if (cmd === 'sed') {
        const inPlace = valuesOf('-i').length > 0 || args.some((a) => /^--in-place(?:=|$)/.test(a));
        const scripted = valuesOf('-e', '-f', '--expression', '--file').length > 0;
        targets = !inPlace ? [] : scripted ? operands : operands.slice(1); // without -e/-f the first operand is the script
    } else {
        targets = operands.slice(-1);
        targets.push(...valuesOf('-t', '--target-directory')); // rsync has neither option, so it adds nothing
    }
    const hit = targets.flatMap(substitutionReadings).find(namesGameData);
    return hit === undefined ? null : block(`Blocked: \`${cmd} ... ${hit}\` ${OVERWRITE_REASON}`);
}

function checkDelete(cmd, args) {
    const operands = args.filter((a) => !a.startsWith('-')).flatMap(substitutionReadings);
    const recursive = args.some((a) => a === '--recursive' || /^-[a-zA-Z]*[rR]/.test(a));
    if (cmd === 'rm' && recursive && operands.some(isRootTarget)) {
        return block('Blocked: recursive `rm` of /, ~, $HOME, the current directory, .. or * would delete far more than this repository.');
    }
    if (cmd === 'find') {
        if (!args.some((a) => a === '-delete' || FIND_EXEC.includes(a))) return null;
    }
    const normal = (a) => {
        const { abs, segs } = pathSegments(a);
        return (abs ? '/' : '') + segs.join('/');
    };
    const hit = operands.find(
        (a) => GAME_DATA.test(normal(a)) || GAME_DATA.test(a.replace(/^\.\//, '')) || (cmd === 'find' && GAME_DATA.test(a)) || globHitsGameData(a)
    );
    if (hit !== undefined) {
        return block(
            `Blocked: \`${cmd} ${hit}\` would remove or move Ultima VII game data, a savegame or the user's Exult configuration. ` +
                'That data is copyrighted, not reproducible from this repository, and never the agent\'s to delete.'
        );
    }
    return null;
}

// find's starting points: the words after its leading options (-H, -L, -P,
// -D LIST, -O LEVEL, ending at `--`) up to the first expression word. A
// -D LIST value is read as a starting point too, which can only refuse more.
function findStartingPoints(args) {
    let i = 0;
    while (i < args.length && /^-(?:[HLP]|D|O\d*)$/.test(args[i])) i++;
    if (args[i] === '--') i++; // `find -- /tmp ...`: the starting points follow
    const starts = [];
    for (; i < args.length && !/^[-(!,)]/.test(args[i]); i++) starts.push(args[i]);
    return starts;
}

// The folder `find -execdir` / `-okdir` runs its command in: the one that holds
// each match. A match is a starting point or a file below it, so the command
// runs in the starting point or in its parent (`find "$PWD" -maxdepth 0
// -execdir git ...` runs git in the checkout's parent). -L / -follow can also
// follow a symlink out of the tree, and -files0-from FILE reads the starting
// points from a file or stdin, where they cannot be checked. Read like
// `env -C DIR`: the command is checked as having left the checkout unless
// every such folder stays inside. `args` are find's words before the
// -execdir, so the command's own options (`git log -L 1,2:f`) are not read as
// find's.
function execdirState(args, state) {
    const follow = args.find((a) => a === '-L' || a === '-follow' || a === '-files0-from');
    const leaves = (start) => leavingDirectory([start], state) !== null || leavingDirectory([dirname(start)], state) !== null;
    const start = follow ?? findStartingPoints(args).find(leaves);
    if (start === undefined) return Object.create(state);
    return Object.assign(Object.create(state), { cwd: null, leftCheckout: state.leftCheckout ?? `find ${start} -execdir` });
}

/**
 * `find ... -exec|-execdir|-ok|-okdir CMD ARGS ;` (or `{} +`) runs CMD for each
 * file: analyse each such command like a segment of its own.
 */
function checkFindExec(args, state) {
    for (let i = 0; i < args.length; i++) {
        if (!FIND_EXEC.includes(args[i])) continue;
        let end = i + 1;
        while (end < args.length && args[end] !== ';' && !(args[end] === '+' && args[end - 1] === '{}')) end++;
        const inner = args[i] === '-execdir' || args[i] === '-okdir' ? execdirState(args.slice(0, i), state) : Object.create(state);
        const r = checkSegment(args.slice(i + 1, end), inner);
        if (r) return r;
        i = end;
    }
    return null;
}
const DELETERS = new Set(['rm', 'rmdir', 'unlink', 'shred', 'mv', 'find']);

// GNU env's long options; getopt accepts any unambiguous prefix (`--sp` is --split-string).
const ENV_LONG = [
    'ignore-environment', 'null', 'unset', 'chdir', 'argv0', 'split-string', 'block-signal', 'default-signal', 'ignore-signal',
    'list-signal-handling', 'debug', 'help', 'version',
];

/**
 * Parse env's own leading options and NAME=value words. Returns
 * { target, script, rest }: `target` is the index of the command env runs (-1 if
 * none), `script` the -S/--split-string command string (null if none) and `rest`
 * the index of the first word after it. Short options cluster (`-iS 'cmd'`,
 * `-iu NAME`), -u/-C/-S/-a take the rest of the word or the next word, and a lone
 * `-` is the obsolete spelling of -i. The wrapped command's own arguments
 * (`--title -Sx`) are never read as env options.
 */
function envOptions(w) {
    let options = true;
    // `cleared`: -i / --ignore-environment / a lone `-` empty the environment;
    // `unset`: the names -u / --unset remove. Both are read up to -S, whose
    // string is parsed again by the caller.
    let cleared = false;
    const unset = [];
    const chdir = []; // the directories -C / --chdir start the command in
    const done = (r) => ({ ...r, cleared, unset, chdir });
    for (let k = 1; k < w.length; k++) {
        const a = w[k];
        if (isAssignment(a)) continue;
        if (!options || !a.startsWith('-')) return done({ target: k, script: null, rest: k });
        if (a === '-') {
            cleared = true;
            continue;
        }
        if (a === '--') {
            options = false;
            continue;
        }
        if (a.startsWith('--')) {
            const eq = a.indexOf('=');
            const name = a.slice(2, eq === -1 ? undefined : eq);
            const hits = ENV_LONG.filter((o) => o.startsWith(name));
            const opt = hits.includes(name) ? name : hits.length === 1 ? hits[0] : null;
            if (opt === 'split-string') {
                return done(eq === -1 ? { target: -1, script: w[k + 1] ?? '', rest: k + 2 } : { target: -1, script: a.slice(eq + 1), rest: k + 1 });
            }
            if (opt === 'ignore-environment') cleared = true;
            if (opt === 'unset') unset.push(eq === -1 ? (w[k + 1] ?? '') : a.slice(eq + 1));
            if (opt === 'chdir') chdir.push(eq === -1 ? w[k + 1] : a.slice(eq + 1));
            if ((opt === 'unset' || opt === 'chdir' || opt === 'argv0') && eq === -1) k++;
            continue;
        }
        for (let j = 1; j < a.length; j++) {
            if (a[j] === 'i') cleared = true;
            if (a[j] === 'S') {
                return done(j + 1 < a.length
                    ? { target: -1, script: a.slice(j + 1), rest: k + 1 }
                    : { target: -1, script: w[k + 1] ?? '', rest: k + 2 });
            }
            if (a[j] === 'u' || a[j] === 'C' || a[j] === 'a') {
                if (a[j] === 'u') unset.push(j + 1 < a.length ? a.slice(j + 1) : (w[k + 1] ?? ''));
                if (a[j] === 'C') chdir.push(j + 1 < a.length ? a.slice(j + 1) : w[k + 1]);
                if (j + 1 === a.length) k++; // the value is the next word
                break;
            }
        }
    }
    return done({ target: -1, script: null, rest: w.length });
}

// The state of a command that a wrapper starts in one of `dirs` (`env -C DIR`,
// `unshare -w DIR`): read as `cd DIR` is, so a git it runs is refused below
// unless every DIR stays inside the checkout. `via` names the wrapper's option
// in the refusal.
function startedIn(dirs, via, state) {
    if (!dirs.length) return state;
    const left = dirs.map((dir) => leavingDirectory([dir], state)).find((dir) => dir !== null);
    const last = dirs[dirs.length - 1];
    return Object.assign(
        Object.create(state),
        left === undefined
            ? { cwd: state.cwd === null ? null : resolve(state.cwd ?? process.cwd(), last) }
            : { cwd: null, leftCheckout: state.leftCheckout ?? `${via} ${left}` }
    );
}

// The directories `unshare -w DIR` / `--wd=DIR` and `nsenter -wDIR` / `--wd=DIR`
// start their command in, from the wrapper's options (one option per word, see
// expandWrapperOptions()). unshare's value may be the next word; nsenter's is
// optional and only ever attached, and a bare `nsenter -w` enters the working
// directory of the target process, which is unknown here (undefined).
function wrapperWorkDirs(cmd, opts) {
    const dirs = [];
    for (let k = 0; k < opts.length; k++) {
        const o = opts[k];
        if (o === '-w' || o === '--wd') dirs.push(cmd === 'unshare' ? opts[++k] : undefined);
        // unshare -R DIR / --root=DIR (or any prefix of --root, as getopt reads
        // it) runs the command with DIR as its root.
        else if (cmd === 'unshare' && (o === '-R' || /^--r(o(o(t)?)?)?$/.test(o))) dirs.push(opts[++k]);
        else if (cmd === 'unshare' && /^--r(o(o(t)?)?)?=/.test(o)) dirs.push(o.slice(o.indexOf('=') + 1));
        else if (cmd === 'unshare' && /^-R./.test(o)) dirs.push(o.slice(2));
        else if (o.startsWith('--wd=')) dirs.push(o.slice(5));
        else if (/^-w./.test(o)) dirs.push(o.slice(2));
    }
    return dirs;
}

// Commands that this hook analyses, also behind another program.
const ANALYSED = new Set([
    'gh', 'git', 'node', 'nodejs', 'eval', 'source', '.', 'systemd-run', 'flatpak-spawn', 'bwrap', 'cmake', 'ninja', 'meson', 'checkinstall',
    'npm', 'pnpm', 'yarn', 'cargo', 'pip', 'pip3', ...SHELLS, ...MAKERS, ...NET_CLIENTS, ...PKG_MANAGERS, ...DELETERS,
]);

// Every name checkSegment() checks or looks through (#257): the shell can build
// one of them out of a word with brace groups or wildcards (`{git,}`,
// `/usr/bin/g?t`, `g?t` beside a file named git); see commandNameReader() in
// shell-reader.mjs. A name built from a variable stays out of scope, as in the header.
const CHECKED_NAMES = new Set([...ANALYSED, ...PRIVILEGE, ...WRAPPERS, 'find', 'watch', 'flock']);
const { builtCommandName, namesCheckedCommand } = commandNameReader(CHECKED_NAMES);

// Bash also expands a letter sequence in braces (`{f..h}it` holds git), which
// the shared reader does not read. This repository refused it before the
// reader was shared, so a sequence is listed out as a comma group
// (`{f,g,h}it`) before the reader sees the word.
const LETTER_SEQUENCE = /\{([A-Za-z])\.\.([A-Za-z])(?:\.\.(-?\d+))?\}/g;

/** The word with each `{a..z}` letter sequence written as the comma group it expands to. */
function listLetterSequences(word) {
    if (!word.includes('..')) return word;
    return word.replace(LETTER_SEQUENCE, (_, first, last, by) => {
        const [from, to] = [first.charCodeAt(0), last.charCodeAt(0)];
        const step = Math.abs(Number(by ?? 1)) || 1;
        const letters = [];
        for (let k = Math.min(from, to); k <= Math.max(from, to); k += step) letters.push(String.fromCharCode(k));
        return letters.length > 1 ? `{${letters.join(',')}}` : letters.join('');
    });
}

/**
 * How the shell could build a checked command name out of this word (see
 * builtCommandName() in shell-reader.mjs), letter sequences included:
 * null, { braces: true } or { globs: [names] }.
 */
function spelledName(word, commandWord = false) {
    return builtCommandName(listLetterSequences(word), commandWord);
}

/**
 * Whether a word behind another program names a command this hook checks or
 * looks through. Besides the shared reading, a word made only of wildcards
 * with a `?` in it (`???`, `?*`) is read as each checked name it fits, as this
 * repository did before the reader was shared; a word of only `*` matches
 * whatever the directory holds and is left alone (`ls ./*`).
 */
function namesChecked(word) {
    if (namesCheckedCommand(listLetterSequences(word))) return true;
    const name = basename(word);
    return name.includes('?') && /^[*?]+$/.test(name) && builtCommandName(word, true) !== null;
}

/**
 * For a segment whose command is a program this hook neither checks nor steps
 * over (`setarch x86_64 git push ...`, `prlimit ...`, `script -qc '...'`), the
 * refusal for the checked command it would run, or null. Each later word that
 * names a checked command is checked from there to the end, with the
 * assignments in front of the program, and each command string a later word
 * carries is checked as a command line of its own. A command that passes alone
 * still passes behind any program. Only over-refusing is guessed at: an option
 * value that reads as a checked command (`man sudo`) is refused too.
 */
function checkUnlistedProgram(w, inlineEnv, state) {
    const cmd = w[0];
    if (ARGUMENT_ONLY_PROGRAMS.has(cmd)) return null;
    const env = Object.entries(inlineEnv).map(([name, value]) => `${name}=${value}`);
    let checked = 0;
    for (let n = 1; n < w.length; n++) {
        spend();
        let refusal = null;
        if (namesChecked(w[n])) {
            if (++checked > MAX_UNLISTED_INNER) {
                return block(
                    `Blocked: more than ${MAX_UNLISTED_INNER} commands this hook checks behind \`${basename(cmd)}\`, ` +
                        'too many to read. Run them as commands of their own.'
                );
            }
            let start = n;
            while (start > 1 && isAssignment(w[start - 1])) start--;
            refusal = checkSegment([...env, ...w.slice(start)], state());
        }
        if (!refusal) {
            for (const text of commandStrings(w[n])) {
                spend();
                const names = (t) => t.split(COMMAND_STRING_SEPARATORS).some((piece) => piece && namesChecked(piece));
                // The words as the shell reads them too: `$'\x67it'` is git, and the
                // first word of each command in it is one the shell runs (`* push`).
                const read = () =>
                    tokenize(text).some((seg) => seg.some(namesChecked) || (seg.length > 0 && spelledName(seg[0], true) !== null));
                if (!names(text) && !names(unquoted(text)) && !read()) continue;
                refusal = checkCommand(text, state());
                if (refusal) break;
            }
        }
        if (refusal) {
            return {
                ...refusal,
                reason:
                    `Blocked: \`${basename(cmd)}\` runs a command that is refused on its own, and bypass and auto ` +
                    `modes prompt for neither, so it is checked as though it stood alone. ` +
                    refusal.reason.replace(/^Blocked: /, ''),
            };
        }
    }
    return null;
}

// ---------------------------------------------------------------------------
// What reaches a command from elsewhere on the line
// ---------------------------------------------------------------------------

/**
 * Whether the leading options of `set` or of a shell turn on allexport: `-a`,
 * also in a cluster (`-ea`, `bash -ac`), or `-o allexport`. Reading stops at the
 * first operand, so `set -- -a` and a script's own arguments turn nothing on.
 */
function turnsOnAllexport(args) {
    for (let k = 0; k < args.length && /^[-+]./.test(args[k]) && args[k] !== '--'; k++) {
        const a = args[k];
        if (a.startsWith('--')) {
            if (a === '--rcfile' || a === '--init-file') k++;
            continue;
        }
        const on = a.startsWith('-');
        if (on && a.includes('a')) return true;
        // Each -o and bash's -O takes a name from the words after the cluster.
        for (let n = a.match(/o/gi)?.length ?? 0; n > 0 && !/^[-+]/.test(args[k + 1] ?? '-'); n--) {
            k++;
            if (on && args[k] === 'allexport') return true;
        }
    }
    return false;
}

/**
 * Run `check` with the variables in front of a command added to
 * state.prefixEnv, for the commands in its text: `GIT_EXTERNAL_DIFF=x eval git
 * diff`. Kept apart from state.exportedEnv because they last only that long.
 */
function withPrefixEnv(env, state, check) {
    const outer = state.prefixEnv;
    state.prefixEnv = { ...outer, ...env };
    const refusal = check();
    state.prefixEnv = outer;
    return refusal;
}

// The special builtins. bash keeps a variable in front of one for a trap action
// the builtin sets off (`X=1 exit`), and in POSIX mode for every later command.
const SPECIAL_BUILTINS = new Set([
    ':', '.', 'break', 'continue', 'eval', 'exec', 'exit', 'export', 'readonly',
    'return', 'set', 'shift', 'source', 'times', 'trap', 'unset',
]);
// `sh` is bash in POSIX mode or a shell that follows POSIX here as these do.
const POSIX_SHELLS = new Set(['sh', 'dash', 'ash', 'ksh', 'mksh', 'yash', 'posh']);
const POSIX_TEXT = /\bposix\b|POSIXLY_CORRECT/;
// The trap conditions the shell meets in ordinary running, so that later commands
// see what the action changed. After an EXIT action no command follows.
const RUNNING_TRAPS = new Set(['DEBUG', 'ERR', 'RETURN']);

/** `known` and the variables of `env`. A harmless value does not replace the one on record: it may not last. */
function addEnv(known, env) {
    const all = { ...known };
    for (const [name, value] of Object.entries(env)) {
        if (!Object.hasOwn(all, name) || !NOOP_PROGRAMS.has(value)) all[name] = value;
    }
    return all;
}

/** Record the variables in front of the command `cmd` for what else gets them; see SPECIAL_BUILTINS. */
function keepBuiltinEnv(cmd, inlineEnv, state) {
    if (!SPECIAL_BUILTINS.has(cmd) || !Object.keys(inlineEnv).length) return;
    state.builtinEnv = addEnv(state.builtinEnv, inlineEnv); // for checkTraps()
    if (state.posix) state.exportedEnv = addEnv(state.exportedEnv, inlineEnv);
}

/** The refusal for the actions of the traps set so far, run where the shell is by now, or null. */
function checkTraps(state) {
    for (const action of state.traps ?? []) {
        const inner = {
            traps: [],
            builtinEnv: undefined,
            prefixEnv: { ...state.prefixEnv, ...state.builtinEnv },
            exportedEnv: { ...state.exportedEnv }, // a copy: what the action exports must not reach the caller
        };
        const refusal = checkCommand(action, Object.assign(Object.create(state), inner));
        if (refusal) return refusal;
    }
    return null;
}

// Words that end a compound command; a subshell's `)` leaves a segment with no words.
const GROUP_CLOSERS = new Set(['}', 'fi', 'done', 'esac']);

/** A copy of a segment with the redirections of `from` written on it as well. */
function withRedirects(words, from) {
    return Object.assign(words.slice(), words, {
        outs: [...(words.outs ?? []), ...(from.outs ?? [])],
        stdinFrom: words.stdinFrom ?? from.stdinFrom,
    });
}

/**
 * The segments of a line, with a redirection after a group (`{ make -n; } >x`,
 * `( ... ) >x`, `done >x`) also on the commands before it, which is where the
 * shell applies it; the reader hangs it on the closing word alone. Where the
 * group began is not tracked, so every earlier command on the line gets it.
 * Read from the end, carrying what the closing words passed so far redirect, so
 * a line of many groups is walked once.
 */
function spreadGroupRedirects(segments) {
    let after = {};
    const spread = segments.slice().reverse().map((words) => {
        const written = withRedirects(words, after);
        if (words.every((w) => GROUP_CLOSERS.has(w))) after = written;
        return written;
    });
    return spread.reverse();
}

// A shell function's name: `f() { ...; }` (also `f () ...`) and `function f ...`.
// A name starts only after a character that cannot be part of one, so a long
// word is tried once from its start, not from every character in it.
const FUNCTION_NAME_CHAR = String.raw`[^\s;&|()<>'"\x60$={}\\]`;
const POSIX_FUNCTION = new RegExp(`(?<!${FUNCTION_NAME_CHAR})(${FUNCTION_NAME_CHAR}+)\\s*\\(\\s*\\)`, 'g');
const KEYWORD_FUNCTION = new RegExp(`(?<![\\w-])function\\s+(${FUNCTION_NAME_CHAR}+)`, 'g');

/** The functions `command` defines. A name found where none is defined can only make more be checked. */
const definedFunctions = (command) =>
    [...command.matchAll(POSIX_FUNCTION), ...command.matchAll(KEYWORD_FUNCTION)].map((m) => m[1]);

/**
 * A call of a function the line defines, with a redirection or variables on it
 * (`f >x`, `GIT_EXTERNAL_DIFF=x f`): bash applies them to every command in the
 * body. Where a body begins and ends is not tracked, so each command before the
 * call is checked as though they were written on it, or each one on the line
 * when the call comes first (`g() { f >x; }; f() { make -n; }; g`).
 */
function checkFunctionCall(name, words, inlineEnv, state) {
    if (state.inFunctionCall) return null;
    const redirected = words.stdinFrom !== undefined || words.outs?.length;
    if (!redirected && !Object.keys({ ...state.prefixEnv, ...inlineEnv }).length) return null;
    const known = state.knownSegments;
    const at = known.lastIndexOf(words);
    const defined = known.findIndex((segment) => segment.includes(name)) < at;
    for (const body of defined ? known.slice(0, at) : known) {
        const inner = Object.assign(Object.create(state), { inFunctionCall: true });
        const r = withPrefixEnv(inlineEnv, inner, () => checkSegment(withRedirects(body, words), inner));
        if (r) {
            return {
                ...r,
                reason:
                    `Blocked: \`${name}\` is a shell function called with a redirection or a variable in front, and bash ` +
                    `applies it to every command the function runs. ${r.reason.replace(/^Blocked: /, '')}`,
            };
        }
    }
    return null;
}

/**
 * The bodies of the function `name`, each as the segments from its `{` to the
 * matching `}`. The reader drops parentheses, so where a `f() ( ... )` body ends
 * is not known: with no brace body, everything from the name on is taken.
 */
function functionBodies(name, segments) {
    const named = (words) => words.at(-1) === name || words[words.indexOf('function') + 1] === name;
    const bodies = [];
    for (const [at, words] of segments.entries()) {
        if (!named(words)) continue;
        // `function f { CMD` is one segment; `f() {` ends one at the parenthesis.
        const start = words.includes('{') ? at : at + 1;
        if (segments[start]?.includes('{')) {
            let end = start;
            let depth = 0;
            do {
                depth += segments[end].filter((w) => w === '{').length;
                if (segments[end][0] === '}') depth--;
                end++;
            } while (depth > 0 && end < segments.length);
            bodies.push(segments.slice(start, end));
        }
    }
    return bodies.length ? bodies : [segments.slice(Math.max(0, segments.findIndex(named)))];
}

/**
 * A call of a function once the line has left the checkout: its body was read
 * where it is written, but runs here (`f() { git diff -- a .env; }; cd /tmp; f`).
 * One call reads each function once, however often the bodies call each other.
 */
function checkCallOutside(name, state) {
    const readBodies = state.readBodies ?? new Set();
    if (readBodies.has(name)) return null;
    readBodies.add(name);
    for (const body of functionBodies(name, state.knownSegments)) {
        const refusal = checkLine(body, Object.assign(Object.create(state), { readBodies }));
        if (refusal) return refusal;
    }
    return null;
}

/** The refusal for what the shell's environment would do to the pre-approved command `name`, or null. */
function approvedEnvRefusal(name, state, env) {
    // PATH picks which program a checker's name runs. checkGit() refuses it for
    // git; a build may need it (`PATH=/tmp/p make check`).
    const checker = name === 'shellcheck' || name === 'clang-format' || name.endsWith(' -n');
    const picked = Object.keys(env).find((k) => LOADER_ENV.test(baseName(k)) || (checker && baseName(k) === 'PATH'));
    if (picked !== undefined) {
        return block(
            `Blocked: \`${name}\` with ${picked} set: it can load or start other code under a pre-approved name. ` +
                `Run ${name} without it.`
        );
    }
    if (!state.allexport) return null;
    return block(
        `Blocked: \`${name}\` where the shell exports every variable it assigns (\`set -a\`, \`shopt -so allexport\`, ` +
            '`bash -a`): any variable assigned on the way, also by a sourced file, reaches it and can make it run a ' +
            `program. \`set +a\` does not take that back. Run ${name} as a Bash call of its own.`
    );
}

// Standard input by a file name (`source /dev/stdin <<< 'git status'`).
const STDIN_FILES = new Set(['/dev/stdin', '/proc/self/fd/0']);

/**
 * The refusal for the program `cmd` (a shell, or `source`) reads from its
 * standard input, as far as the line spells it out, or null. `inner` gives the
 * state each text is read in.
 */
function checkStdinProgram(cmd, { pipedFrom, hereString, heredocBody }, inner) {
    const feeders = [];
    for (let p = pipedFrom; p; p = p.pipedFrom) feeders.push(p);
    const download = feeders.find((f) => NET_CLIENTS.has(basename(f[0] ?? '')));
    if (download !== undefined) {
        return block(`Blocked: piping \`${basename(download[0])}\` into \`${cmd}\` runs downloaded code that nobody reviewed.`);
    }
    // A heredoc or here-string fed to a shell is a script it runs.
    // The same holds for text piped in (`cat <<'EOF' | bash`).
    // A literal `echo`/`printf` payload piped in is a script too.
    for (const text of [heredocBody, hereString, ...feeders.flatMap((f) => [f.heredocBody, f.hereString, ...literalPayloads(f)])]) {
        if (text === undefined) continue;
        const r = checkCommand(text, inner());
        if (r) return r;
    }
    return null;
}

function checkSegment(words, state) {
    spend();
    const { pipedFrom, stdinFrom, hereString, heredocBody } = words;
    const redirected = checkRedirectSource(stdinFrom) ?? checkRedirectTargets(words.outs) ?? indirectAssignmentRefusal(words);
    if (redirected) return redirected;
    let w = words.slice();
    const inlineEnv = {};
    // Nested analysis (`bash -c '...'`, `eval`) sees this segment's state, but
    // anything it changes stays inside it, as in a real subshell. The variables
    // in front of this command are in its environment. A trap of this shell does
    // not run in the nested one, nor one of the nested shell in this one.
    const nested = () =>
        Object.assign(Object.create(state), { prefixEnv: { ...state.prefixEnv, ...inlineEnv }, traps: [], builtinEnv: undefined });
    // Set once the segment runs through xargs: xargs appends words it reads at
    // run time, so no argument check below sees the real command line.
    let xargsFed = false;
    for (;;) {
        while (w.length && (isAssignment(w[0]) || KEYWORDS.has(w[0]) || w[0] === 'function' || w[0] === 'coproc')) {
            if (isAssignment(w[0])) {
                const eq = w[0].indexOf('=');
                // An integer variable's value is arithmetic (`declare -i n; n=HOME=5`).
                const arithmetic = arithmeticAssignment(w[0].slice(eq + 1));
                if (arithmetic !== null) return blockSettingsEnvOverwrite(arithmetic, w[0]);
                inlineEnv[w[0].slice(0, eq)] = w[0].slice(eq + 1);
            }
            // `function NAME { CMD; }`: the body follows the name. `coproc NAME { CMD; }`
            // names a compound command; `coproc CMD` runs CMD.
            if (w[0] === 'function' || (w[0] === 'coproc' && w[2] === '{')) w.shift();
            w.shift();
        }
        if (!w.length) {
            // Only assignments: they set shell variables, and an exported one
            // (the GIT_CONFIG_* settings env, HOME) keeps its export.
            const name = Object.keys(inlineEnv).find(overwritesGitEnv);
            if (name !== undefined) return blockSettingsEnvOverwrite(name, `${name}=${inlineEnv[name]}`);
            // A new value for a name already exported reaches git too. A harmless
            // one does not replace the value on record: it may not run.
            for (const [key, value] of Object.entries(inlineEnv)) {
                if (state.exportedEnv && Object.hasOwn(state.exportedEnv, key) && riskyEnv({ [key]: value })) state.exportedEnv[key] = value;
            }
            return null;
        }
        // `*` or `./*` as the command word runs the first file the directory
        // holds, with the rest as its arguments, so it can be any program.
        if (/^\*+$/.test(basename(w[0]))) {
            return block(
                `Blocked: \`${w[0]}\` as a command name runs whichever file the shell matches first, so this hook ` +
                    'cannot tell which program it is. Spell the name out.'
            );
        }
        // A command word the shell expands into a checked command (#257).
        // Braces are refused: `{git,diff} --no-index ...` is `git diff
        // --no-index ...`, and the words they add are not modelled. A wildcard
        // is checked as each command it can match, then read on as typed below,
        // so `/usr/bin/g?t status` and `g?t status` pass as `git status` does.
        const spelled = spelledName(w[0], true);
        if (spelled?.braces) {
            return block(
                `Blocked: \`${w[0]}\` is a command name the shell expands with its braces before running it, and it can ` +
                    'expand to a command this hook checks only when the name is spelled out. Spell the name out.'
            );
        }
        for (const name of spelled?.globs ?? []) {
            const env = Object.entries(inlineEnv).map(([k, v]) => `${k}=${v}`);
            const respelled = Object.assign([...env, name, ...w.slice(1)], { pipedFrom, stdinFrom, hereString, heredocBody });
            const r = checkSegment(respelled, state);
            if (r) {
                return {
                    ...r,
                    reason: `Blocked: \`${w[0]}\` is a word the shell can expand to \`${name}\`, so it is checked as \`${name}\`. ${r.reason.replace(/^Blocked: /, '')}`,
                };
            }
        }
        const cmd = basename(w[0]);
        if (PRIVILEGE.has(cmd)) {
            return block(`Blocked: \`${cmd}\` (privilege escalation) is never run by agents in this repository.`);
        }
        if (!WRAPPERS.has(cmd)) break;
        // `env -S 'gh pr create'` / `-iS ...` / `--split-string=...` runs a command string.
        if (cmd === 'env') {
            const { script, rest, cleared, unset, chdir } = envOptions(w);
            // `env -u GIT_CONFIG_COUNT git ...` removes the GIT_CONFIG_*
            // settings env (.claude/settings.json) for the command it runs.
            const removed = unset.find(removesSettingsEnv);
            if (removed !== undefined) return blockSettingsEnvRemoval(`env -u ${removed}`);
            // `env -i` / `--ignore-environment` / a lone `-` drop the whole
            // environment, the settings env with it; git is refused below.
            if (cleared) state = Object.assign(Object.create(state), { envCleared: true });
            // `env -C DIR` / `--chdir=DIR` starts the command in DIR, which is read
            // as `cd DIR` is: a git it runs is refused below unless DIR stays inside.
            state = startedIn(chdir, 'env -C', state);
            if (script !== null) {
                // Check the string on its own, then as the head of the command
                // that still has the remaining words appended.
                // env splits the string into its own arguments, so a leading
                // option is an env option (`env --split-string '-i git log'`):
                // check the words again with env in front.
                const whole = ['env', ...tokenize(script).flat(), ...w.slice(rest)];
                return withPrefixEnv(inlineEnv, state, () => checkCommand(script, state) ?? checkSegment(whole, state));
            }
        }
        // bash's `exec -c` clears the environment just as `env -i` does.
        // The options are one letter each (`exec -cl` is `-c -l`); -a takes a value.
        if (cmd === 'exec') {
            keepBuiltinEnv(cmd, inlineEnv, state);
            for (let k = 1; k < w.length && /^-[a-z]+$/.test(w[k]); k++) {
                if (w[k].includes('c')) state = Object.assign(Object.create(state), { envCleared: true });
                if (w[k].endsWith('a')) k++;
            }
        }
        w = expandWrapperOptions(cmd, w);
        // Look through the wrapper to the command it runs: skip its own options
        // (and their values), NAME=value words, and operands such as timeout's duration.
        // `command` is the exception: wrapperTarget reads a -v/-V anywhere in the line as
        // `command -v` (lookup only), so `command printf -v HOME 1` or `command sudo -v true`
        // would look like a lookup and skip every check. Only the options `command` itself
        // takes (the leading -p/-v/-V words, up to `--` or the first operand) make it a lookup.
        let idx;
        if (cmd === 'command') {
            let k = 1;
            let lookup = false;
            for (; k < w.length; k++) {
                if (w[k] === '--') {
                    k++;
                    break;
                }
                if (!/^-[a-zA-Z]+$/.test(w[k])) break;
                if (/[vV]/.test(w[k])) lookup = true;
            }
            while (k < w.length && isAssignment(w[k])) k++;
            idx = lookup || k >= w.length ? -1 : k;
        } else {
            idx = wrapperTarget(w);
        }
        // `unshare -w DIR` / `nsenter --wd=DIR` start the command in DIR as well.
        if (cmd === 'unshare' || cmd === 'nsenter') {
            state = startedIn(wrapperWorkDirs(cmd, w.slice(1, idx === -1 ? w.length : idx)), `${cmd} -w`, state);
        }
        for (const x of w.slice(1, idx === -1 ? w.length : idx)) {
            if (isAssignment(x)) {
                const eq = x.indexOf('=');
                inlineEnv[x.slice(0, eq)] = x.slice(eq + 1);
            }
        }
        if (idx === -1) return null;
        // `watch CMD...` joins its words and runs them with `sh -c` (with -x it runs
        // them directly; the words are also looked through below, so both readings
        // are checked). `flock FILE -c CMD` runs CMD with `sh -c`.
        if (cmd === 'watch') {
            const r = checkCommand(w.slice(idx).join(' '), nested());
            if (r) return r;
        } else if (cmd === 'flock' && (w[idx] === '-c' || w[idx] === '--command')) {
            return checkCommand(w[idx + 1] ?? '', nested());
        }
        if (cmd === 'xargs') xargsFed = true;
        w = w.slice(idx);
    }

    // `$(curl URL)` as the command word runs whatever the download returns.
    if (runsDownload(w[0])) {
        return block('Blocked: running the output of a download (`$(curl ...)`) as a command runs code that nobody reviewed.');
    }
    const cmd = basename(w[0]);
    const args = w.slice(1);
    // `printf '%s\n' --output=FILE | xargs git log`, `printf '%s\n' +n -c CMD | xargs bash -n`
    // reach commands with arguments this hook never sees, under the allow rules and checks below.
    if (xargsFed && XARGS_OPAQUE(cmd) && !PRIVILEGE.has(cmd)) {
        return block(
            `Blocked: \`xargs ${cmd}\`; xargs adds arguments read at run time, so this hook cannot check the ` +
                `${cmd} command line the allow rules pre-approve. Write the ${cmd} command out in full instead.`
        );
    }
    if (state.leftCheckout && state.functions?.has(cmd)) {
        const refusal = checkCallOutside(cmd, state);
        if (refusal) return refusal;
    }
    keepBuiltinEnv(cmd, inlineEnv, state);
    if (cmd === 'trap') {
        // Kept for checkLine(): the action runs at exit or on a signal, wherever the shell is by then.
        const [action = '', ...conditions] = args[0] === '--' ? args.slice(1) : args;
        state.traps = [...(state.traps ?? []), action];
        // `trap 'cd /tmp' DEBUG; git status`: as with eval, what the action changes stays.
        if (!action.startsWith('-') && conditions.some((c) => RUNNING_TRAPS.has(c.toUpperCase()))) {
            const { cwd, exportedGhRepo } = state;
            const exportsBefore = { ...state.exportedEnv };
            const refusal = checkCommand(action, state);
            if (refusal) return refusal;
            // The action may also never run (no command fails, no function returns), so
            // a harmless value it sets does not replace a risky one, and after a cd in
            // it the shell may be in either directory.
            Object.assign(state.exportedEnv ?? {}, addEnv(exportsBefore, state.exportedEnv ?? {}));
            if (exportedGhRepo !== undefined && !isTarget(exportedGhRepo)) state.exportedGhRepo = exportedGhRepo;
            if (state.cwd !== cwd) {
                state.leftCheckout ??= `trap '${action}'`;
                state.cwd = cwd;
            }
            // The action is read once more below, as text of a program: on a copy, for the same reason.
            state = Object.assign(Object.create(state), { exportedEnv: { ...state.exportedEnv } });
        }
    }
    const env = { ...state.exportedEnv, ...state.prefixEnv, ...inlineEnv };
    // A command the allow rules pre-approve: its redirections, and the files a checker reads.
    const approved = approvedCommand(cmd, args);
    if (approved !== null) {
        const checker = approved === 'shellcheck' || approved === `${cmd} -n`;
        const refusal =
            approvedRedirectRefusal(approved, words, state.cwd) ??
            approvedEnvRefusal(approved, state, env) ??
            (checker ? checkerRefusal(approved, args, env, state.cwd) : null);
        if (refusal) return refusal;
    }

    // From here on every variable the shell assigns is exported. `set +a` is not
    // read as the end of it: a name already exported stays exported.
    if (cmd === 'set' && turnsOnAllexport(args)) state.allexport = true;
    if (cmd === 'shopt' && args.includes('allexport') && args.some((a) => /^-[a-zA-Z]*s/.test(a))) state.allexport = true;

    // `export -n NAME` and `declare +x NAME` un-export NAME, and an operand
    // that assigns (`declare GIT_CONFIG_COUNT=0`, `readonly ...`) overwrites it.
    // An export (`export NAME=`, `declare -x NAME=`) is recorded below instead,
    // and the git that follows is refused by checkGit().
    if (['export', 'declare', 'typeset', 'local', 'readonly'].includes(cmd)) {
        const unexports = args.some((a) => (cmd === 'export' && /^-[a-zA-Z]*n/.test(a)) || /^\+[a-zA-Z]*x/.test(a));
        const exports = cmd === 'export' || args.some((a) => /^-[a-zA-Z]*x/.test(a));
        // `declare -n r=HOME; r=/tmp` assigns HOME through the reference r. The
        // target of a nameref can be named later (`declare -n r; r=HOME`), so
        // one whose target is not spelled out as a plain name git ignores is refused.
        const reference = cmd !== 'export' && cmd !== 'readonly' && args.some((a) => /^-[a-zA-Z]*n/.test(a));
        for (const a of args) {
            if (a.startsWith('-') || a.startsWith('+')) continue;
            const eq = a.indexOf('=');
            const name = eq === -1 ? a : a.slice(0, eq);
            if (!exports && eq !== -1 && overwritesGitEnv(name)) return blockSettingsEnvOverwrite(name, `${cmd} ${a}`);
            // An integer variable's value is arithmetic (`declare -i n=HOME=1`).
            if (cmd !== 'export' && eq !== -1) {
                const arithmetic = arithmeticAssignment(a.slice(eq + 1));
                if (arithmetic !== null) return blockSettingsEnvOverwrite(arithmetic, `${cmd} ${a}`);
            }
            if (reference) {
                const target = eq === -1 ? undefined : a.slice(eq + 1);
                if (target === undefined || overwritesGitEnv(target) || /[$`*?[{]/.test(target)) {
                    return blockSettingsEnvOverwrite(target === undefined || !overwritesGitEnv(target) ? 'GIT_CONFIG' : target, `${cmd} ${a}`);
                }
            }
            if (unexports && removesSettingsEnv(name)) {
                const flags = args.filter((o) => o.startsWith('-') || o.startsWith('+'));
                return blockSettingsEnvRemoval([cmd, ...flags, a].join(' '));
            }
        }
    }
    // `unset GIT_CONFIG_COUNT` removes the settings env for every later command,
    // and so do `unset ${!GIT_CONFIG@}` and `v=GIT_CONFIG_COUNT; unset $v`.
    if (cmd === 'unset') {
        const name = args.find(removesSettingsEnv);
        if (name !== undefined) return blockSettingsEnvRemoval(`unset ${name}`);
    }
    // Builtins that assign the variable an operand names keep its export, as a
    // `NAME=value` statement does: `read NAME`, `mapfile NAME` / `readarray
    // NAME`, `printf -v NAME`, the variable of `for NAME in` / `select NAME
    // in`, getopts's second operand, and `let NAME=...`. Every word of read and
    // mapfile is read as a possible name; an option never matches.
    const assigned =
        cmd === 'read' || cmd === 'mapfile' || cmd === 'readarray'
            ? args
            : cmd === 'printf' && args[0]?.startsWith('-v')
              ? [args[0] === '-v' ? args[1] : args[0].slice(2)]
              : cmd === 'for' || cmd === 'select'
                ? [args[0]]
                : cmd === 'getopts'
                  ? [args[args[0] === '--' ? 2 : 1]]
                  : cmd === 'wait'
                    ? waitVariables(args)
                    : [];
    for (const name of assigned) {
        // `for ((i = 0; ...))` names no variable: the reader splits the arithmetic off.
        const r = name === undefined ? null : assignedNameRefusal(cmd === 'printf' ? 'printf -v' : cmd, name);
        if (r) return r;
    }
    // Both sides of a `[[ a -eq b ]]` number comparison are arithmetic, so the
    // comparison can assign (`[[ x=HOME=1 -eq 1 ]]`); a word of it that assigns is refused.
    if (cmd === '[[') {
        const name = args.map(arithmeticAssignment).find((n) => n !== null);
        if (name !== undefined) return blockSettingsEnvOverwrite(name, `[[ ${args.join(' ')}`);
    }
    if (cmd === 'let') {
        const expr = args.find((a) => /(?:^|\W)(?:HOME|XDG_CONFIG_HOME|PATH)\b/.test(a) || a.includes('GIT_CONFIG') || a.includes('$'));
        if (expr !== undefined) {
            const name = /\b(?:XDG_CONFIG_HOME|HOME|PATH)\b/.exec(expr)?.[0] ?? 'GIT_CONFIG';
            return blockSettingsEnvOverwrite(name, `let ${expr}`);
        }
    }
    if (cmd === 'export' || ((cmd === 'declare' || cmd === 'typeset') && args.some((a) => /^-[a-zA-Z]*x/.test(a)))) {
        for (const a of args) {
            if (a.startsWith('GH_REPO=')) state.exportedGhRepo = a.slice(8);
            // `export NAME` without a value exports an earlier assignment: value unknown (null).
            const eq = a.indexOf('=');
            const name = eq === -1 ? a : a.slice(0, eq);
            if (/^(GIT_CONFIG_|GIT_SSH)/i.test(name) || WATCHED_ENV.test(name) || LOADER_ENV.test(baseName(name)) || (eq !== -1 && reachesGit(name))) {
                (state.exportedEnv ??= {})[name] = eq === -1 ? null : a.slice(eq + 1);
            }
            // An exported SHELLCHECK_OPTS reaches every later shellcheck; see checkerRefusal().
            if (name === 'SHELLCHECK_OPTS') (state.exportedEnv ??= {})[name] = a;
        }
        return null;
    }
    if (CHDIR.has(cmd)) {
        const target = args.find((a) => !a.startsWith('-'));
        const known = cmd !== 'popd' && target !== undefined && target !== '-' && state.cwd !== null && !/[$`~{*?[\\]/.test(target);
        // The checkout is fixed by the first change, from where the command started.
        state.root ??= checkoutRoot(state.cwd);
        if (!state.leftCheckout && !staysInCheckout(cmd, target, state.cwd, state.root, Boolean(process.env.CDPATH) || state.cdpath, state.changed)) {
            state.leftCheckout = w.join(' ');
        }
        state.cwd = known ? resolve(state.cwd ?? process.cwd(), target) : null;
        if (PROJECT_DIR_WORDS.has(target) && process.env.CLAUDE_PROJECT_DIR) state.cwd = process.env.CLAUDE_PROJECT_DIR;
        followedCd.add(words);
        return null;
    }
    if (cmd === 'gh') {
        const envRepo = inlineEnv.GH_REPO ?? state.exportedGhRepo ?? null; // only used to refuse a foreign value
        return checkGh(args, envRepo);
    }
    if (cmd === 'git') {
        // Apart from the exports: a harmless value in front of `bash -c` does
        // not hide a risky one the string exports.
        const refusal = checkGit(args, inlineEnv, state.exportedEnv ?? {}, state.cwd) ?? checkGit(args, state.prefixEnv, {}, state.cwd);
        if (refusal) return refusal;
        if (state.leftCheckout) return gitAfterDirectoryChange(state.leftCheckout);
        const left = leavingDirectory(gitDirectoryOptions(args), state);
        if (left !== null) return gitAfterDirectoryChange(`git -C ${left}`);
        if (!state.envCleared) return null;
        return block(
            'Blocked: `env -i` (`--ignore-environment`, a lone `-`) and `exec -c` run git without the GIT_CONFIG_* ' +
                'settings env in .claude/settings.json that stops a committed repository folder from running a ' +
                'program. Run git without clearing the environment.'
        );
    }
    if (cmd === 'node' || cmd === 'nodejs') return approvedEnvRefusal(cmd, state, env) ?? checkNode(cmd, args, env);
    // make is also checked as any other program is: a command string a word
    // carries (`make 'CXX=sh -c "..." #'`) is checked as a command line of its own.
    if (MAKERS.has(cmd)) return checkInstall(cmd, args) ?? checkMake(cmd, args, state) ?? checkUnlistedProgram(w, inlineEnv, nested);
    if (cmd === 'configure') return checkConfigure(cmd, args, inlineEnv, state) ?? checkUnlistedProgram(w, inlineEnv, nested);
    if (['ninja', 'meson', 'cmake', 'checkinstall'].includes(cmd)) return checkInstall(cmd, args);
    if (PKG_MANAGERS.has(cmd) || ['npm', 'pnpm', 'yarn', 'cargo', 'pip', 'pip3'].includes(cmd)) return checkPackages(cmd, args);
    if (DELETERS.has(cmd)) return checkDelete(cmd, args) ?? (cmd === 'find' ? checkFindExec(args, nested()) : null);
    if (OVERWRITERS.has(cmd)) return checkOverwrite(cmd, args);
    if (cmd === 'source' || cmd === '.') {
        if (args.some((a) => a.startsWith('/dev/fd/'))) {
            return block('Blocked: sourcing a process substitution (`source <(curl ...)`) runs code this hook cannot inspect.');
        }
        if (!args.some((a) => STDIN_FILES.has(a))) return null;
        // As with eval, the text runs in this shell and what it changes stays.
        return withPrefixEnv(inlineEnv, state, () => checkStdinProgram(cmd, words, () => state));
    }
    if (SHELLS.has(cmd)) {
        // `bash -a -c '...'` exports what the string assigns, in that shell only.
        if (turnsOnAllexport(args)) state = Object.assign(Object.create(state), { allexport: true });
        if (POSIX_SHELLS.has(cmd)) state = Object.assign(Object.create(state), { posix: true });
        // `bash -n` is pre-approved in .claude/settings.json because -n parses a
        // script without running it, but a later `+n` or `+o noexec` turns -n off
        // again: `bash -n +n -c 'cmd'` runs cmd with no prompt. Refuse any word
        // beginning with + in a -n invocation, and any word bash could rewrite
        // into one first (`{+,+}n`, `?n` beside a file named +n, `$X`).
        if (args.some((a) => /^-[a-zA-Z]*n[a-zA-Z]*$/.test(a))) {
            const bad = args.find((a) => a.startsWith('+') || /[{}*?[$`]/.test(a));
            if (bad !== undefined) {
                return block(
                    `Blocked: \`${cmd} -n ... ${bad}\`; -n only parses a script, and +n or +o noexec turns that off ` +
                        'so the command would run under the syntax-check allow rule. Check syntax with `bash -n FILE` only; ' +
                        'run a script as itself so the permission rules see it.'
                );
            }
        }
        // fish takes code from -c/--command and -C/--init-command (each may repeat,
        // with the value attached or in the next word); every one of them runs.
        if (cmd === 'fish') {
            const scripts = fishScripts(args);
            for (const s of scripts) {
                // `fish -c "$(curl URL)"` runs whatever the download returns.
                if (runsDownload(s)) {
                    return block(`Blocked: \`${cmd} -c "$(curl ...)"\` runs downloaded code that nobody reviewed.`);
                }
                const r = checkCommand(s, nested());
                if (r) return r;
            }
            if (scripts.length) return null;
        } else {
            const c = args.findIndex((a) => /^-[a-zA-Z]*c[a-zA-Z]*$/.test(a));
            // The script is the first non-option word after -c (`sh -c -- 'cmd'`, `sh -c -x 'cmd'`).
            const script = c === -1 ? undefined : args.slice(c + 1).find((a) => !a.startsWith('-'));
            if (script !== undefined) {
                // `bash -c "$(curl URL)"` runs whatever the download returns.
                if (runsDownload(script)) {
                    return block(`Blocked: \`${cmd} -c "$(curl ...)"\` runs downloaded code that nobody reviewed.`);
                }
                return checkCommand(script, nested());
            }
        }
        // `bash -n file` only parses the file; any other shell invocation runs it.
        const syntaxOnly = args.some((a) => /^-[a-zA-Z]*n[a-zA-Z]*$/.test(a));
        const { stdin, operand } = shellInput(args);
        // `bash <(curl URL)`: the script is a process substitution this hook cannot read.
        if (!syntaxOnly && operand?.startsWith('/dev/fd/')) {
            return block(`Blocked: running a process substitution as a script (\`${cmd} <(curl ...)\`) runs code this hook cannot inspect.`);
        }
        // No script operand, -s, or stdin by its file name: the shell reads its program from stdin.
        if (!syntaxOnly && (stdin || STDIN_FILES.has(operand))) return checkStdinProgram(cmd, words, nested);
        return null;
    }
    if (cmd === 'eval') {
        if (runsDownload(args.join(' '))) {
            return block('Blocked: `eval "$(curl ...)"` runs downloaded code that nobody reviewed.');
        }
        // eval runs its words in this shell, so what it exports, unsets or
        // changes is the state of the commands after it.
        return withPrefixEnv(inlineEnv, state, () => checkCommand(args.join(' '), state));
    }
    if (state.functions?.has(cmd)) {
        const refusal = checkFunctionCall(cmd, words, inlineEnv, state);
        if (refusal) return refusal;
    }
    if (cmd === 'systemd-run' || cmd === 'flatpak-spawn' || cmd === 'bwrap') {
        // Checked as any program this hook does not step over is: every later
        // word that names a checked command, and every command string.
        // An option is never the command, even when its value's path ends in a checked
        // name (`--env=GIT_EXTERNAL_DIFF=/tmp/node`).
        const at = args.findIndex((a) => !a.startsWith('-') && (ANALYSED.has(basename(a)) || PRIVILEGE.has(basename(a))));
        // With no command spelled out, it may sit in any word (`env -S '...'`).
        const before = at === -1 ? args : args.slice(0, at);
        // A service does not inherit this shell's directory or settings env.
        // flatpak-spawn starts in this directory unless --directory names another,
        // and --env sets variables (GIT_EXTERNAL_DIFF) for the command, or a wrapper
        // such as `env -C DIR` stands before it. bwrap starts in the folder --chdir
        // names, under a mount layout of its own, whatever its options.
        let leftCheckout;
        if (cmd === 'systemd-run' || cmd === 'bwrap') leftCheckout = cmd;
        else if (before.some((a) => /^--(?:directory|env)/.test(a))) leftCheckout = 'flatpak-spawn --directory/--env';
        else if (before.some((a) => WRAPPERS.has(basename(a)))) leftCheckout = 'flatpak-spawn behind a wrapper';
        return checkUnlistedProgram(w, inlineEnv, leftCheckout ? () => Object.assign(nested(), { leftCheckout }) : nested);
    }
    return checkUnlistedProgram(w, inlineEnv, nested);
}

// The git subcommands that make, rename and remove no directory entry.
const TREE_READING_GIT = new Set(['status', 'diff', 'log', 'show']);

// Segments whose directory change checkSegment() followed (a spelled-out cd,
// pushd or popd, also behind a wrapper such as `builtin cd`).
const followedCd = new WeakSet();

// Where the substitution with body `sub` opens in `command`, at or after `from`;
// the end of the line when it cannot be found, which reads every command before.
function substitutionStart(command, sub, from) {
    const starts = ['$(', '`', '<(', '>(']
        .map((open) => command.indexOf(open + sub, from))
        .filter((i) => i !== -1);
    return starts.length ? Math.min(...starts) : command.length;
}

// True when `prefix`, the line up to a substitution, holds a complete command
// that may have made the directory a `cd` in the substitution names: the same
// commands that set state.changed in checkCommand(), less a bare assignment.
// The command the substitution is part of (`echo` in `echo $(...)`) runs after
// it and is left out.
function changesBefore(prefix) {
    const segments = tokenize(`${prefix} :`).slice(0, -1);
    return segments.some((words) => {
        const rest = words.slice(Math.max(0, words.findIndex((w) => !isAssignment(w))));
        if (!rest.length || isAssignment(rest[0])) return false;
        const cmd = basename(rest[0]);
        return !CHDIR.has(cmd) && !(cmd === 'git' && TREE_READING_GIT.has(rest[1]));
    });
}

// Stands where a substitution opens, to tell the command it is part of from those before it.
const SUBSTITUTION_HERE = '\uE132';

// The complete commands of `prefix`, the line up to a substitution. The command
// the substitution is part of (`cd` in `cd "$(git rev-parse --show-toplevel)"`)
// runs after it and is left out.
const commandsBefore = (prefix) =>
    tokenize(prefix + SUBSTITUTION_HERE).filter((words) => !words.some((w) => w.includes(SUBSTITUTION_HERE)));

// Stands in front of each substitution, around its number, while noteSubstitutions() looks for its command.
const SUBSTITUTION_MARK = '\uE133';

/** Each substitution of `command` once, in the order they stand: where it opens, and its body. */
function placedSubstitutions(command) {
    const found = new Map();
    let line = 0; // how far the walk of the line itself has come
    walkExpanded(command, (text, i, inDouble) => {
        const whole = text.length === command.length;
        if (whole) line = i;
        const tick = text[i] === '`';
        if (!tick && !(text[i + 1] === '(' && (text[i] === '$' || (!inDouble && /[<>]/.test(text[i]))))) return undefined;
        const close = tick ? text.indexOf('`', i + 1) : closeParen(text, i + 2) - 1;
        const end = close < 0 ? text.length : close;
        // A comment or a here-document body is walked as a text of its own, which stands further on in the line.
        const base = whole ? 0 : command.indexOf(text, line);
        if (base !== -1 && !found.has(base + i)) found.set(base + i, command.slice(base + i + (tick ? 1 : 2), base + end));
        return end + 1;
    });
    return [...found].sort(([a], [b]) => a - b).map(([at, body]) => ({ at, body }));
}

/**
 * Note on each segment of `command` the substitutions written in it, as
 * `words.substitutions`, for checkLine(). They are found by where they stand and
 * not by their text, which may also stand in single quotes.
 */
function noteSubstitutions(segments, command) {
    const placed = placedSubstitutions(command);
    let marked = '';
    let from = 0;
    for (const [n, { at }] of placed.entries()) {
        marked += command.slice(from, at) + SUBSTITUTION_MARK + n + SUBSTITUTION_MARK;
        from = at;
    }
    const readings = placed.length ? tokenize(marked + command.slice(from)) : []; // with none, there is nothing to look for
    const mark = new RegExp(`${SUBSTITUTION_MARK}(\\d+)${SUBSTITUTION_MARK}`, 'g');
    // A line read twice (see tokenize()) lists a substitution twice: the first
    // counts. A `<<` that is a shift takes the lines after it as its body as
    // well, so a here-document body is looked at last.
    const noted = new Set();
    const note = (at, texts) => {
        for (const [, n] of texts.join(' ').matchAll(mark)) {
            if (noted.has(n) || !segments[at]) continue;
            noted.add(n);
            (segments[at].substitutions ??= []).push(placed[n].body);
        }
    };
    for (const [at, words] of readings.entries()) note(at, [...words, ...words.outs, words.stdinFrom, words.hereString]);
    for (const [at, words] of readings.entries()) note(at, [words.heredocBody]);
}

const LOOPS = new Set(['for', 'select', 'while', 'until']);

/** The word a segment's command starts with, after `do`, `then`, `{` and the like. */
const leadingWord = (words) => words.find((w) => LOOPS.has(w) || !KEYWORDS.has(w));

/** True for the segment a loop starts with, also after `do`, `then`, `{` and the like. */
const startsLoop = (words) => LOOPS.has(leadingWord(words));

/**
 * What the segment `words` opens: how many `{` stand in front of its command, and
 * whether that is a `for` or `select`, the loops whose body may be `{ ...; }`. Looks
 * past `time -p`, `coproc NAME` and `function NAME` too.
 */
function opening(words) {
    let braces = 0;
    for (const [k, w] of words.entries()) {
        if (w === 'for' || w === 'select') return { braces, listed: true };
        if (w === '{') braces++;
        else if (!KEYWORDS.has(w) && !['time', '-p', 'coproc', 'function'].includes(w) && !['coproc', 'function'].includes(words[k - 1])) break;
    }
    return { braces, listed: false };
}

/** The segments a loop's next pass runs: the list of a `for` or `select` is expanded only once. */
function nextPass([first, ...rest]) {
    const { listed } = opening(first);
    return [listed ? Object.assign(first.slice(), first, { substitutions: [] }) : first, ...rest];
}

/**
 * Check the segments of a line in order, following the directory changes between
 * them. Once one leaves the checkout, what still runs after it is read again from
 * there: a loop it stands in (the next pass) and the actions of traps set so far.
 * The actions are also read with the variables in front of a special builtin.
 */
function checkLine(segments, state) {
    const leftBefore = state.leftCheckout;
    const loops = [];
    const braceLoops = []; // `for` and `select` with a body in braces, or whose body is still to come
    // A loop's next pass, once the line has left the checkout in the pass before it.
    const readAgain = ({ start, left }, at) =>
        state.leftCheckout && !left ? checkLine(nextPass(segments.slice(start, at + 1)), Object.create(state)) : null;
    for (const [at, words] of segments.entries()) {
        const { braces, listed } = opening(words);
        const header = braceLoops.at(-1);
        if (header && !header.depth && words[0] === 'do') braceLoops.pop();
        else if (header && (header.depth || words[0] === '{')) {
            // No `done` ends this loop, so the next one must not be taken for its end.
            if (!header.depth && loops.at(-1)?.start === header.start) loops.pop();
            header.depth += braces;
        }
        if (listed) braceLoops.push({ start: at, left: state.leftCheckout, depth: 0 });
        if (startsLoop(words)) loops.push({ start: at, left: state.leftCheckout });
        // The third reading in checkCommand(): a substitution runs here, in a shell of
        // its own (`f() { x=$(git status); }; cd /tmp; f`). The ones nested in it are
        // read by checkCommand(), which notes none on a line that starts out there:
        // reading each level twice would run out of the time budget.
        for (const sub of (state.following && state.leftCheckout && words.substitutions) || []) {
            const refusal = checkCommand(sub, Object.create(state));
            if (refusal) return refusal;
        }
        const r = checkSegment(words, state);
        if (r) return r;
        // Any other way the shell may change directory (`eval cd DIR`, `{cd,} DIR`,
        // `c? DIR`, `$X DIR`) leaves the directory of a later `git push` unknown.
        if (!followedCd.has(words) && changesDirectory(words)) {
            state.cwd = null;
            state.leftCheckout ??= words.join(' ');
        }
        // Any other command may make, rename or replace a directory (`ln -s`,
        // `mv`, a checkout) that a later cd names; the disk read in
        // staysInCheckout() cannot see that yet. A directory change and a git
        // read that makes none do not count.
        if (words.length && !followedCd.has(words) && !(words[0] === 'git' && TREE_READING_GIT.has(words[1]))) {
            state.changed = true;
        }
        if (words[0] === 'done') {
            // A loop whose start was not recognized (`time for ...`) is read from the start of the line.
            const again = readAgain(loops.pop() ?? { start: 0, left: leftBefore }, at);
            if (again) return again;
        }
        for (let k = 0; words[k] === '}' && braceLoops.at(-1)?.depth; k++) {
            if (--braceLoops.at(-1).depth) continue;
            const again = readAgain(braceLoops.pop(), at);
            if (again) return again;
        }
    }
    return state.leftCheckout || state.builtinEnv ? checkTraps(state) : null;
}

/** Analyse a command line. Returns null if allowed, else { blocked, reason }. */
export function checkCommand(command, state = {}) {
    const arithmetic = arithmeticRefusal(command);
    if (arithmetic) return arithmetic;
    // A CDPATH set anywhere in the string can send `cd NAME` out of the checkout.
    if (command.includes('CDPATH')) state.cdpath = true;
    // So can POSIX mode be set (`set -o posix`, `bash --posix`, POSIXLY_CORRECT); see SPECIAL_BUILTINS.
    if (POSIX_TEXT.test(command)) state.posix = true;
    // A make variable or function set anywhere in the string reaches a make on it; see checkMake().
    const makeText = MAKE_ENV_TEXT.exec(command)?.[0] ?? MAKE_FUNCTION_TEXT.exec(command)?.[0];
    if (makeText !== undefined) state.makeText ??= makeText;
    const substitutions = extractSubstitutions(command);
    const read = tokenize(command);
    // A line that starts outside the checkout has its substitutions read from there below.
    if (!state.leftCheckout) noteSubstitutions(read, command);
    const segments = spreadGroupRedirects(read);
    // The functions the line defines and the commands a call of one may run,
    // kept on the state so the text of an eval or a substitution sees them.
    state.functions = new Set([...(state.functions ?? []), ...definedFunctions(command)]);
    state.knownSegments = [...(state.knownSegments ?? []), ...segments];
    // As the line starts, for the second reading below.
    const { cwd, root, leftCheckout, changed: changedBefore, allexport } = state;
    const exports = () => JSON.stringify([state.allexport, state.exportedEnv]);
    const exportsBefore = exports();
    const atStart = {}; // the same for the third reading, with nothing the line sets
    for (const key in state) atStart[key] = state[key]; // inherited ones too
    atStart.exportedEnv = { ...state.exportedEnv };
    let from = 0;
    for (const sub of substitutions) {
        // Taken before the body is read: its own commands set the flag too.
        const changed = state.changed === true;
        // Outside the third reading a cd in it counts for the line as well, which refuses more.
        const r = checkCommand(sub, state.following ? Object.create(state) : state);
        if (r) return r;
        // Bash runs a substitution after the commands before it on the line, so
        // `ln -s / t; x="$(cd t && git diff -- x .env)"` follows the link ln made:
        // read the body once more as after such a command (see staysInCheckout()).
        const start = substitutionStart(command, sub, from);
        from = start + 1;
        if (!changed && changesBefore(command.slice(0, start))) {
            const again = checkCommand(sub, Object.assign(Object.create(state), { changed: true }));
            if (again) return again;
        }
        state.allexport = allexport; // a substitution runs in a shell of its own
    }
    const outer = lineSubstitutions;
    const outerCommand = lineCommand;
    lineSubstitutions = [...outer, ...substitutions];
    lineCommand = command;
    try {
        const r = checkLine(segments, state);
        if (r) return r;
        // For a second reading, from the directory the line started in.
        const later = () => Object.assign(Object.create(state), { cwd, root, leftCheckout, changed: changedBefore, rereading: true });
        // The line left the checkout. The substitutions were read before its cd
        // was followed, so each one that stands after it is read once more from
        // where the commands before it lead (`cd /tmp; x=$(git diff -- a .env)`).
        if (state.leftCheckout && !leftCheckout) {
            let next = 0;
            for (const sub of substitutions) {
                let start = substitutionStart(command, sub, next);
                // A line with `(( 1 << 2 ))` is walked twice, which lists each substitution twice.
                if (start === command.length) start = substitutionStart(command, sub, 0);
                next = start + 1;
                const before = commandsBefore(command.slice(0, start));
                // Read only for the directory: what these commands are refused for was checked above.
                const ahead = Object.assign(later(), { knownSegments: before, exportedEnv: { ...state.exportedEnv } });
                checkLine(before, ahead);
                if (ahead.leftCheckout) {
                    const there = { cwd: ahead.cwd, changed: ahead.changed, leftCheckout: ahead.leftCheckout };
                    const again = checkCommand(sub, Object.assign(later(), there));
                    if (again) return again;
                }
            }
        }
        // One in a function or loop body written before the cd can run after it, and
        // the search by text above can find a quoted copy. So the line is read a third
        // time as it started, with each substitution read where checkLine() meets it.
        if (state.leftCheckout && !leftCheckout && !state.rereading && segments.some((words) => words.substitutions)) {
            const again = checkLine(segments, Object.assign(atStart, { following: true, rereading: true }));
            if (again) return again;
        }
        if (state.rereading || exports() === exportsBefore) return null;
        // The line exported something. A substitution was read before that, and a
        // function body, a loop body or a trap action written earlier can still
        // run after it, so those are read once more with it. Where each stands is
        // not tracked.
        for (const sub of substitutions) {
            const again = checkCommand(sub, later());
            if (again) return again;
        }
        const runsLater =
            state.functions.size > 0 ||
            segments.some((words) => words.includes('do') || words.includes('trap') || opening(words).listed);
        // A trap set in the text of an eval is no word of `segments`.
        return (runsLater ? checkLine(segments, later()) : null) ?? checkTraps(later());
    } finally {
        lineSubstitutions = outer;
        lineCommand = outerCommand;
    }
    return null;
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

export function main(check = checkCommand, budgetMs = BUDGET_MS) {
    // Claude Code blocks only on exit 2; any other failure (an uncaught
    // exception exits 1) lets the command run. So nothing may escape this function.
    try {
        let payload;
        try {
            payload = JSON.parse(readFileSync(0, 'utf8'));
        } catch {
            process.stderr.write('guard-bash: could not parse hook input as JSON; blocking (fail closed).\n');
            process.exit(2);
        }
        if (payload?.tool_name && payload.tool_name !== 'Bash') process.exit(0);
        const command = payload?.tool_input?.command;
        if (typeof command !== 'string' || !command.trim()) process.exit(0);

        startBudget(budgetMs);
        const result = check(command, startState(payload?.cwd));
        if (result) {
            process.stderr.write(`guard-bash: ${result.reason}\n`);
            process.exit(2);
        }
    } catch (err) {
        if (err instanceof OverBudget) {
            process.stderr.write(`guard-bash: ${err.message}\n${GUIDANCE}\n`);
            process.exit(2);
        }
        process.stderr.write(`guard-bash: internal error (${err?.message ?? err}); blocking (fail closed).\n`);
        process.exit(2);
    }
    process.exit(0);
}

/** True when this file is the program being run (also through a symlink); never fails open. */
function isMain() {
    const arg = process.argv[1];
    if (!arg) return false;
    const self = fileURLToPath(import.meta.url);
    if (resolve(arg) === self) return true;
    try {
        return realpathSync(arg) === self;
    } catch {
        // Cannot tell: assume we are the hook if the file is named like it.
        return basename(arg) === 'guard-bash.mjs';
    }
}

if (isMain()) main();
