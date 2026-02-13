(function () {
  const INCH = 2.54;
  const WALL_WIDTH_CM = 220;
  const WALL_HEIGHT_CM = 130;
  const PRESET_STORAGE_KEY = "photo-wall-presets";
  const DRAFT_KEY = "photo-wall-draft";

  const defaultPresets = [
    { id: "p-4x6", short: "4x6", label: "4x6 inch", innerW: +(4 * INCH).toFixed(1), innerH: +(6 * INCH).toFixed(1), outerW: 15.0, outerH: 20.0 },
    { id: "p-5x7", short: "5x7", label: "5x7 inch", innerW: +(5 * INCH).toFixed(1), innerH: +(7 * INCH).toFixed(1), outerW: 18.0, outerH: 23.0 },
    { id: "p-8x12", short: "8x12", label: "8x12 inch", innerW: +(8 * INCH).toFixed(1), innerH: +(12 * INCH).toFixed(1), outerW: 26.0, outerH: 36.0 },
    { id: "p-a4", short: "A4", label: "A4", innerW: 21.0, innerH: 29.7, outerW: 27.0, outerH: 36.0 },
  ];

  const state = {
    wall: { widthCm: WALL_WIDTH_CM, heightCm: WALL_HEIGHT_CM },
    minGapCm: 3,
    gravityMode: false,
    frames: [],
    presets: [...defaultPresets],
    activePresetId: defaultPresets[0].id,
    selectedIds: new Set(),
    scalePxPerCm: 1,
    drag: null,
    issue: null,
    gravity: { running: false, raf: 0, lastTs: 0, strength: 1.8, damping: 5.5, maxSpeed: 85 },
  };

  const frameStyles = {
    oak: { border: "#7a4f2e", bg: "linear-gradient(130deg, #98693d, #6f4426)", shadow: "0 8px 16px rgba(45, 31, 17, 0.32)", borderThicknessCm: 1.6 },
    "matte-black": { border: "#11151b", bg: "linear-gradient(160deg, #272d37, #0f1217)", shadow: "0 9px 18px rgba(17, 23, 33, 0.34)", borderThicknessCm: 1.2 },
    "gallery-white": { border: "#f0f0e9", bg: "linear-gradient(140deg, #ffffff, #dadad1)", shadow: "0 6px 15px rgba(70, 70, 55, 0.22)", borderThicknessCm: 1.1 },
    metal: { border: "#adb3be", bg: "linear-gradient(135deg, #d6dbe3, #959cad)", shadow: "0 7px 16px rgba(38, 43, 56, 0.28)", borderThicknessCm: 0.8 },
  };

  const wallEl = document.getElementById("wall");
  const statusEl = document.getElementById("status");
  const frameTpl = document.getElementById("frameTemplate");
  const paletteFrameEl = document.getElementById("paletteFrame");

  const controls = {
    minGap: document.getElementById("minGap"), gravityMode: document.getElementById("gravityMode"),
    frameType: document.getElementById("frameType"), outerW: document.getElementById("outerW"), outerH: document.getElementById("outerH"),
    innerW: document.getElementById("innerW"), innerH: document.getElementById("innerH"),
    presetSearch: document.getElementById("presetSearch"), presetGrid: document.getElementById("presetGrid"),
    downloadBtn: document.getElementById("downloadBtn"),
    importBtn: document.getElementById("importBtn"), fileInput: document.getElementById("fileInput"), clearBtn: document.getElementById("clearBtn"),
  };

  const uid = () => Math.random().toString(36).slice(2, 10);
  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  const readPositive = (value, fallback) => {
    const num = Number(value);
    return Number.isFinite(num) && num > 0 ? num : fallback;
  };

  function normalizePreset(preset, index) {
    const innerW = readPositive(preset.innerW, 10);
    const innerH = readPositive(preset.innerH, 15);
    const outerW = readPositive(preset.outerW, Math.max(innerW + 2, 12));
    const outerH = readPositive(preset.outerH, Math.max(innerH + 2, 17));
    if (innerW >= outerW || innerH >= outerH) throw new Error(`第 ${index + 1} 个预设内框必须小于外框`);
    const short = String(preset.short || preset.id || `P${index + 1}`).trim();
    const id = String(preset.id || `preset-${index + 1}`).trim().toLowerCase().replace(/[^a-z0-9_-]/g, "-");
    const label = String(preset.label || short).trim();
    return { id, short, label, innerW: +innerW.toFixed(1), innerH: +innerH.toFixed(1), outerW: +outerW.toFixed(1), outerH: +outerH.toFixed(1) };
  }

  function ensureFrameMotion(frame) {
    if (!Number.isFinite(frame.vx)) frame.vx = 0;
    if (!Number.isFinite(frame.vy)) frame.vy = 0;
    frame.locked = Boolean(frame.locked);
  }

  function parseTemplateConfig() {
    const type = controls.frameType.value;
    const ow = readPositive(controls.outerW.value, 30);
    const oh = readPositive(controls.outerH.value, 22);
    const iw = readPositive(controls.innerW.value, 24);
    const ih = readPositive(controls.innerH.value, 16);
    if (iw >= ow || ih >= oh) throw new Error("内侧照片尺寸必须小于外侧相框尺寸");
    return { type, outerW: ow, outerH: oh, innerW: iw, innerH: ih };
  }

  function updateStateFromControls() {
    state.minGapCm = Math.max(0, Number(controls.minGap.value) || 0);
    state.gravityMode = Boolean(controls.gravityMode.checked);
    for (const frame of state.frames) {
      ensureFrameMotion(frame);
      frame.x = clamp(frame.x, 0, Math.max(0, state.wall.widthCm - frame.outerW));
      frame.y = clamp(frame.y, 0, Math.max(0, state.wall.heightCm - frame.outerH));
    }
    runLayoutSolver(null);
    ensureGravityLoop();
    render();
  }

  const cmToPx = (cm) => cm * state.scalePxPerCm;
  const pxToCm = (px) => px / state.scalePxPerCm;

  function updateScale() {
    const host = wallEl.parentElement?.getBoundingClientRect();
    if (!host || !host.width || !host.height) return;
    const maxW = Math.max(120, host.width - 24);
    const maxH = Math.max(120, host.height - 24);
    const sx = maxW / state.wall.widthCm;
    const sy = maxH / state.wall.heightCm;
    state.scalePxPerCm = Math.min(sx, sy);
    wallEl.style.setProperty("--grid-size", `${Math.max(8, cmToPx(5))}px`);
  }

  function computeRectGapInfo(a, b) {
    const ax1 = a.x, ay1 = a.y, ax2 = a.x + a.outerW, ay2 = a.y + a.outerH;
    const bx1 = b.x, by1 = b.y, bx2 = b.x + b.outerW, by2 = b.y + b.outerH;
    const ox1 = Math.max(ax1, bx1), ox2 = Math.min(ax2, bx2), oy1 = Math.max(ay1, by1), oy2 = Math.min(ay2, by2);
    const overlapX = ox1 < ox2, overlapY = oy1 < oy2;

    let cax, cay, cbx, cby;
    if (ax2 < bx1) { cax = ax2; cbx = bx1; }
    else if (bx2 < ax1) { cax = ax1; cbx = bx2; }
    else { const mid = (Math.max(ax1, bx1) + Math.min(ax2, bx2)) / 2; cax = mid; cbx = mid; }

    if (ay2 < by1) { cay = ay2; cby = by1; }
    else if (by2 < ay1) { cay = ay1; cby = by2; }
    else { const mid = (Math.max(ay1, by1) + Math.min(ay2, by2)) / 2; cay = mid; cby = mid; }

    let dx = cbx - cax, dy = cby - cay;
    let dist = Math.hypot(dx, dy);

    if (dist < 1e-6 && overlapX && overlapY) {
      const acx = (ax1 + ax2) / 2, acy = (ay1 + ay2) / 2, bcx = (bx1 + bx2) / 2, bcy = (by1 + by2) / 2;
      dx = bcx - acx;
      dy = bcy - acy;
      if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) { dx = 1; dy = 0; }
      dist = Math.hypot(dx, dy);
    }
    if (dist < 1e-6) { dx = 1; dy = 0; dist = 1; }
    return { dist, nx: dx / dist, ny: dy / dist };
  }

  function moveFrame(frame, dx, dy) {
    frame.x = clamp(frame.x + dx, 0, Math.max(0, state.wall.widthCm - frame.outerW));
    frame.y = clamp(frame.y + dy, 0, Math.max(0, state.wall.heightCm - frame.outerH));
  }

  function runLayoutSolver(activeId) {
    const maxIterations = 60, epsilon = 0.02;
    let unresolved = 0;
    for (let iter = 0; iter < maxIterations; iter += 1) {
      let changed = false;
      unresolved = 0;
      for (let i = 0; i < state.frames.length; i += 1) {
        for (let j = i + 1; j < state.frames.length; j += 1) {
          const a = state.frames[i], b = state.frames[j];
          const info = computeRectGapInfo(a, b);
          const need = state.minGapCm - info.dist;
          if (need > epsilon) {
            unresolved = Math.max(unresolved, need);
            const pushX = info.nx * need, pushY = info.ny * need;
            let moved = false;
            if (a.locked && b.locked) {
              // both fixed, leave unresolved
            } else if (a.locked && !b.locked) {
              moveFrame(b, pushX, pushY);
              moved = true;
            } else if (b.locked && !a.locked) {
              moveFrame(a, -pushX, -pushY);
              moved = true;
            } else if (a.id === activeId && b.id !== activeId) {
              moveFrame(b, pushX, pushY);
              moved = true;
            } else if (b.id === activeId && a.id !== activeId) {
              moveFrame(a, -pushX, -pushY);
              moved = true;
            } else {
              moveFrame(a, -pushX * 0.5, -pushY * 0.5);
              moveFrame(b, pushX * 0.5, pushY * 0.5);
              moved = true;
            }
            if (moved) changed = true;
          }
        }
      }
      if (!changed) break;
    }
    state.issue = unresolved > 0.2 ? `空间紧张：仍有约 ${unresolved.toFixed(1)}cm 间距未满足` : null;
  }

  function applyGravityStep(dt) {
    const all = state.frames;
    const movable = all.filter((f) => !f.locked);
    if (movable.length === 0) return;

    const ax = new Map(), ay = new Map();
    for (const f of movable) { ax.set(f.id, 0); ay.set(f.id, 0); }

    for (let i = 0; i < all.length; i += 1) {
      const a = all[i];
      const acx = a.x + a.outerW / 2, acy = a.y + a.outerH / 2;
      for (let j = i + 1; j < all.length; j += 1) {
        const b = all[j];
        const bcx = b.x + b.outerW / 2, bcy = b.y + b.outerH / 2;
        const dx = bcx - acx, dy = bcy - acy;
        const dist = Math.hypot(dx, dy);
        if (dist < 1e-4) continue;
        const nx = dx / dist, ny = dy / dist;
        const force = Math.min(18, state.gravity.strength * dist * 0.18);
        if (!a.locked) {
          ax.set(a.id, ax.get(a.id) + nx * force);
          ay.set(a.id, ay.get(a.id) + ny * force);
        }
        if (!b.locked) {
          ax.set(b.id, ax.get(b.id) - nx * force);
          ay.set(b.id, ay.get(b.id) - ny * force);
        }
      }
    }

    const damping = Math.exp(-state.gravity.damping * dt);
    for (const frame of movable) {
      ensureFrameMotion(frame);
      if (state.drag && state.drag.ids && state.drag.ids.includes(frame.id)) { frame.vx = 0; frame.vy = 0; continue; }

      frame.vx = (frame.vx + ax.get(frame.id) * dt) * damping;
      frame.vy = (frame.vy + ay.get(frame.id) * dt) * damping;

      const speed = Math.hypot(frame.vx, frame.vy);
      if (speed > state.gravity.maxSpeed) {
        const k = state.gravity.maxSpeed / speed;
        frame.vx *= k;
        frame.vy *= k;
      }

      frame.x += frame.vx * dt;
      frame.y += frame.vy * dt;

      const maxX = Math.max(0, state.wall.widthCm - frame.outerW);
      const maxY = Math.max(0, state.wall.heightCm - frame.outerH);

      if (frame.x < 0) { frame.x = 0; if (frame.vx < 0) frame.vx *= -0.25; }
      else if (frame.x > maxX) { frame.x = maxX; if (frame.vx > 0) frame.vx *= -0.25; }

      if (frame.y < 0) { frame.y = 0; if (frame.vy < 0) frame.vy *= -0.25; }
      else if (frame.y > maxY) { frame.y = maxY; if (frame.vy > 0) frame.vy *= -0.25; }
    }

    runLayoutSolver(state.drag?.ids?.[0] || null);
  }

  function gravityFrame(ts) {
    if (!state.gravity.running) return;
    if (!state.gravity.lastTs) state.gravity.lastTs = ts;
    const dt = clamp((ts - state.gravity.lastTs) / 1000, 0.001, 0.033);
    state.gravity.lastTs = ts;

    if (state.gravityMode) {
      applyGravityStep(dt);
      render();
      state.gravity.raf = requestAnimationFrame(gravityFrame);
    } else {
      state.gravity.running = false;
      state.gravity.lastTs = 0;
      state.gravity.raf = 0;
    }
  }

  function ensureGravityLoop() {
    if (!state.gravityMode || state.gravity.running) return;
    state.gravity.running = true;
    state.gravity.lastTs = 0;
    state.gravity.raf = requestAnimationFrame(gravityFrame);
  }

  function createFrame(config, xCm, yCm) {
    return {
      id: uid(), type: config.type,
      outerW: config.outerW, outerH: config.outerH,
      innerW: config.innerW, innerH: config.innerH,
      x: clamp(xCm, 0, Math.max(0, state.wall.widthCm - config.outerW)),
      y: clamp(yCm, 0, Math.max(0, state.wall.heightCm - config.outerH)),
      vx: 0, vy: 0, locked: false,
    };
  }

  function stylePalettePreview() {
    const shell = paletteFrameEl.querySelector(".palette-shell");
    const inner = paletteFrameEl.querySelector(".palette-inner");
    if (!shell || !inner) return;

    let cfg;
    try {
      cfg = parseTemplateConfig();
      state.issue = state.issue && state.issue.includes("内侧") ? null : state.issue;
    } catch (err) {
      state.issue = err.message;
      return;
    }

    const style = frameStyles[cfg.type] || frameStyles.oak;
    const r = paletteFrameEl.getBoundingClientRect();
    const maxW = Math.max(80, r.width - 24);
    const maxH = Math.max(60, r.height - 24);
    const scale = Math.min(maxW / cfg.outerW, maxH / cfg.outerH);

    const width = cfg.outerW * scale;
    const height = cfg.outerH * scale;
    const borderPx = Math.max(2, style.borderThicknessCm * scale);

    shell.style.width = `${width}px`;
    shell.style.height = `${height}px`;
    shell.style.background = style.bg;
    shell.style.border = `${borderPx}px solid ${style.border}`;
    shell.style.boxShadow = style.shadow;

    const innerW = cfg.innerW * scale;
    const innerH = cfg.innerH * scale;
    inner.style.width = `${innerW}px`;
    inner.style.height = `${innerH}px`;
    inner.style.left = `${(width - innerW) / 2 - borderPx}px`;
    inner.style.top = `${(height - innerH) / 2 - borderPx}px`;
  }

  function ensureSelectionBox() {
    let el = wallEl.querySelector(".selection-box");
    if (!el) {
      el = document.createElement("div");
      el.className = "selection-box";
      wallEl.appendChild(el);
    }
    return el;
  }

  function renderSelectionBox() {
    const el = wallEl.querySelector(".selection-box");
    const drag = state.drag;
    if (!drag || drag.mode !== "select") {
      if (el) el.remove();
      return;
    }
    const box = ensureSelectionBox();
    const x1 = Math.min(drag.startX, drag.currX), y1 = Math.min(drag.startY, drag.currY), x2 = Math.max(drag.startX, drag.currX), y2 = Math.max(drag.startY, drag.currY);
    box.style.left = `${cmToPx(x1)}px`;
    box.style.top = `${cmToPx(y1)}px`;
    box.style.width = `${cmToPx(x2 - x1)}px`;
    box.style.height = `${cmToPx(y2 - y1)}px`;
  }

  function render() {
    updateScale();

    wallEl.style.width = `${state.wall.widthCm * state.scalePxPerCm}px`;
    wallEl.style.height = `${state.wall.heightCm * state.scalePxPerCm}px`;

    const existing = new Map();
    for (const el of wallEl.querySelectorAll(".frame")) existing.set(el.dataset.id, el);

    for (const frame of state.frames) {
      ensureFrameMotion(frame);
      let el = existing.get(frame.id);
      if (!el) {
        el = frameTpl.content.firstElementChild.cloneNode(true);
        el.dataset.id = frame.id;
        wallEl.appendChild(el);
        el.addEventListener("pointerdown", onFramePointerDown);
        el.addEventListener("dblclick", onFrameDoubleClick);
        el.querySelector(".frame-remove").addEventListener("click", onFrameRemoveClick);
        el.querySelector(".frame-lock").addEventListener("click", onFrameLockClick);
      }
      existing.delete(frame.id);

      const style = frameStyles[frame.type] || frameStyles.oak;
      const borderPx = Math.max(3, cmToPx(style.borderThicknessCm));
      const width = cmToPx(frame.outerW), height = cmToPx(frame.outerH);

      el.style.left = `${cmToPx(frame.x)}px`;
      el.style.top = `${cmToPx(frame.y)}px`;
      el.style.width = `${width}px`;
      el.style.height = `${height}px`;
      el.style.background = style.bg;
      el.style.border = `${borderPx}px solid ${style.border}`;
      el.style.boxShadow = style.shadow;

      const inner = el.querySelector(".frame-inner");
      const innerWpx = cmToPx(frame.innerW), innerHpx = cmToPx(frame.innerH);
      inner.style.width = `${innerWpx}px`;
      inner.style.height = `${innerHpx}px`;
      inner.style.left = `${(width - innerWpx) / 2 - borderPx}px`;
      inner.style.top = `${(height - innerHpx) / 2 - borderPx}px`;

      el.querySelector(".frame-meta").textContent = `${frame.outerW}×${frame.outerH}cm`;

      el.classList.toggle("dragging", Boolean(state.drag && state.drag.ids && state.drag.ids.includes(frame.id)));
      el.classList.toggle("selected", state.selectedIds.has(frame.id));
      el.classList.toggle("locked", frame.locked);
    }

    for (const [, el] of existing) el.remove();
    renderSelectionBox();

    if (state.issue) {
      statusEl.textContent = state.issue;
      statusEl.style.color = "#8a2d2a";
    } else {
      statusEl.textContent = `相框:${state.frames.length} | 已选:${state.selectedIds.size} | 墙面:${WALL_WIDTH_CM}x${WALL_HEIGHT_CM}cm | d=${state.minGapCm}cm | ${state.gravityMode ? "引力:开" : "引力:关"}`;
      statusEl.style.color = "";
    }

    stylePalettePreview();
  }

  function wallPointFromClient(clientX, clientY) {
    const r = wallEl.getBoundingClientRect();
    return {
      x: clamp(pxToCm(clientX - r.left), 0, state.wall.widthCm),
      y: clamp(pxToCm(clientY - r.top), 0, state.wall.heightCm),
      inside: clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom,
    };
  }

  const getFrameById = (id) => state.frames.find((f) => f.id === id);

  function removeFrameById(id) {
    const el = wallEl.querySelector(`.frame[data-id="${id}"]`);
    if (el) el.classList.add("removing");
    setTimeout(() => {
      state.frames = state.frames.filter((f) => f.id !== id);
      state.selectedIds.delete(id);
      runLayoutSolver(null);
      persistDraft();
      render();
    }, 170);
  }

  function toggleFrameOrientation(frame) {
    const newOuterW = frame.outerH, newOuterH = frame.outerW, newInnerW = frame.innerH, newInnerH = frame.innerW;
    frame.outerW = newOuterW;
    frame.outerH = newOuterH;
    frame.innerW = newInnerW;
    frame.innerH = newInnerH;
    frame.x = clamp(frame.x, 0, Math.max(0, state.wall.widthCm - frame.outerW));
    frame.y = clamp(frame.y, 0, Math.max(0, state.wall.heightCm - frame.outerH));
    frame.vx = 0;
    frame.vy = 0;
  }

  function onFrameRemoveClick(e) {
    e.preventDefault();
    e.stopPropagation();
    const frameEl = e.currentTarget.closest(".frame");
    if (!frameEl) return;
    removeFrameById(frameEl.dataset.id);
  }

  function onFrameLockClick(e) {
    e.preventDefault();
    e.stopPropagation();
    const frameEl = e.currentTarget.closest(".frame");
    if (!frameEl) return;
    const frame = getFrameById(frameEl.dataset.id);
    if (!frame) return;
    frame.locked = !frame.locked;
    frame.vx = 0;
    frame.vy = 0;
    persistDraft();
    render();
  }

  function onFrameDoubleClick(e) {
    if (e.button !== 0) return;
    if (e.target.closest(".frame-remove") || e.target.closest(".frame-lock")) return;
    e.preventDefault();
    e.stopPropagation();
    const frame = getFrameById(e.currentTarget.dataset.id);
    if (!frame || frame.locked) return;
    toggleFrameOrientation(frame);
    runLayoutSolver(frame.id);
    persistDraft();
    ensureGravityLoop();
    render();
  }

  function updateSelectionByRect() {
    if (!state.drag || state.drag.mode !== "select") return;
    const x1 = Math.min(state.drag.startX, state.drag.currX), y1 = Math.min(state.drag.startY, state.drag.currY), x2 = Math.max(state.drag.startX, state.drag.currX), y2 = Math.max(state.drag.startY, state.drag.currY);
    const selected = new Set();
    for (const f of state.frames) {
      const fx1 = f.x, fy1 = f.y, fx2 = f.x + f.outerW, fy2 = f.y + f.outerH;
      if (fx1 < x2 && fx2 > x1 && fy1 < y2 && fy2 > y1) selected.add(f.id);
    }
    state.selectedIds = selected;
  }

  function onFramePointerDown(e) {
    if (e.button !== 0) return;
    if (e.target.closest(".frame-remove") || e.target.closest(".frame-lock")) return;
    e.preventDefault();
    e.stopPropagation();

    const id = e.currentTarget.dataset.id;
    const frame = getFrameById(id);
    if (!frame) return;
    const p = wallPointFromClient(e.clientX, e.clientY);

    if (!state.selectedIds.has(id)) state.selectedIds = new Set([id]);

    if (frame.locked) {
      state.drag = null;
      render();
      return;
    }

    const dragIds = [...state.selectedIds].filter((sid) => {
      const sf = getFrameById(sid);
      return sf && !sf.locked;
    });
    if (!dragIds.includes(id)) dragIds.push(id);

    const startPositions = {};
    for (const sid of dragIds) {
      const sf = getFrameById(sid);
      if (sf) startPositions[sid] = { x: sf.x, y: sf.y };
    }

    state.drag = { mode: "move", ids: dragIds, startPointerX: p.x, startPointerY: p.y, startPositions, moved: false };
    window.addEventListener("pointermove", onGlobalPointerMove);
    window.addEventListener("pointerup", onGlobalPointerUp, { once: true });
    ensureGravityLoop();
    render();
  }

  function onWallPointerDown(e) {
    if (e.button !== 0 || e.target !== wallEl) return;
    e.preventDefault();
    const p = wallPointFromClient(e.clientX, e.clientY);
    state.drag = { mode: "select", ids: [], startX: p.x, startY: p.y, currX: p.x, currY: p.y, moved: false };
    state.selectedIds = new Set();
    window.addEventListener("pointermove", onGlobalPointerMove);
    window.addEventListener("pointerup", onGlobalPointerUp, { once: true });
    render();
  }

  function startPaletteDrag(clientX, clientY) {
    let cfg;
    try {
      cfg = parseTemplateConfig();
      state.issue = null;
    } catch (err) {
      state.issue = err.message;
      render();
      return;
    }

    const p = wallPointFromClient(clientX, clientY);
    const frame = createFrame(cfg, p.x - cfg.outerW / 2, p.y - cfg.outerH / 2);
    state.frames.push(frame);

    state.selectedIds = new Set([frame.id]);
    state.drag = {
      mode: "move",
      ids: [frame.id],
      startPointerX: p.x,
      startPointerY: p.y,
      startPositions: { [frame.id]: { x: frame.x, y: frame.y } },
      moved: true,
      created: true,
    };

    runLayoutSolver(frame.id);
    ensureGravityLoop();
    render();

    window.addEventListener("pointermove", onGlobalPointerMove);
    window.addEventListener("pointerup", onGlobalPointerUp, { once: true });
  }

  function onGlobalPointerMove(e) {
    if (!state.drag) return;

    if (state.drag.mode === "select") {
      const p = wallPointFromClient(e.clientX, e.clientY);
      state.drag.currX = p.x;
      state.drag.currY = p.y;
      const dist = Math.hypot(state.drag.currX - state.drag.startX, state.drag.currY - state.drag.startY);
      if (dist > 0.4) state.drag.moved = true;
      updateSelectionByRect();
      render();
      return;
    }

    if (state.drag.mode !== "move") return;

    const p = wallPointFromClient(e.clientX, e.clientY);
    const rawDx = p.x - state.drag.startPointerX, rawDy = p.y - state.drag.startPointerY;

    let minDx = -Infinity, maxDx = Infinity, minDy = -Infinity, maxDy = Infinity;
    for (const id of state.drag.ids) {
      const frame = getFrameById(id);
      const sp = state.drag.startPositions[id];
      if (!frame || !sp) continue;
      minDx = Math.max(minDx, -sp.x);
      maxDx = Math.min(maxDx, state.wall.widthCm - frame.outerW - sp.x);
      minDy = Math.max(minDy, -sp.y);
      maxDy = Math.min(maxDy, state.wall.heightCm - frame.outerH - sp.y);
    }

    const dx = clamp(rawDx, minDx, maxDx), dy = clamp(rawDy, minDy, maxDy);
    if (Math.abs(dx) > 0.02 || Math.abs(dy) > 0.02) state.drag.moved = true;

    for (const id of state.drag.ids) {
      const frame = getFrameById(id), sp = state.drag.startPositions[id];
      if (!frame || !sp) continue;
      frame.x = sp.x + dx;
      frame.y = sp.y + dy;
      frame.vx = 0;
      frame.vy = 0;
    }

    runLayoutSolver(state.drag.ids[0] || null);
    render();
  }

  function onGlobalPointerUp(e) {
    if (!state.drag) return;
    const drag = state.drag;

    if (drag.mode === "move" && drag.created) {
      const createdId = drag.ids[0];
      const created = getFrameById(createdId);
      const p = wallPointFromClient(e.clientX, e.clientY);
      if (created && !p.inside) {
        state.frames = state.frames.filter((f) => f.id !== createdId);
        state.selectedIds.delete(createdId);
      }
    }

    state.drag = null;
    runLayoutSolver(null);
    persistDraft();
    ensureGravityLoop();
    render();
    window.removeEventListener("pointermove", onGlobalPointerMove);
  }

  function exportConfig() {
    const payload = {
      version: 4,
      wall: { widthCm: WALL_WIDTH_CM, heightCm: WALL_HEIGHT_CM },
      minGapCm: state.minGapCm,
      gravityMode: state.gravityMode,
      frames: state.frames.map((f) => ({ ...f, vx: 0, vy: 0 })),
      presets: state.presets,
      exportedAt: new Date().toISOString(),
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    a.href = url;
    a.download = `photo-wall-${stamp}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function normalizeFrames(frames) {
    return (Array.isArray(frames) ? frames : [])
      .map((f) => ({
        id: typeof f.id === "string" ? f.id : uid(),
        type: frameStyles[f.type] ? f.type : "oak",
        outerW: readPositive(f.outerW, 30), outerH: readPositive(f.outerH, 22),
        innerW: readPositive(f.innerW, 24), innerH: readPositive(f.innerH, 16),
        x: Number(f.x) || 0, y: Number(f.y) || 0,
        vx: 0, vy: 0, locked: Boolean(f.locked),
      }))
      .filter((f) => f.innerW < f.outerW && f.innerH < f.outerH)
      .map((f) => ({
        ...f,
        x: clamp(f.x, 0, Math.max(0, WALL_WIDTH_CM - f.outerW)),
        y: clamp(f.y, 0, Math.max(0, WALL_HEIGHT_CM - f.outerH)),
      }));
  }

  function importConfigFile(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const raw = JSON.parse(String(reader.result || "{}"));
        if (!raw || typeof raw !== "object") throw new Error("配置格式错误");

        state.wall.widthCm = WALL_WIDTH_CM;
        state.wall.heightCm = WALL_HEIGHT_CM;
        state.minGapCm = Math.max(0, Number(raw.minGapCm) || 0);
        state.gravityMode = Boolean(raw.gravityMode);
        state.frames = normalizeFrames(raw.frames);
        state.selectedIds = new Set();

        if (Array.isArray(raw.presets) && raw.presets.length > 0) {
          const parsed = raw.presets.map((p, i) => normalizePreset(p, i));
          state.presets = parsed;
          localStorage.setItem(PRESET_STORAGE_KEY, JSON.stringify(parsed));
          state.activePresetId = parsed[0].id;
          applyPreset(state.activePresetId, false);
        }

        controls.minGap.value = String(state.minGapCm);
        controls.gravityMode.checked = state.gravityMode;

        runLayoutSolver(null);
        persistDraft();
        ensureGravityLoop();
        render();
      } catch (err) {
        state.issue = `导入失败: ${err.message}`;
        render();
      }
    };
    reader.readAsText(file, "utf-8");
  }

  function persistDraft() {
    const payload = {
      minGapCm: state.minGapCm,
      gravityMode: state.gravityMode,
      activePresetId: state.activePresetId,
      frames: state.frames.map((f) => ({ ...f, vx: 0, vy: 0 })),
    };
    localStorage.setItem(DRAFT_KEY, JSON.stringify(payload));
    localStorage.setItem(PRESET_STORAGE_KEY, JSON.stringify(state.presets));
  }

  function loadPresetsFromStorage() {
    const raw = localStorage.getItem(PRESET_STORAGE_KEY);
    if (!raw) {
      state.presets = [...defaultPresets];
      return;
    }

    try {
      const parsedRaw = JSON.parse(raw);
      const parsed = Array.isArray(parsedRaw) ? parsedRaw.map((p, i) => normalizePreset(p, i)) : [];
      if (!parsed.length) throw new Error("empty");
      state.presets = parsed;
      if (!parsed.find((p) => p.id === state.activePresetId)) state.activePresetId = parsed[0].id;
    } catch {
      state.presets = [...defaultPresets];
    }
  }

  function loadDraft() {
    try {
      const raw = JSON.parse(localStorage.getItem(DRAFT_KEY) || "null");
      if (!raw) return;
      state.minGapCm = Math.max(0, Number(raw.minGapCm) || state.minGapCm);
      state.gravityMode = Boolean(raw.gravityMode);
      state.frames = normalizeFrames(raw.frames);
      state.activePresetId = typeof raw.activePresetId === "string" ? raw.activePresetId : state.activePresetId;
      controls.minGap.value = String(state.minGapCm);
      controls.gravityMode.checked = state.gravityMode;
    } catch {
      // ignore broken storage
    }
  }

  function applyPreset(presetId, shouldPersist = true) {
    const preset = state.presets.find((p) => p.id === presetId);
    if (!preset) return;

    state.activePresetId = preset.id;
    controls.innerW.value = String(preset.innerW);
    controls.innerH.value = String(preset.innerH);
    controls.outerW.value = String(preset.outerW);
    controls.outerH.value = String(preset.outerH);

    try {
      parseTemplateConfig();
      state.issue = null;
    } catch (err) {
      state.issue = err.message;
    }

    populatePresetCards(controls.presetSearch.value);
    if (shouldPersist) persistDraft();
    render();
  }

  function buildPresetCard(preset) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "preset-card";
    if (preset.id === state.activePresetId) btn.classList.add("active");
    btn.title = `${preset.label} | 内 ${preset.innerW}x${preset.innerH}cm | 外 ${preset.outerW}x${preset.outerH}cm`;

    const icon = document.createElement("div");
    icon.className = "preset-icon";

    const frameIcon = document.createElement("div");
    frameIcon.className = "preset-icon-frame";
    const maxSide = Math.max(preset.outerW, preset.outerH);
    const w = clamp((preset.outerW / maxSide) * 32, 14, 34);
    const h = clamp((preset.outerH / maxSide) * 32, 14, 34);
    frameIcon.style.width = `${w}px`;
    frameIcon.style.height = `${h}px`;

    const name = document.createElement("div");
    name.className = "preset-name";
    name.textContent = preset.short;

    icon.appendChild(frameIcon);
    btn.appendChild(icon);
    btn.appendChild(name);

    btn.addEventListener("click", () => applyPreset(preset.id));
    return btn;
  }

  function populatePresetCards(filterText) {
    const q = (filterText || "").trim().toLowerCase();
    const list = state.presets.filter((p) => {
      if (!q) return true;
      const hay = [p.id, p.short, p.label, `${p.innerW}x${p.innerH}`, `${p.outerW}x${p.outerH}`].join(" ").toLowerCase();
      return hay.includes(q);
    });

    controls.presetGrid.innerHTML = "";
    if (list.length === 0) {
      const empty = document.createElement("div");
      empty.className = "hint";
      empty.textContent = "没有匹配预设";
      controls.presetGrid.appendChild(empty);
      return;
    }

    for (const preset of list) controls.presetGrid.appendChild(buildPresetCard(preset));
  }

  function bindEvents() {
    ["minGap", "gravityMode"].forEach((key) => {
      controls[key].addEventListener("change", () => {
        updateStateFromControls();
        persistDraft();
      });
    });

    ["frameType", "outerW", "outerH", "innerW", "innerH"].forEach((k) => {
      controls[k].addEventListener("change", () => {
        try {
          parseTemplateConfig();
          state.issue = null;
        } catch (err) {
          state.issue = err.message;
        }
        render();
      });
    });

    controls.presetSearch.addEventListener("input", () => populatePresetCards(controls.presetSearch.value));

    paletteFrameEl.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      startPaletteDrag(e.clientX, e.clientY);
    });

    wallEl.addEventListener("pointerdown", onWallPointerDown);

    controls.downloadBtn.addEventListener("click", exportConfig);
    controls.importBtn.addEventListener("click", () => controls.fileInput.click());
    controls.fileInput.addEventListener("change", () => {
      const [file] = controls.fileInput.files || [];
      if (file) importConfigFile(file);
      controls.fileInput.value = "";
    });

    controls.clearBtn.addEventListener("click", () => {
      state.frames = [];
      state.selectedIds = new Set();
      persistDraft();
      render();
    });

    window.addEventListener("resize", render);
  }

  loadPresetsFromStorage();
  loadDraft();
  bindEvents();
  populatePresetCards("");
  applyPreset(state.activePresetId, false);
  runLayoutSolver(null);
  ensureGravityLoop();
  render();
})();
