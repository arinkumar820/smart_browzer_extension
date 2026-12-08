import React from 'react';

function renderInline(text) {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={i} className="font-semibold text-white">{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code key={i} className="rounded bg-white/10 px-1 py-0.5 font-mono text-[11px] text-sky-300">
          {part.slice(1, -1)}
        </code>
      );
    }
    return part;
  });
}

function isTableRow(line) {
  const t = line.trim();
  return t.startsWith('|') && t.endsWith('|') && t.includes('|');
}

function isSeparatorRow(line) {
  return /^\|(?:\s*:?-+:?\s*\|)+$/.test(line.trim());
}

function parseCells(line) {
  return line.trim().slice(1, -1).split('|').map((c) => c.trim());
}

export default function FormattedMessage({ text }) {
  const lines = String(text || '').split('\n');
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    if (isTableRow(lines[i])) {
      const tableLines = [];
      while (i < lines.length && isTableRow(lines[i])) {
        tableLines.push(lines[i]);
        i += 1;
      }
      const dataRows = tableLines.filter((l) => !isSeparatorRow(l)).map(parseCells);
      if (dataRows.length > 0) {
        blocks.push({ type: 'table', header: dataRows[0], rows: dataRows.slice(1) });
      }
      continue;
    }

    blocks.push({ type: 'line', text: lines[i] });
    i += 1;
  }

  return (
    <div className="space-y-1.5 text-[12.5px] leading-relaxed text-zinc-200">
      {blocks.map((block, idx) => {
        if (block.type === 'table') {
          return (
            <div key={idx} className="my-1.5 overflow-x-auto rounded-lg border border-white/10 bg-zinc-950/60">
              <table className="w-full border-collapse text-left text-[11px]">
                <thead>
                  <tr className="border-b border-white/10 bg-white/[0.04]">
                    {block.header.map((cell, ci) => (
                      <th key={ci} className="px-2 py-1.5 font-semibold text-zinc-100">
                        {renderInline(cell)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {block.rows.map((row, ri) => (
                    <tr key={ri} className="border-b border-white/5 last:border-b-0">
                      {row.map((cell, ci) => (
                        <td key={ci} className="px-2 py-1.5 text-zinc-300 align-top">
                          {renderInline(cell)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }

        const t = block.text.trim();
        if (!t) return <div key={idx} className="h-1" />;
        if (/^#{1,3}\s+/.test(t)) {
          return (
            <h3 key={idx} className="pt-1.5 text-[13px] font-semibold tracking-tight text-sky-300">
              {renderInline(t.replace(/^#{1,3}\s+/, ''))}
            </h3>
          );
        }
        if (/^[-*]\s+/.test(t)) {
          return (
            <div key={idx} className="flex gap-2 pl-0.5">
              <span className="mt-[2px] text-sky-400">•</span>
              <span className="flex-1">{renderInline(t.replace(/^[-*]\s+/, ''))}</span>
            </div>
          );
        }
        return <p key={idx}>{renderInline(t)}</p>;
      })}
    </div>
  );
}
