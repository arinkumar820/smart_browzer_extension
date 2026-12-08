/**
 * Phase 4 Error Recovery Manager (services/recovery-manager.js).
 * Classifies failures and determines safe retry, fallback, replan, or abort strategies.
 */

export const FAILURE_CATEGORIES = {
  ELEMENT_NOT_FOUND: 'element_not_found',
  NAVIGATION_FAILURE: 'navigation_failure',
  PAGE_LOAD_TIMEOUT: 'page_load_timeout',
  UNEXPECTED_PAGE_STATE: 'unexpected_page_state',
  CLOSED_TAB: 'closed_tab',
  INVALID_MODEL_RESPONSE: 'invalid_model_response',
  ACTION_EXECUTION_FAILURE: 'action_execution_failure',
  INSUFFICIENT_INFORMATION: 'insufficient_information',
  CONTEXT_SIZE_EXCEEDED: 'context_size_exceeded'
};

export function classifyFailure({ error = '', errorCode = '' } = {}) {
  const msg = String(error || '');
  const code = String(errorCode || '');

  if (code === 'MALFORMED_MODEL_ACTION' || code === 'INVALID_ACTION_PARAMS' || /valid json/i.test(msg)) {
    return FAILURE_CATEGORIES.INVALID_MODEL_RESPONSE;
  }
  if (/context length|too long|token/i.test(msg)) {
    return FAILURE_CATEGORIES.CONTEXT_SIZE_EXCEEDED;
  }
  if (/closed|no tab with id/i.test(msg)) {
    return FAILURE_CATEGORIES.CLOSED_TAB;
  }
  if (/timed out|timeout/i.test(msg)) {
    return FAILURE_CATEGORIES.PAGE_LOAD_TIMEOUT;
  }
  if (/navigation|net::err|err_name_not_resolved|err_connection/i.test(msg)) {
    return FAILURE_CATEGORIES.NAVIGATION_FAILURE;
  }
  if (code === 'INVALID_TARGET' || /not found|no longer visible|not present|missing/i.test(msg)) {
    return FAILURE_CATEGORIES.ELEMENT_NOT_FOUND;
  }
  if (/insufficient|empty|no readable/i.test(msg)) {
    return FAILURE_CATEGORIES.INSUFFICIENT_INFORMATION;
  }
  if (/unexpected|state/i.test(msg)) {
    return FAILURE_CATEGORIES.UNEXPECTED_PAGE_STATE;
  }
  return FAILURE_CATEGORIES.ACTION_EXECUTION_FAILURE;
}

export function createRecoveryManager({ maxRetries = 3 } = {}) {
  return {
    /**
     * Decide recovery strategy based on failure category and remaining retry budget.
     */
    assessFailure({ error, errorCode, tool, retriesUsed = 0 }) {
      const category = classifyFailure({ error, errorCode });

      if (retriesUsed >= maxRetries) {
        return {
          category,
          recoverable: false,
          strategy: 'abort',
          hint: `Exceeded maximum recovery limit (${maxRetries} retries) after ${category}: ${error}`
        };
      }

      switch (category) {
        case FAILURE_CATEGORIES.ELEMENT_NOT_FOUND:
        case FAILURE_CATEGORIES.UNEXPECTED_PAGE_STATE:
          return {
            category,
            recoverable: true,
            strategy: retriesUsed >= 1 ? 'replan' : 'retry',
            hint: `Target element or expected state was missing (${error}). Collect a fresh observation, scroll if needed, or choose an alternative element.`
          };

        case FAILURE_CATEGORIES.INSUFFICIENT_INFORMATION:
          return {
            category,
            recoverable: true,
            strategy: 'replan',
            hint: 'DOM text was insufficient. Capture a screenshot or scroll/extract from another section.'
          };

        case FAILURE_CATEGORIES.CONTEXT_SIZE_EXCEEDED:
          return {
            category,
            recoverable: true,
            strategy: 'retry',
            hint: 'Prompt exceeded context size. Retry with a compact observation budget.'
          };

        case FAILURE_CATEGORIES.INVALID_MODEL_RESPONSE:
          return {
            category,
            recoverable: true,
            strategy: 'retry',
            hint: 'Model returned malformed JSON or invalid parameters. Retry with strict tool JSON reminder.'
          };

        case FAILURE_CATEGORIES.PAGE_LOAD_TIMEOUT:
          return {
            category,
            recoverable: true,
            strategy: retriesUsed >= 1 ? 'replan' : 'retry',
            hint: 'Page load timed out. Re-observe the current page or use an alternative route.'
          };

        case FAILURE_CATEGORIES.NAVIGATION_FAILURE:
        case FAILURE_CATEGORIES.CLOSED_TAB:
          return {
            category,
            recoverable: true,
            strategy: 'replan',
            hint: `Navigation or tab access failed (${error}). Replan using remaining open tabs or another link.`
          };

        default:
          return {
            category,
            recoverable: true,
            strategy: retriesUsed >= 1 ? 'replan' : 'retry',
            hint: `Action "${tool || 'unknown'}" failed (${error}). Re-observe and try an alternative step.`
          };
      }
    }
  };
}
