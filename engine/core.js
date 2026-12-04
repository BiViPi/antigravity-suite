(() => {
  // Never run inside user web apps opened in Antigravity's split embedded browser
  if (!window.electronNative && !document.querySelector('.agy-shell')) {
    return 'Skipped non-Antigravity page';
  }

  const THEMES = /*__THEMES_PLACEHOLDER__*/{};
  const THEME_KEYS = Object.keys(THEMES);
  const DEFAULT_THEME_KEY = THEME_KEYS[0] || 'Default';

  const STORAGE_THEME = 'agy_theme_v3';
  const STORAGE_BUBBLE = 'agy_bubble_v3';
  const STORAGE_INPUT = 'agy_input_v3';
  const STORAGE_DIMMING = 'agy_dimming_v3';
  const STORAGE_WP_ENABLED = 'agy_wp_enabled_v3';
  const STORAGE_CUSTOM_WP = 'agy_custom_wp_v3';
  const STORAGE_USER_AVATAR = 'agy_user_avatar_v3';
  const STORAGE_AGENT_AVATAR = 'agy_agent_avatar_v3';
  const STORAGE_GLASS_BLUR = 'agy_glass_blur_v3';
  const STORAGE_AVATAR_SIZE = 'agy_avatar_size_v3';
  const STORAGE_AVATAR_RADIUS = 'agy_avatar_radius_v3';

  const CHECK_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;

  const INPUT_STYLES = {
    'sync': {
      label: 'Synced Ornament Frame',
      desc: 'Follows the active theme borders & decorative SVG ornament'
    },
    'double_gold': {
      label: 'Amber Gold Double Border',
      desc: 'Warm metallic double border with corner filigree'
    },
    'glass': {
      label: 'Translucent Crystal Glass',
      desc: 'Lets more of your background artwork shine through'
    },
    'minimal': {
      label: 'Minimal Clean',
      desc: 'Sleek subtle border without top decorative stickers'
    }
  };

  function getState() {
    const init = window.__AGY_INITIAL_CONFIG__ || {};
    const rawTheme = localStorage.getItem(STORAGE_THEME) || init.themeName || DEFAULT_THEME_KEY;
    const themeName = THEMES[rawTheme] ? rawTheme : DEFAULT_THEME_KEY;
    const rawBubble = localStorage.getItem(STORAGE_BUBBLE) || init.bubbleName || themeName;
    const bubbleName = THEMES[rawBubble] ? rawBubble : themeName;
    const inputStyle = localStorage.getItem(STORAGE_INPUT) || init.inputStyle || 'sync';
    const dimming = parseInt(localStorage.getItem(STORAGE_DIMMING) || (init.dimming !== undefined ? init.dimming : '69'), 10);
    const wpEnabled = localStorage.getItem(STORAGE_WP_ENABLED) !== null
      ? localStorage.getItem(STORAGE_WP_ENABLED) !== 'false'
      : (init.wpEnabled !== undefined ? init.wpEnabled : true);
    const customWp = localStorage.getItem(STORAGE_CUSTOM_WP) || init.customWp || '';
    const userAvatar = localStorage.getItem(STORAGE_USER_AVATAR) ?? init.userAvatar ?? '';
    const agentAvatar = localStorage.getItem(STORAGE_AGENT_AVATAR) ?? init.agentAvatar ?? '';
    const rawBlur = localStorage.getItem(STORAGE_GLASS_BLUR) ?? init.glassBlur;
    const glassBlur = rawBlur !== undefined && rawBlur !== null && rawBlur !== '' ? parseInt(rawBlur, 10) : 3;
    const rawAvSize = localStorage.getItem(STORAGE_AVATAR_SIZE) ?? init.avatarSize;
    const avatarSize = rawAvSize !== undefined && rawAvSize !== null && rawAvSize !== '' ? parseInt(rawAvSize, 10) : 32;
    const rawAvRad = localStorage.getItem(STORAGE_AVATAR_RADIUS) ?? init.avatarRadius;
    const avatarRadius = rawAvRad !== undefined && rawAvRad !== null && rawAvRad !== '' ? parseInt(rawAvRad, 10) : 50;
    return { themeName, bubbleName, inputStyle, dimming, wpEnabled, customWp, userAvatar, agentAvatar, glassBlur, avatarSize, avatarRadius };
  }

  // Downscale user/agent avatar uploads to 192x192 WebP once so theme_config.json stays tiny
  function compressAvatarFile(file, callback) {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        try {
          const size = 192;
          const canvas = document.createElement('canvas');
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext('2d');
          const natW = img.naturalWidth || size;
          const natH = img.naturalHeight || size;
          const side = Math.min(natW, natH);
          const sx = Math.max(0, Math.floor((natW - side) / 2));
          const sy = Math.max(0, Math.floor((natH - side) / 2));
          ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
          const out = canvas.toDataURL('image/webp', 0.88);
          canvas.width = 0;
          canvas.height = 0;
          callback(out && out.startsWith('data:image/webp') ? out : String(reader.result || ''));
        } catch (e) {
          callback(String(reader.result || ''));
        }
      };
      img.onerror = () => callback(String(reader.result || ''));
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  }

  // Downscale custom wallpaper uploads to max 2560px WebP so localStorage & theme_config.json stay compact
  function compressWallpaperFile(file, callback) {
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result || '');
      const img = new Image();
      img.onload = () => {
        try {
          const maxDim = 2560;
          const natW = img.naturalWidth || 1920;
          const natH = img.naturalHeight || 1080;
          const longest = Math.max(natW, natH);
          if (file.type === 'image/webp' && longest <= maxDim && file.size <= 1200 * 1024) {
            callback(raw);
            return;
          }
          const scale = longest > maxDim ? maxDim / longest : 1;
          const w = Math.max(1, Math.round(natW * scale));
          const h = Math.max(1, Math.round(natH * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            callback(raw);
            return;
          }
          ctx.drawImage(img, 0, 0, w, h);
          const out = canvas.toDataURL('image/webp', 0.86);
          canvas.width = 0;
          canvas.height = 0;
          callback(out && out.startsWith('data:image/webp') ? out : raw);
        } catch (e) {
          callback(raw);
        }
      };
      img.onerror = () => callback(raw);
      img.src = raw;
    };
    reader.readAsDataURL(file);
  }

  const MAX_BLUR_CACHE = 4;

  // Convert large base64 data: URIs into tiny ~60-byte blob: Object URLs so Blink never
  // parses or inherits 700 KB CSS strings across thousands of DOM nodes.
  function toShortBlobUrl(uri) {
    if (!uri || !uri.startsWith('data:') || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
      return uri;
    }
    const cache = window.__AGY_BLOB_CACHE__ instanceof Map
      ? window.__AGY_BLOB_CACHE__
      : (window.__AGY_BLOB_CACHE__ = new Map());
    const key = `${uri.slice(0, 80)}|${uri.length}|${uri.slice(-24)}`;
    const existing = cache.get(key);
    if (existing) return existing;
    try {
      const comma = uri.indexOf(',');
      if (comma === -1) return uri;
      const meta = uri.slice(5, comma);
      const dataPart = uri.slice(comma + 1);
      const mime = (meta.split(';')[0] || 'application/octet-stream').trim();
      let blob;
      if (meta.includes(';base64')) {
        const bin = atob(dataPart);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        blob = new Blob([bytes], { type: mime });
      } else {
        blob = new Blob([decodeURIComponent(dataPart)], { type: mime });
      }
      const objUrl = URL.createObjectURL(blob);
      cache.set(key, objUrl);
      while (cache.size > 16) {
        const oldestKey = cache.keys().next().value;
        const oldUrl = cache.get(oldestKey);
        cache.delete(oldestKey);
        if (oldUrl && oldUrl.startsWith('blob:')) {
          try { URL.revokeObjectURL(oldUrl); } catch (e) {}
        }
      }
      return objUrl;
    } catch (e) {
      return uri;
    }
  }

  function putBlurCache(key, val) {
    const cache = window.__AGY_BLUR_CACHE__ || (window.__AGY_BLUR_CACHE__ = new Map());
    if (cache.has(key)) cache.delete(key);
    cache.set(key, val);
    while (cache.size > MAX_BLUR_CACHE) {
      const oldestKey = cache.keys().next().value;
      const oldVal = cache.get(oldestKey);
      cache.delete(oldestKey);
      if (typeof oldVal === 'string' && oldVal.startsWith('blob:')) {
        try { URL.revokeObjectURL(oldVal); } catch (e) {}
      }
    }
  }

  function flushMetricsStyle() {
    const ms = window.__AGY_METRICS_STATE__ || (window.__AGY_METRICS_STATE__ = {
      glassBg: '',
      beforeClip: '',
      holeClip: ''
    });
    let css = '';
    if (ms.glassBg || ms.beforeClip) {
      css += '.agy-shell::before{';
      if (ms.glassBg) css += `background-image:${ms.glassBg}!important;`;
      if (ms.beforeClip) css += `clip-path:${ms.beforeClip}!important;`;
      css += '}';
    }
    if (ms.holeClip) {
      css += `body[data-has-browser-hole="true"] .agy-shell[data-agy-hole-active="1"]::after{clip-path:${ms.holeClip}!important;}`;
    }
    if (css === window.__AGY_LAST_METRICS_CSS__) return;
    window.__AGY_LAST_METRICS_CSS__ = css;
    let el = document.getElementById('antigravity-custom-theme-metrics');
    if (!el) {
      el = document.createElement('style');
      el.id = 'antigravity-custom-theme-metrics';
      document.head.appendChild(el);
    }
    el.textContent = css;
  }

  // Pre-bake L-shaped header/sidebar glass blur (debounced + LRU-capped + blob: URL) to avoid per-frame GPU backdrop readback
  function syncPrebakedGlass(wpUrl, overlayRgb, overlayAlpha, tintBg, blurStr, deferMs = 0) {
    if (window.__AGY_BLUR_TIMER__) {
      clearTimeout(window.__AGY_BLUR_TIMER__);
      window.__AGY_BLUR_TIMER__ = 0;
    }
    const ms = window.__AGY_METRICS_STATE__ || (window.__AGY_METRICS_STATE__ = { glassBg: '', beforeClip: '', holeClip: '' });
    if (!wpUrl) {
      ms.glassBg = '';
      flushMetricsStyle();
      return;
    }
    const key = `${wpUrl.slice(0, 64)}|${wpUrl.length}|${overlayRgb}|${overlayAlpha.toFixed(3)}|${tintBg}|${blurStr}`;
    const cache = window.__AGY_BLUR_CACHE__ instanceof Map
      ? window.__AGY_BLUR_CACHE__
      : (window.__AGY_BLUR_CACHE__ = new Map());
    const cached = cache.get(key);
    if (cached) {
      putBlurCache(key, cached);
      ms.glassBg = 'url("' + cached + '")';
      flushMetricsStyle();
      return;
    }

    const gen = (window.__AGY_BLUR_GEN__ = (window.__AGY_BLUR_GEN__ || 0) + 1);
    const runBake = () => {
      if (window.__AGY_BLUR_GEN__ !== gen) return;
      const img = new Image();
      img.onload = () => {
        if (window.__AGY_BLUR_GEN__ !== gen) return;
        try {
          const w = 640;
          const h = Math.max(180, Math.round((img.naturalHeight || 1440) * (w / (img.naturalWidth || 2560))));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) return;
          const pxMatch = String(blurStr !== undefined ? blurStr : '3px').match(/(\d+(?:\.\d+)?)/);
          const scaledBlur = Math.max(0, Math.min(16, Math.round((pxMatch ? parseFloat(pxMatch[1]) : 3) * 0.75)));
          ctx.filter = scaledBlur > 0 ? `blur(${scaledBlur}px)` : 'none';
          ctx.drawImage(img, -12, -12, w + 24, h + 24);
          ctx.filter = 'none';
          ctx.fillStyle = `rgba(${overlayRgb}, ${overlayAlpha})`;
          ctx.fillRect(0, 0, w, h);
          if (tintBg) {
            ctx.fillStyle = tintBg;
            ctx.fillRect(0, 0, w, h);
          }
          const applyBakedUrl = (bakedUrl) => {
            canvas.width = 0;
            canvas.height = 0;
            if (!bakedUrl || window.__AGY_BLUR_GEN__ !== gen) {
              if (bakedUrl && bakedUrl.startsWith('blob:')) {
                try { URL.revokeObjectURL(bakedUrl); } catch (e) {}
              }
              return;
            }
            putBlurCache(key, bakedUrl);
            const curMs = window.__AGY_METRICS_STATE__ || (window.__AGY_METRICS_STATE__ = { glassBg: '', beforeClip: '', holeClip: '' });
            curMs.glassBg = 'url("' + bakedUrl + '")';
            flushMetricsStyle();
          };
          if (typeof canvas.toBlob === 'function' && typeof URL.createObjectURL === 'function') {
            canvas.toBlob((blob) => {
              if (blob) applyBakedUrl(URL.createObjectURL(blob));
              else applyBakedUrl(canvas.toDataURL('image/webp', 0.85));
            }, 'image/webp', 0.85);
          } else {
            applyBakedUrl(canvas.toDataURL('image/webp', 0.85));
          }
        } catch (e) {}
      };
      img.src = wpUrl;
    };

    if (deferMs > 0) {
      window.__AGY_BLUR_TIMER__ = setTimeout(runBake, deferMs);
    } else {
      runBake();
    }
  }

  function persistThemeConfig(st, debounce) {
    if (typeof window.agySaveThemeConfig !== 'function') return;
    if (window.__AGY_SAVE_TIMER__) {
      clearTimeout(window.__AGY_SAVE_TIMER__);
      window.__AGY_SAVE_TIMER__ = 0;
    }
    const flush = () => {
      window.__AGY_SAVE_TIMER__ = 0;
      try {
        window.agySaveThemeConfig(JSON.stringify(st));
      } catch (e) {}
    };
    if (debounce) {
      window.__AGY_SAVE_TIMER__ = setTimeout(flush, 200);
    } else {
      flush();
    }
  }

  function applyTheme(overrides = {}, opts = {}) {
    const st = { ...getState(), ...overrides };
    try {
      localStorage.setItem(STORAGE_THEME, st.themeName);
      localStorage.setItem(STORAGE_BUBBLE, st.bubbleName);
      localStorage.setItem(STORAGE_INPUT, st.inputStyle);
      localStorage.setItem(STORAGE_DIMMING, String(st.dimming));
      localStorage.setItem(STORAGE_WP_ENABLED, String(st.wpEnabled));
      if (overrides.customWp !== undefined) {
        localStorage.setItem(STORAGE_CUSTOM_WP, overrides.customWp);
      }
      if (overrides.userAvatar !== undefined) {
        localStorage.setItem(STORAGE_USER_AVATAR, overrides.userAvatar);
      }
      if (overrides.agentAvatar !== undefined) {
        localStorage.setItem(STORAGE_AGENT_AVATAR, overrides.agentAvatar);
      }
      if (overrides.glassBlur !== undefined) {
        localStorage.setItem(STORAGE_GLASS_BLUR, String(st.glassBlur));
      }
      if (overrides.avatarSize !== undefined) {
        localStorage.setItem(STORAGE_AVATAR_SIZE, String(st.avatarSize));
      }
      if (overrides.avatarRadius !== undefined) {
        localStorage.setItem(STORAGE_AVATAR_RADIUS, String(st.avatarRadius));
      }
    } catch (e) {}

    if (!opts.skipSave) {
      persistThemeConfig(st, Boolean(opts.debounceSave));
    }

    const mainTheme = THEMES[st.themeName] || THEMES[DEFAULT_THEME_KEY];
    const bubbleTheme = THEMES[st.bubbleName] || mainTheme;
    const rawWpUrl = st.customWp || mainTheme.wallpaper || '';
    const wpUrl = toShortBlobUrl(rawWpUrl);

    const oldLegacy = document.getElementById('antigravity-ho-ly-chibi-theme');
    if (oldLegacy) oldLegacy.remove();

    let styleEl = document.getElementById('antigravity-custom-theme-active');
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = 'antigravity-custom-theme-active';
      document.head.appendChild(styleEl);
    }

    const overlayAlpha = mainTheme.clearBackdrop
      ? Math.min(0.92, Math.max(0.0, ((st.dimming - 10) / 82) * 0.85))
      : Math.min(0.92, Math.max(0.12, (st.dimming / 100) * 0.78));
    const overlayRgb = mainTheme.overlayRgb || '10, 7, 6';
    const bgPosition = mainTheme.bgPosition || 'center center';
    const secondaryGlowStop = mainTheme.secondaryGlow
      ? `, radial-gradient(circle at 22% 72%, ${mainTheme.secondaryGlow} 0%, transparent 55%)`
      : '';

    let bgLayers = '';
    if (wpUrl) {
      bgLayers = mainTheme.clearBackdrop
        ? `linear-gradient(180deg, rgba(${overlayRgb}, ${overlayAlpha}) 0%, rgba(${overlayRgb}, ${overlayAlpha}) 100%), url("${wpUrl}")`
        : `radial-gradient(circle at 75% 40%, ${mainTheme.glow} 0%, transparent 65%)${secondaryGlowStop}, linear-gradient(180deg, rgba(${overlayRgb}, ${overlayAlpha * 0.85}) 0%, rgba(${overlayRgb}, ${overlayAlpha}) 100%), url("${wpUrl}")`;
    } else {
      bgLayers = mainTheme.pureBg || `radial-gradient(circle at 75% 30%, ${mainTheme.glow} 0%, transparent 60%), linear-gradient(160deg, rgba(${overlayRgb}, 0.96) 0%, #070910 100%)`;
    }

    const wpCss = st.wpEnabled ? `
      .agy-shell {
        background-image: ${bgLayers} !important;
        background-size: cover !important;
        background-position: ${bgPosition} !important;
        background-repeat: no-repeat !important;
        image-rendering: auto !important;
      }
      .agy-sheet,
      .agy-inset-shell,
      .browser-hole-opaque,
      [data-main-content-body="true"],
      [data-side-panel-body="true"],
      [class*="agy-inset-shell"],
      [class*="--shell-canvas"],
      .agy-shell div.absolute.bottom-0.pointer-events-none,
      .agy-shell [class*="z-50"] .pointer-events-none.right-full,
      .agy-shell [data-main-content-body="true"] .bg-background,
      .agy-shell [data-side-panel-body="true"] .bg-background,
      .agy-shell [data-testid="sidebar-split"] .bg-background {
        background: transparent !important;
        background-color: transparent !important;
        background-image: none !important;
      }
      /* Browser split-pane hole cutout: keep wallpaper & L-glass visible outside [data-browser-hole] without covering live BrowserView */
      body[data-has-browser-hole="true"] .agy-shell[data-agy-hole-active="1"]::after {
        content: "";
        position: absolute;
        inset: 0;
        z-index: 0;
        pointer-events: none;
        background-image: ${bgLayers};
        background-size: cover;
        background-position: ${bgPosition};
        background-repeat: no-repeat;
        clip-path: var(--agy-hole-clip, none);
        will-change: transform;
      }
      body[data-has-browser-hole="true"] .agy-shell[data-agy-hole-active="1"] > :not([data-has-browser-hole="true"]):not([data-browser-hole]:not([data-browser-hole="false"])):not(.settings-modal-container),
      body[data-has-browser-hole="true"] .agy-shell[data-agy-hole-active="1"] .browser-hole-opaque:not([data-has-browser-hole="true"]),
      body[data-has-browser-hole="true"] .agy-shell[data-agy-hole-active="1"] [data-pane-id]:not([data-has-browser-hole="true"]),
      body[data-has-browser-hole="true"] .agy-shell[data-agy-hole-active="1"] [data-tiling-pane]:not([data-has-browser-hole="true"]),
      body[data-has-browser-hole="true"] .agy-shell[data-agy-hole-active="1"] [data-main-content-header]:not([data-has-browser-hole="true"]),
      body[data-has-browser-hole="true"] .agy-shell[data-agy-hole-active="1"] [data-side-panel-strip]:not([data-has-browser-hole="true"]) {
        background: transparent !important;
        background-color: transparent !important;
        background-image: none !important;
      }
      body[data-has-browser-hole="true"] .agy-shell[data-agy-hole-active="1"] :is([data-main-content-body], [data-side-panel-body]):not([data-has-browser-hole="true"]) {
        box-shadow: none !important;
      }
      body[data-has-browser-hole="true"] .agy-shell[data-agy-hole-active="1"] [data-split-sash] {
        background: rgba(56, 189, 248, 0.14) !important;
        background-image: none !important;
      }
    ` : `
      .agy-shell {
        background: #111113 !important;
      }
    `;

    const defaultCornerSvg = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 40 40'%3E%3Cpath d='M2 20 L2 6 Q2 2 6 2 L20 2' stroke='%23fbbf24' stroke-width='1.5' fill='none' opacity='0.65'/%3E%3Ccircle cx='6' cy='6' r='2' fill='%23fbbf24' opacity='0.75'/%3E%3C/svg%3E";
    const cornerFiligreeUrl = toShortBlobUrl(bubbleTheme.cornerSvg || defaultCornerSvg);
    const stickerUrl = toShortBlobUrl(bubbleTheme.sticker || '');

    const bubbleStickerCss = stickerUrl ? (bubbleTheme.isOrnament ? `
      .group\\/user-input-step {
        padding-top: 18px !important;
      }
      .agy-user-bubble-frame::before {
        content: "";
        position: absolute;
        top: ${bubbleTheme.stickerTop}px;
        right: ${bubbleTheme.stickerRight}px;
        width: ${bubbleTheme.stickerW}px;
        height: ${bubbleTheme.stickerH}px;
        background-image: url("${stickerUrl}");
        background-size: contain;
        background-position: center;
        background-repeat: no-repeat;
        z-index: 25;
        pointer-events: none;
      }
    ` : `
      .group\\/user-input-step {
        padding-top: ${Math.max(36, Math.abs(bubbleTheme.stickerTop) + 8)}px !important;
      }
      .agy-user-bubble-frame::before {
        content: "";
        position: absolute;
        top: ${bubbleTheme.stickerTop}px;
        right: ${bubbleTheme.stickerRight}px;
        width: ${bubbleTheme.stickerW}px;
        height: ${bubbleTheme.stickerH}px;
        background-image: url("${stickerUrl}");
        background-size: contain;
        background-position: bottom center;
        background-repeat: no-repeat;
        z-index: 25;
        pointer-events: none;
      }
    `) : `
      .agy-user-bubble-frame::before { display: none !important; }
    `;

    const showInputSticker = st.inputStyle !== 'minimal' && stickerUrl;
    const inputStickerCss = showInputSticker ? (bubbleTheme.isOrnament ? `
      .surface-composer {
        margin-top: 16px !important;
        overflow: visible !important;
      }
      .surface-composer::before {
        content: "";
        position: absolute;
        top: ${bubbleTheme.stickerTop}px;
        right: 16px;
        width: ${bubbleTheme.stickerW + 8}px;
        height: ${bubbleTheme.stickerH + 2}px;
        background-image: url("${stickerUrl}");
        background-size: contain;
        background-position: center;
        background-repeat: no-repeat;
        z-index: 30;
        pointer-events: none;
      }
      .surface-composer::after {
        content: "";
        position: absolute;
        bottom: 3px;
        left: 4px;
        width: 16px;
        height: 16px;
        background-image: url("${cornerFiligreeUrl}");
        background-size: contain;
        background-repeat: no-repeat;
        transform: rotate(180deg);
        z-index: 25;
        pointer-events: none;
        opacity: 0.78;
      }
    ` : `
      .surface-composer {
        margin-top: 28px !important;
        overflow: visible !important;
      }
      .surface-composer::before {
        content: "";
        position: absolute;
        top: ${bubbleTheme.stickerTop - 4}px;
        right: 16px;
        width: ${bubbleTheme.stickerW + 6}px;
        height: ${bubbleTheme.stickerH + 6}px;
        background-image: url("${stickerUrl}");
        background-size: contain;
        background-position: bottom center;
        background-repeat: no-repeat;
        z-index: 30;
        pointer-events: none;
      }
      .surface-composer::after { display: none !important; }
    `) : `
      .surface-composer::before,
      .surface-composer::after { display: none !important; }
    `;

    const inputCardBg =
      st.inputStyle === 'glass'
        ? (bubbleTheme.inputGlassBg || 'rgba(20, 15, 13, 0.52)')
        : st.inputStyle === 'double_gold'
        ? 'linear-gradient(145deg, rgba(44, 28, 20, 0.90) 0%, rgba(24, 15, 12, 0.92) 100%)'
        : (bubbleTheme.inputCardBg || 'rgba(28, 19, 16, 0.88)');

    const inputOuterBorder =
      st.inputStyle === 'double_gold'
        ? 'linear-gradient(135deg, #f59e0b 0%, rgba(217, 119, 6, 0.35) 50%, #fbbf24 100%)'
        : bubbleTheme.frameBg;

    const isLight = Boolean(mainTheme.isLight);
    const sidebarBg = mainTheme.sidebarBg || 'rgba(14, 10, 8, 0.68)';
    const sidebarHoverBg = mainTheme.sidebarHoverBg || 'rgba(255, 255, 255, 0.08)';
    const sidebarActiveBg = mainTheme.sidebarActiveBg || (isLight ? sidebarHoverBg : (mainTheme.glow || 'rgba(255, 255, 255, 0.10)'));
    const btnBg = mainTheme.btnBg || 'rgba(48, 30, 22, 0.62)';
    const modalBg = mainTheme.modalBg || 'rgba(14, 12, 12, 0.96)';
    const innerBubbleBorder = bubbleTheme.isScroll
      ? '2px solid #78350f'
      : (bubbleTheme.innerBorder || '1px solid rgba(255, 255, 255, 0.06)');

    const uiInk = mainTheme.uiTextColor || (isLight ? '#0f172a' : 'rgba(248, 250, 252, 0.96)');
    const uiMutedInk = mainTheme.uiMutedColor || (isLight ? '#334155' : 'rgba(241, 245, 249, 0.92)');
    const uiShadow = isLight ? 'none' : '0 1px 4px rgba(0, 0, 0, 0.92), 0 0 8px rgba(0, 0, 0, 0.68)';
    const pillBg = mainTheme.pillBg || (isLight ? 'rgba(255, 255, 255, 0.78)' : 'rgba(6, 11, 24, 0.78)');
    const pillHoverBg = mainTheme.pillHoverBg || (isLight ? 'rgba(255, 255, 255, 0.94)' : 'rgba(10, 18, 38, 0.92)');
    const pillText = mainTheme.pillTextColor || (isLight ? '#0f172a' : '#f8fafc');
    const pillBorder = mainTheme.pillBorder || (isLight ? 'rgba(15, 23, 42, 0.16)' : 'rgba(255, 255, 255, 0.16)');
    const preCodeBg = isLight ? `rgba(${overlayRgb}, 0.72)` : `rgba(${overlayRgb}, 0.56)`;

    const effectiveUserAvatar = toShortBlobUrl(st.userAvatar === 'none' ? '' : (st.userAvatar || mainTheme.userAvatar || ''));
    const effectiveAgentAvatar = toShortBlobUrl(st.agentAvatar === 'none' ? '' : (st.agentAvatar || mainTheme.agentAvatar || ''));
    const avSize = Math.min(52, Math.max(22, Number(st.avatarSize) || 32));
    const avAgentSize = Math.max(22, avSize - 2);
    const avRadius = Math.min(50, Math.max(0, Number.isFinite(Number(st.avatarRadius)) ? Number(st.avatarRadius) : 50));

    const avatarCss = `
      ${effectiveUserAvatar ? `
      .agy-shell [data-testid="user-message"] {
        position: relative !important;
        padding-right: ${avSize + 10}px !important;
      }
      .agy-shell [data-testid="user-message"]::after {
        content: "";
        position: absolute;
        right: 0;
        bottom: 6px;
        width: ${avSize}px;
        height: ${avSize}px;
        border-radius: ${avRadius}%;
        background-image: url("${effectiveUserAvatar}");
        background-size: cover;
        background-position: center;
        border: 1.5px solid ${mainTheme.primary};
        box-shadow: 0 2px 10px rgba(0, 0, 0, 0.4), 0 0 8px ${mainTheme.glow};
        pointer-events: none;
      }
      ` : ''}
      ${effectiveAgentAvatar ? `
      .agy-shell [data-testid="agent-response"] {
        position: relative !important;
        padding-left: ${avAgentSize + 22}px !important;
        min-height: ${avAgentSize + 20}px !important;
      }
      .agy-shell [data-testid="agent-response"]::before {
        content: "";
        position: absolute;
        top: 12px;
        left: 12px;
        width: ${avAgentSize}px;
        height: ${avAgentSize}px;
        border-radius: ${avRadius}%;
        background-image: url("${effectiveAgentAvatar}");
        background-size: cover;
        background-position: center;
        border: 1.5px solid ${mainTheme.secondary || mainTheme.primary};
        box-shadow: 0 2px 10px rgba(0, 0, 0, 0.4), 0 0 8px ${mainTheme.secondaryGlow || mainTheme.glow};
        pointer-events: none;
      }
      ` : ''}
    `;

    const sidebarEnhanceCss = isLight ? `
      .agy-shell .bg-sidebar a,
      .agy-shell .bg-sidebar span,
      .agy-shell .bg-sidebar button {
        color: ${uiInk};
      }
      .agy-shell .bg-sidebar .text-muted-foreground,
      .agy-shell .bg-sidebar .text-secondary-foreground {
        color: ${uiMutedInk} !important;
      }
    ` : (mainTheme.sidebarEnhanceText ? `
      .agy-shell .bg-sidebar .text-muted-foreground,
      .agy-shell .bg-sidebar .text-secondary-foreground {
        color: ${uiMutedInk} !important;
      }
    ` : '');

    const aiCardCss = mainTheme.aiCardBg ? `
      /* Translucent reading card for AI responses (zero live backdrop-filter, lightweight shadow) */
      .agy-shell [data-testid="agent-response"] {
        background: ${mainTheme.aiCardBg} !important;
        ${isLight ? `color: ${uiInk} !important;` : ''}
        backdrop-filter: none !important;
        border: 1px solid ${mainTheme.aiCardBorder || (isLight ? 'rgba(15, 23, 42, 0.12)' : 'rgba(255, 255, 255, 0.1)')} !important;
        border-radius: 14px !important;
        padding: 12px 16px !important;
        box-shadow: none !important;
        box-sizing: border-box !important;
        overflow: hidden !important;
      }
      .agy-shell [data-testid="agent-response"] .md-table-bleed,
      .agy-shell [data-testid="agent-response"] .md-table-host {
        width: 100% !important;
        min-width: 0 !important;
        max-width: 100% !important;
        margin-left: 0 !important;
        margin-right: 0 !important;
        margin-inline: 0 !important;
        left: auto !important;
        right: auto !important;
        transform: none !important;
        box-sizing: border-box !important;
      }
      .agy-shell [data-testid="agent-response"] .md-table-scroll {
        display: block !important;
        width: 100% !important;
        min-width: 0 !important;
        max-width: 100% !important;
        overflow-x: auto !important;
        overflow-y: hidden !important;
        padding-left: 0 !important;
        padding-right: 0 !important;
        padding-bottom: 2px !important;
        box-sizing: border-box !important;
        /* Keep standard scrollbar-width: auto so Chromium does not disable ::-webkit-scrollbar */
        scrollbar-width: auto !important;
        scrollbar-color: auto !important;
      }
      .agy-shell [data-testid="agent-response"] .md-table-frame {
        /* .md-table-frame sits INSIDE .md-table-scroll; forcing width:100% + overflow:hidden hid overflow from .md-table-scroll */
        width: fit-content !important;
        min-width: 100% !important;
        max-width: none !important;
        margin: 0 !important;
        transform: none !important;
        box-sizing: border-box !important;
      }
      .agy-shell [data-testid="agent-response"] :is(.md-math-display, .katex-display) {
        display: block !important;
        width: 100% !important;
        min-width: 0 !important;
        max-width: 100% !important;
        overflow-x: auto !important;
        overflow-y: hidden !important;
        padding-bottom: 4px !important;
        box-sizing: border-box !important;
        scrollbar-width: auto !important;
        scrollbar-color: auto !important;
      }
      .agy-shell [data-testid="agent-response"] :not(.md-math-display):not(.katex-display) > .katex {
        display: inline-block !important;
        max-width: 100% !important;
        overflow-x: auto !important;
        overflow-y: hidden !important;
        vertical-align: middle !important;
        box-sizing: border-box !important;
        scrollbar-width: auto !important;
        scrollbar-color: auto !important;
      }
      .agy-shell [data-testid="agent-response"] :is(.md-table-scroll, .md-math-display, .katex-display, :not(.md-math-display):not(.katex-display) > .katex)::-webkit-scrollbar {
        height: 8px !important;
        display: block !important;
      }
      .agy-shell [data-testid="agent-response"] :is(.md-table-scroll, .md-math-display, .katex-display, :not(.md-math-display):not(.katex-display) > .katex)::-webkit-scrollbar-track {
        background: ${isLight ? 'rgba(15, 23, 42, 0.06)' : 'rgba(255, 255, 255, 0.06)'} !important;
        border-radius: 9999px !important;
      }
      .agy-shell [data-testid="agent-response"] :is(.md-table-scroll, .md-math-display, .katex-display, :not(.md-math-display):not(.katex-display) > .katex)::-webkit-scrollbar-thumb {
        background: ${isLight ? 'rgba(15, 23, 42, 0.34)' : 'rgba(148, 163, 184, 0.48)'} !important;
        border-radius: 9999px !important;
      }
      .agy-shell [data-testid="agent-response"] :is(.md-table-scroll, .md-math-display, .katex-display, :not(.md-math-display):not(.katex-display) > .katex)::-webkit-scrollbar-thumb:hover {
        background: ${isLight ? 'rgba(15, 23, 42, 0.54)' : 'rgba(148, 163, 184, 0.72)'} !important;
      }
      .agy-shell [data-testid="agent-response"] table {
        width: 100% !important;
        min-width: 100% !important;
        max-width: none !important;
        margin: 0 !important;
        table-layout: auto !important;
        box-sizing: border-box !important;
      }
      .agy-shell [data-testid="agent-response"] :is(th, td) {
        max-width: none !important;
        white-space: normal !important;
        word-break: normal !important;
        overflow-wrap: break-word !important;
        padding: 8px 12px !important;
      }
      .agy-shell [data-testid="agent-response"] :is(td, th) .inline-pill-wrap {
        min-width: 0 !important;
      }
      ${isLight ? `
      .agy-shell [data-main-content-body="true"],
      .agy-shell [data-testid="agent-response"] :is(p, li, span, code, h1, h2, h3, h4, strong, td, th) {
        color: ${uiInk};
      }
      ` : ''}
      .agy-shell [data-main-content-body="true"] h1,
      .agy-shell [data-main-content-body="true"] h2 {
        text-shadow: ${isLight ? 'none' : '0 2px 10px rgba(0, 0, 0, 0.85)'};
      }
    ` : '';

    const useUnifiedGlass = Boolean(st.wpEnabled && wpUrl && mainTheme.unifiedGlass);
    if (useUnifiedGlass && typeof syncShellMetrics === 'function') {
      syncShellMetrics();
    }
    if (useUnifiedGlass) {
      const effectiveBlur = Number.isFinite(st.glassBlur) ? `${st.glassBlur}px` : (mainTheme.headerBlur || '3px');
      syncPrebakedGlass(wpUrl, overlayRgb, overlayAlpha, mainTheme.headerBg || '', effectiveBlur, opts.debounceSave ? 80 : 0);
    } else {
      syncPrebakedGlass(null);
    }

    const sidePanelCss = st.wpEnabled ? `
      /* Frosted pre-baked glass + dark/light reading scrim for right-side Artifact / Text / Diff split panels */
      body:not([data-has-browser-hole="true"]) .agy-shell [data-side-panel-body="true"]:not([data-has-browser-hole="true"]) {
        background: ${mainTheme.aiCardBg || `rgba(${overlayRgb}, 0.72)`} !important;
        ${isLight ? `color: ${uiInk} !important;` : ''}
        backdrop-filter: none !important;
        border-left: 1px solid ${mainTheme.aiCardBorder || (isLight ? 'rgba(15, 23, 42, 0.14)' : 'rgba(255, 255, 255, 0.14)')} !important;
        box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.04) !important;
      }
      body:not([data-has-browser-hole="true"]) .agy-shell [data-side-panel-body="true"]:not([data-has-browser-hole="true"]) pre {
        background: ${preCodeBg} !important;
        border: 1px solid ${mainTheme.aiCardBorder || (isLight ? 'rgba(15, 23, 42, 0.14)' : 'rgba(255, 255, 255, 0.14)')} !important;
        border-radius: 10px !important;
      }
      .agy-shell [data-side-panel-body="true"] :is(h1, h2, h3, h4) {
        ${isLight ? `color: ${uiInk} !important;` : ''}
        text-shadow: ${isLight ? 'none' : '0 1px 6px rgba(0, 0, 0, 0.85)'};
      }
    ` : '';

    const headerCss = mainTheme.headerBg ? `
      /* Frosted top titlebar & seamless L-shaped unified glass (zero live backdrop-filter) */
      ${useUnifiedGlass ? `
      .agy-shell {
        position: relative !important;
      }
      .agy-shell > div:first-of-type {
        position: relative !important;
        z-index: 3 !important;
      }
      .agy-shell > div:not(:first-of-type) {
        position: relative !important;
        z-index: 2 !important;
      }
      .agy-shell::before {
        content: "";
        position: absolute;
        inset: 0;
        z-index: 1;
        pointer-events: none;
        background-color: ${mainTheme.headerBg};
        background-image: none;
        background-size: cover;
        background-position: ${bgPosition};
        background-repeat: no-repeat;
        backdrop-filter: none !important;
        will-change: transform;
        clip-path: polygon(0 0, 100% 0, 100% 75px, 256px 75px, 256px 100%, 0 100%);
      }
      .agy-shell [class*="@container/titlebar"] {
        background: transparent !important;
        backdrop-filter: none !important;
        border-bottom: 1px solid ${mainTheme.headerBorder || 'rgba(56, 189, 248, 0.10)'} !important;
      }
      ` : `
      .agy-shell [class*="@container/titlebar"] {
        background: ${mainTheme.headerBg} !important;
        backdrop-filter: none !important;
        border-bottom: 1px solid ${mainTheme.headerBorder || 'rgba(56, 189, 248, 0.15)'} !important;
      }
      `}
      .agy-shell [class*="@container/titlebar"] [data-testid="breadcrumb-segment"],
      .agy-shell [class*="@container/titlebar"] [data-testid="pane-titlebar-toolbar"] button,
      .agy-shell [class*="@container/titlebar"] [data-testid="pane-titlebar-toolbar"] span {
        color: ${uiInk} !important;
        text-shadow: ${uiShadow};
      }
      .agy-shell [class*="@container/titlebar"] [data-testid="pane-titlebar-toolbar"] button.border {
        background: ${isLight ? 'rgba(255, 255, 255, 0.56)' : 'rgba(6, 11, 24, 0.36)'} !important;
        border-color: ${pillBorder} !important;
      }
    ` : '';

    const sidebarOuterCss = useUnifiedGlass ? `
      .agy-shell aside,
      .agy-shell [data-sidebar="true"],
      .agy-shell .bg-sidebar:not(.surface-opaque) {
        background: transparent !important;
        backdrop-filter: none !important;
      }
    ` : `
      .agy-shell aside,
      .agy-shell [data-sidebar="true"],
      .agy-shell .bg-sidebar:not(.surface-opaque) {
        background: ${sidebarBg} !important;
        backdrop-filter: none !important;
      }
    `;

    const opaquePopoverBg = mainTheme.popoverBg || String(modalBg || (isLight ? `rgb(${overlayRgb})` : '#080e1c')).replace(
      /rgba\(\s*(\d+\s*,\s*\d+\s*,\s*\d+)\s*,\s*[\d.]+\s*\)/i,
      'rgb($1)'
    );
    const sidebarFadeColor = String(mainTheme.cardSelectedBg || opaquePopoverBg).replace(
      /rgba\(\s*(\d+\s*,\s*\d+\s*,\s*\d+)\s*,\s*[\d.]+\s*\)/i,
      'rgba($1, 0.94)'
    );
    const settingsNavBg = String(mainTheme.modalHeaderBg || opaquePopoverBg).replace(
      /rgba\(\s*(\d+\s*,\s*\d+\s*,\s*\d+)\s*,\s*[\d.]+\s*\)/i,
      'rgb($1)'
    );

    const chatMarkdown = '.agy-shell [data-testid="agent-response"] [data-markdown-root]';
    const chatCode = `${chatMarkdown} :is(pre, .shiki)`;
    const accent = mainTheme.primary || (isLight ? '#0284c7' : '#38bdf8');
    const secondaryAccent = mainTheme.secondary || accent;
    const themedMix = (base, tint, amount) => `color-mix(in srgb, ${base}, ${tint} ${amount}%)`;
    const codeSurface = themedMix(isLight ? '#f8fbff' : '#0d1422', accent, 8);
    const inlineSurface = themedMix(isLight ? '#f2f7ff' : '#101929', accent, 24);
    const codeInk = isLight ? '#17263b' : '#ecf5ff';
    const codeBorder = themedMix(isLight ? '#b0bfd2' : '#405573', accent, 28);
    const syntax = {
      function: themedMix(isLight ? '#06476e' : '#ade0ff', accent, isLight ? 20 : 14),
      module: themedMix(isLight ? '#743707' : '#ffe0a0', secondaryAccent, isLight ? 15 : 12),
      type: isLight ? '#075657' : '#85e5d9',
      keyword: isLight ? '#612594' : '#dfbeff',
      string: isLight ? '#235906' : '#b6e990',
      number: isLight ? '#941c50' : '#ffafd4',
      comment: isLight ? '#44566d' : '#a9bcd4',
    };
    const nativeConfirm = '[data-agy-themed-surface="conversation-delete"]';
    const cancelBg = themedMix(opaquePopoverBg, accent, isLight ? 13 : 21);
    const cancelHoverBg = themedMix(opaquePopoverBg, accent, isLight ? 23 : 31);

    const lightThemeGlobalCss = isLight ? `
      :root, .dark, .agy-shell {
        --foreground: ${uiInk};
        --card-foreground: ${uiInk};
        --popover-foreground: ${uiInk};
        --sidebar-foreground: ${uiInk};
        --sidebar-accent: ${sidebarActiveBg};
        --sidebar-accent-foreground: ${uiInk};
        --accent: ${sidebarHoverBg};
        --accent-foreground: ${uiInk};
        --secondary: rgba(15, 23, 42, 0.08);
        --secondary-foreground: ${uiInk};
        --muted: rgba(15, 23, 42, 0.06);
        --muted-foreground: ${uiMutedInk};
        --popover: ${opaquePopoverBg};
        --card: ${mainTheme.aiCardBg || 'rgba(255, 255, 255, 0.84)'};
        --border: ${mainTheme.aiCardBorder || 'rgba(15, 23, 42, 0.14)'};
        --input: ${mainTheme.aiCardBorder || 'rgba(15, 23, 42, 0.16)'};
      }

      /* Re-declare Tailwind v4 --color-* aliases inside .agy-shell so .bg-card/.bg-secondary/.bg-muted/.border-border resolve to light tokens (do not touch --color-background/--color-sidebar) */
      .agy-shell {
        --color-foreground: ${uiInk} !important;
        --color-card: ${mainTheme.aiCardBg || 'rgba(255, 255, 255, 0.86)'} !important;
        --color-card-foreground: ${uiInk} !important;
        --color-popover: ${opaquePopoverBg} !important;
        --color-popover-foreground: ${uiInk} !important;
        --color-secondary: rgba(15, 23, 42, 0.08) !important;
        --color-secondary-foreground: ${uiMutedInk} !important;
        --color-muted: rgba(15, 23, 42, 0.06) !important;
        --color-muted-foreground: ${uiMutedInk} !important;
        --color-accent: ${sidebarHoverBg} !important;
        --color-accent-foreground: ${uiInk} !important;
        --color-border: ${mainTheme.aiCardBorder || 'rgba(15, 23, 42, 0.14)'} !important;
        --color-input: ${mainTheme.aiCardBorder || 'rgba(15, 23, 42, 0.16)'} !important;
        --glass: ${opaquePopoverBg} !important;
        --glass-border: ${mainTheme.borderColor || 'rgba(15, 23, 42, 0.14)'} !important;
      }

      /* Native Onyx tokens live inline on <html>; re-scope them so selected-row action mask stays light */
      .agy-shell :is(.bg-sidebar, aside, [data-sidebar="true"]) .overflow-y-auto {
        --onyx-selected: ${sidebarFadeColor} !important;
        --shell: ${sidebarFadeColor} !important;
      }

      /* Settings modal: re-declare base tokens AND Tailwind v4 --color-* aliases (aliases resolve at :root from inline dark palette) */
      .settings-modal-container {
        color-scheme: light;
        --background: ${opaquePopoverBg} !important;
        --color-background: ${opaquePopoverBg} !important;
        --sidebar: ${settingsNavBg} !important;
        --color-sidebar: ${settingsNavBg} !important;
        --shell: ${opaquePopoverBg} !important;
        --foreground: ${uiInk} !important;
        --color-foreground: ${uiInk} !important;
        --card-foreground: ${uiInk} !important;
        --color-card-foreground: ${uiInk} !important;
        --popover-foreground: ${uiInk} !important;
        --color-popover-foreground: ${uiInk} !important;
        --sidebar-foreground: ${uiInk} !important;
        --color-sidebar-foreground: ${uiInk} !important;
        --secondary-foreground: ${uiMutedInk} !important;
        --color-secondary-foreground: ${uiMutedInk} !important;
        --muted-foreground: ${uiMutedInk} !important;
        --color-muted-foreground: ${uiMutedInk} !important;
        --placeholder: ${uiMutedInk} !important;
        --color-placeholder: ${uiMutedInk} !important;
        --secondary: rgba(15, 23, 42, 0.08) !important;
        --color-secondary: rgba(15, 23, 42, 0.08) !important;
        --muted: rgba(15, 23, 42, 0.06) !important;
        --color-muted: rgba(15, 23, 42, 0.06) !important;
        --sidebar-secondary: ${sidebarActiveBg} !important;
        --color-sidebar-secondary: ${sidebarActiveBg} !important;
        --sidebar-muted: ${sidebarHoverBg} !important;
        --color-sidebar-muted: ${sidebarHoverBg} !important;
        --onyx-selected: ${sidebarActiveBg} !important;
        --card: ${mainTheme.cardBg || 'rgba(255, 255, 255, 0.86)'} !important;
        --color-card: ${mainTheme.cardBg || 'rgba(255, 255, 255, 0.86)'} !important;
        --popover: ${opaquePopoverBg} !important;
        --color-popover: ${opaquePopoverBg} !important;
        --border: ${mainTheme.aiCardBorder || 'rgba(15, 23, 42, 0.14)'} !important;
        --color-border: ${mainTheme.aiCardBorder || 'rgba(15, 23, 42, 0.14)'} !important;
        --input: ${mainTheme.aiCardBorder || 'rgba(15, 23, 42, 0.16)'} !important;
        --color-input: ${mainTheme.aiCardBorder || 'rgba(15, 23, 42, 0.16)'} !important;
        --onyx-well: rgba(15, 23, 42, 0.06) !important;
        --onyx-key: #ffffff !important;
      }
      .settings-modal-container [data-slot="toggle-group"] {
        border-color: rgba(15, 23, 42, 0.10) !important;
        box-shadow: inset 0 1px 2px rgba(15, 23, 42, 0.04) !important;
      }
      .settings-modal-container [data-slot="toggle-group"] > button[data-pressed] {
        color: ${uiInk} !important;
        box-shadow: inset 0 1px 0 #ffffff, 0 0 0 0.5px rgba(15, 23, 42, 0.12), 0 1px 2px rgba(15, 23, 42, 0.08) !important;
      }

      /* Left sidebar active conversation & hover contrast (prevent dark box / white text) */
      .agy-shell :is(.bg-sidebar, aside, [data-sidebar="true"]) :is(
        a[aria-current="page"],
        [data-active="true"],
        [aria-selected="true"],
        [class*="bg-sidebar-accent"],
        [class*="bg-accent"],
        [class*="bg-muted"]
      ) {
        background: ${sidebarActiveBg} !important;
        background-color: ${sidebarActiveBg} !important;
        color: ${uiInk} !important;
        border-color: ${mainTheme.borderColor} !important;
      }
      .agy-shell :is(.bg-sidebar, aside, [data-sidebar="true"]) :is(
        a:hover,
        a:hover *,
        button:hover,
        button:hover *,
        [role="button"]:hover,
        [role="button"]:hover *,
        a[aria-current="page"] *,
        [data-active="true"] *,
        [aria-selected="true"] *,
        [class*="bg-sidebar-accent"] *,
        [class*="bg-accent"] *
      ):not(#agy-custom-theme-sidebar-btn svg):not(#agy-quota-sidebar-widget):not(#agy-quota-sidebar-widget *) {
        color: ${uiInk} !important;
      }
      .agy-shell :is(.bg-sidebar, aside, [data-sidebar="true"]) :is(a, button, [role="button"]):hover {
        background: ${sidebarHoverBg} !important;
      }

      /* Right side panel & Overview contrast */
      .agy-shell :is([data-side-panel-body="true"], [data-side-panel-strip], [data-agy-themed-surface="overview"]) :is(a, button, span, div, p, li, label, svg) {
        color: ${uiInk};
      }
      .agy-shell :is([data-side-panel-body="true"], [data-side-panel-strip], [data-agy-themed-surface="overview"]) :is(
        .text-muted-foreground,
        .text-secondary-foreground,
        [class*="text-zinc-"],
        [class*="text-neutral-"],
        [class*="text-slate-"],
        [class*="text-gray-"],
        [class*="text-white"]
      ) {
        color: ${uiMutedInk} !important;
      }
      .agy-shell :is([data-side-panel-body="true"], [data-side-panel-strip], [data-agy-themed-surface="overview"]) :is(
        a,
        button,
        [role="button"],
        [role="menuitem"],
        [role="tab"]
      ):is(:hover, [aria-selected="true"], [data-state="active"], [data-active="true"], [aria-current="page"]) {
        background-color: ${sidebarHoverBg} !important;
        color: ${uiInk} !important;
      }
      .agy-shell :is([data-side-panel-body="true"], [data-side-panel-strip], [data-agy-themed-surface="overview"]) :is(
        a,
        button,
        [role="button"],
        [role="menuitem"],
        [role="tab"]
      ):is(:hover, [aria-selected="true"], [data-state="active"], [data-active="true"], [aria-current="page"]) * {
        background-color: transparent !important;
        color: ${uiInk} !important;
      }
      .agy-shell :is([data-side-panel-body="true"], [data-side-panel-strip]) :is(input, textarea) {
        background: rgba(255, 255, 255, 0.78) !important;
        color: ${uiInk} !important;
        border-color: ${mainTheme.borderColor} !important;
      }
      .agy-shell :is([data-side-panel-body="true"], [data-side-panel-strip]) :is(input, textarea)::placeholder {
        color: ${uiMutedInk} !important;
        opacity: 0.8 !important;
      }

      /* Composer card text, placeholder & hover contrast */
      .surface-composer-card,
      .surface-composer-card :is(textarea, input, [contenteditable="true"], p, span, div, button, [role="button"], svg) {
        color: ${uiInk} !important;
      }
      .surface-composer-card :is(textarea, input)::placeholder,
      .surface-composer-card [data-placeholder]::before,
      .surface-composer-card .is-empty::before,
      .surface-composer-card [class*="placeholder"] {
        color: ${uiMutedInk} !important;
        opacity: 0.82 !important;
      }
      .surface-composer-card :is(button, [role="button"]):hover {
        background-color: ${sidebarHoverBg} !important;
        color: ${uiInk} !important;
      }
      .surface-composer-card :is(button, [role="button"]):hover * {
        background-color: transparent !important;
        color: ${uiInk} !important;
      }
      .surface-composer-card button[type="submit"],
      .surface-composer-card button[type="submit"] * {
        color: ${uiInk} !important;
      }

      /* Native modals, dialogs, popovers & menus contrast */
      :is(
        .settings-modal-container,
        body > [data-radix-popper-content-wrapper] :is([role="menu"], [role="listbox"], [data-radix-menu-content], [data-side]),
        .agy-shell .surface-opaque.bg-sidebar,
        .agy-shell .surface-opaque.border-menu-border,
        [data-agy-themed-surface="popover"],
        [role="dialog"]:not(#agy-custom-theme-modal-dialog):not([data-agy-themed-surface="conversation-delete"])
      ) {
        color: ${uiInk} !important;
      }
      :is(
        .settings-modal-container,
        body > [data-radix-popper-content-wrapper] :is([role="menu"], [role="listbox"], [data-radix-menu-content], [data-side]),
        .agy-shell .surface-opaque.bg-sidebar,
        .agy-shell .surface-opaque.border-menu-border,
        [data-agy-themed-surface="popover"],
        [role="dialog"]:not(#agy-custom-theme-modal-dialog):not([data-agy-themed-surface="conversation-delete"])
      ) :is(.text-foreground, .text-popover-foreground, [class*="text-white"], [class*="text-zinc-"], [class*="text-neutral-"], [class*="text-slate-"]) {
        color: ${uiInk} !important;
      }
      :is(
        .settings-modal-container,
        body > [data-radix-popper-content-wrapper] :is([role="menu"], [role="listbox"], [data-radix-menu-content], [data-side]),
        .agy-shell .surface-opaque.bg-sidebar,
        .agy-shell .surface-opaque.border-menu-border,
        [data-agy-themed-surface="popover"],
        [role="dialog"]:not(#agy-custom-theme-modal-dialog):not([data-agy-themed-surface="conversation-delete"])
      ) .text-muted-foreground {
        color: ${uiMutedInk} !important;
      }
      :is(
        .settings-modal-container,
        body > [data-radix-popper-content-wrapper] :is([role="menu"], [role="listbox"], [data-radix-menu-content], [data-side]),
        .agy-shell .surface-opaque.bg-sidebar,
        .agy-shell .surface-opaque.border-menu-border,
        [data-agy-themed-surface="popover"],
        [role="dialog"]:not(#agy-custom-theme-modal-dialog):not([data-agy-themed-surface="conversation-delete"])
      ) :is([role="menuitem"], [role="option"], button, a):is(:hover, [data-highlighted], [aria-selected="true"], [data-state="checked"]) {
        background-color: ${sidebarHoverBg} !important;
        color: ${uiInk} !important;
      }
      :is(
        .settings-modal-container,
        body > [data-radix-popper-content-wrapper] :is([role="menu"], [role="listbox"], [data-radix-menu-content], [data-side]),
        .agy-shell .surface-opaque.bg-sidebar,
        .agy-shell .surface-opaque.border-menu-border,
        [data-agy-themed-surface="popover"],
        [role="dialog"]:not(#agy-custom-theme-modal-dialog):not([data-agy-themed-surface="conversation-delete"])
      ) :is([role="menuitem"], [role="option"], button, a):is(:hover, [data-highlighted], [aria-selected="true"], [data-state="checked"]) * {
        background-color: transparent !important;
        color: ${uiInk} !important;
      }

      /* Global hover & foreground guard inside .agy-shell */
      .agy-shell :is(button, a, [role="button"]):not(.agy-user-bubble, .agy-user-bubble *, [data-agy-delete-action]):hover {
        color: ${uiInk} !important;
      }
      .agy-shell [data-main-content-body="true"] :is(.text-muted-foreground, [class*="text-zinc-"], [class*="text-neutral-"], [class*="text-slate-"]) {
        color: ${uiMutedInk} !important;
      }
      .agy-shell .text-foreground,
      .agy-shell .hover\\:text-foreground:hover,
      .agy-shell .text-accent-foreground {
        color: ${uiInk} !important;
      }
    ` : '';

    styleEl.textContent = `
      ${wpCss}
      ${lightThemeGlobalCss}

      /* Translucent themed glass sidebar (unified via ::before when unifiedGlass is active) */
      ${sidebarOuterCss}
      .agy-shell .bg-sidebar:not(.surface-opaque) .bg-sidebar:not(.surface-opaque),
      .agy-shell [data-sidebar="true"] .bg-sidebar:not(.surface-opaque),
      .agy-shell .bg-sidebar:not(.surface-opaque) [class*="group/headerbtn"],
      .agy-shell .bg-sidebar:not(.surface-opaque) [class*="group/section-header"] {
        background: transparent !important;
        backdrop-filter: none !important;
      }
      /* Keep floating menubar dropdowns & opaque popovers readable (never inherit transparent sidebar bg) */
      .agy-shell .surface-opaque.bg-sidebar,
      .agy-shell .surface-opaque.border-menu-border {
        background: ${modalBg} !important;
        border-color: ${mainTheme.borderColor} !important;
        box-shadow: 0 12px 32px rgba(0, 0, 0, ${isLight ? '0.18' : '0.65'}) !important;
        backdrop-filter: none !important;
      }
      /* Preserve virtual list positioning; hide sticky headers only while scrolled */
      .agy-shell .bg-sidebar .agy-scrolled > .w-full.relative > .bg-sidebar[style*="position: sticky"] {
        opacity: 0 !important;
        pointer-events: none !important;
        transition: opacity 0.14s ease !important;
      }
      .agy-shell .bg-sidebar [class*="group/headerbtn"]:hover,
      .agy-shell .bg-sidebar a:hover {
        background: ${sidebarHoverBg} !important;
      }
      /* Unified active & hover conversation row styling + theme-matched fade mask behind action icons (Light & Dark) */
      .agy-shell :is(.bg-sidebar, aside, [data-sidebar="true"]) :is(
        [data-agy-sidebar-active="1"],
        a[aria-current="page"],
        [data-active="true"],
        [aria-selected="true"],
        [data-selected="true"],
        [class*="bg-sidebar-accent"]
      ) {
        background: ${sidebarActiveBg} !important;
        background-color: ${sidebarActiveBg} !important;
        box-shadow: inset 0 0 0 1px ${mainTheme.borderColor} !important;
        color: ${uiInk} !important;
      }
      .agy-shell :is(.bg-sidebar, aside, [data-sidebar="true"]) [data-agy-sidebar-active="1"] *:not(.text-muted-foreground):not(.text-secondary-foreground):not(#agy-custom-theme-sidebar-btn svg) {
        color: ${uiInk} !important;
      }
      .agy-shell :is(.bg-sidebar, aside, [data-sidebar="true"]) [data-agy-sidebar-active="1"] :is(.text-muted-foreground, .text-secondary-foreground) {
        color: ${uiMutedInk} !important;
      }
      .agy-shell :is(.bg-sidebar, aside, [data-sidebar="true"]) .overflow-y-auto :is(
        a,
        button,
        [role="button"],
        [role="listitem"],
        [class*="group"]
      ):not(#agy-quota-sidebar-widget):not(#agy-quota-sidebar-widget *):hover {
        background: ${sidebarHoverBg} !important;
        background-color: ${sidebarHoverBg} !important;
        color: ${uiInk} !important;
      }
      .agy-shell :is(.bg-sidebar, aside, [data-sidebar="true"]) .overflow-y-auto :is(
        a:hover,
        button:hover,
        [role="button"]:hover,
        [role="listitem"]:hover,
        [class*="group"]:hover
      ) :is(span, svg, p, div):not(.text-muted-foreground):not(.text-secondary-foreground) {
        color: ${uiInk} !important;
      }
      .agy-shell :is(.bg-sidebar, aside, [data-sidebar="true"]) .overflow-y-auto :is(button, [role="button"]):hover {
        background: ${sidebarActiveBg} !important;
      }
      .agy-shell :is(.bg-sidebar, aside, [data-sidebar="true"]) .overflow-y-auto {
        --sidebar: ${sidebarFadeColor};
        --color-sidebar: ${sidebarFadeColor};
        --sidebar-accent: ${sidebarFadeColor};
        --color-sidebar-accent: ${sidebarFadeColor};
        --accent: ${sidebarFadeColor};
        --color-accent: ${sidebarFadeColor};
        --muted: ${sidebarFadeColor};
        --color-muted: ${sidebarFadeColor};
        --secondary: ${sidebarFadeColor};
        --color-secondary: ${sidebarFadeColor};
        --background: ${sidebarFadeColor};
        --color-background: ${sidebarFadeColor};
      }
      .agy-shell :is(.bg-sidebar, aside, [data-sidebar="true"]) .overflow-y-auto :is(
        [class*="bg-gradient-to-l"],
        [class*="bg-gradient-to-r"],
        [class*="bg-linear-to-l"],
        [class*="bg-linear-to-r"],
        .pointer-events-none.right-full,
        [data-agy-row-fade="1"]
      ) {
        background: linear-gradient(to left, ${sidebarFadeColor} 72%, transparent 100%) !important;
        background-image: linear-gradient(to left, ${sidebarFadeColor} 72%, transparent 100%) !important;
        background-color: transparent !important;
        box-shadow: none !important;
      }
      .agy-shell :is(.bg-sidebar, aside, [data-sidebar="true"]) [data-agy-row-actions="1"] {
        background: ${sidebarFadeColor} !important;
        background-color: ${sidebarFadeColor} !important;
        background-image: none !important;
        box-shadow: none !important;
        border-radius: 0 8px 8px 0 !important;
      }
      .agy-shell :is(.bg-sidebar, aside, [data-sidebar="true"]) :is([data-agy-row-actions="1"], [data-agy-row-fade="1"]) :is(button, svg) {
        color: ${uiInk} !important;
      }
      .agy-shell :is(.bg-sidebar, aside, [data-sidebar="true"]) [data-agy-row-pseudo-fade="1"]::before,
      .agy-shell :is(.bg-sidebar, aside, [data-sidebar="true"]) [data-agy-row-pseudo-fade="1"]::after {
        background: linear-gradient(to left, ${sidebarFadeColor} 72%, transparent 100%) !important;
        background-image: linear-gradient(to left, ${sidebarFadeColor} 72%, transparent 100%) !important;
        background-color: transparent !important;
      }
      ${sidebarEnhanceCss}
      ${aiCardCss}
      ${sidePanelCss}
      ${avatarCss}
      ${headerCss}

      /* "+ New Conversation" button glow */
      .agy-button-custom.border.border-border {
        background: ${btnBg} !important;
        border-color: ${mainTheme.borderColor} !important;
        box-shadow: 0 2px 12px rgba(0, 0, 0, 0.3) !important;
      }

      /* User Chat Bubble Double-Border Frame & Ornament */
      .agy-user-bubble-frame {
        background: ${bubbleTheme.frameBg} !important;
        border-radius: ${bubbleTheme.isScroll ? '6px' : '14px'} !important;
        box-shadow: 0 2px 8px rgba(0, 0, 0, 0.28) !important;
        position: relative !important;
        overflow: visible !important;
        padding: 1.2px !important;
      }

      .agy-user-bubble-frame::after {
        content: "";
        position: absolute;
        top: 3px;
        left: 3px;
        width: ${bubbleTheme.isOrnament ? '16px' : '14px'};
        height: ${bubbleTheme.isOrnament ? '16px' : '14px'};
        background-image: url("${cornerFiligreeUrl}");
        background-size: contain;
        background-repeat: no-repeat;
        pointer-events: none;
        opacity: ${bubbleTheme.isOrnament ? '0.85' : '0.65'};
      }

      .agy-user-bubble {
        background: ${bubbleTheme.bg} !important;
        border-radius: ${bubbleTheme.isScroll ? '5px' : '13px'} !important;
        padding: 8px 16px !important;
        color: ${bubbleTheme.textColor} !important;
        border: ${innerBubbleBorder} !important;
        overflow: visible !important;
        font-weight: 450 !important;
      }

      .agy-user-bubble * {
        color: ${bubbleTheme.textColor} !important;
      }

      /* Always show user message timestamp & action bar with theme-adaptive contrast */
      .agy-shell [data-testid="user-message-actions"] {
        opacity: 1 !important;
        pointer-events: auto !important;
        color: ${uiMutedInk} !important;
        text-shadow: ${uiShadow} !important;
      }
      .agy-shell [data-testid="user-message-actions"] :is(span, button, svg) {
        color: ${uiMutedInk} !important;
      }
      .agy-shell [data-testid="user-message-actions"] button {
        border-radius: 6px !important;
        transition: background-color 0.15s ease, color 0.15s ease !important;
      }
      .agy-shell [data-testid="user-message-actions"] button:hover,
      .agy-shell [data-testid="user-message-actions"] button:hover :is(span, svg) {
        color: ${uiInk} !important;
      }
      .agy-shell [data-testid="user-message-actions"] button:hover {
        background-color: ${sidebarHoverBg} !important;
      }

      /* Double-Border Input Composer */
      .surface-composer {
        background: ${inputOuterBorder} !important;
        border-radius: 16px !important;
        padding: 1.5px !important;
        box-shadow: 0 6px 24px rgba(0, 0, 0, 0.5), 0 0 14px ${bubbleTheme.glow} !important;
        position: relative !important;
      }

      .surface-composer-card {
        background: ${inputCardBg} !important;
        backdrop-filter: none !important;
        border-radius: 14.5px !important;
        border: ${bubbleTheme.innerBorder || '1px solid rgba(255, 255, 255, 0.07)'} !important;
      }

      /* Start Voice mode pill button: themed per-theme accent (only idle state .bg-foreground, never override active red recording state) */
      .surface-composer-card [data-testid="voice-live-pill"].bg-foreground {
        background: ${mainTheme.primary} !important;
        background-color: ${mainTheme.primary} !important;
        color: ${isLight ? '#ffffff' : '#090d16'} !important;
        border: 1px solid ${mainTheme.borderColor} !important;
        box-shadow: 0 2px 10px ${mainTheme.glow} !important;
        transition: filter 0.15s ease, box-shadow 0.15s ease !important;
      }
      .surface-composer-card [data-testid="voice-live-pill"].bg-foreground:hover {
        filter: brightness(1.08) !important;
        box-shadow: 0 3px 14px ${mainTheme.glow} !important;
      }
      .surface-composer-card [data-testid="voice-live-pill"].bg-foreground :is(button, span, svg, path, rect, g),
      .surface-composer-card [data-testid="voice-live-pill"].bg-foreground :is(button, [role="button"]):hover,
      .surface-composer-card [data-testid="voice-live-pill"].bg-foreground :is(button, [role="button"]):hover * {
        color: ${isLight ? '#ffffff' : '#090d16'} !important;
        background-color: transparent !important;
      }

      /* High-contrast pill badges for top composer bar (adaptive light/dark theme) */
      .surface-composer [data-testid="project-selector-trigger"],
      .surface-composer [data-testid="branch-pill-trigger"],
      .surface-composer [aria-label="Select Environment"],
      .surface-composer > :not(.surface-composer-card) [data-testid="input-box-bottom-toolbar"] button,
      .surface-composer > :not(.surface-composer-card) [data-testid="input-box-bottom-toolbar"] [role="button"] {
        background: ${pillBg} !important;
        color: ${pillText} !important;
        border: 1px solid ${pillBorder} !important;
        border-radius: 9999px !important;
        font-weight: 500 !important;
        box-shadow: 0 1px 6px rgba(0, 0, 0, 0.25) !important;
        margin: 1px 2px !important;
        transition: background-color 0.15s ease, border-color 0.15s ease !important;
      }
      .surface-composer [data-testid="branch-pill-trigger"],
      .surface-composer [aria-label="Select Environment"],
      .surface-composer > :not(.surface-composer-card) [data-testid="input-box-bottom-toolbar"] button:not([data-testid="project-selector-trigger"]),
      .surface-composer > :not(.surface-composer-card) [data-testid="input-box-bottom-toolbar"] [role="button"]:not([data-testid="project-selector-trigger"]) {
        padding-left: 8px !important;
        padding-right: 7px !important;
        gap: 4px !important;
      }
      .surface-composer [data-testid="project-selector-trigger"]:hover,
      .surface-composer [data-testid="branch-pill-trigger"]:hover,
      .surface-composer [aria-label="Select Environment"]:hover,
      .surface-composer > :not(.surface-composer-card) [data-testid="input-box-bottom-toolbar"] button:hover,
      .surface-composer > :not(.surface-composer-card) [data-testid="input-box-bottom-toolbar"] [role="button"]:hover {
        background: ${pillHoverBg} !important;
        border-color: ${mainTheme.borderColor} !important;
        color: ${pillText} !important;
      }
      .surface-composer [data-testid="project-selector-trigger"] *,
      .surface-composer [data-testid="branch-pill-trigger"] *,
      .surface-composer [aria-label="Select Environment"] *,
      .surface-composer > :not(.surface-composer-card) [data-testid="input-box-bottom-toolbar"] button *,
      .surface-composer > :not(.surface-composer-card) [data-testid="input-box-bottom-toolbar"] [role="button"] * {
        color: ${pillText} !important;
      }
      .surface-composer > :not(.surface-composer-card) [data-testid="input-box-bottom-toolbar"] .ml-auto > * {
        background: ${pillBg} !important;
        color: ${pillText} !important;
        border-radius: 9999px !important;
        padding: 2px 8px !important;
      }

      ${bubbleStickerCss}
      ${inputStickerCss}

      @media (max-width: 640px) {
        .agy-user-bubble-frame::before,
        .surface-composer::before {
          transform: scale(0.78);
          transform-origin: bottom right;
        }
      }

      .settings-modal-container {
        background: ${modalBg} !important;
        border: 1px solid ${mainTheme.borderColor} !important;
        box-shadow: 0 12px 48px rgba(0, 0, 0, ${isLight ? '0.22' : '0.75'}), 0 0 24px ${mainTheme.glow} !important;
        backdrop-filter: none !important;
        ${isLight ? `color: ${uiInk} !important;` : ''}
      }

      #agy-custom-theme-modal-backdrop {
        background: ${isLight ? 'rgba(15, 23, 42, 0.36)' : 'rgba(0, 0, 0, 0.65)'} !important;
        backdrop-filter: none !important;
      }
      #agy-custom-theme-modal-dialog {
        background: ${modalBg} !important;
        border-color: ${mainTheme.borderColor} !important;
        color: ${uiInk} !important;
        box-shadow: 0 24px 64px rgba(0, 0, 0, ${isLight ? '0.24' : '0.9'}), 0 0 32px ${mainTheme.glow} !important;
      }
      #agy-custom-theme-modal-header {
        background: ${mainTheme.modalHeaderBg || (isLight ? 'rgba(232, 243, 253, 0.95)' : 'rgba(22, 16, 14, 0.85)')} !important;
        border-bottom-color: ${isLight ? 'rgba(15, 23, 42, 0.12)' : 'rgba(255, 255, 255, 0.08)'} !important;
      }
      #agy-custom-theme-modal-title {
        color: ${isLight ? uiInk : '#f4f4f5'} !important;
      }
      #agy-theme-modal-close-btn {
        background: ${isLight ? 'rgba(15, 23, 42, 0.07)' : 'rgba(255, 255, 255, 0.06)'} !important;
        border-color: ${isLight ? 'rgba(15, 23, 42, 0.16)' : 'rgba(255, 255, 255, 0.1)'} !important;
        color: ${isLight ? uiInk : '#d4d4d8'} !important;
      }
      #agy-theme-modal-close-btn:hover {
        background: ${sidebarHoverBg} !important;
        border-color: ${mainTheme.borderColor} !important;
      }
      #agy-custom-theme-badge {
        color: ${mainTheme.primary} !important;
        border-color: ${mainTheme.borderColor} !important;
        background: ${mainTheme.glow} !important;
      }
      #agy-custom-theme-sidebar-btn svg {
        color: ${mainTheme.primary} !important;
      }

      /* Expose active theme tokens to Powertools modals/popups */
      :root {
        --agy-pt-modal-bg: ${modalBg};
        --agy-pt-header-bg: ${mainTheme.modalHeaderBg || (isLight ? 'rgba(241, 245, 249, 0.94)' : 'rgba(15, 23, 42, 0.72)')};
        --agy-pt-border: ${mainTheme.borderColor || 'rgba(148, 163, 184, 0.28)'};
        --agy-pt-glow: ${mainTheme.glow || 'rgba(56, 189, 248, 0.2)'};
        --agy-pt-primary: ${mainTheme.primary || '#38bdf8'};
        --agy-pt-ink: ${uiInk};
        --agy-pt-muted: ${uiMutedInk};
        --agy-pt-card-bg: ${mainTheme.aiCardBg || (isLight ? 'rgba(255, 255, 255, 0.72)' : 'rgba(15, 23, 42, 0.48)')};
        --agy-pt-panel-bg: ${isLight ? 'rgba(255, 255, 255, 0.62)' : 'rgba(10, 15, 28, 0.56)'};
        --agy-pt-pill-bg: ${pillBg};
        --agy-pt-pill-hover-bg: ${pillHoverBg};
        --agy-pt-pill-border: ${pillBorder};
        --agy-pt-pill-text: ${pillText};
        --agy-pt-backdrop: ${isLight ? 'rgba(15, 23, 42, 0.36)' : 'rgba(4, 7, 13, 0.72)'};
        --agy-pt-shadow: ${isLight ? '0 20px 56px rgba(15, 23, 42, 0.22)' : '0 24px 64px rgba(0, 0, 0, 0.88)'};
        --agy-pt-good: ${isLight ? '#047857' : '#34d399'};
        --agy-pt-warn: ${isLight ? '#b45309' : '#fbbf24'};
        --agy-pt-bad: ${isLight ? '#b91c1c' : '#f87171'};
        --agy-pt-src-bg: ${isLight ? 'rgba(2, 132, 199, 0.14)' : 'rgba(56, 189, 248, 0.15)'};
        --agy-pt-src-ink: ${isLight ? '#0369a1' : '#7dd3fc'};
        --agy-pt-cli-bg: ${isLight ? 'rgba(124, 58, 237, 0.14)' : 'rgba(167, 139, 250, 0.18)'};
        --agy-pt-cli-ink: ${isLight ? '#6d28d9' : '#ddd6fe'};
        --agy-pt-hover-bg: ${sidebarHoverBg};
        --agy-pt-bolt: ${isLight ? '#d97706' : '#facc15'};
      }

      /* Composer-top cards & popups: ask_question, ask_permission, Insufficient AI Credits, banners (Dark & Light) */
      .agy-shell :is(
        [data-testid="agent-input-box"] .bg-card,
        .bg-card:has([data-testid="ask-question-option"]),
        [data-testid="battle-winner-survey"] .bg-card
      ) {
        background: ${mainTheme.aiCardBg || modalBg} !important;
        background-color: ${mainTheme.aiCardBg || modalBg} !important;
        border-color: ${mainTheme.borderColor || mainTheme.aiCardBorder || 'rgba(255, 255, 255, 0.16)'} !important;
        box-shadow: 0 10px 30px rgba(0, 0, 0, ${isLight ? '0.14' : '0.52'}), 0 0 18px ${mainTheme.glow} !important;
        backdrop-filter: none !important;
        color: ${uiInk} !important;
      }
      .agy-shell [data-testid="agent-input-box"] .bg-card-border:not(.surface-composer) {
        background: ${mainTheme.borderColor || mainTheme.aiCardBorder || 'rgba(255, 255, 255, 0.16)'} !important;
      }
      .agy-shell :is(
        [data-testid="agent-input-box"] .bg-card,
        .bg-card:has([data-testid="ask-question-option"])
      ) :is(span, p, div, label, strong, h1, h2, h3, h4):not(.text-muted-foreground):not(.text-secondary-foreground):not(.text-primary-foreground):not(.text-error):not(.text-warning):not(.text-success) {
        color: ${uiInk};
      }
      .agy-shell :is(
        [data-testid="agent-input-box"] .bg-card,
        .bg-card:has([data-testid="ask-question-option"])
      ) :is(.text-muted-foreground, .text-secondary-foreground) {
        color: ${uiMutedInk} !important;
      }
      .agy-shell [data-testid="ask-question-option"]:hover {
        background-color: ${sidebarHoverBg} !important;
      }

      /* Overview panel & Model/Usage popovers (Zero Live Blur; opaque readable popovers) */
      [data-agy-themed-surface="overview"] {
        background: ${mainTheme.aiCardBg || modalBg} !important;
        border: 1px solid ${mainTheme.borderColor || mainTheme.aiCardBorder || 'rgba(255, 255, 255, 0.14)'} !important;
        box-shadow: 0 14px 36px rgba(0, 0, 0, ${isLight ? '0.18' : '0.62'}), 0 0 18px ${mainTheme.glow} !important;
        backdrop-filter: none !important;
        ${isLight ? `color: ${uiInk} !important;` : ''}
      }
      [data-agy-themed-surface="overview"] :is(.bg-background, .bg-popover, .bg-sidebar, .bg-card, .surface-opaque) {
        background: transparent !important;
        background-color: transparent !important;
        backdrop-filter: none !important;
      }
      [data-agy-themed-surface="popover"],
      .agy-overlay,
      body > [data-radix-popper-content-wrapper] :is([role="menu"], [role="listbox"], [data-radix-menu-content]):not([data-agy-themed-surface="popover"] *),
      body > div:not(#root):not(.agy-shell):not(#agy-custom-theme-modal-backdrop):not(#agy-pt-dashboard-overlay):not(#agy-pt-context-popover):not(#agy-pt-toast) .surface-opaque.border-menu-border:not([data-agy-themed-surface="popover"] *) {
        background: ${opaquePopoverBg} !important;
        background-color: ${opaquePopoverBg} !important;
        border: 1px solid ${mainTheme.borderColor || 'rgba(255, 255, 255, 0.18)'} !important;
        box-shadow: 0 14px 38px rgba(0, 0, 0, ${isLight ? '0.20' : '0.78'}), 0 0 18px ${mainTheme.glow} !important;
        backdrop-filter: none !important;
        color: ${uiInk} !important;
      }
      :is(
        body > [data-radix-popper-content-wrapper],
        [data-agy-themed-surface="popover"],
        .agy-overlay
      ) :is(.bg-popover, .bg-background, .bg-card, .bg-sidebar, [class*="bg-zinc-"], [class*="bg-neutral-"], [class*="bg-gray-"], [class*="bg-slate-"]):not(.agy-overlay) {
        background: transparent !important;
        background-color: transparent !important;
        backdrop-filter: none !important;
      }
      :is(
        body > [data-radix-popper-content-wrapper],
        [data-agy-themed-surface="popover"],
        .agy-overlay
      ) :is(span, p, div, a, button, svg, strong, h1, h2, h3, h4):not(.text-muted-foreground):not(.text-secondary-foreground) {
        color: ${uiInk};
      }
      :is(
        body > [data-radix-popper-content-wrapper],
        [data-agy-themed-surface="popover"],
        .agy-overlay
      ) :is(.text-muted-foreground, .text-secondary-foreground, [class*="text-zinc-"], [class*="text-neutral-"], [class*="text-slate-"], [class*="text-gray-"]) {
        color: ${uiMutedInk} !important;
      }
      [data-agy-themed-surface="overview"] :is([role="menuitem"], [role="option"], button, a):hover,
      [data-agy-themed-surface="popover"] :is([role="menuitem"], [role="option"], button, a):hover,
      .agy-overlay :is([role="menuitem"], [role="option"], button, a):is(:hover, [data-highlighted], [aria-selected="true"]),
      body > [data-radix-popper-content-wrapper] :is([role="menuitem"], [role="option"], button, a):is(:hover, [data-highlighted], [aria-selected="true"]) {
        background: ${sidebarHoverBg} !important;
        color: ${uiInk} !important;
      }
      [data-agy-themed-surface="overview"] :is(.border-b, .border-t, [role="separator"], hr),
      [data-agy-themed-surface="popover"] :is(.border-b, .border-t, [role="separator"], hr),
      .agy-overlay :is(.border-b, .border-t, [role="separator"], hr) {
        border-color: ${mainTheme.aiCardBorder || mainTheme.borderColor || 'rgba(255, 255, 255, 0.12)'} !important;
      }

      /* The native confirmation may be portalled outside .agy-shell. */
      ${nativeConfirm} {
        color-scheme: ${isLight ? 'light' : 'dark'};
        background: ${opaquePopoverBg} !important;
        color: ${uiInk} !important;
        border: 1px solid ${codeBorder} !important;
        box-shadow: 0 18px 54px ${isLight ? 'rgba(15, 23, 42, 0.24)' : 'rgba(0, 0, 0, 0.68)'} !important;
      }
      ${nativeConfirm} :is(h1, h2, h3, [data-slot$="-title"], [data-agy-delete-title], [data-agy-delete-action="cancel"]) {
        color: ${uiInk} !important;
      }
      ${nativeConfirm} :is(p, [data-slot$="-description"], .text-muted-foreground, button[aria-label="Close" i]):not([data-agy-delete-title]) {
        color: ${uiMutedInk} !important;
      }
      ${nativeConfirm} [data-agy-delete-action="cancel"] {
        background: ${cancelBg} !important;
      }
      ${nativeConfirm} [data-agy-delete-action="cancel"]:hover {
        background: ${cancelHoverBg} !important;
      }
      ${nativeConfirm} [data-agy-delete-action="delete"] {
        background: ${isLight ? '#b42332' : '#ffb4ad'} !important;
        color: ${isLight ? '#ffffff' : '#410005'} !important;
      }
      ${nativeConfirm} [data-agy-delete-action="delete"]:hover {
        background: ${isLight ? '#901c28' : '#ffd1cc'} !important;
      }
      ${nativeConfirm} [data-agy-delete-action] > span {
        color: inherit !important;
      }
      ${nativeConfirm} button:focus-visible {
        outline: 2px solid ${codeInk} !important;
        outline-offset: 2px;
      }

      /* Scope markdown accents to chat; do not repaint editors or the diff panel. */
      ${chatMarkdown} :is(code, mark):not(.shiki, :is(pre, .shiki) *) {
        background-color: ${inlineSurface} !important;
        color: ${codeInk} !important;
        border-radius: 4px;
        box-shadow: inset 0 0 0 1px ${codeBorder};
        padding: 0.08em 0.28em;
        -webkit-box-decoration-break: clone;
        box-decoration-break: clone;
      }
      ${chatCode} {
        color-scheme: ${isLight ? 'light' : 'dark'};
        background: ${codeSurface} !important;
        color: ${codeInk} !important;
      }
      ${chatCode} code {
        background: transparent !important;
        color: inherit !important;
      }
      ${chatMarkdown} .shiki span[style*="${isLight ? '--shiki-light:' : '--shiki-dark:'}"] {
        color: var(${isLight ? '--shiki-light' : '--shiki-dark'}) !important;
      }
      ${chatCode} :is(.token.function, .token.function-variable, .hljs-title.function_, .hljs-function > .hljs-title, .tok-function) { color: ${syntax.function} !important; }
      ${chatCode} :is(.token.namespace, .token.module, .hljs-module, .hljs-namespace, .tok-namespace) { color: ${syntax.module} !important; opacity: 1; }
      ${chatCode} :is(.token.class-name, .token.builtin, .hljs-type, .hljs-title.class_, .hljs-built_in, .tok-typeName) { color: ${syntax.type} !important; }
      ${chatCode} :is(.token.keyword, .hljs-keyword, .tok-keyword) { color: ${syntax.keyword} !important; }
      ${chatCode} :is(.token.string, .hljs-string, .tok-string) { color: ${syntax.string} !important; }
      ${chatCode} :is(.token.number, .token.boolean, .hljs-number, .hljs-literal, .tok-number) { color: ${syntax.number} !important; }
      ${chatCode} :is(.token.comment, .hljs-comment, .tok-comment) { color: ${syntax.comment} !important; }

      /* Integrated Sidebar Quota Widget (above Settings) */
      #agy-quota-sidebar-widget {
        margin: 4px 8px 6px 8px;
        padding: 8px 10px;
        border-radius: 10px;
        background: ${mainTheme.aiCardBg || `rgba(${overlayRgb}, 0.72)`};
        border: 1px solid ${mainTheme.aiCardBorder || mainTheme.borderColor || 'rgba(255, 255, 255, 0.12)'};
        box-shadow: 0 4px 14px rgba(0, 0, 0, ${isLight ? '0.08' : '0.26'});
        backdrop-filter: none !important;
        color: ${uiInk};
        font-size: 11px;
        line-height: 1.35;
        flex-shrink: 0;
        user-select: none;
        box-sizing: border-box;
      }
      #agy-quota-sidebar-widget .agy-q-hdr {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
      }
      #agy-quota-sidebar-widget .agy-q-title {
        display: flex;
        align-items: center;
        gap: 5px;
        font-size: 11px;
        font-weight: 600;
        color: ${uiInk};
        min-width: 0;
      }
      #agy-quota-sidebar-widget .agy-q-tier {
        font-size: 9.5px;
        font-weight: 600;
        padding: 1px 6px;
        border-radius: 999px;
        color: ${mainTheme.primary};
        background: ${mainTheme.glow};
        border: 1px solid ${mainTheme.borderColor};
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        max-width: 96px;
      }
      #agy-quota-sidebar-widget .agy-q-actions {
        display: flex;
        align-items: center;
        gap: 2px;
        flex-shrink: 0;
      }
      #agy-quota-sidebar-widget .agy-q-icon-btn {
        width: 20px;
        height: 20px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        border-radius: 6px;
        border: none;
        background: transparent;
        color: ${uiMutedInk};
        cursor: pointer;
        padding: 0;
        transition: background-color 0.15s ease, color 0.15s ease;
      }
      #agy-quota-sidebar-widget .agy-q-icon-btn:hover {
        background: ${sidebarHoverBg};
        color: ${mainTheme.primary};
      }
      #agy-quota-sidebar-widget .agy-q-body {
        margin-top: 7px;
        display: flex;
        flex-direction: column;
        gap: 7px;
      }
      #agy-quota-sidebar-widget.agy-q-collapsed .agy-q-body {
        display: none;
      }
      #agy-quota-sidebar-widget .agy-quota-group {
        display: flex;
        flex-direction: column;
        gap: 4px;
      }
      #agy-quota-sidebar-widget .agy-qg-name {
        font-size: 10.5px;
        font-weight: 600;
        color: ${uiInk};
        opacity: 0.92;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      #agy-quota-sidebar-widget .agy-quota-row {
        display: flex;
        flex-direction: column;
        gap: 2px;
      }
      #agy-quota-sidebar-widget .agy-qr-meta {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        font-size: 10px;
        color: ${uiMutedInk};
      }
      #agy-quota-sidebar-widget .agy-qr-left {
        display: flex;
        align-items: center;
        gap: 4px;
        min-width: 0;
      }
      #agy-quota-sidebar-widget .agy-qr-reset {
        opacity: 0.72;
        font-size: 9.5px;
        white-space: nowrap;
      }
      #agy-quota-sidebar-widget .agy-qr-pct {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        font-weight: 600;
        font-variant-numeric: tabular-nums;
        color: ${uiInk};
        white-space: nowrap;
      }
      #agy-quota-sidebar-widget .agy-q-dot {
        width: 6px;
        height: 6px;
        border-radius: 50%;
        flex-shrink: 0;
      }
      #agy-quota-sidebar-widget .agy-q-track {
        width: 100%;
        height: 3px;
        border-radius: 999px;
        background: ${isLight ? 'rgba(15, 23, 42, 0.10)' : 'rgba(255, 255, 255, 0.09)'};
        overflow: hidden;
      }
      #agy-quota-sidebar-widget .agy-q-fill {
        height: 100%;
        border-radius: 999px;
        transition: width 0.25s ease;
      }
    `;

    syncTitleBarOverlay(st);
    scheduleTitleBarSync(st);
    renderQuotaWidget();
  }

  function syncTitleBarOverlay(stOverride) {
    const st = stOverride || getState();
    const activeTh = THEMES[st.themeName] || THEMES[DEFAULT_THEME_KEY] || {};
    if (window.electronNative && typeof window.electronNative.setTitleBarOverlay === 'function') {
      try {
        window.electronNative.setTitleBarOverlay({
          color: st.wpEnabled ? '#00000000' : '#111114',
          symbolColor: (st.wpEnabled && activeTh.isLight) ? '#0f172a' : '#f8fafc'
        });
      } catch (e) {}
    }
  }

  function clearTitleBarTimers() {
    if (Array.isArray(window.__AGY_TBO_TIMERS__)) {
      window.__AGY_TBO_TIMERS__.forEach(id => clearTimeout(id));
    }
    window.__AGY_TBO_TIMERS__ = [];
  }

  function scheduleTitleBarSync(stOverride) {
    clearTitleBarTimers();
    const st = stOverride || getState();
    syncTitleBarOverlay(st);
    [300, 900, 2000, 4000, 7000].forEach(ms => {
      window.__AGY_TBO_TIMERS__.push(setTimeout(() => syncTitleBarOverlay(), ms));
    });
  }

  function removeCustomTheme() {
    clearTitleBarTimers();
    if (window.__AGY_SAVE_TIMER__) { clearTimeout(window.__AGY_SAVE_TIMER__); window.__AGY_SAVE_TIMER__ = 0; }
    if (window.__AGY_BLUR_TIMER__) { clearTimeout(window.__AGY_BLUR_TIMER__); window.__AGY_BLUR_TIMER__ = 0; }
    if (window.__AGY_TICK_TIMER__) { clearTimeout(window.__AGY_TICK_TIMER__); window.__AGY_TICK_TIMER__ = 0; }
    if (window.__AGY_QUOTA_TIMER__) { clearInterval(window.__AGY_QUOTA_TIMER__); window.__AGY_QUOTA_TIMER__ = 0; }
    if (window.__AGY_BLUR_CACHE__ instanceof Map) {
      window.__AGY_BLUR_CACHE__.forEach((v) => {
        if (typeof v === 'string' && v.startsWith('blob:')) {
          try { URL.revokeObjectURL(v); } catch (e) {}
        }
      });
      window.__AGY_BLUR_CACHE__.clear();
    }
    if (window.__AGY_BLOB_CACHE__ instanceof Map) {
      window.__AGY_BLOB_CACHE__.forEach((v) => {
        if (typeof v === 'string' && v.startsWith('blob:')) {
          try { URL.revokeObjectURL(v); } catch (e) {}
        }
      });
      window.__AGY_BLOB_CACHE__.clear();
    }
    if (window.__AGY_SHELL_RO__) {
      try { window.__AGY_SHELL_RO__.disconnect(); } catch (e) {}
      window.__AGY_SHELL_RO__ = null;
    }
    if (window.__AGY_MODAL_OBSERVER__) {
      try { window.__AGY_MODAL_OBSERVER__.disconnect(); } catch (e) {}
      window.__AGY_MODAL_OBSERVER__ = null;
    }
    if (window.__AGY_SCROLL_AC__) {
      try { window.__AGY_SCROLL_AC__.abort(); } catch (e) {}
    }
    const styleEl = document.getElementById('antigravity-custom-theme-active');
    if (styleEl) styleEl.remove();
    const metricsEl = document.getElementById('antigravity-custom-theme-metrics');
    if (metricsEl) metricsEl.remove();
    window.__AGY_LAST_METRICS_CSS__ = '';
    window.__AGY_METRICS_STATE__ = { glassBg: '', beforeClip: '', holeClip: '' };
    document.getElementById('agy-suite-sidebar-actions')?.remove();
    document.getElementById('agy-custom-theme-sidebar-btn')?.remove();
    const quotaWidget = document.getElementById('agy-quota-sidebar-widget');
    if (quotaWidget) quotaWidget.remove();
    document.querySelectorAll('[data-agy-themed-surface]').forEach(el => delete el.dataset.agyThemedSurface);
    document.querySelectorAll('[data-agy-delete-action], [data-agy-delete-title]').forEach(el => {
      delete el.dataset.agyDeleteAction;
      delete el.dataset.agyDeleteTitle;
    });
    const settingsBtn = document.getElementById('agy-custom-theme-settings-btn');
    if (settingsBtn) settingsBtn.remove();
    const modal = document.getElementById('agy-custom-theme-modal-backdrop');
    if (modal) modal.remove();
    const shell = document.querySelector('.agy-shell');
    if (shell) {
      if (shell.dataset.agyHoleActive) delete shell.dataset.agyHoleActive;
      if (shell.dataset.agySideGlass) delete shell.dataset.agySideGlass;
      ['--agy-hole-clip', '--agy-l-glass-bg', '--agy-sidebar-w', '--agy-hdr-h', '--agy-side-l', '--agy-side-t', '--agy-side-r', '--agy-side-b'].forEach((p) => shell.style.removeProperty(p));
    }
    if (window.electronNative && typeof window.electronNative.setTitleBarOverlay === 'function') {
      try {
        window.electronNative.setTitleBarOverlay({ color: '#111114', symbolColor: '#f8fafc' });
      } catch (e) {}
    }
    if (typeof window.__ANTIGRAVITY_REMOVE_POWERTOOLS__ === 'function') {
      try { window.__ANTIGRAVITY_REMOVE_POWERTOOLS__(); } catch (e) {}
    }
  }

  window.__ANTIGRAVITY_APPLY_CUSTOM_THEME__ = applyTheme;
  window.__ANTIGRAVITY_REMOVE_CUSTOM_THEME__ = removeCustomTheme;
  window.__ANTIGRAVITY_OPEN_THEME_MODAL__ = openCustomThemeModal;
  window.__ANTIGRAVITY_SET_QUOTA__ = function(data) {
    window.__AGY_QUOTA_DATA__ = data;
    if (typeof renderQuotaWidget === 'function') renderQuotaWidget();
  };

  applyTheme();

  function openCustomThemeModal() {
    let backdrop = document.getElementById('agy-custom-theme-modal-backdrop');
    if (!backdrop) {
      backdrop = document.createElement('div');
      backdrop.id = 'agy-custom-theme-modal-backdrop';
      backdrop.style.cssText = `
        position: fixed;
        inset: 0;
        z-index: 99999;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 32px;
        background: rgba(0, 0, 0, 0.65);
        backdrop-filter: blur(10px);
      `;

      backdrop.innerHTML = `
        <div id="agy-custom-theme-modal-dialog" style="background: rgba(16, 12, 11, 0.97); border: 1.2px solid rgba(212, 148, 106, 0.35); border-radius: 18px; width: 100%; max-width: 900px; height: 86vh; max-height: 860px; display: flex; flex-direction: column; overflow: hidden; box-shadow: 0 24px 64px rgba(0, 0, 0, 0.9), 0 0 32px rgba(224, 142, 85, 0.25); font-family: system-ui, -apple-system, sans-serif;">
          <div id="agy-custom-theme-modal-header" style="display: flex; justify-content: space-between; align-items: center; padding: 18px 26px; border-bottom: 1px solid rgba(255, 255, 255, 0.08); background: rgba(22, 16, 14, 0.85);">
            <div style="display: flex; align-items: center; gap: 10px;">
              <span id="agy-custom-theme-modal-title" style="font-size: 17px; font-weight: 600; color: #f4f4f5; letter-spacing: -0.2px;">Custom Theme Studio</span>
              <span id="agy-custom-theme-badge" style="font-size: 11.5px; padding: 2.5px 9px; border-radius: 9999px; background: rgba(224, 142, 85, 0.2); color: #e08e55; font-weight: 500; border: 1px solid rgba(224, 142, 85, 0.3);">${THEME_KEYS.length} Preset${THEME_KEYS.length > 1 ? 's' : ''}</span>
            </div>
            <button id="agy-theme-modal-close-btn" type="button" style="background: rgba(255, 255, 255, 0.06); border: 1px solid rgba(255, 255, 255, 0.1); color: #d4d4d8; cursor: pointer; width: 30px; height: 30px; border-radius: 8px; font-size: 15px; display: flex; align-items: center; justify-content: center; transition: all 0.15s ease;">✕</button>
          </div>
          <div id="agy-theme-modal-body" style="flex: 1; overflow-y: auto; height: 100%;"></div>
        </div>
      `;

      document.body.appendChild(backdrop);

      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) backdrop.style.display = 'none';
      });
      backdrop.querySelector('#agy-theme-modal-close-btn').addEventListener('click', () => {
        backdrop.style.display = 'none';
      });
      window.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && backdrop.style.display !== 'none') {
          backdrop.style.display = 'none';
        }
      }, window.__AGY_SCROLL_AC__ ? { signal: window.__AGY_SCROLL_AC__.signal } : undefined);
    }

    backdrop.style.display = 'flex';
    const body = backdrop.querySelector('#agy-theme-modal-body');
    renderThemePanels(body);
  }

  function renderThemePanels(container) {
    const st = getState();
    const mainTheme = THEMES[st.themeName] || THEMES[DEFAULT_THEME_KEY];
    const isLight = Boolean(mainTheme.isLight);
    const mInk = isLight ? (mainTheme.uiTextColor || '#0f172a') : '#f4f4f5';
    const mTitle = isLight ? (mainTheme.uiTextColor || '#0f172a') : '#ffffff';
    const mCardTitle = isLight ? (mainTheme.uiTextColor || '#0f172a') : '#e4e4e7';
    const mMuted = isLight ? (mainTheme.uiMutedColor || '#334155') : '#a1a1aa';
    const mLabel = isLight ? (mainTheme.uiTextColor || '#1e293b') : '#d4d4d8';
    const mSubtleBorder = isLight ? 'rgba(15, 23, 42, 0.14)' : 'rgba(255, 255, 255, 0.14)';
    const mDivider = isLight ? 'rgba(15, 23, 42, 0.10)' : 'rgba(255, 255, 255, 0.08)';
    const mBtnBg = isLight ? 'rgba(15, 23, 42, 0.06)' : 'rgba(255, 255, 255, 0.08)';
    const mBtnBorder = isLight ? 'rgba(15, 23, 42, 0.16)' : 'rgba(255, 255, 255, 0.16)';
    const mCardBg = mainTheme.cardBg || (isLight ? 'rgba(255, 255, 255, 0.86)' : 'rgba(14, 12, 12, 0.78)');
    const mCardSelBg = mainTheme.cardSelectedBg || (isLight ? 'rgba(224, 242, 254, 0.92)' : 'rgba(42, 34, 30, 0.68)');
    const mCardSelBorder = isLight ? `1.5px solid ${mainTheme.primary}` : '1.5px solid #f4f4f5';
    const mCardBorder = isLight ? `1px solid rgba(15, 23, 42, 0.14)` : '1px solid rgba(255, 255, 255, 0.12)';
    const mResetBg = isLight ? 'rgba(220, 38, 38, 0.10)' : 'rgba(239, 68, 68, 0.14)';
    const mResetBorder = isLight ? 'rgba(220, 38, 38, 0.32)' : 'rgba(239, 68, 68, 0.35)';
    const mResetInk = isLight ? '#b91c1c' : '#fca5a5';
    const mTextareaBg = isLight ? 'rgba(255, 255, 255, 0.88)' : 'rgba(0,0,0,0.35)';
    const mApplyInk = isLight ? '#ffffff' : '#090d16';
    const mCheckInk = isLight ? mainTheme.primary : '#ffffff';
    const mAvSlotBg = isLight ? 'rgba(15, 23, 42, 0.06)' : 'rgba(255,255,255,0.06)';
    const effUserAv = st.userAvatar === 'none' ? '' : (st.userAvatar || mainTheme.userAvatar || '');
    const effAgentAv = st.agentAvatar === 'none' ? '' : (st.agentAvatar || mainTheme.agentAvatar || '');

    container.innerHTML = `
      <div id="agy-theme-scroll-container" style="padding: 24px 32px 48px 32px; max-width: 860px; margin: 0 auto; overflow-y: auto; height: 100%; color: ${mInk};">
        <div style="border: 1px solid ${mainTheme.borderColor}; background: ${mCardBg}; border-radius: 12px; padding: 16px 20px; margin-bottom: 14px; display: flex; flex-direction: column; gap: 12px;">
          <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px;">
            <div>
              <div style="font-size: 14.5px; font-weight: 600; color: ${mInk}; margin-bottom: 2px;">Wallpaper, Pre-Baked Blur & Config</div>
              <div style="font-size: 12.5px; color: ${mMuted};">Balance artwork clarity, 120fps pre-baked frosted glass blur, or share config JSON.</div>
            </div>
            <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
              <label style="display: flex; align-items: center; gap: 6px; font-size: 12.5px; color: ${mLabel}; cursor: pointer;">
                <input id="agy-wp-toggle" type="checkbox" ${st.wpEnabled ? 'checked' : ''} style="accent-color: ${mainTheme.primary}; cursor: pointer;" />
                Backdrop
              </label>
              <label style="display: flex; align-items: center; gap: 6px; font-size: 12px; color: ${mMuted};">
                Dim
                <input id="agy-dim-slider" type="range" min="15" max="92" value="${st.dimming}" style="width: 96px; cursor: pointer; accent-color: ${mainTheme.primary}; height: 5px;" />
                <span id="agy-dim-val" style="min-width: 32px; text-align: right;">${st.dimming}%</span>
              </label>
              <label style="display: flex; align-items: center; gap: 6px; font-size: 12px; color: ${mMuted};">
                Blur
                <input id="agy-blur-slider" type="range" min="0" max="16" value="${st.glassBlur}" style="width: 78px; cursor: pointer; accent-color: ${mainTheme.primary}; height: 5px;" />
                <span id="agy-blur-val" style="min-width: 30px; text-align: right;">${st.glassBlur}px</span>
              </label>
              <label style="padding: 5px 10px; border-radius: 8px; background: ${mBtnBg}; border: 1px solid ${mainTheme.borderColor}; color: ${mInk}; font-size: 12px; cursor: pointer; white-space: nowrap;">
                Custom Image
                <input id="agy-wp-upload" type="file" accept="image/*" style="display: none;" />
              </label>
              <button id="agy-export-btn" type="button" style="padding: 5px 10px; border-radius: 8px; background: ${mBtnBg}; border: 1px solid ${mBtnBorder}; color: ${mInk}; font-size: 12px; cursor: pointer; white-space: nowrap;">
                Export JSON
              </button>
              <button id="agy-import-toggle" type="button" style="padding: 5px 10px; border-radius: 8px; background: ${mBtnBg}; border: 1px solid ${mBtnBorder}; color: ${mInk}; font-size: 12px; cursor: pointer; white-space: nowrap;">
                Import JSON
              </button>
              <button id="agy-reset-btn" type="button" style="padding: 5px 10px; border-radius: 8px; background: ${mResetBg}; border: 1px solid ${mResetBorder}; color: ${mResetInk}; font-size: 12px; cursor: pointer; white-space: nowrap;">
                Reset
              </button>
            </div>
          </div>
          <div id="agy-import-box" style="display: none; flex-direction: column; gap: 8px; padding-top: 8px; border-top: 1px solid ${mDivider};">
            <textarea id="agy-import-text" rows="3" placeholder='Paste exported theme config JSON here (e.g. {"themeName":"WLOP Cosmic","dimming":45,...})' style="width: 100%; box-sizing: border-box; background: ${mTextareaBg}; color: ${mInk}; border: 1px solid ${mainTheme.borderColor}; border-radius: 8px; padding: 8px 10px; font-family: monospace; font-size: 12px; resize: vertical;"></textarea>
            <div style="display: flex; justify-content: flex-end; align-items: center; gap: 8px;">
              <span id="agy-import-msg" style="font-size: 12px; color: ${mResetInk};"></span>
              <button id="agy-import-apply" type="button" style="padding: 5px 12px; border-radius: 7px; background: ${mainTheme.primary}; color: ${mApplyInk}; font-weight: 600; font-size: 12px; border: none; cursor: pointer;">Apply JSON</button>
            </div>
          </div>
        </div>

        <div style="border: 1px solid ${mainTheme.borderColor}; background: ${mCardBg}; border-radius: 12px; padding: 14px 20px; margin-bottom: 24px; display: flex; flex-direction: column; gap: 10px;">
          <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px;">
            <div>
              <div style="font-size: 14px; font-weight: 600; color: ${mInk}; margin-bottom: 2px;">Chat Avatars (User & AI Agent)</div>
              <div style="font-size: 12px; color: ${mMuted};">Profile badges rendered beside chat messages (auto-compressed WebP).</div>
            </div>
            <div style="display: flex; align-items: center; gap: 16px; flex-wrap: wrap;">
              <div style="display: flex; align-items: center; gap: 8px;">
                <div id="agy-user-av-preview" style="width: 30px; height: 30px; border-radius: ${st.avatarRadius}%; border: 1.5px solid ${mainTheme.primary}; background: ${mAvSlotBg} ${effUserAv ? `url('${effUserAv}') center/cover no-repeat` : ''}; display: flex; align-items: center; justify-content: center; font-size: 11px; color: ${mMuted};">${effUserAv ? '' : 'U'}</div>
                <label style="padding: 4px 10px; border-radius: 7px; background: ${mBtnBg}; border: 1px solid ${mainTheme.borderColor}; color: ${mInk}; font-size: 12px; cursor: pointer; white-space: nowrap;">
                  User
                  <input id="agy-user-av-upload" type="file" accept="image/*" style="display: none;" />
                </label>
                <button id="agy-user-av-clear" type="button" style="padding: 4px 8px; border-radius: 7px; background: transparent; border: 1px solid ${mSubtleBorder}; color: ${mMuted}; font-size: 11.5px; cursor: pointer;">Off</button>
              </div>
              <div style="display: flex; align-items: center; gap: 8px;">
                <div id="agy-agent-av-preview" style="width: 30px; height: 30px; border-radius: ${st.avatarRadius}%; border: 1.5px solid ${mainTheme.secondary || mainTheme.primary}; background: ${mAvSlotBg} ${effAgentAv ? `url('${effAgentAv}') center/cover no-repeat` : ''}; display: flex; align-items: center; justify-content: center; font-size: 11px; color: ${mMuted};">${effAgentAv ? '' : 'AI'}</div>
                <label style="padding: 4px 10px; border-radius: 7px; background: ${mBtnBg}; border: 1px solid ${mainTheme.borderColor}; color: ${mInk}; font-size: 12px; cursor: pointer; white-space: nowrap;">
                  Agent
                  <input id="agy-agent-av-upload" type="file" accept="image/*" style="display: none;" />
                </label>
                <button id="agy-agent-av-clear" type="button" style="padding: 4px 8px; border-radius: 7px; background: transparent; border: 1px solid ${mSubtleBorder}; color: ${mMuted}; font-size: 11.5px; cursor: pointer;">Off</button>
              </div>
            </div>
          </div>
          <div style="display: flex; align-items: center; gap: 20px; flex-wrap: wrap; padding-top: 6px; border-top: 1px solid ${mDivider};">
            <label style="display: flex; align-items: center; gap: 8px; font-size: 12px; color: ${mMuted};">
              Size
              <input id="agy-av-size" type="range" min="22" max="52" value="${st.avatarSize}" style="width: 100px; cursor: pointer; accent-color: ${mainTheme.primary}; height: 5px;" />
              <span id="agy-av-size-val" style="min-width: 34px;">${st.avatarSize}px</span>
            </label>
            <label style="display: flex; align-items: center; gap: 8px; font-size: 12px; color: ${mMuted};">
              Corner Radius
              <input id="agy-av-rad" type="range" min="0" max="50" value="${st.avatarRadius}" style="width: 100px; cursor: pointer; accent-color: ${mainTheme.primary}; height: 5px;" />
              <span id="agy-av-rad-val" style="min-width: 34px;">${st.avatarRadius}%</span>
            </label>
          </div>
        </div>

        <div style="margin-bottom: 28px;">
          <div style="font-size: 15px; font-weight: 600; color: ${mTitle}; margin-bottom: 4px;">User Chat Bubble</div>
          <div style="font-size: 12.5px; color: ${mMuted}; margin-bottom: 14px;">Mix and match bubble frame & ornament independently from the active wallpaper.</div>
          <div style="display: grid; grid-template-columns: repeat(2, 1fr); gap: 12px;">
            ${THEME_KEYS.map(name => {
              const th = THEMES[name];
              const isSelected = name === st.bubbleName;
              const stickerTop = th.isOrnament ? Math.round((th.stickerTop || 0) * 0.85) : Math.round((th.stickerTop || 0) * 0.74);
              const stickerW = Math.round((th.stickerW || 0) * 0.78);
              const stickerH = th.isOrnament ? Math.round((th.stickerH || 0) * 0.8) : Math.round((th.stickerH || 0) * 0.78);
              return `
                <div class="agy-bubble-card" data-name="${name}" style="position: relative; border-radius: 12px; border: ${isSelected ? mCardSelBorder : mCardBorder}; background: ${isSelected ? mCardSelBg : mCardBg}; padding: 24px 18px 14px 18px; cursor: pointer; display: flex; flex-direction: column; justify-content: space-between; min-height: 112px; transition: border-color 0.15s ease, background-color 0.15s ease;">
                  <div style="display: flex; justify-content: center; align-items: center; width: 100%; margin-top: 6px; margin-bottom: 10px;">
                    <div style="position: relative; width: 192px; height: 46px; padding: 1.2px; border-radius: ${th.isScroll ? '6px' : '12px'}; background: ${th.frameBg}; box-shadow: 0 4px 14px rgba(0,0,0,${th.isLight ? '0.16' : '0.45'}), 0 0 10px ${th.glow};">
                      <div style="position: relative; width: 100%; height: 100%; background: ${th.bg}; border: ${th.innerBorder || '1px solid ' + th.borderColor}; border-radius: ${th.isScroll ? '4px' : '11px'}; display: flex; align-items: center; padding: 0 16px;">
                        ${th.sticker ? `<div style="position: absolute; top: ${stickerTop}px; right: 8px; width: ${stickerW}px; height: ${stickerH}px; background-image: url('${th.sticker}'); background-size: contain; background-position: ${th.isOrnament ? 'center' : 'bottom center'}; background-repeat: no-repeat; pointer-events: none;"></div>` : ''}
                        <span style="font-size: 13.5px; font-weight: 500; color: ${th.textColor};">Hello ✨</span>
                      </div>
                    </div>
                  </div>
                  <div style="display: flex; justify-content: space-between; align-items: center;">
                    <span style="font-size: 13.5px; font-weight: 500; color: ${mCardTitle};">${name}</span>
                    <div class="agy-card-check-slot" style="color: ${mCheckInk};">${isSelected ? CHECK_SVG : ''}</div>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        </div>

        <div style="margin-bottom: 28px;">
          <div style="font-size: 15px; font-weight: 600; color: ${mTitle}; margin-bottom: 4px;">Composer Style</div>
          <div style="font-size: 12.5px; color: ${mMuted}; margin-bottom: 14px;">Customize the chat input frame without affecting keyboard shortcuts or attachments.</div>
          <div style="display: grid; grid-template-columns: repeat(2, 1fr); gap: 12px;">
            ${Object.entries(INPUT_STYLES).map(([key, item]) => {
              const isSelected = key === st.inputStyle;
              const activeBubbleTh = THEMES[st.bubbleName] || mainTheme;
              const previewStickerStyle = activeBubbleTh.isOrnament
                ? 'top: -12px; right: 10px; width: 72px; height: 22px; background-position: center;'
                : 'top: -22px; right: 10px; width: 32px; height: 28px; background-position: bottom center;';
              const previewInnerBg = key === 'glass'
                ? (activeBubbleTh.inputGlassBg || 'rgba(20, 15, 13, 0.45)')
                : (activeBubbleTh.inputCardBg || 'rgba(26, 18, 15, 0.92)');
              const previewInnerInk = activeBubbleTh.isLight ? (activeBubbleTh.uiMutedColor || '#334155') : '#a1a1aa';
              return `
                <div class="agy-input-card" data-style="${key}" style="border-radius: 12px; border: ${isSelected ? mCardSelBorder : mCardBorder}; background: ${isSelected ? mCardSelBg : mCardBg}; padding: 16px 18px; cursor: pointer; display: flex; flex-direction: column; gap: 12px; transition: border-color 0.15s ease, background-color 0.15s ease;">
                  <div class="agy-input-preview-outer" style="position: relative; margin-top: 8px; padding: 1.5px; border-radius: 10px; background: ${key === 'double_gold' ? 'linear-gradient(135deg, #f59e0b, #fbbf24)' : activeBubbleTh.frameBg};">
                    <div class="agy-input-preview-sticker" style="position: absolute; ${previewStickerStyle} background-image: url('${activeBubbleTh.sticker || ''}'); background-size: contain; background-repeat: no-repeat; display: ${key !== 'minimal' && activeBubbleTh.sticker ? 'block' : 'none'}; pointer-events: none;"></div>
                    <div class="agy-input-preview-inner" style="background: ${previewInnerBg}; border-radius: 9px; padding: 8px 12px; font-size: 12px; color: ${previewInnerInk}; display: flex; justify-content: space-between; align-items: center;">
                      <span>Ask anything, @ to mention...</span>
                      <span class="agy-input-preview-turbo" style="color: ${activeBubbleTh.primary}; font-size: 11px;">Send →</span>
                    </div>
                  </div>
                  <div style="display: flex; justify-content: space-between; align-items: center;">
                    <div>
                      <div style="font-size: 13.5px; font-weight: 500; color: ${mCardTitle};">${item.label}</div>
                      <div style="font-size: 11.5px; color: ${mMuted};">${item.desc}</div>
                    </div>
                    <div class="agy-card-check-slot" style="color: ${mCheckInk};">${isSelected ? CHECK_SVG : ''}</div>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        </div>

        <div>
          <div style="font-size: 15px; font-weight: 600; color: ${mTitle}; margin-bottom: 4px;">Theme Presets (${THEME_KEYS.length})</div>
          <div style="font-size: 12.5px; color: ${mMuted}; margin-bottom: 14px;">Complete backdrop, palette, unified L-glass, and matching ornaments.</div>
          <div style="display: grid; grid-template-columns: repeat(2, 1fr); gap: 12px;">
            ${THEME_KEYS.map(name => {
              const th = THEMES[name];
              const isSelected = name === st.themeName;
              const thumbBg = th.wallpaper
                ? `linear-gradient(180deg, rgba(0,0,0,0.15), rgba(14,12,12,0.85)), url('${th.wallpaper}')`
                : (th.pureBg || th.bg);
              const thumbOrnamentStyle = th.isOrnament
                ? 'right: 10px; bottom: 8px; width: 76px; height: 24px; background-position: center;'
                : 'right: 12px; bottom: 4px; width: 42px; height: 38px; background-position: bottom center;';
              const thumbTitleStyle = (!th.wallpaper && th.isLight)
                ? `color: ${th.uiTextColor || '#0f172a'};`
                : `color: #fff; text-shadow: 0 1px 4px rgba(0, 0, 0, 0.75);`;
              return `
                <div class="agy-preset-card" data-name="${name}" style="border-radius: 12px; border: ${isSelected ? mCardSelBorder : mCardBorder}; background: ${isSelected ? mCardSelBg : mCardBg}; overflow: hidden; cursor: pointer; display: flex; flex-direction: column; transition: border-color 0.15s ease, background-color 0.15s ease;">
                  <div style="height: 68px; width: 100%; background-image: ${thumbBg}; background-size: cover; background-position: ${th.bgPosition || 'center'}; position: relative; display: flex; align-items: flex-end; padding: 8px 14px;">
                    ${th.sticker ? `<div style="position: absolute; ${thumbOrnamentStyle} background-image: url('${th.sticker}'); background-size: contain; background-repeat: no-repeat; pointer-events: none;"></div>` : ''}
                    <span style="font-size: 13.5px; font-weight: 600; ${thumbTitleStyle}">${name}</span>
                  </div>
                  <div style="padding: 10px 14px; display: flex; justify-content: space-between; align-items: center;">
                    <span style="font-size: 12px; color: ${mMuted};">${th.concept || ''}</span>
                    <div class="agy-card-check-slot" style="color: ${mCheckInk};">${isSelected ? CHECK_SVG : ''}</div>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        </div>
      </div>
    `;

    function updateInputPreviews(bName) {
      const activeTh = THEMES[bName] || THEMES[DEFAULT_THEME_KEY];
      container.querySelectorAll('.agy-input-card').forEach(card => {
        const key = card.dataset.style;
        const outer = card.querySelector('.agy-input-preview-outer');
        if (outer) {
          outer.style.background = key === 'double_gold'
            ? 'linear-gradient(135deg, #f59e0b, #fbbf24)'
            : activeTh.frameBg;
        }
        const inner = card.querySelector('.agy-input-preview-inner');
        if (inner) {
          inner.style.background = key === 'glass'
            ? (activeTh.inputGlassBg || 'rgba(20, 15, 13, 0.45)')
            : (activeTh.inputCardBg || 'rgba(26, 18, 15, 0.92)');
          inner.style.color = activeTh.isLight ? (activeTh.uiMutedColor || '#334155') : '#a1a1aa';
        }
        const sticker = card.querySelector('.agy-input-preview-sticker');
        if (sticker) {
          if (key !== 'minimal' && activeTh.sticker) {
            sticker.style.display = 'block';
            sticker.style.backgroundImage = `url('${activeTh.sticker}')`;
            if (activeTh.isOrnament) {
              sticker.style.top = '-12px';
              sticker.style.width = '72px';
              sticker.style.height = '22px';
              sticker.style.backgroundPosition = 'center';
            } else {
              sticker.style.top = '-22px';
              sticker.style.width = '32px';
              sticker.style.height = '28px';
              sticker.style.backgroundPosition = 'bottom center';
            }
          } else {
            sticker.style.display = 'none';
          }
        }
        const turbo = card.querySelector('.agy-input-preview-turbo');
        if (turbo) {
          turbo.style.color = activeTh.primary;
        }
      });
    }

    const slider = container.querySelector('#agy-dim-slider');
    const valLabel = container.querySelector('#agy-dim-val');
    slider.addEventListener('input', (e) => {
      const v = parseInt(e.target.value, 10);
      valLabel.textContent = v + '%';
      applyTheme({ dimming: v }, { debounceSave: true });
    });

    const wpToggle = container.querySelector('#agy-wp-toggle');
    wpToggle.addEventListener('change', (e) => {
      applyTheme({ wpEnabled: e.target.checked });
    });

    const wpUpload = container.querySelector('#agy-wp-upload');
    wpUpload.addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      compressWallpaperFile(file, (dataUrl) => {
        applyTheme({ customWp: dataUrl, wpEnabled: true });
        const toggle = container.querySelector('#agy-wp-toggle');
        if (toggle) toggle.checked = true;
      });
    });

    const userAvUpload = container.querySelector('#agy-user-av-upload');
    const userAvPreview = container.querySelector('#agy-user-av-preview');
    const userAvClear = container.querySelector('#agy-user-av-clear');
    const agentAvUpload = container.querySelector('#agy-agent-av-upload');
    const agentAvPreview = container.querySelector('#agy-agent-av-preview');
    const agentAvClear = container.querySelector('#agy-agent-av-clear');

    function syncAvPreview(el, url, fallbackText) {
      if (!el) return;
      if (url) {
        el.style.backgroundImage = `url("${url}")`;
        el.style.backgroundSize = 'cover';
        el.style.backgroundPosition = 'center';
        el.textContent = '';
      } else {
        el.style.backgroundImage = 'none';
        el.textContent = fallbackText;
      }
    }

    if (userAvUpload) {
      userAvUpload.addEventListener('change', (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        compressAvatarFile(file, (dataUrl) => {
          applyTheme({ userAvatar: dataUrl });
          syncAvPreview(userAvPreview, dataUrl, 'U');
        });
      });
    }
    if (userAvClear) {
      userAvClear.addEventListener('click', () => {
        applyTheme({ userAvatar: 'none' });
        syncAvPreview(userAvPreview, '', 'U');
      });
    }
    if (agentAvUpload) {
      agentAvUpload.addEventListener('change', (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        compressAvatarFile(file, (dataUrl) => {
          applyTheme({ agentAvatar: dataUrl });
          syncAvPreview(agentAvPreview, dataUrl, 'AI');
        });
      });
    }
    if (agentAvClear) {
      agentAvClear.addEventListener('click', () => {
        applyTheme({ agentAvatar: 'none' });
        syncAvPreview(agentAvPreview, '', 'AI');
      });
    }

    const blurSlider = container.querySelector('#agy-blur-slider');
    const blurLabel = container.querySelector('#agy-blur-val');
    if (blurSlider) {
      blurSlider.addEventListener('input', (e) => {
        const v = parseInt(e.target.value, 10);
        if (blurLabel) blurLabel.textContent = v + 'px';
        applyTheme({ glassBlur: v }, { debounceSave: true });
      });
    }

    const avSizeSlider = container.querySelector('#agy-av-size');
    const avSizeVal = container.querySelector('#agy-av-size-val');
    if (avSizeSlider) {
      avSizeSlider.addEventListener('input', (e) => {
        const v = parseInt(e.target.value, 10);
        if (avSizeVal) avSizeVal.textContent = v + 'px';
        applyTheme({ avatarSize: v }, { debounceSave: true });
      });
    }

    const avRadSlider = container.querySelector('#agy-av-rad');
    const avRadVal = container.querySelector('#agy-av-rad-val');
    if (avRadSlider) {
      avRadSlider.addEventListener('input', (e) => {
        const v = parseInt(e.target.value, 10);
        if (avRadVal) avRadVal.textContent = v + '%';
        if (userAvPreview) userAvPreview.style.borderRadius = v + '%';
        if (agentAvPreview) agentAvPreview.style.borderRadius = v + '%';
        applyTheme({ avatarRadius: v }, { debounceSave: true });
      });
    }

    const exportBtn = container.querySelector('#agy-export-btn');
    const importToggle = container.querySelector('#agy-import-toggle');
    const importBox = container.querySelector('#agy-import-box');
    const importText = container.querySelector('#agy-import-text');
    const importApply = container.querySelector('#agy-import-apply');
    const importMsg = container.querySelector('#agy-import-msg');

    if (exportBtn) {
      exportBtn.addEventListener('click', () => {
        const json = JSON.stringify(getState(), null, 2);
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          navigator.clipboard.writeText(json).then(() => {
            exportBtn.textContent = 'Copied ✓';
            setTimeout(() => { exportBtn.textContent = 'Export JSON'; }, 1500);
          }).catch(() => {
            if (importBox && importText) {
              importBox.style.display = 'flex';
              importText.value = json;
              importText.select();
            }
          });
        } else if (importBox && importText) {
          importBox.style.display = 'flex';
          importText.value = json;
          importText.select();
        }
      });
    }
    if (importToggle && importBox) {
      importToggle.addEventListener('click', () => {
        importBox.style.display = importBox.style.display === 'none' ? 'flex' : 'none';
        if (importMsg) importMsg.textContent = '';
      });
    }
    if (importApply && importText) {
      importApply.addEventListener('click', () => {
        try {
          const parsed = JSON.parse(importText.value.trim());
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            throw new Error('Config must be a JSON object');
          }
          const allowed = {};
          const keys = ['themeName', 'bubbleName', 'inputStyle', 'dimming', 'wpEnabled', 'customWp', 'userAvatar', 'agentAvatar', 'glassBlur', 'avatarSize', 'avatarRadius'];
          keys.forEach((k) => {
            if (parsed[k] !== undefined) allowed[k] = parsed[k];
          });
          applyTheme(allowed);
          renderThemePanels(container);
        } catch (err) {
          if (importMsg) importMsg.textContent = 'Invalid JSON: ' + err.message;
        }
      });
    }

    const resetBtn = container.querySelector('#agy-reset-btn');
    resetBtn.addEventListener('click', () => {
      localStorage.removeItem(STORAGE_CUSTOM_WP);
      localStorage.removeItem(STORAGE_USER_AVATAR);
      localStorage.removeItem(STORAGE_AGENT_AVATAR);
      localStorage.removeItem(STORAGE_GLASS_BLUR);
      localStorage.removeItem(STORAGE_AVATAR_SIZE);
      localStorage.removeItem(STORAGE_AVATAR_RADIUS);
      localStorage.removeItem(STORAGE_THEME);
      localStorage.removeItem(STORAGE_BUBBLE);
      localStorage.removeItem(STORAGE_INPUT);
      localStorage.removeItem(STORAGE_DIMMING);
      localStorage.removeItem(STORAGE_WP_ENABLED);
      applyTheme({
        themeName: DEFAULT_THEME_KEY,
        bubbleName: DEFAULT_THEME_KEY,
        inputStyle: 'sync',
        dimming: 69,
        wpEnabled: true,
        customWp: '',
        userAvatar: '',
        agentAvatar: '',
        glassBlur: 3,
        avatarSize: 32,
        avatarRadius: 50
      });
      renderThemePanels(container);
    });

    container.querySelectorAll('.agy-preset-card').forEach(card => {
      card.addEventListener('click', () => {
        const name = card.dataset.name;
        applyTheme({ themeName: name, bubbleName: name, customWp: '' });
        renderThemePanels(container);
      });
    });

    container.querySelectorAll('.agy-bubble-card').forEach(card => {
      card.addEventListener('click', () => {
        const name = card.dataset.name;
        applyTheme({ bubbleName: name });

        container.querySelectorAll('.agy-bubble-card').forEach(b => {
          const isSel = b.dataset.name === name;
          b.style.border = isSel ? mCardSelBorder : mCardBorder;
          b.style.background = isSel ? mCardSelBg : mCardBg;
          const slot = b.querySelector('.agy-card-check-slot');
          if (slot) slot.innerHTML = isSel ? CHECK_SVG : '';
        });

        updateInputPreviews(name);
      });
    });

    container.querySelectorAll('.agy-input-card').forEach(card => {
      card.addEventListener('click', () => {
        const styleKey = card.dataset.style;
        applyTheme({ inputStyle: styleKey });

        container.querySelectorAll('.agy-input-card').forEach(c => {
          const isSel = c.dataset.style === styleKey;
          c.style.border = isSel ? mCardSelBorder : mCardBorder;
          c.style.background = isSel ? mCardSelBg : mCardBg;
          const slot = c.querySelector('.agy-card-check-slot');
          if (slot) slot.innerHTML = isSel ? CHECK_SVG : '';
        });
      });
    });
  }

  function injectMainSidebarButton() {
    if (document.getElementById('agy-custom-theme-sidebar-btn')) return;

    const sidebars = Array.from(
      document.querySelectorAll('[data-testid="sidebar-split"] > :first-child, aside, [data-sidebar="true"], .bg-sidebar')
    );
    let anchorRow = null;
    let sidebar = null;
    for (const sb of sidebars) {
      const link = sb.querySelector('a[href="/customizations"]');
      if (link) {
        anchorRow = link.closest('a, button, div[role="button"], .group\\/headerbtn') || link;
        sidebar = sb;
        break;
      }
      const spans = Array.from(sb.querySelectorAll('span'));
      const customSpan = spans.find(s => s.textContent?.trim() === 'Customizations');
      if (customSpan) {
        anchorRow = customSpan.closest('a, button, div[role="button"], .group\\/headerbtn') || customSpan.parentElement;
        sidebar = sb;
        break;
      }
    }
    if (!anchorRow || !sidebar.contains(anchorRow)) return;

    let actions = document.getElementById('agy-suite-sidebar-actions');
    if (!actions) {
      // Keep the injected actions out of the native horizontal shortcuts row.
      let row = anchorRow;
      while (row.parentElement && row.parentElement !== sidebar) {
        const parentStyle = getComputedStyle(row.parentElement);
        const isHorizontalFlex = ['flex', 'inline-flex'].includes(parentStyle.display) &&
          parentStyle.flexDirection.startsWith('row');
        if (!isHorizontalFlex && parentStyle.display !== 'contents') break;
        row = row.parentElement;
      }
      actions = document.createElement('div');
      actions.id = 'agy-suite-sidebar-actions';
      actions.style.cssText = 'display:flex; flex-direction:column; flex:0 0 auto; align-self:stretch; min-width:0; grid-column:1 / -1;';
      row.after(actions);
    }

    const btn = document.createElement('button');
    btn.id = 'agy-custom-theme-sidebar-btn';
    btn.type = 'button';
    btn.className = 'w-full flex items-center gap-2.5 px-3 py-1.5 text-sm font-medium text-muted-foreground hover:text-foreground rounded-lg transition-colors cursor-pointer select-none';
    btn.style.cssText = 'width:100%; min-width:0; text-align:left;';
    btn.innerHTML = `
      <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;"><path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z"/></svg>
      <span style="flex:1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">Custom theme</span>
    `;

    actions.prepend(btn);

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      window.__ANTIGRAVITY_OPEN_THEME_MODAL__();
    });
  }

  const STORAGE_QUOTA_COLLAPSED = 'agy_quota_collapsed_v1';

  function escHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatQuotaCountdown(resetTimeStr) {
    if (!resetTimeStr || resetTimeStr === 'Ready') return 'Ready';
    const ts = Date.parse(resetTimeStr);
    if (!Number.isFinite(ts)) return String(resetTimeStr);
    const diffMs = ts - Date.now();
    if (diffMs <= 0) return 'Ready';
    const totalMins = Math.floor(diffMs / 60000);
    const days = Math.floor(totalMins / (60 * 24));
    const hours = Math.floor((totalMins % (60 * 24)) / 60);
    const mins = totalMins % 60;
    if (days > 0) return `${days}d ${hours}h`;
    if (hours > 0) return `${hours}h ${mins}m`;
    return `${Math.max(1, mins)}m`;
  }

  function quotaHealthColor(pct, isLight) {
    if (isLight) {
      if (pct >= 51) return '#059669';
      if (pct >= 21) return '#d97706';
      return '#e11d48';
    }
    if (pct >= 51) return '#34d399';
    if (pct >= 21) return '#fbbf24';
    return '#fb7185';
  }

  function renderQuotaWidget() {
    const widget = document.getElementById('agy-quota-sidebar-widget');
    if (!widget) return;
    const st = getState();
    const activeTh = THEMES[st.themeName] || THEMES[DEFAULT_THEME_KEY] || {};
    const isLight = Boolean(activeTh.isLight);
    const data = window.__AGY_QUOTA_DATA__ || null;
    const tierEl = widget.querySelector('.agy-q-tier');
    const bodyEl = widget.querySelector('.agy-q-body');
    if (!bodyEl) return;

    if (tierEl) {
      const tierText = data && data.tier ? String(data.tier).trim() : '';
      if (tierText) {
        tierEl.textContent = tierText;
        tierEl.style.display = 'inline-block';
      } else {
        tierEl.textContent = '';
        tierEl.style.display = 'none';
      }
    }

    if (!data) {
      bodyEl.innerHTML = `<div style="font-size:10.5px;opacity:0.72;">Loading quota...</div>`;
      return;
    }
    if (!data.ok || !Array.isArray(data.groups) || data.groups.length === 0) {
      const msg = data.error === 'noHub' ? 'Waiting for language server...' : 'Quota unavailable';
      bodyEl.innerHTML = `<div style="font-size:10.5px;opacity:0.72;">${escHtml(msg)}</div>`;
      return;
    }

    bodyEl.innerHTML = data.groups.map((grp) => {
      const rows = (Array.isArray(grp.quotas) ? grp.quotas : []).map((q) => {
        const pct = Math.max(0, Math.min(100, Number(q.remaining) || 0));
        const color = quotaHealthColor(pct, isLight);
        const winText = q.window === '5h' ? '5h' : q.window === 'weekly' ? 'Weekly' : escHtml(q.label || 'Quota');
        const resetText = formatQuotaCountdown(q.resetTime);
        const resetTitle = q.resetTime && q.resetTime !== 'Ready' ? ` title="Resets: ${escHtml(q.resetTime)}"` : '';
        return `
          <div class="agy-quota-row"${resetTitle}>
            <div class="agy-qr-meta">
              <span class="agy-qr-left">
                <span>${escHtml(winText)}</span>
                <span class="agy-qr-reset">· ${escHtml(resetText)}</span>
              </span>
              <span class="agy-qr-pct"><span class="agy-q-dot" style="background:${color};"></span>${pct}%</span>
            </div>
            <div class="agy-q-track"><div class="agy-q-fill" style="width:${pct}%;background:${color};"></div></div>
          </div>
        `;
      }).join('');
      return `
        <div class="agy-quota-group">
          <div class="agy-qg-name">${escHtml(grp.title || 'Quota')}</div>
          ${rows}
        </div>
      `;
    }).join('');
  }

  function injectSidebarQuotaWidget() {
    if (document.getElementById('agy-quota-sidebar-widget')) return;

    const sidebars = Array.from(
      document.querySelectorAll('[data-testid="sidebar-split"] > :first-child, aside, [data-sidebar="true"], .bg-sidebar')
    );
    let anchor = null;
    for (const sb of sidebars) {
      const settingsBtn = sb.querySelector('[data-testid="settings-button"]');
      if (settingsBtn) {
        anchor = settingsBtn.closest('a, button, div[role="button"]') || settingsBtn;
        break;
      }
      const spans = Array.from(sb.querySelectorAll('span'));
      const settingsSpan = spans.find(s => s.textContent?.trim() === 'Settings');
      if (settingsSpan) {
        anchor = settingsSpan.closest('a, button, div[role="button"]') || settingsSpan.parentElement;
        break;
      }
    }
    if (!anchor) return;
    // Walk up if Settings sits inside a horizontal footer row so the widget stacks vertically above it.
    let guard = 0;
    while (anchor.parentElement && guard < 4) {
      const pStyle = getComputedStyle(anchor.parentElement);
      if (pStyle.display.includes('flex') && pStyle.flexDirection === 'column') {
        break;
      }
      if (anchor.parentElement.closest('[data-testid="sidebar-split"] > :first-child, aside, [data-sidebar="true"]')) {
        anchor = anchor.parentElement;
      } else {
        break;
      }
      guard++;
    }
    if (!anchor.parentNode) return;

    const collapsed = localStorage.getItem(STORAGE_QUOTA_COLLAPSED) === '1';
    const widget = document.createElement('div');
    widget.id = 'agy-quota-sidebar-widget';
    if (collapsed) widget.classList.add('agy-q-collapsed');
    widget.innerHTML = `
      <div class="agy-q-hdr">
        <div class="agy-q-title">
          <span>Quota</span>
          <span class="agy-q-tier" style="display:none;"></span>
        </div>
        <div class="agy-q-actions">
          <button type="button" class="agy-q-icon-btn agy-q-refresh-btn" title="Refresh quota" aria-label="Refresh quota">
            <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>
          </button>
          <button type="button" class="agy-q-icon-btn agy-q-toggle-btn" title="Toggle quota" aria-label="Toggle quota">
            <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="transform:${collapsed ? 'rotate(-90deg)' : 'rotate(0deg)'};transition:transform 0.15s ease;"><polyline points="6 9 12 15 18 9"/></svg>
          </button>
        </div>
      </div>
      <div class="agy-q-body"></div>
    `;

    anchor.parentNode.insertBefore(widget, anchor);

    const refreshBtn = widget.querySelector('.agy-q-refresh-btn');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (typeof window.agyRefreshQuota === 'function') {
          window.agyRefreshQuota('refresh');
        }
      });
    }
    const toggleBtn = widget.querySelector('.agy-q-toggle-btn');
    if (toggleBtn) {
      toggleBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const isCollapsed = widget.classList.toggle('agy-q-collapsed');
        localStorage.setItem(STORAGE_QUOTA_COLLAPSED, isCollapsed ? '1' : '0');
        const svg = toggleBtn.querySelector('svg');
        if (svg) svg.style.transform = isCollapsed ? 'rotate(-90deg)' : 'rotate(0deg)';
      });
    }

    renderQuotaWidget();
  }

  function parseCssAlpha(colorStr) {
    if (!colorStr) return 0;
    const s = String(colorStr).trim().toLowerCase();
    if (!s || s === 'transparent' || s === 'none' || s === 'rgba(0, 0, 0, 0)') return 0;
    const slash = s.match(/\/\s*([\d.]+)(%?)\s*\)/);
    if (slash) {
      const v = parseFloat(slash[1]);
      return Number.isFinite(v) ? (slash[2] === '%' ? v / 100 : v) : 0;
    }
    const legacy = s.match(/^(?:rgba|hsla)\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\s*\)$/);
    if (legacy) {
      const v = parseFloat(legacy[1]);
      return Number.isFinite(v) ? v : 0;
    }
    return 1;
  }

  function tagSidebarRowOverlays(rowWrap) {
    if (!rowWrap || !rowWrap.getBoundingClientRect) return;
    const rowRect = rowWrap.getBoundingClientRect();
    if (rowRect.width < 90 || rowRect.height < 16) return;
    const nodes = rowWrap.querySelectorAll('*');
    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      const tag = el.tagName;
      if (
        tag === 'BUTTON' ||
        tag === 'SVG' ||
        tag === 'PATH' ||
        tag === 'CIRCLE' ||
        tag === 'RECT' ||
        tag === 'LINE' ||
        tag === 'POLYLINE' ||
        tag === 'POLYGON' ||
        tag === 'A' ||
        el.dataset.agySidebarActive === '1'
      ) {
        continue;
      }
      const rect = el.getBoundingClientRect();
      if (rect.width < 12 || rect.height < 12) continue;
      const cs = window.getComputedStyle(el);
      if (cs.backgroundImage && cs.backgroundImage.includes('gradient')) {
        if (el.dataset.agyRowFade !== '1') el.dataset.agyRowFade = '1';
      } else if (rect.width < rowRect.width * 0.82 && parseCssAlpha(cs.backgroundColor) > 0.05) {
        if (el.dataset.agyRowActions !== '1') el.dataset.agyRowActions = '1';
      }
      const bCs = window.getComputedStyle(el, '::before');
      const aCs = window.getComputedStyle(el, '::after');
      const hasPseudoBg =
        (bCs.content && bCs.content !== 'none' && bCs.content !== '""' && (bCs.backgroundImage.includes('gradient') || parseCssAlpha(bCs.backgroundColor) > 0.05)) ||
        (aCs.content && aCs.content !== 'none' && aCs.content !== '""' && (aCs.backgroundImage.includes('gradient') || parseCssAlpha(aCs.backgroundColor) > 0.05));
      if (hasPseudoBg && el.dataset.agyRowPseudoFade !== '1') {
        el.dataset.agyRowPseudoFade = '1';
      }
    }
  }

  function findSidebarRowWrap(el) {
    let cur = el;
    let best = el;
    while (cur && cur !== document.body && !cur.classList.contains('overflow-y-auto')) {
      if (cur.parentElement && cur.parentElement.classList.contains('relative') && cur.parentElement.classList.contains('w-full')) {
        return cur;
      }
      const r = cur.getBoundingClientRect();
      if (r.height > 76) break;
      best = cur;
      cur = cur.parentElement;
    }
    return best;
  }

  function tagConversationDeleteDialog() {
    const isAction = (button, label) => button.textContent.trim().toLowerCase() === label;
    const titleSelector = 'h1, h2, h3, [role="heading"], [data-slot$="-title"]';
    const buttonSelector = 'button, [role="button"]';
    // The confirmation can render through a portal and may not expose a dialog role.
    for (const button of document.querySelectorAll(buttonSelector)) {
      if (!isAction(button, 'delete')) continue;
      if (button.closest('[data-testid="agent-response"], #agy-custom-theme-modal-backdrop, #agy-pt-dashboard-overlay')) continue;
      const dialog = button.closest('dialog, [role="alertdialog"], [role="dialog"]');
      for (let panel = dialog || button.parentElement, depth = 0;
        panel && panel !== document.body && depth < (dialog ? 1 : 5);
        panel = panel.parentElement, depth++) {
        if (panel.id === 'root' || panel.matches('.agy-shell, [data-testid="sidebar-split"]')) break;
        const title = Array.from(panel.querySelectorAll(`${titleSelector}, div, span, p`)).find((el) =>
          /^delete (?:this )?conversation\s*[?!]?$/i.test(el.textContent.trim()));
        if (!title) continue;
        const cancel = Array.from(panel.querySelectorAll(buttonSelector)).find((el) => isAction(el, 'cancel'));
        if (!cancel) continue;
        panel.dataset.agyThemedSurface = 'conversation-delete';
        title.dataset.agyDeleteTitle = '';
        button.dataset.agyDeleteAction = 'delete';
        cancel.dataset.agyDeleteAction = 'cancel';
        break;
      }
    }
  }

  function tagThemedSurfaces() {
    tagConversationDeleteDialog();
    const shellEl = document.querySelector('.agy-shell');
    const rootEl = document.getElementById('root');
    if (shellEl && shellEl.dataset.agyThemedSurface) delete shellEl.dataset.agyThemedSurface;
    if (rootEl && rootEl.dataset.agyThemedSurface) delete rootEl.dataset.agyThemedSurface;

    // 1. Tag floating Overview panel (top-right card, outside docked [data-side-panel-body])
    const candidates = document.querySelectorAll('span, div, p, h2, h3');
    for (let i = 0; i < candidates.length; i++) {
      const el = candidates[i];
      if (el.childElementCount !== 0 || el.textContent?.trim() !== 'Overview') continue;
      if (el.closest('[data-side-panel-body="true"], #agy-custom-theme-modal-backdrop')) continue;
      let cur = el.parentElement;
      for (let depth = 0; depth < 6 && cur && cur !== document.body; depth++) {
        if (
          cur.id === 'root' ||
          (cur.classList && cur.classList.contains('agy-shell')) ||
          (shellEl && cur.contains(shellEl)) ||
          cur.querySelector('.surface-composer')
        ) {
          break;
        }
        const txt = cur.textContent || '';
        if (txt.includes('Review') && (txt.includes('Terminal') || txt.includes('Files') || txt.includes('Plugins'))) {
          const r = cur.getBoundingClientRect();
          if (r.width > 120 && r.width <= 540 && r.height > 80 && r.height <= 540) {
            if (cur.dataset.agyThemedSurface !== 'overview') {
              cur.dataset.agyThemedSurface = 'overview';
            }
            break;
          }
        }
        cur = cur.parentElement;
      }
    }

    // 2. Tag Model selector, Usage, and Conversation Hover Preview popovers rendered as portals under document.body
    const portalRoots = document.body ? document.body.children : [];
    for (let i = 0; i < portalRoots.length; i++) {
      const root = portalRoots[i];
      if (!root || root.tagName !== 'DIV') continue;
      if (
        root.id === 'root' ||
        root.id === 'agy-custom-theme-modal-backdrop' ||
        root.id === 'agy-pt-dashboard-overlay' ||
        root.id === 'agy-pt-context-popover' ||
        root.id === 'agy-pt-toast' ||
        root.classList.contains('agy-shell') ||
        (shellEl && root.contains(shellEl))
      ) {
        continue;
      }
      // Do not treat a confirmation portal or its backdrop as a menu.
      if (root.matches('[data-agy-themed-surface="conversation-delete"]') ||
          root.querySelector('[data-agy-themed-surface="conversation-delete"]')) continue;
      const menus = root.querySelectorAll('.agy-overlay, [role="menu"], [role="listbox"], [data-radix-menu-content], .surface-opaque');
      if (menus.length > 0) {
        for (let j = 0; j < menus.length; j++) {
          const m = menus[j];
          if (m.dataset.agyThemedSurface === 'popover') continue;
          if (m.closest('.agy-shell, #agy-custom-theme-modal-backdrop, #agy-pt-dashboard-overlay, #agy-pt-context-popover')) continue;
          const r = m.getBoundingClientRect();
          if (r.width > 40 && r.height > 20) {
            m.dataset.agyThemedSurface = 'popover';
          }
        }
        continue;
      }
      if (root.dataset.agyThemedSurface === 'popover' || root.querySelector('[data-agy-themed-surface="popover"]')) {
        continue;
      }
      const txt = (root.textContent || '').trim();
      const isFloatingPortal =
        root.matches('[data-radix-popper-content-wrapper], [data-floating-ui-portal]') ||
        Boolean(root.querySelector('[role="tooltip"], [data-radix-hover-card-content], [data-side]')) ||
        txt.includes('View Usage') ||
        txt.includes('Weekly limit') ||
        txt.includes('5h limit') ||
        txt.includes('Updated ') ||
        txt.includes('Outside of Project');
      if (isFloatingPortal || txt.length > 0) {
        let target = root.matches('[data-radix-popper-content-wrapper]') && root.firstElementChild
          ? root.firstElementChild
          : root;
        while (target.childElementCount === 1 && target.firstElementChild && target.firstElementChild.tagName === 'DIV') {
          const csCur = window.getComputedStyle(target);
          const hasVisibleBorder =
            (parseFloat(csCur.borderTopWidth) > 0 && parseCssAlpha(csCur.borderTopColor) > 0.02) ||
            (parseFloat(csCur.borderLeftWidth) > 0 && parseCssAlpha(csCur.borderLeftColor) > 0.02);
          if (parseCssAlpha(csCur.backgroundColor) > 0.02 || hasVisibleBorder) {
            break;
          }
          const nextRect = target.firstElementChild.getBoundingClientRect();
          if (nextRect.width > 40 && nextRect.height > 20) {
            target = target.firstElementChild;
          } else {
            break;
          }
        }
        const rect = target.getBoundingClientRect();
        const cs = window.getComputedStyle(target);
        if (
          rect.width > 40 &&
          rect.height > 20 &&
          (isFloatingPortal || cs.position === 'fixed' || cs.position === 'absolute') &&
          target.dataset &&
          target.dataset.agyThemedSurface !== 'popover'
        ) {
          target.dataset.agyThemedSurface = 'popover';
        }
      }
    }

    // 3. Tag active conversation row & right-side action/fade overlays in sidebar
    document.querySelectorAll('[data-agy-sidebar-active]').forEach((el) => {
      delete el.dataset.agySidebarActive;
    });
    const sidebarRows = document.querySelectorAll(
      '.agy-shell .bg-sidebar .overflow-y-auto :is(a, button, [role="button"], [role="listitem"], [class*="rounded"])'
    );
    const curPath = String(location.pathname || '');
    for (let i = 0; i < sidebarRows.length; i++) {
      const row = sidebarRows[i];
      if (row.closest('#agy-quota-sidebar-widget, .surface-opaque') || row.classList.contains('agy-button-custom')) continue;
      const r = row.getBoundingClientRect();
      if (r.width < 90 || r.height < 20 || r.height > 72) continue;

      let isActive = false;
      if (curPath.startsWith('/c/') && row.tagName === 'A') {
        const href = row.getAttribute('href') || '';
        if (href && (href === curPath || href.startsWith(curPath + '?'))) {
          isActive = true;
        }
      }
      if (!isActive && row.matches('[aria-current="page"], [aria-selected="true"], [data-active="true"], [data-selected="true"]')) {
        isActive = true;
      }
      const isHovered = row.matches(':hover');
      if (!isActive && !isHovered) {
        if (parseCssAlpha(window.getComputedStyle(row).backgroundColor) > 0.08) {
          isActive = true;
        }
      }
      if (isActive) {
        row.dataset.agySidebarActive = '1';
      }
      if (isActive || isHovered) {
        tagSidebarRowOverlays(findSidebarRowWrap(row));
      }
    }
  }

  function injectSettingsModalButton() {
    const modal = document.querySelector('.settings-modal-container');
    if (!modal || document.getElementById('agy-custom-theme-settings-btn')) return;

    const headers = Array.from(modal.querySelectorAll('h2, h3'));
    const appearanceHeader = headers.find(h => h.textContent?.trim() === 'Appearance');
    if (!appearanceHeader) return;

    let targetContainer = appearanceHeader.parentElement;
    while (targetContainer && !targetContainer.className.includes('justify-between') && targetContainer !== modal) {
      targetContainer = targetContainer.parentElement;
    }

    if (!targetContainer || !targetContainer.parentNode) return;

    Array.from(targetContainer.parentNode.children).forEach(child => {
      if (child.id === 'agy-custom-theme-settings-btn') child.remove();
    });

    const btn = document.createElement('button');
    btn.id = 'agy-custom-theme-settings-btn';
    btn.type = 'button';
    btn.className = 'select-none rounded px-3 py-1.5 text-sm font-medium transition-colors cursor-pointer text-white';
    btn.style.cssText = 'background: linear-gradient(135deg, #e08e55 0%, #b45309 100%); border: 1px solid rgba(251, 191, 36, 0.4); box-shadow: 0 2px 10px rgba(224, 142, 85, 0.3); margin-top: 8px; margin-bottom: 8px; display: inline-flex; align-items: center; gap: 6px;';
    btn.innerHTML = `
      <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z"/></svg>
      <span>Open Custom Theme Studio</span>
    `;

    targetContainer.parentNode.insertBefore(btn, targetContainer.nextSibling);

    btn.addEventListener('click', () => {
      window.__ANTIGRAVITY_OPEN_THEME_MODAL__();
    });
  }

  function hookSidebarScroll() {
    if (!window.__AGY_SCROLL_AC__) return;
    const scrollers = document.querySelectorAll('.agy-shell .bg-sidebar .overflow-y-auto');
    scrollers.forEach(sc => {
      if (sc.dataset.agyScrollBound) return;
      sc.dataset.agyScrollBound = '1';
      const sync = () => sc.classList.toggle('agy-scrolled', sc.scrollTop > 2);
      sync();
      sc.addEventListener('scroll', sync, { passive: true, signal: window.__AGY_SCROLL_AC__.signal });
      sc.addEventListener('click', () => requestAnimationFrame(tagThemedSurfaces), {
        passive: true,
        signal: window.__AGY_SCROLL_AC__.signal
      });
      let hoverRaf = 0;
      let pendingHoverWrap = null;
      sc.addEventListener('pointerover', (e) => {
        const tgt = e.target && e.target.nodeType === 1 ? e.target : null;
        if (!tgt) return;
        const wrap = findSidebarRowWrap(tgt);
        if (!wrap) return;
        pendingHoverWrap = wrap;
        if (hoverRaf) return;
        hoverRaf = requestAnimationFrame(() => {
          hoverRaf = 0;
          if (pendingHoverWrap) {
            tagSidebarRowOverlays(pendingHoverWrap);
            pendingHoverWrap = null;
          }
        });
      }, { passive: true, signal: window.__AGY_SCROLL_AC__.signal });
    });
  }

  function syncShellMetrics() {
    const shell = document.querySelector('.agy-shell');
    if (!shell) return;
    const ms = window.__AGY_METRICS_STATE__ || (window.__AGY_METRICS_STATE__ = {
      glassBg: '',
      beforeClip: '',
      holeClip: ''
    });

    const split = shell.querySelector('[data-testid="sidebar-split"]');
    const sidebarPane = split ? split.firstElementChild : null;
    const titleBar = shell.querySelector('[class*="@container/titlebar"]');
    const sw = sidebarPane ? Math.round(sidebarPane.getBoundingClientRect().width) : 0;
    const shellRect = shell.getBoundingClientRect();
    const hdrBottom = titleBar ? Math.round(titleBar.getBoundingClientRect().bottom - shellRect.top) : 35;

    const baseLClip = `polygon(0 0, 100% 0, 100% ${hdrBottom}px, ${sw}px ${hdrBottom}px, ${sw}px 100%, 0 100%)`;

    const hasHoleAttr = document.body.getAttribute('data-has-browser-hole') === 'true';
    const holeEl = hasHoleAttr ? shell.querySelector('[data-browser-hole]:not([data-browser-hole="false"])') : null;
    if (holeEl) {
      if (window.__AGY_SHELL_RO__ && window.__AGY_HOLE_EL__ !== holeEl) {
        try { window.__AGY_SHELL_RO__.observe(holeEl); } catch (e) {}
        window.__AGY_HOLE_EL__ = holeEl;
      }
      const hRect = holeEl.getBoundingClientRect();
      if (hRect.width > 1 && hRect.height > 1) {
        const l = Math.max(0, Math.round(hRect.left - shellRect.left));
        const t = Math.max(0, Math.round(hRect.top - shellRect.top));
        const r = Math.max(l, Math.round(hRect.right - shellRect.left));
        const b = Math.max(t, Math.round(hRect.bottom - shellRect.top));
        ms.beforeClip = baseLClip;
        ms.holeClip = `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${l}px ${t}px, ${r}px ${t}px, ${r}px ${b}px, ${l}px ${b}px, ${l}px ${t}px)`;
        if (shell.dataset.agyHoleActive !== '1') {
          shell.dataset.agyHoleActive = '1';
        }
        flushMetricsStyle();
        return;
      }
    }
    window.__AGY_HOLE_EL__ = null;
    if (shell.dataset.agyHoleActive) {
      delete shell.dataset.agyHoleActive;
    }
    ms.holeClip = '';

    const sideBody = shell.querySelector('[data-side-panel-body="true"]');
    if (sideBody) {
      if (window.__AGY_SHELL_RO__ && window.__AGY_SIDE_EL__ !== sideBody) {
        try { window.__AGY_SHELL_RO__.observe(sideBody); } catch (e) {}
        window.__AGY_SIDE_EL__ = sideBody;
      }
      const sRect = sideBody.getBoundingClientRect();
      const hasContent = sideBody.children.length > 0;
      if (hasContent && sRect.width > 24 && sRect.height > 24 && sRect.left < shellRect.right - 8 && sRect.right > shellRect.left + 8) {
        const sl = Math.max(sw, Math.round(sRect.left - shellRect.left));
        const st = Math.max(hdrBottom, Math.round(sRect.top - shellRect.top));
        const sr = Math.min(Math.round(shellRect.width), Math.max(sl, Math.round(sRect.right - shellRect.left)));
        const sb = Math.min(Math.round(shellRect.height), Math.max(st, Math.round(sRect.bottom - shellRect.top)));
        if (sr - sl > 20 && sb - st > 20) {
          ms.beforeClip = `polygon(evenodd, 0 0, 100% 0, 100% ${hdrBottom}px, ${sw}px ${hdrBottom}px, ${sw}px 100%, 0 100%, 0 0, ${sl}px ${st}px, ${sr}px ${st}px, ${sr}px ${sb}px, ${sl}px ${sb}px, ${sl}px ${st}px)`;
          flushMetricsStyle();
          return;
        }
      }
    } else {
      window.__AGY_SIDE_EL__ = null;
    }
    ms.beforeClip = baseLClip;
    flushMetricsStyle();
  }

  function scheduleMetricsSync() {
    if (window.__AGY_METRICS_RAF__) return;
    window.__AGY_METRICS_RAF__ = requestAnimationFrame(() => {
      window.__AGY_METRICS_RAF__ = 0;
      syncShellMetrics();
    });
  }

  function hookShellMetrics(forceSync = false) {
    const shell = document.querySelector('.agy-shell');
    if (!shell) return;
    let needsSync = forceSync;
    if (!shell.dataset.agyTboMounted) {
      shell.dataset.agyTboMounted = '1';
      // Strip any legacy inline CSS vars left by older versions so .agy-shell never inherits bloat.
      if (shell.dataset.agySideGlass) delete shell.dataset.agySideGlass;
      ['--agy-hole-clip', '--agy-l-glass-bg', '--agy-sidebar-w', '--agy-hdr-h', '--agy-side-l', '--agy-side-t', '--agy-side-r', '--agy-side-b'].forEach((p) => {
        if (shell.style.getPropertyValue(p)) shell.style.removeProperty(p);
      });
      flushMetricsStyle();
      scheduleTitleBarSync();
      needsSync = true;
    }
    if (!window.__AGY_SHELL_RO__ && typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(scheduleMetricsSync);
      ro.observe(shell);
      const sidebarPane = shell.querySelector('[data-testid="sidebar-split"]')?.firstElementChild;
      if (sidebarPane) ro.observe(sidebarPane);
      window.__AGY_SHELL_RO__ = ro;
      needsSync = true;
    }
    if (!needsSync) {
      const hasHoleAttr = document.body.getAttribute('data-has-browser-hole') === 'true';
      const holeEl = hasHoleAttr ? shell.querySelector('[data-browser-hole]:not([data-browser-hole="false"])') : null;
      const sideBody = shell.querySelector('[data-side-panel-body="true"]');
      const sideHasContent = Boolean(sideBody && sideBody.children.length > 0);
      if (
        holeEl !== window.__AGY_HOLE_EL__ ||
        sideBody !== window.__AGY_SIDE_EL__ ||
        sideHasContent !== Boolean(window.__AGY_SIDE_HAS_CONTENT__)
      ) {
        window.__AGY_SIDE_HAS_CONTENT__ = sideHasContent;
        needsSync = true;
      }
    }
    if (needsSync) {
      syncShellMetrics();
    }
  }

  function tick(forceMetrics = false) {
    injectMainSidebarButton();
    injectSidebarQuotaWidget();
    injectSettingsModalButton();
    tagThemedSurfaces();
    hookSidebarScroll();
    hookShellMetrics(forceMetrics);
  }

  function scheduleTick(mutations) {
    const attrChanged = Array.isArray(mutations) && mutations.some((m) => m.type === 'attributes');
    if (attrChanged) {
      window.__AGY_FORCE_METRICS__ = true;
      if (window.__AGY_TICK_TIMER__) {
        clearTimeout(window.__AGY_TICK_TIMER__);
        window.__AGY_TICK_TIMER__ = 0;
      }
      if (!window.__AGY_TICK_RAF__) {
        window.__AGY_TICK_RAF__ = requestAnimationFrame(() => {
          window.__AGY_TICK_RAF__ = 0;
          const force = Boolean(window.__AGY_FORCE_METRICS__);
          window.__AGY_FORCE_METRICS__ = false;
          tick(force);
        });
      }
      return;
    }
    if (window.__AGY_TICK_RAF__ || window.__AGY_TICK_TIMER__) return;
    const mounted = Boolean(document.getElementById('agy-custom-theme-sidebar-btn'));
    if (!mounted) {
      window.__AGY_TICK_RAF__ = requestAnimationFrame(() => {
        window.__AGY_TICK_RAF__ = 0;
        tick(false);
      });
    } else {
      window.__AGY_TICK_TIMER__ = setTimeout(() => {
        window.__AGY_TICK_TIMER__ = 0;
        tick(false);
      }, 120);
    }
  }

  clearTitleBarTimers();
  if (window.__AGY_SAVE_TIMER__) {
    clearTimeout(window.__AGY_SAVE_TIMER__);
    window.__AGY_SAVE_TIMER__ = 0;
  }
  if (window.__AGY_BLUR_TIMER__) {
    clearTimeout(window.__AGY_BLUR_TIMER__);
    window.__AGY_BLUR_TIMER__ = 0;
  }
  if (window.__AGY_TICK_TIMER__) {
    clearTimeout(window.__AGY_TICK_TIMER__);
    window.__AGY_TICK_TIMER__ = 0;
  }
  if (window.__AGY_QUOTA_TIMER__) {
    clearInterval(window.__AGY_QUOTA_TIMER__);
    window.__AGY_QUOTA_TIMER__ = 0;
  }
  if (window.__AGY_TICK_RAF__) {
    cancelAnimationFrame(window.__AGY_TICK_RAF__);
    window.__AGY_TICK_RAF__ = 0;
  }
  if (window.__AGY_METRICS_RAF__) {
    cancelAnimationFrame(window.__AGY_METRICS_RAF__);
    window.__AGY_METRICS_RAF__ = 0;
  }
  window.__AGY_LAST_METRICS_CSS__ = '';
  if (window.__AGY_SHELL_RO__) {
    try { window.__AGY_SHELL_RO__.disconnect(); } catch (e) {}
    window.__AGY_SHELL_RO__ = null;
  }
  if (window.__AGY_SCROLL_AC__) {
    try { window.__AGY_SCROLL_AC__.abort(); } catch (e) {}
  }
  window.__AGY_SCROLL_AC__ = new AbortController();
  window.addEventListener('load', () => scheduleTitleBarSync(), { signal: window.__AGY_SCROLL_AC__.signal });
  window.addEventListener('focus', () => syncTitleBarOverlay(), { signal: window.__AGY_SCROLL_AC__.signal });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) syncTitleBarOverlay();
  }, { signal: window.__AGY_SCROLL_AC__.signal });
  document.querySelectorAll('[data-agy-scroll-bound]').forEach(el => delete el.dataset.agyScrollBound);
  document.querySelectorAll('[data-agy-tbo-mounted]').forEach(el => delete el.dataset.agyTboMounted);
  const staleBackdrop = document.getElementById('agy-custom-theme-modal-backdrop');
  if (staleBackdrop) staleBackdrop.remove();
  document.getElementById('agy-suite-sidebar-actions')?.remove();
  document.getElementById('agy-custom-theme-sidebar-btn')?.remove();
  const staleQuotaWidget = document.getElementById('agy-quota-sidebar-widget');
  if (staleQuotaWidget) staleQuotaWidget.remove();
  document.querySelectorAll('[data-agy-themed-surface]').forEach(el => delete el.dataset.agyThemedSurface);
  document.querySelectorAll('[data-agy-delete-action], [data-agy-delete-title]').forEach(el => {
    delete el.dataset.agyDeleteAction;
    delete el.dataset.agyDeleteTitle;
  });
  const staleSettingsBtn = document.getElementById('agy-custom-theme-settings-btn');
  if (staleSettingsBtn) staleSettingsBtn.remove();

  window.__AGY_HOLE_EL__ = null;
  window.__AGY_SIDE_EL__ = null;
  window.__AGY_SIDE_HAS_CONTENT__ = false;
  window.__AGY_FORCE_METRICS__ = false;
  if (window.__AGY_MODAL_OBSERVER__) {
    window.__AGY_MODAL_OBSERVER__.disconnect();
  }
  window.__AGY_MODAL_OBSERVER__ = new MutationObserver(scheduleTick);
  window.__AGY_MODAL_OBSERVER__.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['data-has-browser-hole', 'data-browser-hole']
  });
  tick(true);
  window.__AGY_QUOTA_TIMER__ = setInterval(() => {
    if (!document.hidden && window.__AGY_QUOTA_DATA__) {
      renderQuotaWidget();
    }
  }, 60000);

  return 'Antigravity Custom Theme Engine Ready!';
})();
