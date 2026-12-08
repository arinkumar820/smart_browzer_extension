import React from 'react';

export default function ApprovalDialog({ approval, onApprove, onReject, onCancel }) {
  if (!approval) return null;

  return (
    <div className="rounded-xl border border-amber-600/70 bg-amber-950/60 p-3 text-xs">
      <p className="font-semibold text-amber-200">Human Approval Required</p>

      <div className="mt-2 space-y-1 text-[11px] text-amber-100">
        <p>
          <span className="font-medium text-amber-300">Requested Action:</span>{' '}
          <span className="font-mono">{approval.requestedAction}</span>
        </p>
        <p>
          <span className="font-medium text-amber-300">Target Website:</span> {approval.targetSite}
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
          className="rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500"
        >
          Approve
        </button>
        <button
          type="button"
          onClick={() => onReject(approval.approvalId)}
          className="rounded border border-slate-600 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
        >
          Reject
        </button>
        <button
          type="button"
          onClick={() => onCancel(approval.approvalId)}
          className="rounded bg-rose-700 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-rose-600"
        >
          Cancel Task
        </button>
      </div>
    </div>
  );
}
