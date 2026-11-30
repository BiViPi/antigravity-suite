(() => {
  if (!window.electronNative && !document.querySelector('.agy-shell')) {
    return;
  }

  // Clean up any prior hot-reloaded instance first.
  if (typeof window.__ANTIGRAVITY_REMOVE_POWERTOOLS__ === 'function') {
    try { window.__ANTIGRAVITY_REMOVE_POWERTOOLS__(); } catch (e) {}
  }

  const PT_STYLE_ID = 'agy-powertools-style';
  const PT_SIDEBAR_BTN_ID = 'agy-pt-sidebar-btn';
  const PT_COMPOSER_BAR_CLASS = 'agy-pt-composer-bar';
  const PT_CONTEXT_POPOVER_ID = 'agy-pt-context-popover';
  const PT_DASH_ID = 'agy-pt-dashboard-overlay';
  const PT_TOAST_ID = 'agy-pt-toast';

  const STORAGE_KEYS = {
    composerStats: 'agy_pt_composer_stats_v1',
    compactLayout: 'agy_pt_compact_layout_v1',
    toolAutoCollapse: 'agy_pt_tool_autocollapse_v1',
    branchAndEdit: 'agy_pt_branch_edit_v1',
  };

  function readBoolPref(key, configKey, fallback) {
    const ls = localStorage.getItem(key);
    if (ls !== null) return ls !== 'false' && ls !== '0';
    const init = window.__AGY_INITIAL_CONFIG__ || {};
    if (typeof init[configKey] === 'boolean') return init[configKey];
    return fallback;
  }

  function getPrefs() {
    return {
      composerStats: readBoolPref(STORAGE_KEYS.composerStats, 'ptComposerStats', true),
      compactLayout: readBoolPref(STORAGE_KEYS.compactLayout, 'ptCompactLayout', true),
      toolAutoCollapse: readBoolPref(STORAGE_KEYS.toolAutoCollapse, 'ptToolAutoCollapse', true),
      branchAndEdit: readBoolPref(STORAGE_KEYS.branchAndEdit, 'ptBranchAndEdit', true),
    };
  }

  function savePref(prefKey, storageKey, configKey, val) {
    const boolVal = Boolean(val);
    localStorage.setItem(storageKey, boolVal ? 'true' : 'false');
    if (typeof window.agySaveThemeConfig === 'function') {
      try {
        window.agySaveThemeConfig(JSON.stringify({ [configKey]: boolVal }));
      } catch (e) {}
    }
    applyCompactClass();
    scheduleSync();
  }

  function escHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtTokens(n) {
    const num = Number(n) || 0;
    if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
    if (num >= 1_000) return `${(num / 1_000).toFixed(1)}k`;
    return String(Math.round(num));
  }

  function fmtCost(usd) {
    if (usd == null || !Number.isFinite(usd)) return '--';
    if (usd < 0.01 && usd > 0) return `$${usd.toFixed(4)}`;
    return `$${usd.toFixed(2)}`;
  }

  function fmtDuration(ms) {
    if (ms == null || !Number.isFinite(ms) || ms < 0) return '--';
    if (ms < 1000) return `${Math.round(ms)}ms`;
    const sec = ms / 1000;
    if (sec < 60) return `${sec.toFixed(1)}s`;
    const m = Math.floor(sec / 60);
    const s = Math.round(sec % 60);
    return `${m}m ${s}s`;
  }

  function fmtDateTime(ms) {
    if (!ms || !Number.isFinite(ms)) return '--';
    try {
      const d = new Date(ms);
      return `${d.toLocaleDateString()} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
    } catch (e) {
      return '--';
    }
  }

  function showToast(msg, tone = 'info') {
    let el = document.getElementById(PT_TOAST_ID);
    if (!el) {
      el = document.createElement('div');
      el.id = PT_TOAST_ID;
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.dataset.tone = tone;
    el.classList.add('agy-pt-toast-show');
    if (window.__AGY_PT_TOAST_TIMER__) clearTimeout(window.__AGY_PT_TOAST_TIMER__);
    window.__AGY_PT_TOAST_TIMER__ = setTimeout(() => {
      el.classList.remove('agy-pt-toast-show');
    }, 2600);
  }

  function currentConversationId() {
    const m = String(location.pathname || '').match(/^\/c\/([a-zA-Z0-9][a-zA-Z0-9_-]{0,127})(?:\/|$)/);
    return m ? m[1] : '';
  }

  // ---- Scoped CSS ----
  function ensureStyles() {
    if (document.getElementById(PT_STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = PT_STYLE_ID;
    style.textContent = `
      /* Compact conversation layout */
      html[data-agy-compact="1"] [data-testid="agent-response"] { line-height: 1.42 !important; }
      html[data-agy-compact="1"] [data-testid="agent-response"] :is([data-markdown-root], p, li, pre, code, .text-base) { line-height: 1.42 !important; }
      html[data-agy-compact="1"] [data-testid="agent-response"] [data-markdown-root] p { margin-block: 5px !important; }
      html[data-agy-compact="1"] [data-testid="agent-response"] [data-markdown-root] li { margin-block: 2px !important; }
      html[data-agy-compact="1"] [data-testid="agent-response"] [data-markdown-root] :is(h1, h2, h3, h4, h5, h6) { margin-top: 10px !important; margin-bottom: 4px !important; line-height: 1.35 !important; }
      html[data-agy-compact="1"] [data-testid="user-input-step"] { padding-top: 0.65rem !important; }

      .agy-pt-bolt-icon {
        color: var(--agy-pt-bolt, #facc15) !important;
        fill: rgba(250, 204, 21, 0.24);
        filter: drop-shadow(0 0 6px rgba(250, 204, 21, 0.55));
        flex-shrink: 0;
      }

      /* Composer Telemetry Bar */
      .${PT_COMPOSER_BAR_CLASS} {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 6px;
        padding: 6px 4px 2px;
        font-size: 11px;
        line-height: 1.2;
        color: var(--agy-pt-muted, #94a3b8);
        user-select: none;
      }
      .agy-pt-pill {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 2px 8px;
        border-radius: 999px;
        border: 1px solid var(--agy-pt-pill-border, rgba(148, 163, 184, 0.24));
        background: var(--agy-pt-pill-bg, rgba(15, 23, 42, 0.48));
        color: var(--agy-pt-pill-text, #e2e8f0);
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
        cursor: default;
        transition: background-color 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease;
      }
      .agy-pt-pill-btn {
        cursor: pointer;
      }
      .agy-pt-pill-btn:hover {
        background: var(--agy-pt-pill-hover-bg, rgba(148, 163, 184, 0.18));
        border-color: var(--agy-pt-border, rgba(148, 163, 184, 0.45));
        box-shadow: 0 0 10px var(--agy-pt-glow, rgba(56, 189, 248, 0.2));
      }
      .agy-pt-pill.is-good { border-color: color-mix(in srgb, var(--agy-pt-good, #34d399) 42%, transparent); color: var(--agy-pt-good, #34d399); }
      .agy-pt-pill.is-warn { border-color: color-mix(in srgb, var(--agy-pt-warn, #fbbf24) 46%, transparent); color: var(--agy-pt-warn, #fbbf24); }
      .agy-pt-pill.is-bad  { border-color: color-mix(in srgb, var(--agy-pt-bad, #f87171) 50%, transparent); color: var(--agy-pt-bad, #f87171); }
      .agy-pt-pill.is-orch { border-color: var(--agy-pt-border, rgba(167, 139, 250, 0.4)); color: var(--agy-pt-primary, #ddd6fe); }

      /* Context Breakdown Popover (synced with agy-theme modal & glow) */
      #${PT_CONTEXT_POPOVER_ID} {
        position: fixed;
        z-index: 99998;
        width: 316px;
        max-width: calc(100vw - 24px);
        padding: 13px 15px;
        border-radius: 14px;
        border: 1px solid var(--agy-pt-border, rgba(148, 163, 184, 0.28));
        background: var(--agy-pt-modal-bg, rgba(14, 12, 12, 0.96));
        color: var(--agy-pt-ink, #f1f5f9);
        box-shadow: 0 18px 48px rgba(0, 0, 0, 0.65), 0 0 22px var(--agy-pt-glow, rgba(56, 189, 248, 0.2));
        font-size: 12px;
      }
      .agy-pt-ctx-hdr {
        display: flex;
        justify-content: space-between;
        align-items: center;
        font-weight: 600;
        color: var(--agy-pt-ink, #f8fafc);
        margin-bottom: 9px;
      }
      .agy-pt-ctx-row {
        display: flex;
        flex-direction: column;
        gap: 3px;
        margin-bottom: 7px;
      }
      .agy-pt-ctx-row-top {
        display: flex;
        justify-content: space-between;
        font-size: 11px;
        color: var(--agy-pt-muted, #cbd5e1);
      }
      .agy-pt-bar-track {
        width: 100%;
        height: 5px;
        border-radius: 999px;
        background: rgba(148, 163, 184, 0.18);
        overflow: hidden;
      }
      .agy-pt-bar-fill {
        height: 100%;
        border-radius: 999px;
        background: var(--agy-pt-primary, #38bdf8);
      }
      .agy-pt-ctx-section {
        margin-top: 9px;
        padding-top: 8px;
        border-top: 1px solid var(--agy-pt-border, rgba(148, 163, 184, 0.18));
        font-size: 11px;
        color: var(--agy-pt-muted, #94a3b8);
      }

      /* Tool Progress Badge */
      .agy-pt-tool-summary {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        margin-left: 8px;
        padding: 1px 7px;
        border-radius: 999px;
        font-size: 11px;
        font-weight: 500;
        border: 1px solid var(--agy-pt-pill-border, rgba(148, 163, 184, 0.24));
        background: var(--agy-pt-pill-bg, rgba(15, 23, 42, 0.3));
        color: var(--agy-pt-pill-text, #cbd5e1);
        vertical-align: middle;
      }

      /* Branch & Edit Action Buttons */
      .agy-pt-action-btn {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        height: 24px;
        padding: 0 7px;
        border-radius: 6px;
        border: 1px solid transparent;
        background: transparent;
        color: var(--agy-pt-muted, #94a3b8);
        font-size: 11px;
        font-weight: 500;
        cursor: pointer;
        transition: background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease;
      }
      .agy-pt-action-btn:hover {
        background: var(--agy-pt-hover-bg, rgba(148, 163, 184, 0.14));
        border-color: var(--agy-pt-border, rgba(148, 163, 184, 0.24));
        color: var(--agy-pt-ink, #f8fafc);
      }
      .agy-pt-action-btn:disabled {
        opacity: 0.5;
        cursor: wait;
      }
      .agy-pt-inline-editor {
        width: 100%;
        margin-top: 6px;
        padding: 10px;
        border-radius: 12px;
        border: 1px solid var(--agy-pt-border, rgba(56, 189, 248, 0.45));
        background: var(--agy-pt-modal-bg, rgba(15, 18, 26, 0.94));
        color: var(--agy-pt-ink, #f8fafc);
        box-shadow: 0 8px 28px rgba(0, 0, 0, 0.45), 0 0 16px var(--agy-pt-glow, rgba(56, 189, 248, 0.2));
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .agy-pt-inline-editor textarea {
        width: 100%;
        min-height: 76px;
        max-height: 260px;
        resize: vertical;
        padding: 8px 10px;
        border-radius: 8px;
        border: 1px solid var(--agy-pt-border, rgba(148, 163, 184, 0.25));
        background: var(--agy-pt-panel-bg, rgba(2, 6, 23, 0.6));
        color: var(--agy-pt-ink, #f8fafc);
        font: inherit;
        font-size: 13px;
        line-height: 1.45;
        outline: none;
      }
      .agy-pt-inline-editor textarea:focus {
        border-color: var(--agy-pt-primary, #38bdf8);
        box-shadow: 0 0 10px var(--agy-pt-glow, rgba(56, 189, 248, 0.25));
      }
      .agy-pt-inline-editor-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        font-size: 11px;
        color: var(--agy-pt-muted, #94a3b8);
      }
      .agy-pt-btn {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 5px 11px;
        border-radius: 7px;
        border: 1px solid var(--agy-pt-border, rgba(148, 163, 184, 0.28));
        background: var(--agy-pt-pill-bg, rgba(30, 41, 59, 0.72));
        color: var(--agy-pt-pill-text, #f1f5f9);
        font-size: 12px;
        font-weight: 500;
        cursor: pointer;
        transition: background-color 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease;
      }
      .agy-pt-btn:hover {
        background: var(--agy-pt-pill-hover-bg, rgba(51, 65, 85, 0.86));
        box-shadow: 0 0 10px var(--agy-pt-glow, rgba(56, 189, 248, 0.2));
      }
      .agy-pt-btn-primary {
        background: var(--agy-pt-primary, #2563eb);
        border-color: var(--agy-pt-border, #3b82f6);
        color: #fff;
      }
      .agy-pt-btn-primary:hover { filter: brightness(1.1); }

      /* Dashboard Overlay (Zero Live Blur; themed modal + border glow) */
      #${PT_DASH_ID} {
        position: fixed;
        inset: 0;
        z-index: 99990;
        background: var(--agy-pt-backdrop, rgba(4, 7, 13, 0.72));
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 20px;
      }
      .agy-pt-dash-card {
        width: min(1040px, 96vw);
        height: min(760px, 92vh);
        background: var(--agy-pt-modal-bg, #0f131c);
        color: var(--agy-pt-ink, #e2e8f0);
        border: 1px solid var(--agy-pt-border, rgba(148, 163, 184, 0.28));
        border-radius: 16px;
        box-shadow: var(--agy-pt-shadow, 0 24px 64px rgba(0, 0, 0, 0.88)), 0 0 32px var(--agy-pt-glow, rgba(56, 189, 248, 0.22));
        display: flex;
        flex-direction: column;
        overflow: hidden;
        font-size: 13px;
      }
      .agy-pt-dash-hdr {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 14px 18px;
        border-bottom: 1px solid var(--agy-pt-border, rgba(148, 163, 184, 0.2));
        background: var(--agy-pt-header-bg, rgba(15, 23, 42, 0.72));
      }
      .agy-pt-dash-tabs {
        display: flex;
        gap: 6px;
        flex-wrap: wrap;
      }
      .agy-pt-tab {
        padding: 5px 12px;
        border-radius: 8px;
        border: 1px solid transparent;
        background: transparent;
        color: var(--agy-pt-muted, #94a3b8);
        font-weight: 500;
        cursor: pointer;
        transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
      }
      .agy-pt-tab:hover {
        color: var(--agy-pt-ink, #f8fafc);
        background: var(--agy-pt-pill-bg, rgba(148, 163, 184, 0.12));
      }
      .agy-pt-tab.is-active {
        background: var(--agy-pt-glow, rgba(56, 189, 248, 0.16));
        border-color: var(--agy-pt-border, rgba(56, 189, 248, 0.4));
        color: var(--agy-pt-ink, #f8fafc);
      }
      .agy-pt-dash-body {
        flex: 1;
        overflow-y: auto;
        padding: 18px;
      }
      .agy-pt-kpi-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
        gap: 10px;
        margin-bottom: 16px;
      }
      .agy-pt-kpi {
        padding: 11px 13px;
        border-radius: 10px;
        border: 1px solid var(--agy-pt-border, rgba(148, 163, 184, 0.18));
        background: var(--agy-pt-card-bg, rgba(30, 41, 59, 0.35));
      }
      .agy-pt-kpi-label { font-size: 11px; color: var(--agy-pt-muted, #94a3b8); margin-bottom: 4px; }
      .agy-pt-kpi-val { font-size: 19px; font-weight: 700; font-variant-numeric: tabular-nums; color: var(--agy-pt-ink, #f8fafc); }
      .agy-pt-kpi-sub { font-size: 11px; color: var(--agy-pt-muted, #64748b); opacity: 0.85; margin-top: 2px; }
      .agy-pt-panel {
        padding: 14px;
        border-radius: 12px;
        border: 1px solid var(--agy-pt-border, rgba(148, 163, 184, 0.18));
        background: var(--agy-pt-panel-bg, rgba(15, 23, 42, 0.45));
        margin-bottom: 14px;
      }
      .agy-pt-heatmap-wrap {
        overflow-x: auto;
        padding-bottom: 4px;
      }
      .agy-pt-heatmap {
        display: grid;
        grid-template-rows: repeat(7, 12px);
        grid-auto-flow: column;
        grid-auto-columns: 12px;
        gap: 3px;
        width: max-content;
      }
      .agy-pt-hm-cell {
        width: 12px;
        height: 12px;
        border-radius: 2.5px;
        background: rgba(148, 163, 184, 0.12);
      }
      .agy-pt-hm-cell[data-level="1"] { background: #14532d; }
      .agy-pt-hm-cell[data-level="2"] { background: #15803d; }
      .agy-pt-hm-cell[data-level="3"] { background: #22c55e; }
      .agy-pt-hm-cell[data-level="4"] { background: #86efac; }
      .agy-pt-table {
        width: 100%;
        border-collapse: collapse;
        font-size: 12px;
      }
      .agy-pt-table th {
        text-align: left;
        padding: 8px 10px;
        border-bottom: 1px solid rgba(148, 163, 184, 0.2);
        color: var(--agy-pt-muted, #94a3b8);
        font-weight: 600;
        white-space: nowrap;
      }
      .agy-pt-table td {
        padding: 8px 10px;
        border-bottom: 1px solid rgba(148, 163, 184, 0.1);
        vertical-align: top;
      }
      .agy-pt-badge-red {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 2px 7px;
        border-radius: 999px;
        background: rgba(239, 68, 68, 0.18);
        border: 1px solid rgba(248, 113, 113, 0.55);
        color: var(--agy-pt-bad, #fca5a5);
        font-size: 10.5px;
        font-weight: 600;
        white-space: nowrap;
      }
      .agy-pt-badge-src {
        display: inline-block;
        padding: 1px 6px;
        border-radius: 5px;
        font-size: 10px;
        font-weight: 600;
        text-transform: uppercase;
        background: var(--agy-pt-src-bg, rgba(56, 189, 248, 0.15));
        color: var(--agy-pt-src-ink, #7dd3fc);
      }
      .agy-pt-badge-src.is-cli {
        background: var(--agy-pt-cli-bg, rgba(167, 139, 250, 0.18));
        color: var(--agy-pt-cli-ink, #ddd6fe);
      }
      .agy-pt-input, .agy-pt-select {
        padding: 5px 9px;
        border-radius: 7px;
        border: 1px solid var(--agy-pt-border, rgba(148, 163, 184, 0.26));
        background: var(--agy-pt-pill-bg, rgba(15, 23, 42, 0.8));
        color: var(--agy-pt-pill-text, #f1f5f9);
        font-size: 12px;
        outline: none;
      }
      .agy-pt-setting-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 12px 0;
        border-bottom: 1px solid rgba(148, 163, 184, 0.14);
      }
      #${PT_TOAST_ID} {
        position: fixed;
        bottom: 20px;
        right: 20px;
        z-index: 99999;
        padding: 8px 14px;
        border-radius: 10px;
        background: var(--agy-pt-modal-bg, #0f172a);
        color: var(--agy-pt-ink, #f8fafc);
        border: 1px solid var(--agy-pt-border, rgba(56, 189, 248, 0.4));
        box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55), 0 0 16px var(--agy-pt-glow, rgba(56, 189, 248, 0.22));
        font-size: 12px;
        opacity: 0;
        transform: translateY(8px);
        pointer-events: none;
        transition: opacity 0.18s ease, transform 0.18s ease;
      }
      #${PT_TOAST_ID}[data-tone="error"] {
        border-color: rgba(248, 113, 113, 0.6);
        color: #fecaca;
      }
      #${PT_TOAST_ID}.agy-pt-toast-show {
        opacity: 1;
        transform: translateY(0);
      }
    `;
    document.head.appendChild(style);
  }

  function applyCompactClass() {
    const prefs = getPrefs();
    if (prefs.compactLayout) {
      document.documentElement.setAttribute('data-agy-compact', '1');
    } else {
      document.documentElement.removeAttribute('data-agy-compact');
    }
  }

  // ---- React Fiber Helpers (version-agnostic, zero minified symbol reliance) ----
  function getFiber(el) {
    if (!el) return null;
    const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
    return key ? el[key] : null;
  }

  function getProviders(el) {
    const out = [];
    for (let node = getFiber(el); node; node = node.return) {
      if (node.tag === 10 && node.memoizedProps && node.memoizedProps.value !== undefined) {
        out.push({ type: node.type, value: node.memoizedProps.value });
      }
    }
    return out;
  }

  function pageSourceEl() {
    return (
      document.querySelector('[aria-label="Message input"]') ||
      document.querySelector('[data-testid="agent-input-box"]') ||
      document.querySelector('a[href="/customizations"]') ||
      document.querySelector('#root')?.firstElementChild ||
      document.body?.firstElementChild
    );
  }

  function extractStepIndex(metadata) {
    if (!metadata || typeof metadata !== 'object') return null;
    if (Number.isInteger(metadata.sourceTrajectoryStepInfo?.stepIndex)) {
      return metadata.sourceTrajectoryStepInfo.stepIndex;
    }
    if (Number.isInteger(metadata.stepIndex)) {
      return metadata.stepIndex;
    }
    return null;
  }

  function findUserMessageProps(el) {
    for (let node = getFiber(el); node; node = node.return) {
      const p = node.memoizedProps;
      if (p && p.step && p.step.items && p.metadata && p.cascadeId) {
        return p;
      }
    }
    return null;
  }

  function findResponseStepIndex(responseEl, domIndex) {
    for (let node = getFiber(responseEl); node; node = node.return) {
      const p = node.memoizedProps;
      if (p && p.metadata) {
        const si = extractStepIndex(p.metadata);
        if (Number.isInteger(si)) return si;
      }
      if (p && Number.isInteger(p.stepIndex)) return p.stepIndex;
      if (p && p.turn && Number.isInteger(p.turn.startStepIndex)) return p.turn.startStepIndex;
    }
    const turns = window.__AGY_SESSION_STATS__?.turns;
    if (Array.isArray(turns) && turns[domIndex]) {
      return turns[domIndex].stepIndexEnd ?? turns[domIndex].stepIndexStart ?? -1;
    }
    return -1;
  }

  async function computeForkPoint(svc, conversationId, stepIndex) {
    if (!Number.isInteger(stepIndex) || stepIndex < 0) return -1;
    if (typeof svc.getCascadeTrajectory !== 'function') return stepIndex;
    try {
      const data = await svc.getCascadeTrajectory({ cascadeId: conversationId });
      const steps = data?.trajectory?.steps;
      if (!Array.isArray(steps)) return stepIndex;
      const next = steps.find((s) => {
        const si = extractStepIndex(s?.metadata);
        return Number.isInteger(si) && si > stepIndex && s?.step?.case === 'userInput';
      });
      const nextIdx = next ? extractStepIndex(next.metadata) : null;
      return Number.isInteger(nextIdx) ? nextIdx - 1 : -1;
    } catch (e) {
      return stepIndex;
    }
  }

  async function forkConversationAt(sourceEl, domIndex) {
    const cid = currentConversationId();
    if (!cid) throw new Error('Chưa mở cuộc trò chuyện nào');
    const provs = getProviders(sourceEl || pageSourceEl());
    const svc = provs.find((p) => typeof p.value?.forkConversation === 'function')?.value;
    if (!svc) throw new Error('Không tìm thấy Antigravity conversation service');
    const router = provs.find((p) => typeof p.value?.navigate === 'function')?.value
      || getProviders(pageSourceEl()).find((p) => typeof p.value?.navigate === 'function')?.value;

    const rawIdx = findResponseStepIndex(sourceEl, domIndex);
    const forkAtStepIndex = await computeForkPoint(svc, cid, rawIdx);

    let res;
    try {
      res = await svc.forkConversation({
        sourceCascadeId: cid,
        forkAtStepIndex,
        targetForkWorkspace: 1,
      });
    } catch (err) {
      if (/invoked subagents/i.test(String(err?.message || err)) && typeof svc.startCascade === 'function') {
        const sqId = typeof crypto?.randomUUID === 'function'
          ? crypto.randomUUID()
          : `${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 10)}`;
        let started = false;
        try {
          await svc.startCascade({
            cascadeId: sqId,
            trajectoryType: 22,
            source: 1,
            baseTrajectoryIdentifier: { identifier: { case: 'cascadeId', value: cid } },
          });
          started = true;
          res = await svc.forkConversation({
            sourceCascadeId: sqId,
            forkAtStepIndex,
            targetForkWorkspace: 1,
          });
        } finally {
          if (started && typeof svc.deleteCascadeTrajectory === 'function') {
            try { await svc.deleteCascadeTrajectory(sqId); } catch (e) {}
          }
        }
      } else {
        throw err;
      }
    }

    const newId = res?.newCascadeId;
    if (!newId) throw new Error('Antigravity không trả về ID cuộc trò chuyện mới');

    if (router && typeof router.navigate === 'function') {
      await router.navigate({ to: `/c/${newId}` });
    } else {
      history.pushState(null, '', `/c/${newId}`);
      window.dispatchEvent(new PopStateEvent('popstate'));
    }
    showToast('Đã tạo nhánh hội thoại mới!');
  }

  function replaceMessageItemsText(items, newText) {
    let replaced = false;
    const out = (items || []).flatMap((item) => {
      if (item?.chunk?.case !== 'text') return [item];
      if (replaced) return [];
      replaced = true;
      return [{ ...item, chunk: { case: 'text', value: newText } }];
    });
    if (!replaced) out.unshift({ chunk: { case: 'text', value: newText } });
    return out;
  }

  function extractUserText(userEl, msgProps) {
    const itemText = (msgProps?.step?.items || [])
      .filter((i) => i?.chunk?.case === 'text' && typeof i.chunk.value === 'string')
      .map((i) => i.chunk.value)
      .join('\n')
      .trim();
    if (itemText) return itemText;
    const bubble = userEl.querySelector('[data-testid="user-message-bubble"]') || userEl;
    return String(bubble.innerText || bubble.textContent || '').trim();
  }

  async function submitInlineEdit(userEl, newText) {
    const trimmed = String(newText || '').trim();
    if (!trimmed) throw new Error('Tin nhắn trống');
    const provs = getProviders(userEl);
    const msgProps = findUserMessageProps(userEl);
    const chatCtx = provs.find((p) => typeof p.value?.sendMessage === 'function' && p.value?.stepHandler?.revertToIndex)?.value;
    const optCtx = provs.find((p) => typeof p.value?.applyOptimisticRevert === 'function')?.value;
    if (!msgProps || !chatCtx?.stepHandler?.revertToIndex) {
      throw new Error('Tin nhắn này chưa hỗ trợ sửa trực tiếp');
    }
    const stepIndex = extractStepIndex(msgProps.metadata);
    if (!Number.isInteger(stepIndex)) throw new Error('Không xác định được stepIndex');
    const items = replaceMessageItemsText(msgProps.step.items, trimmed);
    const opt = optCtx?.applyOptimisticRevert?.(msgProps.cascadeId, stepIndex - 1);
    try {
      await chatCtx.stepHandler.revertToIndex(msgProps.cascadeId, stepIndex - 1, { conversationOnly: true });
      await chatCtx.sendMessage({
        type: 1,
        cascadeId: msgProps.cascadeId,
        items,
        media: msgProps.step.media || [],
        resend: 'edit',
        commentOverrides: {
          artifactComments: msgProps.step.artifactComments || [],
          fileDiffComments: msgProps.step.fileDiffComments || [],
          fileComments: msgProps.step.fileComments || [],
        },
      });
      showToast('Đã sửa và gửi lại!');
    } finally {
      opt?.dispose?.();
    }
  }

  // ---- 1A. Composer Live Telemetry Bar & Context Popover ----
  function renderComposerBar() {
    const prefs = getPrefs();
    const existingBars = document.querySelectorAll(`.${PT_COMPOSER_BAR_CLASS}`);
    if (!prefs.composerStats) {
      existingBars.forEach((b) => b.remove());
      return;
    }

    const stats = window.__AGY_SESSION_STATS__;
    const curCid = currentConversationId();
    const cards = document.querySelectorAll('.surface-composer-card');
    if (!cards.length) return;

    for (const card of cards) {
      // Skip subagent mini composers without model selector.
      if (!card.querySelector('[data-testid="model-selector-trigger"]')) continue;
      const composerWrap = card.closest('.surface-composer') || card;
      const host = composerWrap.parentElement;
      if (!host) continue;

      // Remove any stale bar accidentally placed inside .surface-composer from older builds
      composerWrap.querySelectorAll(`.${PT_COMPOSER_BAR_CLASS}`).forEach((el) => el.remove());

      let bar = host.querySelector(`:scope > .${PT_COMPOSER_BAR_CLASS}`);
      if (!bar) {
        bar = document.createElement('div');
        bar.className = PT_COMPOSER_BAR_CLASS;
        if (composerWrap.nextSibling) host.insertBefore(bar, composerWrap.nextSibling);
        else host.appendChild(bar);
      }

      if (!stats || !curCid || (stats.conversationId && stats.conversationId !== curCid)) {
        const readyHtml = `<span class="agy-pt-pill">⚡ Powertools · Ready</span>`;
        if (bar.__agyLastHtml !== readyHtml) {
          bar.__agyLastHtml = readyHtml;
          bar.innerHTML = readyHtml;
        }
        continue;
      }

      const ctx = stats.context;
      const sp = stats.speed || {};
      const parts = [];

      // Context Ring + %
      if (ctx) {
        const pct = ctx.usedPercent != null ? ctx.usedPercent : 0;
        const r = 5.5;
        const circ = 2 * Math.PI * r;
        const dash = ((100 - Math.min(100, pct)) / 100) * circ;
        const tone = pct >= 85 ? 'is-bad' : pct >= 65 ? 'is-warn' : 'is-good';
        const stroke = pct >= 85 ? '#f87171' : pct >= 65 ? '#fbbf24' : '#34d399';
        const label = ctx.maxTokens
          ? `${pct}% (${fmtTokens(ctx.usedTokens)}/${fmtTokens(ctx.maxTokens)})`
          : `${fmtTokens(ctx.usedTokens)}`;
        parts.push(
          `<button type="button" class="agy-pt-pill agy-pt-pill-btn ${tone}" data-agy-pt-ctx-btn="1" title="Bấm xem chi tiết Context Window & Orchestrator">` +
            `<svg width="14" height="14" viewBox="0 0 16 16" style="transform:rotate(-90deg);flex-shrink:0">` +
              `<circle cx="8" cy="8" r="${r}" fill="none" stroke="rgba(148,163,184,0.28)" stroke-width="2.2"/>` +
              `<circle cx="8" cy="8" r="${r}" fill="none" stroke="${stroke}" stroke-width="2.2" stroke-dasharray="${circ.toFixed(2)}" stroke-dashoffset="${dash.toFixed(2)}" stroke-linecap="round"/>` +
            `</svg>` +
            `<span>${escHtml(label)}</span>` +
          `</button>`
        );
      }

      // Cache Hit %
      if (sp.cacheHitPercent != null) {
        const cTone = sp.cacheHitPercent >= 70 ? 'is-good' : sp.cacheHitPercent >= 40 ? 'is-warn' : 'is-bad';
        parts.push(
          `<span class="agy-pt-pill ${cTone}" title="Tỷ lệ tái sử dụng Cache (Cache Read / Total Input)">` +
            `Cache ${sp.cacheHitPercent}%` +
          `</span>`
        );
      }

      // Compaction count
      if (ctx && ctx.compactions > 0) {
        parts.push(
          `<span class="agy-pt-pill is-warn" title="Số lần nén hội thoại (Compactions)">` +
            `⚡${ctx.compactions} nén` +
          `</span>`
        );
      }

      // Orchestrator progress
      if (ctx && ctx.hasOrchestrator && Array.isArray(ctx.orchestratorModels) && ctx.orchestratorModels.length) {
        const summary = ctx.orchestratorModels
          .map((m) => {
            const roleTag = m.role === 'planner' ? 'P' : m.role === 'execution' ? 'E' : '';
            const pct = m.usedPercent != null ? `${m.usedPercent}%` : fmtTokens(m.usedTokens);
            return `${roleTag ? roleTag + ':' : ''}${m.shortName} ${pct}`;
          })
          .join(' → ');
        parts.push(
          `<button type="button" class="agy-pt-pill agy-pt-pill-btn is-orch" data-agy-pt-ctx-btn="1" title="Tiến độ Orchestrator (Planner / Execution)">` +
            `Orch · ${escHtml(summary)}` +
          `</button>`
        );
      }

      // Speed (tok/s) & TTFT
      if (sp.latestTps != null || sp.latestTtftMs != null) {
        const tpsTxt = sp.latestTps != null ? `${sp.latestTps} tok/s` : '';
        const ttftTxt = sp.latestTtftMs != null ? `TTFT ${fmtDuration(sp.latestTtftMs)}` : '';
        const joined = [tpsTxt, ttftTxt].filter(Boolean).join(' · ');
        const avgTip = sp.avgTps != null ? `Trung bình: ${sp.avgTps} tok/s` : 'Tốc độ sinh chữ & độ trễ chữ đầu';
        parts.push(`<span class="agy-pt-pill" title="${escHtml(avgTip)}">${escHtml(joined)}</span>`);
      }

      // Estimated Cost
      if (sp.estimatedCostUsd != null) {
        parts.push(
          `<span class="agy-pt-pill" title="Chi phí API ước tính cho phiên này">${escHtml(fmtCost(sp.estimatedCostUsd))}</span>`
        );
      }

      const nextHtml = parts.length ? parts.join('') : `<span class="agy-pt-pill">⚡ Đang chờ dữ liệu...</span>`;
      if (bar.__agyLastHtml !== nextHtml) {
        bar.__agyLastHtml = nextHtml;
        bar.innerHTML = nextHtml;
      }
    }
  }

  function toggleContextPopover(anchorBtn) {
    const existing = document.getElementById(PT_CONTEXT_POPOVER_ID);
    if (existing) {
      existing.remove();
      if (anchorBtn && existing.dataset.anchor === '1') return;
    }
    const stats = window.__AGY_SESSION_STATS__;
    if (!stats?.context) return;

    const ctx = stats.context;
    const sp = stats.speed || {};
    const pop = document.createElement('div');
    pop.id = PT_CONTEXT_POPOVER_ID;
    pop.dataset.anchor = '1';

    const catsHtml = (ctx.categories || []).map((c) => {
      const pct = c.percent != null ? `${c.percent}%` : '';
      const color = c.tone === 'free' ? 'rgba(148,163,184,0.35)' : c.key === 'skills' ? '#a78bfa' : '#38bdf8';
      const w = c.percent != null ? Math.min(100, Math.max(1, c.percent)) : 0;
      return `
        <div class="agy-pt-ctx-row">
          <div class="agy-pt-ctx-row-top">
            <span>${escHtml(c.label)}</span>
            <span>${escHtml(fmtTokens(c.tokens))} ${pct ? `(${pct})` : ''}</span>
          </div>
          <div class="agy-pt-bar-track"><div class="agy-pt-bar-fill" style="width:${w}%;background:${color};"></div></div>
        </div>
      `;
    }).join('');

    const orchHtml = (ctx.orchestratorModels || []).length
      ? `<div class="agy-pt-ctx-section">
          <div style="font-weight:600;color:var(--agy-pt-ink, #e2e8f0);margin-bottom:4px;">Orchestrator Models</div>
          ${ctx.orchestratorModels.map((m) => `
            <div style="display:flex;justify-content:space-between;margin-top:3px;">
              <span>${m.isCurrent ? '● ' : ''}${escHtml(m.role ? `[${m.role}] ` : '')}${escHtml(m.fullName)}</span>
              <span>${escHtml(fmtTokens(m.usedTokens))}${m.usedPercent != null ? ` (${m.usedPercent}%)` : ''}</span>
            </div>
          `).join('')}
        </div>`
      : '';

    pop.innerHTML = `
      <div class="agy-pt-ctx-hdr">
        <span>Context Window</span>
        <span>${ctx.usedPercent != null ? `${ctx.usedPercent}%` : fmtTokens(ctx.usedTokens)}</span>
      </div>
      ${catsHtml}
      <div class="agy-pt-ctx-section">
        <div style="display:flex;justify-content:space-between;"><span>Compactions (nén):</span><strong>${ctx.compactions || 0}</strong></div>
        <div style="display:flex;justify-content:space-between;margin-top:3px;"><span>Input mới / Cache Read:</span><span>${fmtTokens(sp.newInputTokens)} / ${fmtTokens(sp.cacheReadTokens)}</span></div>
        <div style="display:flex;justify-content:space-between;margin-top:3px;"><span>Output / Thinking:</span><span>${fmtTokens(sp.outputTokens)} / ${fmtTokens(sp.thinkingTokens)}</span></div>
        <div style="display:flex;justify-content:space-between;margin-top:3px;"><span>Tốc độ TB / TTFT TB:</span><span>${sp.avgTps ?? '--'} tok/s · ${fmtDuration(sp.avgTtftMs)}</span></div>
      </div>
      ${orchHtml}
    `;

    document.body.appendChild(pop);
    const rect = anchorBtn.getBoundingClientRect();
    const popRect = pop.getBoundingClientRect();
    const left = Math.max(12, Math.min(window.innerWidth - popRect.width - 12, rect.left));
    const top = Math.max(12, rect.top - popRect.height - 8);
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
  }

  // ---- 1B. Sidebar Button & Dedicated Powertools Dashboard ----
  function injectPowertoolsSidebarButton() {
    if (document.getElementById(PT_SIDEBAR_BTN_ID)) return;
    const themeBtn = document.getElementById('agy-custom-theme-sidebar-btn');
    let anchor = themeBtn;
    if (!anchor) {
      const sidebars = document.querySelectorAll('[data-testid="sidebar-split"] > :first-child, aside, [data-sidebar="true"], .bg-sidebar');
      for (const sb of sidebars) {
        const link = sb.querySelector('a[href="/customizations"]');
        if (link) {
          anchor = link.closest('a, button, div[role="button"], .group\\/headerbtn') || link;
          break;
        }
      }
    }
    if (!anchor || !anchor.parentNode) return;

    const btn = document.createElement('button');
    btn.id = PT_SIDEBAR_BTN_ID;
    btn.type = 'button';
    btn.className = 'w-full flex items-center gap-2.5 px-3 py-1.5 text-sm font-medium text-muted-foreground hover:text-foreground rounded-lg transition-colors cursor-pointer select-none';
    btn.style.cssText = 'text-align: left;';
    btn.innerHTML = `
      <svg class="agy-pt-bolt-icon" xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
      <span style="flex:1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">Powertools</span>
    `;
    anchor.parentNode.insertBefore(btn, anchor.nextSibling);
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      openPowertoolsDashboard();
    });
  }

  let dashState = {
    tab: 'overview',
    rangeDays: 30,
    sourceFilter: 'all',
    reqFilter: 'all',
    search: '',
  };

  function requestDashboardData(force = false) {
    if (typeof window.agyRequestDashboard === 'function') {
      try {
        window.agyRequestDashboard(JSON.stringify({
          rangeDays: dashState.rangeDays,
          tzOffsetMinutes: -new Date().getTimezoneOffset(),
          force,
        }));
      } catch (e) {}
    }
  }

  function openPowertoolsDashboard() {
    let overlay = document.getElementById(PT_DASH_ID);
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = PT_DASH_ID;
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) overlay.remove();
      });
      document.body.appendChild(overlay);
    }
    renderDashboard();
    requestDashboardData(false);
  }

  function renderDashboard() {
    const overlay = document.getElementById(PT_DASH_ID);
    if (!overlay) return;

    const data = window.__AGY_DASHBOARD_DATA__;
    const tabs = [
      { id: 'overview', label: 'Tổng quan & Heatmap' },
      { id: 'models', label: 'Theo Model' },
      { id: 'requests', label: 'Nhật ký Request' },
      { id: 'settings', label: 'Cài đặt UX' },
    ];

    let bodyHtml = '';
    if (dashState.tab === 'settings') {
      const p = getPrefs();
      const row = (id, title, desc, checked) => `
        <div class="agy-pt-setting-row">
          <div>
            <div style="font-weight:600;color:var(--agy-pt-ink, #f8fafc);">${escHtml(title)}</div>
            <div style="font-size:11.5px;color:var(--agy-pt-muted, #94a3b8);margin-top:2px;">${escHtml(desc)}</div>
          </div>
          <input type="checkbox" data-pt-pref="${id}" ${checked ? 'checked' : ''} style="width:18px;height:18px;cursor:pointer;" />
        </div>
      `;
      bodyHtml = `
        <div class="agy-pt-panel">
          ${row('composerStats', 'Thông số ngay cạnh ô nhập liệu', 'Hiển thị Context Window, Cache %, số lần nén, Orchestrator, tok/s, TTFT và chi phí ước tính.', p.composerStats)}
          ${row('compactLayout', 'Bố cục gọn gàng (Compact Layout)', 'Thu hẹp khoảng cách dòng và đoạn văn trong khung trả lời để đọc nhiều nội dung hơn.', p.compactLayout)}
          ${row('toolAutoCollapse', 'Tóm tắt & Tự gộp nhóm Tool Calls', 'Hiển thị tóm tắt số lượng tool (đọc/sửa/lệnh) và tự gộp gọn khi turn hoàn tất.', p.toolAutoCollapse)}
          ${row('branchAndEdit', 'Tạo nhánh (Branch) & Sửa tin nhắn trực tiếp', 'Thêm nút Branch ở mỗi câu trả lời và nút Sửa ở tin nhắn người dùng.', p.branchAndEdit)}
        </div>
      `;
    } else if (!data || !data.ok) {
      bodyHtml = `<div class="agy-pt-panel" style="text-align:center;padding:40px;color:var(--agy-pt-muted, #94a3b8);">Đang đọc lịch sử sử dụng từ Desktop &amp; CLI SQLite...</div>`;
    } else {
      const allReqs = Array.isArray(data.requests) ? data.requests : [];
      const srcReqs = dashState.sourceFilter === 'all'
        ? allReqs
        : allReqs.filter((r) => r.source === dashState.sourceFilter);

      if (dashState.tab === 'overview') {
        const s = data.summary || {};
        const hm = Array.isArray(data.heatmap) ? data.heatmap : [];
        const models = Array.isArray(data.models) ? data.models : [];

        const hmCells = hm.map((d) => {
          const tip = `${d.date}: ${d.requests} requests · ${fmtTokens(d.tokens)} tokens · ${fmtCost(d.costUsd)}`;
          return `<div class="agy-pt-hm-cell" data-level="${d.level}" title="${escHtml(tip)}"></div>`;
        }).join('');

        const modelBars = models.slice(0, 6).map((m) => `
          <div style="margin-bottom:8px;">
            <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:3px;">
              <span><strong>${escHtml(m.shortName || m.model)}</strong> <span style="color:#64748b;">(${m.requests} reqs)</span></span>
              <span>${m.sharePercent}% · ${fmtTokens(m.totalTokens)} · ${fmtCost(m.costUsd)}</span>
            </div>
            <div class="agy-pt-bar-track"><div class="agy-pt-bar-fill" style="width:${Math.max(2, m.sharePercent)}%;"></div></div>
          </div>
        `).join('');

        bodyHtml = `
          <div class="agy-pt-kpi-grid">
            <div class="agy-pt-kpi">
              <div class="agy-pt-kpi-label">Tổng Request (${dashState.rangeDays === 0 ? 'All' : dashState.rangeDays + 'd'})</div>
              <div class="agy-pt-kpi-val">${s.totalRequests ?? 0}</div>
              <div class="agy-pt-kpi-sub">Desktop: ${s.desktopRequests ?? 0} · CLI: ${s.cliRequests ?? 0}</div>
            </div>
            <div class="agy-pt-kpi">
              <div class="agy-pt-kpi-label">Tổng Tokens</div>
              <div class="agy-pt-kpi-val">${fmtTokens(s.totalTokens)}</div>
              <div class="agy-pt-kpi-sub">Out: ${fmtTokens(s.outputTokens)} · Think: ${fmtTokens(s.thinkingTokens)}</div>
            </div>
            <div class="agy-pt-kpi">
              <div class="agy-pt-kpi-label">Cache Hit %</div>
              <div class="agy-pt-kpi-val" style="color:${(s.cacheHitPercent ?? 0) >= 70 ? 'var(--agy-pt-good, #34d399)' : 'var(--agy-pt-warn, #fbbf24)'};">${s.cacheHitPercent != null ? s.cacheHitPercent + '%' : '--'}</div>
              <div class="agy-pt-kpi-sub">Cache Read: ${fmtTokens(s.cacheReadTokens)}</div>
            </div>
            <div class="agy-pt-kpi">
              <div class="agy-pt-kpi-label">Tốc độ TB / TTFT</div>
              <div class="agy-pt-kpi-val">${s.avgTps != null ? s.avgTps + ' tok/s' : '--'}</div>
              <div class="agy-pt-kpi-sub">TTFT TB: ${fmtDuration(s.avgTtftMs)}</div>
            </div>
            <div class="agy-pt-kpi">
              <div class="agy-pt-kpi-label">Chi phí ước tính</div>
              <div class="agy-pt-kpi-val">${fmtCost(s.totalCostUsd)}</div>
              <div class="agy-pt-kpi-sub">Rớt Cache: <span style="color:${(s.anomalyCount || 0) > 0 ? 'var(--agy-pt-bad, #f87171)' : 'var(--agy-pt-muted, #94a3b8)'};">${s.anomalyCount ?? 0}</span> · Lỗi: ${s.errorCount ?? 0}</div>
            </div>
          </div>

          <div class="agy-pt-panel">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
              <strong>Biểu đồ nhiệt hoạt động 53 tuần (Desktop + CLI)</strong>
              <span style="font-size:11px;color:var(--agy-pt-muted, #94a3b8);">371 ngày gần nhất</span>
            </div>
            <div class="agy-pt-heatmap-wrap">
              <div class="agy-pt-heatmap">${hmCells}</div>
            </div>
          </div>

          <div class="agy-pt-panel">
            <div style="font-weight:600;margin-bottom:10px;">Tỷ lệ phân bổ theo Model</div>
            ${modelBars || '<div style="color:var(--agy-pt-muted, #64748b);">Chưa có dữ liệu model.</div>'}
          </div>
        `;
      } else if (dashState.tab === 'models') {
        const models = Array.isArray(data.models) ? data.models : [];
        const rowsHtml = models.map((m) => `
          <tr>
            <td><strong>${escHtml(m.model)}</strong></td>
            <td>${m.sharePercent}%</td>
            <td>${m.requests}</td>
            <td>${fmtTokens(m.inputTokens)}</td>
            <td>${fmtTokens(m.cacheReadTokens)}</td>
            <td>${fmtTokens(m.outputTokens)}</td>
            <td>${m.cacheHitPercent != null ? m.cacheHitPercent + '%' : '--'}</td>
            <td>${m.avgTps != null ? m.avgTps + ' tok/s' : '--'}</td>
            <td>${fmtCost(m.costUsd)}</td>
          </tr>
        `).join('');
        bodyHtml = `
          <div class="agy-pt-panel" style="overflow-x:auto;">
            <table class="agy-pt-table">
              <thead>
                <tr><th>Model</th><th>Tỷ lệ</th><th>Reqs</th><th>Input mới</th><th>Cache Read</th><th>Output</th><th>Cache %</th><th>Avg tok/s</th><th>Chi phí</th></tr>
              </thead>
              <tbody>${rowsHtml || '<tr><td colspan="9" style="color:#64748b;">Chưa có dữ liệu.</td></tr>'}</tbody>
            </table>
          </div>
        `;
      } else if (dashState.tab === 'requests') {
        const q = dashState.search.trim().toLowerCase();
        const filtered = srcReqs.filter((r) => {
          if (dashState.reqFilter === 'anomalies' && !r.cacheAnomaly) return false;
          if (dashState.reqFilter === 'errors' && r.status !== 'error' && !(r.retryErrors && r.retryErrors.length)) return false;
          if (q) {
            const hay = `${r.model} ${r.conversationId} ${r.error} ${(r.retryErrors || []).join(' ')}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        });

        const rowsHtml = filtered.map((r, idx) => {
          const anom = r.cacheAnomaly;
          const anomBadge = anom
            ? `<div class="agy-pt-badge-red" title="Rớt cache sau ${(anom.gapMs / 1000).toFixed(1)}s: ${anom.prevHit}% → ${anom.curHit}%">` +
                `⚠ CACHE ${escHtml(anom.kind.toUpperCase())} (${anom.prevHit}% → ${anom.curHit}%)` +
              `</div>`
            : '';
          const hasErr = Boolean(r.error || (r.retryErrors && r.retryErrors.length));
          const errText = [r.error, ...(r.retryErrors || [])].filter(Boolean).join('\n');
          const copyBtn = hasErr
            ? `<button type="button" class="agy-pt-btn" data-pt-copy-err="${idx}" style="padding:2px 8px;font-size:11px;border-color:rgba(248,113,113,0.45);color:var(--agy-pt-bad, #fca5a5);">Copy Error</button>`
            : '';
          return `
            <tr style="${anom ? 'background:rgba(239,68,68,0.06);' : ''}">
              <td style="white-space:nowrap;color:var(--agy-pt-muted, #94a3b8);">${escHtml(fmtDateTime(r.timestampMs))}</td>
              <td><span class="agy-pt-badge-src ${r.source === 'cli' ? 'is-cli' : ''}">${escHtml(r.source)}</span></td>
              <td>
                <div style="font-weight:600;">${escHtml(r.shortModel || r.model)}</div>
                <div style="font-size:10.5px;color:var(--agy-pt-muted, #64748b);">${escHtml(r.conversationId.slice(0, 12))}… ${r.role ? `· ${escHtml(r.role)}` : ''}</div>
              </td>
              <td>${fmtTokens(r.inputTokens)} / ${fmtTokens(r.cacheReadTokens)}</td>
              <td>${fmtTokens(r.outputTokens)}</td>
              <td>${r.cacheHitPercent != null ? r.cacheHitPercent + '%' : '--'} ${anomBadge}</td>
              <td>${r.tps != null ? r.tps + ' tok/s' : '--'}<div style="font-size:10.5px;color:#64748b;">TTFT ${fmtDuration(r.ttftMs)}</div></td>
              <td>${fmtCost(r.costUsd)}</td>
              <td>
                ${hasErr ? `<div style="color:#fca5a5;font-size:11px;max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escHtml(errText)}">${escHtml(errText)}</div>${copyBtn}` : '<span style="color:#34d399;">OK</span>'}
              </td>
            </tr>
          `;
        }).join('');

        window.__AGY_PT_RENDERED_REQS__ = filtered;

        bodyHtml = `
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;align-items:center;">
            <input type="text" class="agy-pt-input" id="agy-pt-req-search" placeholder="Tìm model, session ID, lỗi..." value="${escHtml(dashState.search)}" style="flex:1;min-width:180px;" />
            <select class="agy-pt-select" id="agy-pt-req-src">
              <option value="all" ${dashState.sourceFilter === 'all' ? 'selected' : ''}>Nguồn: Desktop + CLI</option>
              <option value="desktop" ${dashState.sourceFilter === 'desktop' ? 'selected' : ''}>Chỉ Desktop</option>
              <option value="cli" ${dashState.sourceFilter === 'cli' ? 'selected' : ''}>Chỉ CLI</option>
            </select>
            <select class="agy-pt-select" id="agy-pt-req-filter">
              <option value="all" ${dashState.reqFilter === 'all' ? 'selected' : ''}>Tất cả (${srcReqs.length})</option>
              <option value="anomalies" ${dashState.reqFilter === 'anomalies' ? 'selected' : ''}>Rớt Cache bất thường</option>
              <option value="errors" ${dashState.reqFilter === 'errors' ? 'selected' : ''}>Có Lỗi / Retry</option>
            </select>
          </div>
          <div class="agy-pt-panel" style="overflow-x:auto;padding:6px;">
            <table class="agy-pt-table">
              <thead>
                <tr><th>Thời gian</th><th>Nguồn</th><th>Model / Session</th><th>In / Cache</th><th>Out</th><th>Cache % / Cảnh báo</th><th>Tốc độ</th><th>Chi phí</th><th>Trạng thái / Lỗi</th></tr>
              </thead>
              <tbody>${rowsHtml || '<tr><td colspan="9" style="color:#64748b;padding:18px;text-align:center;">Không có request nào khớp bộ lọc.</td></tr>'}</tbody>
            </table>
          </div>
        `;
      }
    }

    overlay.innerHTML = `
      <div class="agy-pt-dash-card">
        <div class="agy-pt-dash-hdr">
          <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;">
            <strong style="font-size:15px;color:var(--agy-pt-ink,#f8fafc);display:inline-flex;align-items:center;gap:7px;">
              <svg class="agy-pt-bolt-icon" xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
              <span>Antigravity Powertools</span>
            </strong>
            <div class="agy-pt-dash-tabs">
              ${tabs.map((t) => `<button type="button" class="agy-pt-tab ${dashState.tab === t.id ? 'is-active' : ''}" data-pt-tab="${t.id}">${escHtml(t.label)}</button>`).join('')}
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:8px;">
            <select class="agy-pt-select" id="agy-pt-range-sel">
              <option value="7" ${dashState.rangeDays === 7 ? 'selected' : ''}>7 ngày</option>
              <option value="30" ${dashState.rangeDays === 30 ? 'selected' : ''}>30 ngày</option>
              <option value="90" ${dashState.rangeDays === 90 ? 'selected' : ''}>90 ngày</option>
              <option value="365" ${dashState.rangeDays === 365 ? 'selected' : ''}>53 tuần</option>
              <option value="0" ${dashState.rangeDays === 0 ? 'selected' : ''}>Tất cả</option>
            </select>
            <button type="button" class="agy-pt-btn" id="agy-pt-dash-refresh">Làm mới</button>
            <button type="button" class="agy-pt-btn" id="agy-pt-dash-close">Đóng</button>
          </div>
        </div>
        <div class="agy-pt-dash-body">${bodyHtml}</div>
      </div>
    `;

    // Wire events cleanly inside overlay
    overlay.querySelector('#agy-pt-dash-close')?.addEventListener('click', () => overlay.remove());
    overlay.querySelector('#agy-pt-dash-refresh')?.addEventListener('click', () => requestDashboardData(true));
    overlay.querySelector('#agy-pt-range-sel')?.addEventListener('change', (e) => {
      dashState.rangeDays = parseInt(e.target.value, 10) || 0;
      requestDashboardData(false);
    });
    overlay.querySelectorAll('[data-pt-tab]').forEach((b) => {
      b.addEventListener('click', () => {
        dashState.tab = b.getAttribute('data-pt-tab');
        renderDashboard();
      });
    });
    overlay.querySelectorAll('[data-pt-pref]').forEach((chk) => {
      chk.addEventListener('change', (e) => {
        const k = chk.getAttribute('data-pt-pref');
        const cfgMap = {
          composerStats: [STORAGE_KEYS.composerStats, 'ptComposerStats'],
          compactLayout: [STORAGE_KEYS.compactLayout, 'ptCompactLayout'],
          toolAutoCollapse: [STORAGE_KEYS.toolAutoCollapse, 'ptToolAutoCollapse'],
          branchAndEdit: [STORAGE_KEYS.branchAndEdit, 'ptBranchAndEdit'],
        };
        if (cfgMap[k]) savePref(k, cfgMap[k][0], cfgMap[k][1], e.target.checked);
      });
    });
    overlay.querySelector('#agy-pt-req-search')?.addEventListener('input', (e) => {
      dashState.search = e.target.value;
      renderDashboard();
      const input = document.getElementById('agy-pt-req-search');
      if (input) {
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
      }
    });
    overlay.querySelector('#agy-pt-req-src')?.addEventListener('change', (e) => {
      dashState.sourceFilter = e.target.value;
      renderDashboard();
    });
    overlay.querySelector('#agy-pt-req-filter')?.addEventListener('change', (e) => {
      dashState.reqFilter = e.target.value;
      renderDashboard();
    });
    overlay.querySelectorAll('[data-pt-copy-err]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const i = parseInt(btn.getAttribute('data-pt-copy-err'), 10);
        const row = window.__AGY_PT_RENDERED_REQS__?.[i];
        if (!row) return;
        const text = [
          `Request ID: ${row.id}`,
          `Conversation: ${row.conversationId}`,
          `Model: ${row.model} (${row.source})`,
          `Time: ${fmtDateTime(row.timestampMs)}`,
          row.error ? `Error: ${row.error}` : '',
          ...(row.retryErrors || []).map((e, k) => `Retry #${k + 1}: ${e}`),
        ].filter(Boolean).join('\n');
        try {
          await navigator.clipboard.writeText(text);
          btn.textContent = 'Copied!';
          setTimeout(() => { btn.textContent = 'Copy Error'; }, 1500);
        } catch (e) {
          showToast('Không copy được clipboard', 'error');
        }
      });
    });
  }

  // ---- 2A. Branch & Inline Edit Injection ----
  function findResponseActionRow(responseEl) {
    const copyBtn = Array.from(responseEl.querySelectorAll('button[aria-label="Copy"]'))
      .find((b) => !b.closest('[data-testid="user-input-step"]'));
    if (copyBtn && copyBtn.parentElement) return copyBtn.parentElement;
    // Also check sibling wrapper inside turn container
    let p = responseEl.parentElement;
    for (let depth = 0; depth < 3 && p; depth++, p = p.parentElement) {
      if (p.querySelectorAll('[data-testid="agent-response"]').length !== 1) break;
      const btn = Array.from(p.querySelectorAll('button[aria-label="Copy"]'))
        .find((b) => !b.closest('[data-testid="user-input-step"]'));
      if (btn && btn.parentElement) return btn.parentElement;
    }
    return null;
  }

  function syncBranchAndEdit() {
    const prefs = getPrefs();
    if (!prefs.branchAndEdit) {
      document.querySelectorAll('.agy-pt-branch-btn, .agy-pt-edit-btn').forEach((b) => b.remove());
      return;
    }

    // 1. Branch button on completed agent responses
    const responses = Array.from(document.querySelectorAll('[data-testid="agent-response"]'));
    responses.forEach((resp, idx) => {
      const row = findResponseActionRow(resp);
      if (!row || row.querySelector('.agy-pt-branch-btn')) return;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'agy-pt-action-btn agy-pt-branch-btn';
      btn.title = 'Tạo nhánh hội thoại mới từ câu trả lời này';
      btn.innerHTML = `
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="6" y1="3" x2="6" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/></svg>
        <span>Branch</span>
      `;
      btn.addEventListener('click', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        btn.disabled = true;
        try {
          await forkConversationAt(resp, idx);
        } catch (err) {
          showToast(err?.message || 'Lỗi tạo nhánh hội thoại', 'error');
        } finally {
          btn.disabled = false;
        }
      });
      row.appendChild(btn);
    });

    // 2. Edit button on user messages
    const users = document.querySelectorAll('[data-testid="user-input-step"]');
    for (const userEl of users) {
      const actions = userEl.querySelector('[data-testid="user-message-actions"]')
        || userEl.querySelector('[data-testid="user-message-bubble"]')?.parentElement;
      if (!actions || actions.querySelector('.agy-pt-edit-btn')) continue;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'agy-pt-action-btn agy-pt-edit-btn';
      btn.title = 'Sửa trực tiếp tin nhắn này và chạy lại';
      btn.innerHTML = `
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
        <span>Sửa</span>
      `;
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openInlineEditor(userEl);
      });
      actions.appendChild(btn);
    }
  }

  function openInlineEditor(userEl) {
    const existing = userEl.querySelector('.agy-pt-inline-editor');
    if (existing) {
      existing.remove();
      return;
    }
    const msgProps = findUserMessageProps(userEl);
    const initialText = extractUserText(userEl, msgProps);
    const bubble = userEl.querySelector('[data-testid="user-message-bubble"]') || userEl;

    const editorBox = document.createElement('div');
    editorBox.className = 'agy-pt-inline-editor';
    editorBox.innerHTML = `
      <textarea placeholder="Nhập nội dung mới..."></textarea>
      <div class="agy-pt-inline-editor-bar">
        <span>Ctrl+Enter để gửi lại · Esc để hủy (giữ nguyên file workspace)</span>
        <div style="display:flex;gap:6px;">
          <button type="button" class="agy-pt-btn" data-pt-cancel="1">Hủy</button>
          <button type="button" class="agy-pt-btn agy-pt-btn-primary" data-pt-submit="1">Lưu &amp; Chạy lại</button>
        </div>
      </div>
    `;
    const ta = editorBox.querySelector('textarea');
    ta.value = initialText;
    const cancelBtn = editorBox.querySelector('[data-pt-cancel]');
    const submitBtn = editorBox.querySelector('[data-pt-submit]');

    const close = () => {
      editorBox.remove();
      if (bubble !== userEl) bubble.style.display = '';
    };

    const doSubmit = async () => {
      submitBtn.disabled = true;
      try {
        await submitInlineEdit(userEl, ta.value);
        close();
      } catch (err) {
        showToast(err?.message || 'Không thể sửa tin nhắn', 'error');
        submitBtn.disabled = false;
      }
    };

    cancelBtn.addEventListener('click', (e) => { e.stopPropagation(); close(); });
    submitBtn.addEventListener('click', (e) => { e.stopPropagation(); void doSubmit(); });
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
      } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        e.stopPropagation();
        void doSubmit();
      }
    });

    if (bubble !== userEl) {
      bubble.style.display = 'none';
      bubble.parentNode.insertBefore(editorBox, bubble.nextSibling);
    } else {
      userEl.appendChild(editorBox);
    }
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  }

  // ---- 2B. Tool-Group Progress Summary & Auto-Collapse ----
  const autoCollapsedNodes = new WeakSet();

  function formatToolSummary(turn) {
    if (!turn || !turn.toolCount) return '';
    const bits = [];
    if (turn.reads) bits.push(`${turn.reads} đọc`);
    if (turn.edits) bits.push(`${turn.edits} sửa`);
    if (turn.commands) bits.push(`${turn.commands} lệnh`);
    if (turn.searches) bits.push(`${turn.searches} tìm`);
    if (turn.otherTools) bits.push(`${turn.otherTools} khác`);
    return bits.length ? `${turn.toolCount} tools (${bits.join(' · ')})` : `${turn.toolCount} tools`;
  }

  function syncToolProgressAndCollapse() {
    const prefs = getPrefs();
    const turns = window.__AGY_SESSION_STATS__?.turns || [];
    const responses = Array.from(document.querySelectorAll('[data-testid="agent-response"]'));

    responses.forEach((resp, idx) => {
      const turn = turns[idx];
      if (!turn) return;

      const summaryText = prefs.toolAutoCollapse ? formatToolSummary(turn) : '';
      const workedTrigger = resp.querySelector('[data-testid="worked-for-collapsible"]')
        || resp.parentElement?.querySelector?.('[data-testid="worked-for-collapsible"]');

      let badge = resp.querySelector('.agy-pt-tool-summary');
      if (summaryText && workedTrigger) {
        if (!badge) {
          badge = document.createElement('span');
          badge.className = 'agy-pt-tool-summary';
          workedTrigger.appendChild(badge);
        }
        if (badge.textContent !== summaryText) badge.textContent = summaryText;
      } else if (badge && !summaryText) {
        badge.remove();
      }

      if (prefs.toolAutoCollapse && turn.status === 'complete') {
        const collapsibles = resp.querySelectorAll('[data-testid="tool-group-collapsible"][aria-expanded="true"]');
        for (const el of collapsibles) {
          if (!autoCollapsedNodes.has(el)) {
            autoCollapsedNodes.add(el);
            try { el.click(); } catch (e) {}
          }
        }
      }
    });
  }

  // ---- Lifecycle & Sync Loop ----
  let lastPolledCid = '';
  let syncTimer = 0;

  function checkConversationChange() {
    const cid = currentConversationId();
    const stats = window.__AGY_SESSION_STATS__;
    const missingForCurrent = Boolean(cid && (!stats || stats.conversationId !== cid));
    if (cid && (cid !== lastPolledCid || missingForCurrent)) {
      const now = Date.now();
      if (cid !== lastPolledCid || now - (window.__AGY_PT_LAST_REQ_AT__ || 0) > 2000) {
        lastPolledCid = cid;
        window.__AGY_PT_LAST_REQ_AT__ = now;
        if (typeof window.agyRequestSessionStats === 'function') {
          try { window.agyRequestSessionStats(JSON.stringify({ conversationId: cid })); } catch (e) {}
        }
      }
    }
  }

  function runSync() {
    syncTimer = 0;
    ensureStyles();
    applyCompactClass();
    checkConversationChange();
    injectPowertoolsSidebarButton();
    renderComposerBar();
    syncBranchAndEdit();
    syncToolProgressAndCollapse();
  }

  function scheduleSync() {
    if (syncTimer) return;
    syncTimer = setTimeout(runSync, 140);
  }

  // Global hooks called from Rust CDP daemon
  window.__ANTIGRAVITY_SET_SESSION_STATS__ = function (data) {
    window.__AGY_SESSION_STATS__ = data;
    renderComposerBar();
    syncToolProgressAndCollapse();
  };

  window.__ANTIGRAVITY_SET_DASHBOARD__ = function (data) {
    window.__AGY_DASHBOARD_DATA__ = data;
    renderDashboard();
  };

  window.__ANTIGRAVITY_REMOVE_POWERTOOLS__ = function () {
    if (syncTimer) { clearTimeout(syncTimer); syncTimer = 0; }
    if (window.__AGY_PT_TOAST_TIMER__) { clearTimeout(window.__AGY_PT_TOAST_TIMER__); window.__AGY_PT_TOAST_TIMER__ = 0; }
    if (window.__AGY_PT_OBSERVER__) {
      try { window.__AGY_PT_OBSERVER__.disconnect(); } catch (e) {}
      window.__AGY_PT_OBSERVER__ = null;
    }
    if (window.__AGY_PT_AC__) {
      try { window.__AGY_PT_AC__.abort(); } catch (e) {}
      window.__AGY_PT_AC__ = null;
    }
    document.documentElement.removeAttribute('data-agy-compact');
    document.getElementById(PT_STYLE_ID)?.remove();
    document.getElementById(PT_SIDEBAR_BTN_ID)?.remove();
    document.getElementById(PT_CONTEXT_POPOVER_ID)?.remove();
    document.getElementById(PT_DASH_ID)?.remove();
    document.getElementById(PT_TOAST_ID)?.remove();
    document.querySelectorAll(`.${PT_COMPOSER_BAR_CLASS}, .agy-pt-branch-btn, .agy-pt-edit-btn, .agy-pt-tool-summary, .agy-pt-inline-editor`).forEach((el) => el.remove());
  };

  const ac = new AbortController();
  window.__AGY_PT_AC__ = ac;

  document.addEventListener('click', (e) => {
    const ctxBtn = e.target?.closest?.('[data-agy-pt-ctx-btn="1"]');
    if (ctxBtn) {
      e.preventDefault();
      e.stopPropagation();
      toggleContextPopover(ctxBtn);
      return;
    }
    const pop = document.getElementById(PT_CONTEXT_POPOVER_ID);
    if (pop && !pop.contains(e.target)) {
      pop.remove();
    }
  }, { signal: ac.signal });

  window.addEventListener('popstate', scheduleSync, { signal: ac.signal });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      document.getElementById(PT_CONTEXT_POPOVER_ID)?.remove();
      document.getElementById(PT_DASH_ID)?.remove();
    }
  }, { signal: ac.signal });

  if (!window.__AGY_PT_HISTORY_PATCHED__) {
    window.__AGY_PT_HISTORY_PATCHED__ = true;
    const origPush = history.pushState;
    const origReplace = history.replaceState;
    history.pushState = function (...args) {
      const r = origPush.apply(this, args);
      window.dispatchEvent(new Event('agy-pt-nav'));
      return r;
    };
    history.replaceState = function (...args) {
      const r = origReplace.apply(this, args);
      window.dispatchEvent(new Event('agy-pt-nav'));
      return r;
    };
  }
  window.addEventListener('agy-pt-nav', scheduleSync, { signal: ac.signal });

  function isOwnPowertoolsNode(node) {
    if (!node || node.nodeType !== 1) return false;
    return Boolean(
      node.id === PT_CONTEXT_POPOVER_ID ||
      node.id === PT_DASH_ID ||
      node.id === PT_TOAST_ID ||
      node.classList?.contains(PT_COMPOSER_BAR_CLASS) ||
      node.closest?.(`#${PT_CONTEXT_POPOVER_ID}, #${PT_DASH_ID}, #${PT_TOAST_ID}, .${PT_COMPOSER_BAR_CLASS}`)
    );
  }

  window.__AGY_PT_OBSERVER__ = new MutationObserver((mutations) => {
    const hasExternal = mutations.some((m) => {
      if (isOwnPowertoolsNode(m.target)) return false;
      for (const n of m.addedNodes) if (!isOwnPowertoolsNode(n)) return true;
      for (const n of m.removedNodes) if (!isOwnPowertoolsNode(n)) return true;
      return false;
    });
    if (hasExternal) scheduleSync();
  });
  window.__AGY_PT_OBSERVER__.observe(document.body, { childList: true, subtree: true });

  runSync();
})();
