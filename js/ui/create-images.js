"use strict";

const CREATE_IMAGES = { rows: [], request: 0, busy: false, preview: "" };
async function cleanupStaleImageUploads(sb, userId) {
  try {
    const r = await sb.from("creator_images").select("id").eq("creator_id", userId).eq("ready", false).lt("created_at", new Date(Date.now() - 3600000).toISOString()).limit(20);
    if (r.error) return;
    let refunded = false;
    for (const row of r.data || []) {
      if (!acct.user || acct.user.id !== userId) return;
      const removed = await sb.storage.from(ImageAssets.bucket).remove([row.id + ".png"]);
      if (removed.error) continue;
      const deleted = await sb.from("creator_images").delete().eq("id", row.id).eq("creator_id", userId).eq("ready", false);
      if (!deleted.error) refunded = true;
    }
    if (refunded && acct.user && acct.user.id === userId) await loadWallet();
  } catch (_) { /* Retry cleanup on a later visit if storage is unavailable. */ }
}
async function renderCreateImages() {
  const request = ++CREATE_IMAGES.request, grid = createEl("createImageGrid"), status = createEl("createImageListMsg");
  CREATE_IMAGES.rows = []; grid.innerHTML = "";
  const userId = acct.user && acct.user.id;
  createEl("createImageUpload").disabled = !userId || CREATE_IMAGES.busy;
  if (!userId) { status.textContent = "Log in to upload and manage your images."; return; }
  status.textContent = "Loading your images…";
  try {
    const sb = getSB(); if (!sb) throw new Error("connection");
    await cleanupStaleImageUploads(sb, userId);
    const r = await sb.from("creator_images").select("id,name,width,height,byte_size,created_at").eq("creator_id", userId).eq("ready", true).order("created_at", { ascending: false });
    if (r.error) throw r.error;
    if (request !== CREATE_IMAGES.request || !acct.user || acct.user.id !== userId) return;
    CREATE_IMAGES.rows = r.data || [];
    grid.innerHTML = CREATE_IMAGES.rows.map(row => '<article class="createCard createImageCard"><div class="createArt"><img loading="lazy" alt="' + createEscape(row.name) + '" src="' + createEscape(ImageAssets.source(row.id)) + '"></div><strong>' + createEscape(row.name) + '</strong><span>' + row.width + ' × ' + row.height + '</span><code>' + createEscape(row.id) + '</code><button class="btnG" type="button" data-copy-image="' + createEscape(row.id) + '">Copy ID</button></article>').join("");
    status.textContent = CREATE_IMAGES.rows.length ? "" : "No images yet. Upload your first image above.";
  } catch (error) {
    if (request === CREATE_IMAGES.request) status.textContent = /PGRST|42P01|schema cache|does not exist|could not find/i.test(String(error.code || "") + String(error.message)) ? "Images need supabase_images.sql installed on the server." : "Couldn't load your images. Check your connection and try again.";
  }
}
function clearCreateImagePreview() {
  if (CREATE_IMAGES.preview) URL.revokeObjectURL(CREATE_IMAGES.preview);
  CREATE_IMAGES.preview = "";
  createEl("createImagePreview").removeAttribute("src");
  createEl("createImagePreview").hidden = true;
}
createEl("createImageFile").onchange = e => {
  clearCreateImagePreview();
  const file = e.target.files[0];
  createEl("createImageUploadMsg").textContent = "";
  if (!file) return;
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > ImageAssets.maxBytes) { createEl("createImageUploadMsg").textContent = "Choose a PNG, JPEG or WebP image up to 5 MB."; return; }
  CREATE_IMAGES.preview = URL.createObjectURL(file);
  createEl("createImagePreview").src = CREATE_IMAGES.preview;
  createEl("createImagePreview").hidden = false;
  if (!createEl("createImageName").value.trim()) createEl("createImageName").value = file.name.replace(/\.[^.]+$/, "").slice(0, 60);
};
createEl("createImageRefresh").onclick = renderCreateImages;
createEl("createImageGrid").onclick = async e => {
  const button = e.target.closest("[data-copy-image]"); if (!button) return;
  try { await navigator.clipboard.writeText(button.dataset.copyImage); button.textContent = "Copied!"; }
  catch (_) { createEl("createImageListMsg").textContent = "Select and copy the image ID shown on the card."; }
};
createEl("createImageForm").onsubmit = async e => {
  e.preventDefault();
  if (CREATE_IMAGES.busy || !acct.user) return;
  const sb = getSB(), userId = acct.user.id, message = createEl("createImageUploadMsg"), button = createEl("createImageUpload");
  if (!sb) { message.textContent = "Couldn't connect to the server."; return; }
  const file = createEl("createImageFile").files[0], name = createEl("createImageName").value.trim();
  if (!name || name.length > 60) { message.textContent = "Enter a name from 1 to 60 characters."; return; }
  CREATE_IMAGES.busy = true; button.disabled = true;
  createEl("createImageName").disabled = true; createEl("createImageFile").disabled = true;
  let id = "", pending = false;
  try {
    message.textContent = "Preparing image…";
    const image = await ImageAssets.prepare(file);
    if (!acct.user || acct.user.id !== userId) return;
    id = crypto.randomUUID();
    message.textContent = "Uploading image…";
    const row = await sb.from("creator_images").insert({ id, creator_id: userId, name, width: image.width, height: image.height, byte_size: image.blob.size, ready: false }).select("id,upload_fee").single();
    if (row.error) throw row.error;
    pending = true;
    if (!row.data || row.data.upload_fee !== 10) throw new Error("Uploads need the latest supabase_images.sql installed on the server.");
    const stored = await sb.storage.from(ImageAssets.bucket).upload(id + ".png", image.blob, { contentType: "image/png", upsert: false, cacheControl: "31536000" });
    if (stored.error) throw stored.error;
    const saved = await sb.from("creator_images").update({ ready: true }).eq("id", id).eq("creator_id", userId).select("id").single();
    if (saved.error) throw saved.error;
    pending = false;
    if (!acct.user || acct.user.id !== userId) return;
    createEl("createImageForm").reset(); clearCreateImagePreview();
    message.textContent = "Image uploaded.";
    await renderCreateImages();
  } catch (error) {
    if (pending) {
      try {
        const removed = await sb.storage.from(ImageAssets.bucket).remove([id + ".png"]);
        if (!removed.error) await sb.from("creator_images").delete().eq("id", id).eq("creator_id", userId).eq("ready", false);
      } catch (_) { /* Keep incomplete uploads unlisted if cleanup is offline. */ }
    }
    if (acct.user && acct.user.id === userId) message.textContent = /insufficient_funds/.test(String(error.message)) ? "You need 10 Shapes to upload an image." : /triancle_account_missing/.test(String(error.message)) ? "Uploads are temporarily unavailable." : /PGRST|42P01|schema cache|does not exist|could not find|Bucket not found/i.test(String(error.code || "") + String(error.message)) ? "Uploads need supabase_images.sql installed on the server." : (error.message || "Couldn't upload this image. Try again.");
  } finally {
    CREATE_IMAGES.busy = false; button.disabled = !acct.user;
    createEl("createImageName").disabled = false; createEl("createImageFile").disabled = false;
    if (acct.user && acct.user.id === userId) { try { await loadWallet(); } catch (_) {} }
  }
};
