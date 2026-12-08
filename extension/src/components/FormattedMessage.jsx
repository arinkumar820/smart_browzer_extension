import React from 'react';

function renderInline(text) {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={i} className="font-semibold text-white">{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return <code key={i} className="rounded bg-slate-800 px-1 py-0.5 text-[11px] text-sky-300">{part.slice(1, -1)}</code>;
    }
    return part;
  });
}

export default function FormattedMessage({ text }) {
  return (
    <div className="space-y-1">
      {String(text || '').split('\n').map((line, i) => {
        const t = line.trim();
        if (!t) return <div key={i} className="h-1" />;
        if (/^#{1,3}\s+/.test(t)) {
          return (
            <h3 key={i} className="pt-1 text-[13px] font-semibold text-sky-300">
              {renderInline(t.replace(/^#{1,3}\s+/, ''))}
            </h3>
          );
        }
        if (/^[-*]\s+/.test(t)) {
          return (
            <div key={i} className="flex gap-1.5 pl-1">
              <span className="text-sky-400">•</span>
              <span>{renderInline(t.replace(/^[-*]\s+/, ''))}</span>
            </div>
          );
        }
        return <p key={i}>{renderInline(t)}</p>;
      })}
    </div>
  );
}
