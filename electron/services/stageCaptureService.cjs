const { clipboard, BrowserWindow } = require("electron");
const diagService = require("./diagService.cjs");

function normalizeUrl(u) {
  if (!u || typeof u !== "string") return null;
  let trimmed = u.trim();
  if (!trimmed.startsWith("http://") && !trimmed.startsWith("https://")) {
    if (trimmed.includes(".com") || trimmed.includes(".io") || trimmed.includes(".gg") || trimmed.includes("c=")) {
      trimmed = "https://" + trimmed;
    }
  }
  return trimmed.startsWith("http") ? trimmed : null;
}

function collectFrames(frame) {
  if (!frame) return [];
  const list = [frame];
  try {
    const children = frame.frames || [];
    for (const child of children) {
      list.push(...collectFrames(child));
    }
  } catch (_) {}
  return list;
}

async function handleCaptureStageShareUrl(event, stageConfig) {
  const config = stageConfig || global.activeStageDef || {};
  const { triggerSelector, windowProperty, queryParam, urlPattern } = config.shareCapture || {};
  const effectiveUrlPattern = urlPattern;

  diagService.log("info", "StageCapture", `[StageCapture] Started. url: ${config.url}, urlPattern: ${effectiveUrlPattern}, queryParam: ${queryParam}`);

  const isMatch = (url) => {
    if (!url || typeof url !== "string") return false;
    const trimmed = url.trim();
    if (effectiveUrlPattern) {
      try {
        return new RegExp(effectiveUrlPattern, "i").test(trimmed);
      } catch (_) {
        return false;
      }
    }
    if (queryParam) return trimmed.includes(queryParam);
    return Boolean(trimmed);
  };

  // 0. Clipboard pre-check: test if user has already copied room link within game
  try {
    const initialClip = clipboard.readText();
    const normClip = normalizeUrl(initialClip);
    diagService.log("info", "StageCapture", `[StageCapture] Clip: "${initialClip}" (norm: ${normClip}, match: ${isMatch(normClip)})`);
    if (normClip && isMatch(normClip)) {
      const stageUrl = config.url || "";
      const stageHost = stageUrl.replace(/^https?:\/\//, "").split("/")[0].toLowerCase();
      const clipHost = normClip.replace(/^https?:\/\//, "").split("/")[0].toLowerCase();
      if (stageHost && (clipHost.includes(stageHost) || stageHost.includes(clipHost))) {
        diagService.log("info", "StageCapture", `[StageCapture] Returned from initial clipboard: ${normClip}`);
        return normClip;
      }
    }
  } catch (_) {}

  try {
    let subFrames = [];
    try {
      const allFrames = collectFrames(event?.sender?.mainFrame);
      subFrames = allFrames.filter((f) => f !== event?.sender?.mainFrame);
    } catch (fErr) {
      diagService.log("warn", "StageCapture", `[StageCapture] Error collecting frames: ${fErr.message}`);
    }

    if (subFrames.length === 0) {
      try {
        const seen = new Set(subFrames);
        const wins = BrowserWindow.getAllWindows();
        for (const win of wins) {
          if (!win || win.isDestroyed()) continue;
          const frames = collectFrames(win.webContents?.mainFrame);
          for (const f of frames) {
            if (f !== win.webContents?.mainFrame && !seen.has(f)) {
              seen.add(f);
              subFrames.push(f);
            }
          }
        }
      } catch (_) {}
    }

    const stageUrl = config.url || global.activeStageUrl || "";
    let stageHost = "";
    if (stageUrl) {
      try {
        stageHost = new URL(stageUrl).host.toLowerCase();
      } catch (_) {
        stageHost = String(stageUrl).replace(/^https?:\/\//i, "").split("/")[0].toLowerCase();
      }
    }

    // Filter subframes: ONLY evaluate frames belonging to the stage web view, NEVER internal widget iframes
    const targetFrames = subFrames.filter((f) => {
      if (!f || !f.url) return false;
      const u = f.url.toLowerCase();
      if (u.startsWith("onicord-media://") || u.startsWith("about:srcdoc")) return false;
      if (stageHost && u.includes(stageHost)) return true;
      if (effectiveUrlPattern) {
        try {
          if (new RegExp(effectiveUrlPattern, "i").test(u)) return true;
        } catch (_) {}
      }
      return !stageHost && (u.startsWith("http://") || u.startsWith("https://"));
    });

    diagService.log("info", "StageCapture", `[StageCapture] Target frames count: ${targetFrames.length} (total subframes: ${subFrames.length})`);

    for (const frame of targetFrames) {
      try {
        diagService.log("info", "StageCapture", `[StageCapture] Evaluating subframe url: ${frame.url}`);

        const initialCheck = await frame.executeJavaScript(`
          (async () => {
            try {
              if (typeof window._onicordGetActiveRoomLink === 'function') {
                const link = await window._onicordGetActiveRoomLink();
                if (link) return link;
              }
              const propKey = ${JSON.stringify(windowProperty || "_onicordRoomLink")};
              if (window[propKey]) {
                const p = String(window[propKey]);
                if (p) return p;
              }
              return null;
            } catch (_) { return null; }
          })()
        `).catch(() => null);

        const normInitial = normalizeUrl(initialCheck);
        diagService.log("info", "StageCapture", `[StageCapture] Step 1 initialCheck: "${initialCheck}" (match: ${isMatch(normInitial)})`);
        if (normInitial && isMatch(normInitial)) return normInitial;

        if (effectiveUrlPattern || queryParam) {
          const urlVal = await frame.executeJavaScript(`
            (() => {
              try {
                if (window.location && window.location.href) return window.location.href;
              } catch (_) {}
              return null;
            })()
          `).catch(() => null);

          const normUrl = normalizeUrl(urlVal);
          diagService.log("info", "StageCapture", `[StageCapture] Step 2 subframe href: "${urlVal}" (match: ${isMatch(normUrl)})`);
          if (normUrl && isMatch(normUrl)) return normUrl;
        }

        if (triggerSelector || queryParam || effectiveUrlPattern) {
          const clickInfo = await frame.executeJavaScript(`
            (() => {
              try {
                const startSelector = ${JSON.stringify(config.shareCapture?.startSelector || "")};
                if (startSelector) {
                  try {
                    const startBtn = document.querySelector(startSelector);
                    if (startBtn && typeof startBtn.click === 'function') {
                      startBtn.click();
                      return { status: "auto_started" };
                    }
                  } catch (_) {}
                }

                let btn = null;
                const sel = ${JSON.stringify(triggerSelector || "")};
                if (sel) {
                  try { btn = document.querySelector(sel); } catch (_) {}
                }

                if (!btn) {
                  const elements = Array.from(document.querySelectorAll('button, [role="button"], a, input[type="button"], div, span'));
                  btn = elements.find(el => {
                    if (el.children.length > 3) return false;
                    const txt = (el.textContent || '').trim().toLowerCase();
                    const aria = (el.getAttribute('aria-label') || '').toLowerCase();
                    const title = (el.getAttribute('title') || '').toLowerCase();
                    const id = (el.id || '').toLowerCase();
                    const cls = (el.className || '').toString().toLowerCase();
                    return (
                      txt === 'invitar' || txt === 'invite' || txt === 'copiar' || txt === 'convidar' ||
                      txt.includes('invitar') || txt.includes('invite') || txt.includes('copiar enlace') || txt.includes('copy link') || txt.includes('convidar') ||
                      aria.includes('invit') || aria.includes('share') || aria.includes('copiar') || aria.includes('link') ||
                      title.includes('invit') || title.includes('share') || title.includes('copiar') || title.includes('link') ||
                      cls.includes('invite') || cls.includes('share') || cls.includes('btlobby') || cls.includes('btinvite') ||
                      id.includes('invite') || id.includes('share')
                    );
                  });
                }

                if (!btn) {
                  const allBtnTexts = Array.from(document.querySelectorAll('button, [role="button"]')).map(b => (b.textContent || '').trim().slice(0, 30));
                  return { status: "not_found", buttonsFound: allBtnTexts, location: window.location.href };
                }

                const attrUrl = btn.getAttribute("data-url") || btn.getAttribute("data-link") || btn.getAttribute("data-share") || btn.dataset?.url || btn.dataset?.link;
                if (attrUrl) return { status: "found_attr", url: attrUrl };
                if (btn.disabled) return { status: "disabled" };
                try {
                  btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
                  btn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
                  btn.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true }));
                  btn.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
                } catch (_) {}
                if (typeof btn.click === 'function') btn.click();
                return { status: "clicked", tag: btn.tagName, text: (btn.textContent || '').trim().slice(0, 30) };
              } catch (e) {
                return { status: "error", message: e.message };
              }
            })()
          `).catch(() => null);

          diagService.log("info", "StageCapture", `[StageCapture] Step 3 clickInfo: ${JSON.stringify(clickInfo)}`);

          if (clickInfo && clickInfo.status === "found_attr" && clickInfo.url) {
            const normAttr = normalizeUrl(clickInfo.url);
            if (normAttr && isMatch(normAttr)) return normAttr;
          }

          if (clickInfo && (clickInfo.status === "clicked" || clickInfo.status === "auto_started")) {
            for (let i = 0; i < 20; i++) {
              await new Promise((r) => setTimeout(r, 150));

              const prop = await frame.executeJavaScript(`
                (async () => {
                  try {
                    if (typeof window._onicordGetActiveRoomLink === 'function') {
                      const l = await window._onicordGetActiveRoomLink();
                      if (l) return l;
                    }
                    const propKey = ${JSON.stringify(windowProperty || "_onicordRoomLink")};
                    if (window[propKey]) return String(window[propKey]);

                    const pathname = window.location.pathname || '';
                    if (window.location.hostname.includes('garticphone.com') && pathname.includes('/lobby')) {
                      const elements = Array.from(document.querySelectorAll('button, [role="button"], a, input[type="button"], div, span'));
                      const invBtn = elements.find(el => {
                        if (el.children.length > 3) return false;
                        const txt = (el.textContent || '').trim().toLowerCase();
                        const aria = (el.getAttribute('aria-label') || '').toLowerCase();
                        const cls = (el.className || '').toString().toLowerCase();
                        return (
                          txt === 'invitar' || txt === 'invite' || txt === 'copiar' || txt === 'convidar' ||
                          txt.includes('invitar') || txt.includes('invite') || txt.includes('copiar enlace') || txt.includes('copy link') ||
                          aria.includes('invit') || aria.includes('share') || aria.includes('copiar') ||
                          cls.includes('invite') || cls.includes('share') || cls.includes('btlobby') || cls.includes('btinvite')
                        );
                      });
                      if (invBtn) {
                        try {
                          invBtn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
                          invBtn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
                          invBtn.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true }));
                          invBtn.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
                        } catch (_) {}
                        if (typeof invBtn.click === 'function') invBtn.click();
                      }
                    }
                    return null;
                  } catch (_) { return null; }
                })()
              `).catch(() => null);

              const normProp = normalizeUrl(prop);
              if (normProp && isMatch(normProp)) {
                diagService.log("info", "StageCapture", `[StageCapture] Success from prop/helper: ${normProp}`);
                return normProp;
              }

              const currentClip = clipboard.readText();
              const normClip = normalizeUrl(currentClip);
              if (normClip && isMatch(normClip)) {
                diagService.log("info", "StageCapture", `[StageCapture] Success from clipboard poll: ${normClip}`);
                return normClip;
              }
            }
          } else if (clickInfo && clickInfo.status === "disabled") {
            diagService.log("info", "StageCapture", `[StageCapture] Share trigger is disabled (room not active yet).`);
          }
        }
      } catch (execErr) {
        diagService.log("warn", "StageCapture", `[StageCapture] Subframe exec error: ${execErr.message}`);
      }
    }
  } catch (fatalErr) {
    diagService.log("error", "StageCapture", `[StageCapture] Fatal error in capture loop: ${fatalErr.message}`);
  }

  diagService.log("info", "StageCapture", `[StageCapture] Finished with null (no room link detected).`);
  return null;
}

module.exports = { handleCaptureStageShareUrl };
