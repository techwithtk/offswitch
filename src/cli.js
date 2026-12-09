'use strict';

const readline = require('readline');
const { DATA, makeContext, tilde } = require('./agents');
const { audit } = require('./audit');
const { plan, execute } = require('./apply');
const backup = require('./backup');
const render = require('./render');
const { unifiedDiff, formatDiff } = require('./diff');

const VERSION = require('../package.json').version;

const AGENT_ALIASES = {
  claude: 'claude-code',
  'claude-code': 'claude-code',
  claudecode: 'claude-code',
  codex: 'codex',
  'codex-cli': 'codex',
  gemini: 'gemini-cli',
  'gemini-cli': 'gemini-cli',
  cursor: 'cursor',
};

const HELP = `offswitch ${VERSION}
Audit and turn off the default-on telemetry, error reporting, background
model calls and auto-updaters of AI coding agents.

Usage
  offswitch [audit]        Show what is on (read-only). Exit code 1 while
                           anything it can switch off is still on.
  offswitch apply          Turn switches off. Backs up every file first.
  offswitch restore        Put back the latest backup.
  offswitch switches       List every switch with its source link.

Options
  --dry-run                apply/restore: show what would change, write nothing
  --yes, -y                apply/restore: do not ask for confirmation
  --agent <names>          claude, codex, gemini, cursor (comma separated)
  --category <names>       telemetry, reports, background, training, updates
  --include-updates        also count and turn off auto-update switches.
                           Off by default: updates carry security fixes.
  --explain, -v            audit: say what each switch stops and does not stop
  --json                   machine-readable output
  --md                     audit: markdown report card
  --id <backup>            restore: a specific backup (see restore --list)
  --list                   restore: list backups
  --force                  restore: overwrite files changed since the apply
  --no-redact              apply: show full context lines in the diff
  --no-color, --color      colour off / on
  --help, -h   --version

offswitch makes no network calls, never reads credential, token or session
files, and never edits shell profiles.
`;

class UsageError extends Error {}

function parseArgs(argv) {
  const o = { command: null, agents: [], categories: [], flags: {} };
  const takesValue = { '--agent': 'agents', '--agents': 'agents', '--category': 'categories', '--categories': 'categories', '--id': 'id' };
  const bools = {
    '--json': 'json',
    '--md': 'md',
    '--markdown': 'md',
    '--explain': 'explain',
    '-v': 'explain',
    '--verbose': 'explain',
    '--include-updates': 'includeUpdates',
    '--dry-run': 'dryRun',
    '--yes': 'yes',
    '-y': 'yes',
    '--force': 'force',
    '--list': 'list',
    '--no-color': 'noColor',
    '--color': 'color',
    '--no-redact': 'noRedact',
    '--help': 'help',
    '-h': 'help',
    '--version': 'version',
    '-V': 'version',
  };
  for (let k = 0; k < argv.length; k++) {
    let a = argv[k];
    let inline = null;
    if (a.startsWith('--') && a.includes('=')) {
      inline = a.slice(a.indexOf('=') + 1);
      a = a.slice(0, a.indexOf('='));
    }
    if (takesValue[a]) {
      const v = inline !== null ? inline : argv[++k];
      if (v === undefined) throw new UsageError(`${a} needs a value`);
      if (takesValue[a] === 'id') o.flags.id = v;
      else o[takesValue[a]].push(...v.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));
    } else if (bools[a]) {
      o.flags[bools[a]] = true;
    } else if (a.startsWith('-')) {
      throw new UsageError(`Unknown option ${a}`);
    } else if (!o.command) {
      o.command = a;
    } else {
      throw new UsageError(`Unexpected argument ${a}`);
    }
  }
  o.agents = o.agents.map((a) => {
    if (!AGENT_ALIASES[a]) throw new UsageError(`Unknown agent "${a}". Use: claude, codex, gemini, cursor`);
    return AGENT_ALIASES[a];
  });
  const cats = DATA.categories.map((c) => c.id);
  for (const c of o.categories) {
    if (!cats.includes(c)) throw new UsageError(`Unknown category "${c}". Use: ${cats.join(', ')}`);
  }
  return o;
}

function wrap(text, width, indent) {
  const words = text.split(' ');
  const lines = [];
  let line = '';
  for (const w of words) {
    if (line && (line + ' ' + w).length > width) {
      lines.push(indent + line);
      line = w;
    } else {
      line = line ? line + ' ' + w : w;
    }
  }
  if (line) lines.push(indent + line);
  return lines;
}

function ask(question, streams) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: streams.stdin, output: streams.stdout });
    rl.question(question, (answer) => {
      rl.close();
      resolve(/^y(es)?$/i.test(answer.trim()));
    });
  });
}

