"use strict";

/* A container keeps a design canvas for its children. Scaling that canvas
   preserves pixel-authored layouts, fonts, images and nested UI together. */
const TriancleUIScaling = (() => {
  const modifiers = new Set(["UICorner", "UIStroke", "UIGradient", "UIAspectRatioConstraint", "UIScale", "UIPadding", "UIListLayout", "UIGridLayout", "Script", "LocalScript"]);
  function hasVisualChildren(list) {
    return (list || []).some(node => node.class === "Folder" ? hasVisualChildren(node.children) : !modifiers.has(node.class));
  }
  function reference(node, width, height, recoverOverflow = false) {
    const p = node.props;
    if (p.ScaleChildren === false || !hasVisualChildren(node.children)) return null;
    const saved = p.ChildCanvasSize;
    if (!Array.isArray(saved) || saved.length !== 2 || !saved.every(v => Number.isFinite(v) && v > 0)) {
      const size = [Math.max(1, width), Math.max(1, height)];
      // Older Studio saves have no original canvas size. For an already-shrunk
      // frame, recover a containing canvas from its pixel-authored children.
      // Relative layouts and scroll canvases keep their explicit sizing rules.
      if (recoverOverflow && node.class === "Frame") {
        const children = [];
        (function walk(list) { for (const child of list || []) { if (child.class === "Folder") walk(child.children); else if (!modifiers.has(child.class) && child.props) children.push(child); } })(node.children);
        for (const axis of [0, 1]) {
          const index = axis * 2, bounds = [];
          for (const child of children) {
            const q = child.props;
            if (!Array.isArray(q.Size) || !Array.isArray(q.Position) || Number(q.Size[index]) || Number(q.Position[index]) || Number(q.Rotation)) continue;
            const extent = Math.max(0, Number(q.Size[index + 1]) || 0), anchor = Number(q.AnchorPoint?.[axis]) || 0;
            const start = (Number(q.Position[index + 1]) || 0) - anchor * extent;
            if (start >= 0) bounds.push([start, start + extent]);
          }
          if (bounds.length) {
            const end = Math.max(...bounds.map(b => b[1]));
            if (end > size[axis] + 0.5) size[axis] = end + Math.min(...bounds.map(b => b[0]));
          }
        }
      }
      p.ChildCanvasSize = size;
    }
    return p.ChildCanvasSize;
  }
  function transform(node, width, height, availableW, availableH, center = true) {
    let scaleX = availableW / width, scaleY = availableH / height;
    if (node.props.ChildScaleMode !== "Stretch") scaleX = scaleY = Math.min(scaleX, scaleY);
    return { scaleX, scaleY, left: center ? (availableW - width * scaleX) / 2 : 0, top: center ? (availableH - height * scaleY) / 2 : 0 };
  }
  function canvas(host, width, height, scaleX, scaleY, cls, left = 0, top = 0) {
    const el = document.createElement("div");
    el.className = cls;
    el.style.cssText = "position:absolute;left:" + left + "px;top:" + top + "px;width:" + width + "px;height:" + height + "px;transform-origin:0 0;transform:scale(" + scaleX + "," + scaleY + ");pointer-events:none;";
    host.appendChild(el);
    return el;
  }
  return { reference, transform, canvas };
})();
