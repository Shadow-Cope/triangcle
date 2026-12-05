"use strict";

/* =====================================================================
   Procedural surface textures shared by Studio and the game runtime.
   Modes: Brick, Cracked Glass, Dirt, Grass, Wood, Sand, Marble, Metal.
   Each one is drawn into a 128x128 canvas and can be tinted by a part's
   colour, so no image files or downloads are needed.
   ===================================================================== */
window.TriancleTextures = (function () {
  const MODES = ["Brick", "Cracked Glass", "Dirt", "Grass", "Wood", "Sand", "Marble", "Metal"];
  const TINTS = {
    Brick: [178, 86, 64],
    "Cracked Glass": [150, 205, 225],
    Dirt: [112, 82, 55],
    Grass: [70, 140, 60],
    Wood: [140, 98, 55],
    Sand: [210, 190, 140],
    Marble: [236, 236, 232],
    Metal: [150, 160, 170],
  };

  function rgb(hex) {
    const n = parseInt(String(hex || "#888888").replace("#", ""), 16);
    return [n >> 16 & 255, n >> 8 & 255, n & 255];
  }
  function mix(a, b, t) {
    return [
      Math.max(0, Math.min(255, a[0] + (b[0] - a[0]) * t)),
      Math.max(0, Math.min(255, a[1] + (b[1] - a[1]) * t)),
      Math.max(0, Math.min(255, a[2] + (b[2] - a[2]) * t)),
    ];
  }
  function css(c, a) {
    const r = Math.round(c[0]), g = Math.round(c[1]), b = Math.round(c[2]);
    return a == null ? "rgb(" + r + "," + g + "," + b + ")" : "rgba(" + r + "," + g + "," + b + "," + a + ")";
  }
  function hash(text) {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    return h >>> 0;
  }
  function rng(seed) {
    let s = seed >>> 0;
    return function () { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  }

  function draw(mode, base) {
    const S = 128, cv = document.createElement("canvas");
    cv.width = cv.height = S;
    const g = cv.getContext("2d");
    const b = rgb(base);
    const tint = TINTS[mode] || b;
    const main = mix(b, tint, mode === "Marble" ? 0.35 : 0.55);
    const R = rng(hash(mode + "|" + base));
    g.fillStyle = css(main); g.fillRect(0, 0, S, S);

    if (mode === "Brick") {
      const mortar = mix(main, [228, 222, 210], 0.58);
      g.fillStyle = css(mortar); g.fillRect(0, 0, S, S);
      const bw = 64, bh = 32, gap = 5;
      for (let row = 0; row < 4; row++) {
        const off = (row % 2) * (bw / 2);
        for (let col = -1; col < 3; col++) {
          const x = col * bw + off + gap / 2, y = row * bh + gap / 2;
          const shade = 0.82 + R() * 0.32;
          const c = [main[0] * shade, main[1] * shade, main[2] * shade];
          g.fillStyle = css(c); g.fillRect(x, y, bw - gap, bh - gap);
          g.fillStyle = "rgba(255,255,255,.10)"; g.fillRect(x, y, bw - gap, 2);
          g.fillStyle = "rgba(0,0,0,.12)"; g.fillRect(x, y + bh - gap - 2, bw - gap, 2);
        }
      }
    } else if (mode === "Cracked Glass") {
      const glass = mix(main, [215, 240, 248], 0.55);
      g.fillStyle = css(glass); g.fillRect(0, 0, S, S);
      const grad = g.createLinearGradient(0, 0, S, S);
      grad.addColorStop(0, "rgba(255,255,255,.22)"); grad.addColorStop(0.5, "rgba(255,255,255,0)");
      grad.addColorStop(1, "rgba(255,255,255,.16)");
      g.fillStyle = grad; g.fillRect(0, 0, S, S);
      for (let i = 0; i < 9; i++) {
        let x = R() * S, y = R() * S;
        g.strokeStyle = i % 3 === 0 ? "rgba(60,95,110,.35)" : "rgba(255,255,255,.68)";
        g.lineWidth = 0.8 + R() * 1.1;
        g.beginPath(); g.moveTo(x, y);
        for (let s = 0; s < 5; s++) { x += (R() - 0.5) * 30; y += (R() - 0.5) * 30; g.lineTo(x, y); }
        g.stroke();
      }
      for (let i = 0; i < 24; i++) {
        g.fillStyle = "rgba(255,255,255," + (0.25 + R() * 0.5) + ")";
        g.fillRect(R() * S, R() * S, 1, 1);
      }
    } else if (mode === "Dirt") {
      for (let i = 0; i < 1800; i++) {
        const c = mix(main, R() < 0.5 ? [38, 26, 16] : [214, 190, 150], R() * 0.38);
        g.fillStyle = css(c);
        const s = R() < 0.9 ? 1 : 2;
        g.fillRect(R() * S, R() * S, s, s);
      }
      for (let i = 0; i < 22; i++) {
        g.fillStyle = css(mix(main, [94, 72, 52], 0.35), 0.85);
        g.beginPath(); g.arc(R() * S, R() * S, 1 + R() * 2.5, 0, Math.PI * 2); g.fill();
      }
      g.fillStyle = "rgba(45,32,20,.18)";
      for (let i = 0; i < 16; i++) { g.beginPath(); g.arc(R() * S, R() * S, 3 + R() * 7, 0, Math.PI * 2); g.fill(); }
    } else if (mode === "Grass") {
      for (let i = 0; i < 800; i++) {
        const x = R() * S, y = R() * S, h = 2 + R() * 9;
        const c = mix(main, R() < 0.5 ? [32, 92, 32] : [170, 220, 100], 0.25 + R() * 0.4);
        g.strokeStyle = css(c); g.lineWidth = 1;
        g.beginPath(); g.moveTo(x, y); g.lineTo(x + (R() - 0.5) * 3, y - h); g.stroke();
      }
      for (let i = 0; i < 18; i++) {
        g.fillStyle = "rgba(235,235,150,.45)";
        g.fillRect(R() * S, R() * S, 1, 1);
      }
    } else if (mode === "Wood") {
      for (let i = 0; i < 30; i++) {
        const y = R() * S;
        g.strokeStyle = css(mix(main, R() < 0.5 ? [66, 38, 18] : [225, 190, 130], 0.2 + R() * 0.35), 0.75);
        g.lineWidth = 1.2 + R() * 2.4;
        g.beginPath(); g.moveTo(0, y);
        for (let x = 0; x <= S; x += 12) g.lineTo(x, y + Math.sin(x * 0.08 + i) * 2.6);
        g.stroke();
      }
      g.fillStyle = "rgba(58,34,14,.42)";
      g.fillRect(0, 0, S, 2); g.fillRect(0, 64, S, 2); g.fillRect(0, S - 2, S, 2);
      for (let i = 0; i < 5; i++) {
        const x = R() * S, y = R() * S;
        g.strokeStyle = "rgba(66,40,18,.62)"; g.lineWidth = 1.4;
        g.beginPath(); g.ellipse(x, y, 2 + R() * 4, 1 + R() * 2, 0, 0, Math.PI * 2); g.stroke();
      }
    } else if (mode === "Sand") {
      for (let i = 0; i < 1700; i++) {
        const c = mix(main, R() < 0.5 ? [150, 120, 70] : [255, 242, 200], R() * 0.42);
        g.fillStyle = css(c);
        g.fillRect(R() * S, R() * S, 1, 1);
      }
      for (let i = 0; i < 30; i++) {
        g.fillStyle = css(mix(main, R() < 0.5 ? [120, 96, 60] : [255, 248, 220], 0.35), 0.7);
        g.beginPath(); g.arc(R() * S, R() * S, 0.6 + R() * 1.4, 0, Math.PI * 2); g.fill();
      }
      for (let i = 0; i < 14; i++) {
        g.strokeStyle = "rgba(255,246,210,.30)"; g.lineWidth = 2.4;
        g.beginPath(); g.arc(R() * S, R() * S, 8 + R() * 22, 0.2, Math.PI - 0.2); g.stroke();
      }
    } else if (mode === "Marble") {
      const light = mix(main, [245, 245, 242], 0.62);
      g.fillStyle = css(light); g.fillRect(0, 0, S, S);
      for (let i = 0; i < 9; i++) {
        g.strokeStyle = "rgba(82,88,98," + (0.3 + R() * 0.28) + ")";
        g.lineWidth = 1.4 + R() * 3;
        g.beginPath();
        let x = -10, y = R() * S;
        g.moveTo(x, y);
        for (; x < S + 10; x += 8) { y += (R() - 0.5) * 9; g.lineTo(x, y); }
        g.stroke();
      }
      for (let i = 0; i < 7; i++) {
        g.strokeStyle = "rgba(255,255,255,.45)"; g.lineWidth = 1;
        g.beginPath(); let x = -10, y = R() * S; g.moveTo(x, y);
        for (; x < S + 10; x += 10) { y += (R() - 0.5) * 8; g.lineTo(x, y); }
        g.stroke();
      }
    } else if (mode === "Metal") {
      for (let i = 0; i < 260; i++) {
        const y = R() * S;
        g.strokeStyle = R() < 0.5 ? "rgba(255,255,255,.12)" : "rgba(0,0,0,.17)";
        g.lineWidth = 1;
        g.beginPath(); g.moveTo(0, y); g.lineTo(S, y + (R() - 0.5) * 1.2); g.stroke();
      }
      g.fillStyle = "rgba(20,25,32,.38)"; g.fillRect(0, 0, S, 3); g.fillRect(0, 64, S, 3); g.fillRect(0, S - 3, S, 3);
      g.fillStyle = "rgba(255,255,255,.18)"; g.fillRect(0, 3, S, 1); g.fillRect(0, 67, S, 1);
      for (let i = 0; i < 8; i++) {
        const x = 10 + (i % 4) * 36, y = i < 4 ? 12 : 116;
        g.fillStyle = "rgba(25,30,38,.55)"; g.beginPath(); g.arc(x, y, 2.6, 0, Math.PI * 2); g.fill();
        g.fillStyle = "rgba(235,240,245,.55)"; g.beginPath(); g.arc(x - 0.4, y - 0.4, 1.4, 0, Math.PI * 2); g.fill();
      }
    }
    return cv;
  }

  function make(mode, base, rx, ry, anisotropy) {
    const cv = draw(mode, base);
    const t = new THREE.CanvasTexture(cv);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(Math.max(1, rx || 1), Math.max(1, ry || 1));
    if (anisotropy) t.anisotropy = anisotropy;
    return t;
  }

  return { modes: MODES, draw, make };
})();