async function run(argv, overrides) {
  overrides = overrides || {};
  const streams = {
    stdout: overrides.stdout || process.stdout,
    stderr: overrides.stderr || process.stderr,
    stdin: overrides.stdin || process.stdin,
  };
  const out = (s) => streams.stdout.write(s + '\n');
  const err = (s) => streams.stderr.write(s + '\n');

  let args;
  try {
    args = parseArgs(argv);
  } catch (e) {
    err(`offswitch: ${e.message}`);
    err('Run offswitch --help for usage.');
    return 2;
  }
  const f = args.flags;
  if (f.help || args.command === 'help') {
    out(HELP);
    return 0;
  }
  if (f.version) {
    out(VERSION);
    return 0;
  }

  const ctx = makeContext(overrides);
  const env = ctx.env;
  let color = Boolean(streams.stdout.isTTY);
  if (env.FORCE_COLOR && env.FORCE_COLOR !== '0') color = true;
  if (env.NO_COLOR) color = false;
  if (f.color) color = true;
  if (f.noColor) color = false;
  const width = streams.stdout.columns || 100;
  const c = render.painter(color);
  const opts = { agents: args.agents, categories: args.categories, includeUpdates: Boolean(f.includeUpdates) };
  const command = args.command || 'audit';

  try {
    if (command === 'audit') {
      const result = audit(ctx, opts);
      if (f.json) out(JSON.stringify(result, null, 2));
      else if (f.md) out(render.markdown(result));
      else out('\n' + render.card(result, { color, width, explain: f.explain }));
      return result.exitCode;
    }

    if (command === 'switches' || command === 'list') {
      if (f.json) out(JSON.stringify(DATA, null, 2));
      else out(render.switchTable({ color }));
      return 0;
    }

    if (command === 'apply') {
      const p = plan(ctx, opts);
      if (f.json && f.dryRun) {
        out(
          JSON.stringify(
            {
              dryRun: true,
              files: p.files.map((x) => ({
                agent: x.agent.id,
                path: x.path,
                existed: x.existed,
                switches: x.changes.map((sw) => sw.id),
                diff: formatDiff(unifiedDiff(x.before, x.after, x.label, { redact: !f.noRedact })),
              })),
              blocked: p.blocked.map((b) => ({ switch: b.sw.id, reason: b.reason })),
              skippedUpdates: p.skippedUpdates.map((s) => s.sw.id),
              manual: p.manual.map((m) => ({ switch: m.sw.id, url: m.sw.manual.url })),
            },
            null,
            2
          )
        );
        return 0;
      }

      out('');
      out('  ' + c.bold('offswitch apply') + c.dim(f.dryRun ? '  (dry run: nothing will be written)' : ''));
      const paintDiff = (kind, s) => {
        if (kind === '+') return c.green(s);
        if (kind === '-') return c.red(s);
        if (kind === 'hunk') return c.cyan(s);
        if (kind === 'meta') return c.bold(s);
        return c.dim(s);
      };
      for (const file of p.files) {
        out('');
        out('  ' + c.bold(file.label) + c.dim(file.existed ? '' : '  (new file)') + c.dim(`  ${file.changes.length} ${file.changes.length === 1 ? 'switch' : 'switches'} to turn off`));
        for (const sw of file.changes) {
          out('    ' + c.green('✓ ') + sw.title + c.dim('  ' + sw.mechanism));
          if (sw.sideEffects) for (const l of wrap('Side effect: ' + sw.sideEffects, Math.min(width, 100) - 10, '        ')) out(c.yellow(l));
        }
        out('');
        out(
          formatDiff(unifiedDiff(file.before, file.after, file.label, { redact: !f.noRedact }), paintDiff)
            .split('\n')
            .map((l) => '    ' + l)
            .join('\n')
        );
      }
      if (p.blocked.length) {
        out('');
        out('  ' + c.yellow('Could not change:'));
        for (const b of p.blocked) out(`    ${b.agent.name}: ${b.sw.title} — ${b.reason}`);
      }
      if (p.skippedUpdates.length) {
        out('');
        out('  ' + c.bold('Auto-update left on') + c.dim(` (${p.skippedUpdates.map((s) => s.agent.name).join(', ')})`));
        for (const l of wrap('Turning off updates delays security fixes, so offswitch does not do it unless you ask. To include these switches, add --include-updates.', Math.min(width, 100) - 8, '    ')) out(c.dim(l));
      }
      if (p.manual.length) {
        out('');
        out('  ' + c.bold('Check by hand') + c.dim("  (settings on the vendor's side; offswitch cannot read or change them)"));
        for (const m of p.manual) {
          out(`    ${m.agent.name}: ${m.sw.title}`);
          for (const l of wrap(m.sw.manual.steps, Math.min(width, 100) - 10, '      ')) out(c.dim(l));
          out(c.dim('      ' + m.sw.manual.url));
        }
      }
      if (!p.files.length) {
        out('');
        out('  ' + (p.blocked.length ? c.yellow('Nothing was changed.') : c.green('Nothing to change: every selected switch is already off.')));
        out('');
        return p.blocked.length ? 1 : 0;
      }
      if (f.dryRun) {
        out('');
        out('  ' + c.dim('Dry run: nothing was written. Run without --dry-run to apply.'));
        out('');
        return 0;
      }
      if (!f.yes) {
        if (!streams.stdin.isTTY) {
          err('offswitch: not writing without confirmation. Re-run with --yes, or use --dry-run to preview.');
          return 2;
        }
        out('');
        const ok = await ask(`  Write ${p.files.length} ${p.files.length === 1 ? 'file' : 'files'}? A backup is made first. [y/N] `, streams);
        if (!ok) {
          out('  Nothing was written.');
          return 0;
        }
      }
      const record = execute(ctx, p);
      out('');
      out('  ' + c.green(`Done. ${p.files.length} ${p.files.length === 1 ? 'file' : 'files'} changed.`) + c.dim(`  Backup: ${tilde(backup.root(ctx), ctx)}/${record.id}`));
      out('  ' + c.dim('Undo with: ') + c.cyan('npx offswitch restore'));
      out('  ' + c.dim('Restart any running agent session so it picks up the change.'));
      const after = audit(ctx, opts);
      out('\n' + render.card(after, { color, width, title: 'after apply' }));
      return p.blocked.length ? 1 : 0;
    }

    if (command === 'restore') {
      const all = backup.list(ctx);
      if (f.list) {
        if (f.json) {
          out(JSON.stringify(all, null, 2));
          return 0;
        }
        if (!all.length) {
          out('No backups yet.');
          return 0;
        }
        out('');
        for (const r of all) {
          out(`  ${c.bold(r.id)}  ${c.dim(r.createdAt)}${r.restoredAt ? c.dim('  restored ' + r.restoredAt) : ''}`);
          for (const e of r.files) out(c.dim(`    ${tilde(e.path, ctx)}  ${e.existed ? '' : '(file did not exist before)'}`));
        }
        out('');
        return 0;
      }
      if (!all.length) {
        err('offswitch: no backups found. Nothing to restore.');
        return 2;
      }
      const preview = backup.restore(ctx, f.id, { force: f.force, dryRun: true });
      const pending = preview.results.filter((r) => r.status === 'would-restore' || r.status === 'would-remove');
      out('');
      out('  ' + c.bold('offswitch restore') + c.dim(`  backup ${preview.record.id}` + (f.dryRun ? '  (dry run)' : '')));
      const describe = (r) => {
        const label = tilde(r.path, ctx);
        if (r.status === 'already') return `    ${c.dim('= ' + label + '  already matches the backup')}`;
        if (r.status === 'changed') return `    ${c.yellow('! ' + label)}  changed since the apply; re-run with --force to overwrite it`;
        if (r.status === 'would-restore' || r.status === 'restored') return `    ${c.green('✓ ' + label)}  ${r.status === 'restored' ? 'restored' : 'will be restored'}`;
        return `    ${c.green('✓ ' + label)}  ${r.status === 'removed' ? 'removed' : 'will be removed'} (it did not exist before)`;
      };
      const changed = preview.results.some((r) => r.status === 'changed');
      if (f.dryRun || !pending.length) {
        for (const r of preview.results) out(describe(r));
        out('');
        return changed ? 1 : 0;
      }
      if (!f.yes) {
        for (const r of preview.results) out(describe(r));
        if (!streams.stdin.isTTY) {
          err('offswitch: not writing without confirmation. Re-run with --yes.');
          return 2;
        }
        const ok = await ask(`  Restore ${pending.length} ${pending.length === 1 ? 'file' : 'files'}? [y/N] `, streams);
        if (!ok) {
          out('  Nothing was written.');
          return 0;
        }
      }
      const done = backup.restore(ctx, f.id, { force: f.force });
      for (const r of done.results) out(describe(r));
      out('');
      return changed ? 1 : 0;
    }

    err(`offswitch: unknown command "${command}"`);
    err('Run offswitch --help for usage.');
    return 2;
  } catch (e) {
    err(`offswitch: ${e.message}`);
    return 2;
  }
}

module.exports = { run, parseArgs, HELP };
