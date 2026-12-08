/**
 * Phase 4 Human Approval Manager (services/approval-manager.js).
 * Enforces single-use, action-specific approval before irreversible or sensitive browser operations.
 */

import crypto from 'node:crypto';
import { getDomainFromUrl } from './context-manager.js';

const SENSITIVE_SUBMIT_PATTERN = /\b(submit|send|email|message|post|reply|comment|pay|buy|purchase|checkout|order|subscribe|donate|transfer|delete|remove|upload|download|apply|save|register|sign\s*(?:in|up)|log\s*in)\b/i;
const SEARCH_ONLY_PATTERN = /\b(search|find|lookup|filter|query)\b/i;
const FINANCIAL_OR_PAYMENT_PATTERN = /\b(pay|buy|purchase|checkout|order|billing|card|bank|transfer|donate|subscribe)\b/i;
const UPLOAD_DOWNLOAD_PATTERN = /\b(upload|download|export|attachment)\b/i;
const DELETE_OR_MODIFY_PATTERN = /\b(delete|remove|erase|clear|update|modify|edit|save|apply)\b/i;
const MESSAGE_OR_EMAIL_PATTERN = /\b(send|email|mail|message|reply|post|comment)\b/i;

export function createApprovalManager() {
  const pendingApprovals = new Map();

  function classifyConsequences(toolName, args, currentUrl) {
    if (toolName === 'navigate_url') {
      const nextDomain = getDomainFromUrl(args.url);
      const currentDomain = getDomainFromUrl(currentUrl);
      if (nextDomain && currentDomain && nextDomain !== currentDomain) {
        return {
          required: true,
          reason: args.reason || `Navigate away from ${currentDomain} to ${nextDomain}.`,
          consequences: `Leaves ${currentDomain} and loads external site ${nextDomain}.`
        };
      }
      if (FINANCIAL_OR_PAYMENT_PATTERN.test(args.url || '')) {
        return {
          required: true,
          reason: args.reason || 'Navigate to a financial or checkout URL.',
          consequences: 'Opens a payment or account transaction page.'
        };
      }
      return { required: false };
    }

    if (toolName !== 'click_element' && toolName !== 'type_text') {
      return { required: false };
    }

    const label = `${args.target?.text || ''} ${args.reason || ''}`.trim();
    const isSearch = SEARCH_ONLY_PATTERN.test(label) && !SENSITIVE_SUBMIT_PATTERN.test(label);

    if (toolName === 'click_element') {
      if (args.requiresApproval || (args.isFormSubmit && !isSearch) || (SENSITIVE_SUBMIT_PATTERN.test(label) && !isSearch)) {
        let consequences = 'Triggers a state-changing or form submission action on the page.';
        if (FINANCIAL_OR_PAYMENT_PATTERN.test(label)) {
          consequences = 'May initiate a purchase, checkout, or financial transaction.';
        } else if (MESSAGE_OR_EMAIL_PATTERN.test(label)) {
          consequences = 'May send a message, email, or public post.';
        } else if (UPLOAD_DOWNLOAD_PATTERN.test(label)) {
          consequences = 'May upload local data or download a file.';
        } else if (DELETE_OR_MODIFY_PATTERN.test(label)) {
          consequences = 'May permanently delete or modify user data.';
        }

        return {
          required: true,
          reason: args.reason || `Confirm clicking "${args.target?.text || args.target?.elementId}".`,
          consequences
        };
      }
    }

    return { required: false };
  }

  return {
    /**
     * Evaluate whether a validated tool call requires explicit single-action user approval.
     */
    evaluateAction({ taskId, tool, args, currentUrl }) {
      const check = classifyConsequences(tool, args, currentUrl);
      if (!check.required) {
        return null;
      }

      const approvalId = `appr_${crypto.randomBytes(4).toString('hex')}`;
      const record = {
        approvalId,
        taskId,
        tool,
        args,
        requestedAction: `${tool}: ${args.target?.text || args.url || args.target?.elementId || ''}`.trim(),
        targetSite: getDomainFromUrl(args.url || currentUrl) || currentUrl,
        reason: check.reason,
        consequences: check.consequences,
        status: 'pending',
        createdAt: new Date().toISOString()
      };

      pendingApprovals.set(approvalId, record);
      return record;
    },

    /**
     * Resolve a specific pending approval (single-use only).
     */
    resolveApproval({ taskId, approvalId, decision }) {
      const record = pendingApprovals.get(approvalId);
      if (!record || record.taskId !== taskId) {
        return { ok: false, error: 'Matching pending approval not found.' };
      }
      if (record.status !== 'pending') {
        return { ok: false, error: 'Approval has already been resolved.' };
      }
      if (!['approve', 'reject', 'cancel'].includes(decision)) {
        return { ok: false, error: 'decision must be approve, reject, or cancel.' };
      }

      record.status = decision === 'approve' ? 'approved' : decision === 'reject' ? 'rejected' : 'cancelled';
      record.resolvedAt = new Date().toISOString();
      pendingApprovals.delete(approvalId);

      return { ok: true, record };
    }
  };
}
