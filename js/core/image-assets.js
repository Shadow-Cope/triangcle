"use strict";

/* Uploaded assets have immutable UUID filenames, so ID resolution needs no
   account session or metadata request in a published game. */
const ImageAssets = (() => {
  const bucket = "creator-images", maxBytes = 5 * 1024 * 1024;
  function id(value) {
    const text = String(value || "").trim().replace(/^triancleasset:\/\//i, "");
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text) ? text.toLowerCase() : "";
  }
  function source(value) {
    const text = String(value || "").trim(), asset = id(text);
    if (asset) {
      const base = String(CFG.SUPABASE_URL || "").replace(/\/+$/, "");
      return /^https?:\/\//i.test(base) ? base + "/storage/v1/object/public/" + bucket + "/" + asset + ".png" : "";
    }
    return /^(https?:\/\/|data:image\/)/i.test(text) ? text : "";
  }
  async function prepare(file) {
    if (!file || !["image/png", "image/jpeg", "image/webp"].includes(file.type)) throw new Error("Choose a PNG, JPEG or WebP image.");
    if (!file.size || file.size > maxBytes) throw new Error("Choose an image up to 5 MB.");
    let bitmap;
    try { bitmap = await createImageBitmap(file); }
    catch (_) { throw new Error("This file couldn't be opened as an image."); }
    try {
      if (!bitmap.width || !bitmap.height || bitmap.width > 8192 || bitmap.height > 8192 || bitmap.width * bitmap.height > 32 * 1024 * 1024) throw new Error("Choose an image up to 8192 pixels per side and 32 megapixels.");
      let scale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      for (let attempt = 0; attempt < 5; attempt++) {
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
        if (!blob) throw new Error("Couldn't prepare this image. Try another file.");
        if (blob.size <= maxBytes) return { blob, width: canvas.width, height: canvas.height };
        scale *= 0.75;
      }
      throw new Error("This image is too large. Try a smaller version.");
    } finally { bitmap.close(); }
  }
  return { bucket, maxBytes, id, source, prepare };
})();
