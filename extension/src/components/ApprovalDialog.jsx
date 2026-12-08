import React from 'react';

export default function ApprovalDialog({ approval, onApprove, onReject, onCancel }) {
  if (!approval) return null;

  return (
    <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
      <p className="font-semibold text-amber-200">Human Approval Required</p>

      <div className="mt-2 space-y-1 text-[11px] text-amber-100/90">
        <p>
          <span className="font-medium text-amber-300">Action:</span>{' '}
          <span className="font-mono">{approval.requestedAction}</span>
        </p>
        <p>
          <span className="font-medium text-amber-300">Site:</span> {approval.targetSite}
        </p>
        <p>
          <span className="font-medium text-amber-300">Reason:</span> {approval.reason}
        </p>
        <p>
          <span className="font-medium text-amber-300">Consequences:</span> {approval.consequences}
        </p>
      </div>

      <div className="mt-2.5 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => onApprove(approval.approvalId)}
          className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500"
        >
          Approve
        </button>
        <button
          type="button"
          onClick={() => onReject(approval.approvalId)}
          className="rounded-lg border border-white/10 bg-zinc-800 px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:bg-zinc-700"
        >
          Reject
        </button>
        <button
          type="button"
          onClick={() => onCancel(approval.approvalId)}
          className="rounded-lg bg-rose-700 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-rose-600"
        >
          Cancel Task
        </button>
      </div>
    </div>
  );
}
