'use strict';
// The report card: terminal, markdown and JSON.

const { DATA } = require('./agents');

const CATEGORY_SHORT = {
  telemetry: 'Telemetry',
  reports: 'Reports',
  background: 'Background',
  training: 'Training',
  updates: 'Updates',
};

function painter(useColor) {
  const wrap = (open, close) => (s) => (useColor ? `\u001b[${open}m${s}\u001b[${close}m` : s);
  return {
    bold: wrap('1', '22'),
    dim: wrap('2', '22'),
    red: wrap('31', '39'),
    green: wrap('32', '39'),
    yellow: wrap('33', '39'),
    cyan: wrap('36', '39'),
    onRed: wrap('1;97;41', '0'),
    onGreen: wrap('1;30;42', '0'),
    onYellow: wrap('1;30;43', '0'),
    onGrey: wrap('1;97;100', '0'),
  };
}

function visibleLength(s) {
  return s.replace(/\u001b\[[0-9;]*m/g, '').length;
}

function padEnd(s, width) {
  const len = visibleLength(s);
  return len >= width ? s : s + ' '.repeat(width - len);
}

function truncate(s, width) {
  if (width <= 0) return '';
  return s.length <= width ? s : s.slice(0, Math.max(0, width - 1)) + '…';
}

function badge(sw, c) {
  if (sw.state === 'manual') return c.onYellow(' CHECK ');
  if (sw.state === 'unknown') return c.onGrey('   ?   ');
  if (sw.state === 'off') return c.onGreen('  OFF  ');
  if (!sw.counts) return c.onGrey(' ON *  ');
  return c.onRed('  ON   ');
}

function stateWord(sw) {
  if (sw.state === 'manual') return 'MANUAL';
  if (sw.state === 'unknown') return 'UNKNOWN';
  if (sw.state === 'off') return 'OFF';
  return sw.counts ? 'ON' : 'ON (left on by design)';
}

// Break words into lines no longer than `limit`. A single word longer than
// the limit keeps its own line; nothing is ever cut.
function fillWords(text, limit) {
  const out = [];
  let current = '';
  for (const word of String(text).split(' ').filter(Boolean)) {
    if (current && (current + ' ' + word).length > limit) {
      out.push(current);
      current = word;
    } else {
      current = current ? current + ' ' + word : word;
    }
  }
  if (current) out.push(current);
  return out;
}

const LEFT_ON_LONG = 'left on: updates carry security fixes';
const LEFT_ON_SHORT = 'left on by design';

function noteFor(sw) {
  if (sw.state === 'manual') return sw.manual.short || sw.manual.url.replace(/^https?:\/\//, '');
  if (sw.state === 'unknown') return sw.why;
  if (sw.state === 'off') return sw.why;
  if (!sw.counts) return LEFT_ON_LONG;
  if (sw.source !== 'default') return sw.why;
  return '';
}

function gradeColor(grade, c) {
  if (grade === 'A' || grade === 'B') return c.green;
  if (grade === 'C') return c.yellow;
  if (grade === '-') return c.dim;
  return c.red;
}

function headline(result) {
  const s = result.summary;
  const parts = [];
  if (result.counted === 0) return 'no switches to check';
  parts.push(`${s.off} of ${result.counted} ${result.counted === 1 ? 'switch' : 'switches'} off`);
  if (s.on) parts.push(`${s.on} still on`);
  if (s.unknown) parts.push(`${s.unknown} unknown`);
  return parts.join(' · ');
}

function subline(result) {
  const s = result.summary;
  const parts = [];
  if (s.manual) parts.push(`${s.manual} to check by hand`);
  if (s.updatesOn) parts.push(`${s.updatesOn} auto-update ${s.updatesOn === 1 ? 'switch' : 'switches'} left on by design`);
  return parts.join(' · ');
}

function card(result, opts) {
  opts = opts || {};
  const c = painter(Boolean(opts.color));
  const width = Math.max(72, Math.min(opts.width || 100, 100));
  const inner = width - 4;
  const lines = [];
  const push = (s) => lines.push(s === '' ? '' : '  ' + s);

  const title = c.bold('offswitch') + c.dim(` ${result.version}`);
  const tag = opts.title || 'what your coding agents leave switched on';
  push(padEnd(title, inner - tag.length) + c.dim(tag));
  push('');

  const g = gradeColor(result.grade, c);
  push(g('┌───────┐'));
  push(g('│') + '   ' + c.bold(g(result.grade)) + '   ' + g('│') + '   ' + c.bold(headline(result)));
  // The line beside the bottom of the box breaks at a separator when the
  // terminal is narrow; the rest continues under it.
  const subRoom = inner - 12;
  const subLines = [];
  let subCurrent = '';
  for (const part of subline(result).split(' · ')) {
    if (subCurrent && (subCurrent + ' · ' + part).length > subRoom) {
      subLines.push(subCurrent);
      subCurrent = part;
    } else {
      subCurrent = subCurrent ? subCurrent + ' · ' + part : part;
    }
  }
  if (subCurrent) subLines.push(subCurrent);
  push(g('└───────┘') + '   ' + c.dim(subLines[0] || ''));
  for (const extra of subLines.slice(1)) push(' '.repeat(12) + c.dim(extra));

  const missing = [];
  // One title column for the whole card, so every agent lines up.
  const allTitles = result.agents.flatMap((a) => a.switches.map((s) => s.title.length));
  const titleWidth = Math.min(34, Math.max(10, ...allTitles));
  for (const agent of result.agents) {
    if (!agent.detected) {
      missing.push(agent.name);
      continue;
    }
    push('');
    const left = c.bold(agent.name) + (agent.version ? c.dim(' ' + agent.version) : '');
    const right = agent.configLabel ? agent.configLabel : 'guide only';
    push(padEnd(left, inner - right.length) + c.dim(right));
    push(c.dim('─'.repeat(inner)));
    if (agent.configError) for (const l of fillWords(`Could not parse ${agent.configLabel}: ${agent.configError}`, inner)) push(c.yellow(l));
    for (const sw of agent.switches) {
      const cat = padEnd(CATEGORY_SHORT[sw.category] || sw.category, 10);
      const head = badge(sw, c) + '  ' + c.dim(cat) + ' ' + padEnd(truncate(sw.title, titleWidth), titleWidth);
      const room = inner - visibleLength(head) - 2;
      // The reason sits beside the title when all of it fits there. Otherwise
      // it goes on its own line underneath. It is never cut.
      let text = noteFor(sw);
      if (text === LEFT_ON_LONG && text.length > room) text = LEFT_ON_SHORT;
      if (!text) {
        push(head);
      } else if (text.length <= room) {
        push(head + '  ' + c.dim(text));
      } else {
        push(head);
        for (const extra of fillWords(text, Math.max(20, inner - 9))) push(' '.repeat(9) + c.dim(extra));
      }
      if (opts.explain) {
        const indent = ' '.repeat(9);
        const wrapText = (label, text) => {
          if (!text) return;
          const words = (label + text).split(' ');
          let line = '';
          for (const w of words) {
            if ((line + ' ' + w).trim().length > inner - indent.length) {
              push(indent + c.dim(line));
              line = w;
            } else {
              line = (line + ' ' + w).trim();
            }
          }
          if (line) push(indent + c.dim(line));
        };
        wrapText('How: ', sw.mechanism);
        wrapText('Stops: ', sw.does);
        wrapText('Does not: ', sw.doesNot);
        wrapText('Side effects: ', sw.sideEffects);
        if (sw.manual) wrapText('Do it: ', sw.manual.steps);
        wrapText('Source: ', sw.docs.join('  '));
        push('');
      }
    }
    if (opts.explain) {
      // The limits of what was read for this agent, in the vendor-neutral words of the data file.
      for (const note of agent.notes) {
        let line = '';
        for (const word of ('Note: ' + note).split(' ')) {
          if (line && (line + ' ' + word).length > inner - 2) {
            push(c.dim(line));
            line = '  ' + word;
          } else {
            line = line ? line + ' ' + word : word;
          }
        }
        if (line) push(c.dim(line));
      }
    }
    if (agent.newerThanVerified) {
      for (const l of fillWords(`Your version is newer than the one these switches were verified against (${agent.verifiedVersion}).`, inner)) push(c.dim(l));
    }
  }

  if (missing.length) {
    push('');
    push(c.dim(`Not found on this machine: ${missing.join(', ')}`));
  }

  const s = result.summary;
  if (opts.footer !== false) {
    push('');
    if (result.counted === 0 && !s.manual) {
      push(c.dim('No supported coding agent was found.'));
    } else if (s.on) {
      const oneLine = 'Turn them off:  npx offswitch apply      preview first: npx offswitch apply --dry-run';
      if (oneLine.length <= inner) {
        push(c.bold('Turn them off:  ') + c.cyan('npx offswitch apply') + c.dim('      preview first: ') + c.cyan('npx offswitch apply --dry-run'));
      } else {
        push(c.bold('Turn them off:  ') + c.cyan('npx offswitch apply'));
        push(c.dim('Preview first:  ') + c.cyan('npx offswitch apply --dry-run'));
      }
    } else if (s.unknown) {
      push(c.yellow('Fix the settings file that could not be parsed, then run offswitch again.'));
    } else if (result.counted === 0) {
      push(c.dim('Nothing here that offswitch can switch off by itself.'));
    } else {
      push(c.green(result.counted === 1 ? 'The 1 switch is off.' : `All ${result.counted} switches are off.`));
    }
    const legend = (label, text) => {
      const lines = fillWords(text, Math.max(20, inner - label.length));
      lines.forEach((l, i) => push(c.dim((i === 0 ? label : ' '.repeat(label.length)) + l)));
    };
    if (s.manual) legend('CHECK = ', "a setting on the vendor's side. See each with: npx offswitch --explain");
    if (s.updatesOn) legend('ON *  = ', 'auto-update, left on: updates carry security fixes. To include it: --include-updates');
  }
  lines.push('');
  return lines.join('\n');
}

function mdEscape(s) {
  return String(s).replace(/\|/g, '\\|');
}

function markdown(result) {
  const out = [];
  out.push(`# offswitch report: grade ${result.grade}`);
  out.push('');
  out.push(`${headline(result)}${subline(result) ? ' · ' + subline(result) : ''}.`);
  out.push('');
  for (const agent of result.agents) {
    if (!agent.detected) continue;
    out.push(`## ${agent.name}${agent.version ? ' ' + agent.version : ''}`);
    out.push('');
    out.push('| Status | Category | Switch | Detail |');
    out.push('| --- | --- | --- | --- |');
    for (const sw of agent.switches) {
      const detail = sw.state === 'manual' ? `[${sw.manual.url.replace(/^https?:\/\//, '')}](${sw.manual.url})` : mdEscape(sw.why);
      out.push(`| ${stateWord(sw)} | ${CATEGORY_SHORT[sw.category]} | ${mdEscape(sw.title)} | ${detail} |`);
    }
    out.push('');
  }
  const missing = result.agents.filter((a) => !a.detected).map((a) => a.name);
  if (missing.length) {
    out.push(`Not found on this machine: ${missing.join(', ')}.`);
    out.push('');
  }
  out.push(`Made with offswitch ${result.version}. Switch data verified against vendor docs on ${result.dataVerifiedOn}.`);
  out.push('');
  return out.join('\n');
}

// The full switch table, for `offswitch switches`.
function switchTable(opts) {
  const c = painter(Boolean(opts && opts.color));
  const lines = [''];
  for (const agent of DATA.agents) {
    lines.push('  ' + c.bold(agent.name) + c.dim(agent.verifiedVersion ? `  verified against ${agent.verifiedVersion}` : '  guide only'));
    for (const sw of DATA.switches.filter((x) => x.agent === agent.id)) {
      lines.push('    ' + c.cyan(sw.id) + c.dim(`  [${CATEGORY_SHORT[sw.category]}]`));
      lines.push('      ' + sw.mechanism);
      lines.push('      ' + c.dim('Stops: ') + sw.does);
      lines.push('      ' + c.dim('Does not: ') + sw.doesNot);
      if (sw.sideEffects) lines.push('      ' + c.dim('Side effects: ') + sw.sideEffects);
      lines.push('      ' + c.dim(`Source (checked ${sw.verified}): `) + [sw.source, sw.source2].filter(Boolean).join('  '));
      lines.push('');
    }
  }
  return lines.join('\n');
}

module.exports = { card, markdown, switchTable, painter, CATEGORY_SHORT, visibleLength };
