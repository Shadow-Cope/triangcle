"use strict";

/* =====================================================================
   Triancle Studio - editor
   Baseplate/world, Studio camera, selection, move/scale/rotate tools,
   editable properties and resizable panels.
   ===================================================================== */
const StudioEditor = (function () {
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const round = (v, n) => Math.round(v * n) / n;
  const LAYOUT_LS = "triangle_studio_layout";

  let renderer = null, scene = null, camera = null, clock = null;
  let axisRenderer = null, axisScene = null, axisCamera = null, axisGroup = null;
  let running = false, raf = 0, autoSave = 0, game = null, dirty = false;
  let yaw = 0, pitch = -0.36, speed = 36;
  let drag = null, down = null, studImg = null, inletImg = null, world = null;
  let remoteApplying = false;
  let parts = [], selected = null, selectedParts = [], selectedPartSet = new Set(), selBoxes = [], lastPartKey = null, partSeq = 0;
  let tool = "select";
  let gizmo = null, gizmoModes = {}, gizmoDrag = null;
  let explorerOn = true, propsOn = true;
  let bound = false, layout = null, layoutTimer = 0, colorTimer = 0;
  let playing = false, playCam = null;
  let propertyGesture = false, guiSnap = true;
  try { guiSnap = localStorage.getItem("triangle_studio_ui_snap") !== "0"; } catch (_) {}

  const keys = new Set();
  const tmpDir = new THREE.Vector3();
  const tmpRight = new THREE.Vector3();
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const GEO_BOX = new THREE.BoxGeometry(1, 1, 1);
  const GEO_SPHERE = new THREE.SphereGeometry(0.5, 24, 16);
  const GEO_CYL = new THREE.CylinderGeometry(0.5, 0.5, 1, 24); GEO_CYL.rotateZ(Math.PI / 2);

  /* shapes: 0 ball, 1 block, 2 cylinder, 3 wedge, 4 corner wedge */
  const SHAPES = ["Ball", "Block", "Cylinder", "Wedge", "Corner wedge"];
  function shapeGeometry(corner) {
    const w = [
      -0.5, -0.5, -0.5,  0.5, -0.5, -0.5,  0.5, -0.5, 0.5,
      -0.5, -0.5, -0.5,  0.5, -0.5, 0.5,  -0.5, -0.5, 0.5,
      -0.5, -0.5, -0.5, -0.5, 0.5, -0.5,  0.5, 0.5, -0.5,
      -0.5, -0.5, -0.5,  0.5, 0.5, -0.5,  0.5, -0.5, -0.5,
      -0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, 0.5, -0.5,
      0.5, -0.5, -0.5,  0.5, 0.5, -0.5,  0.5, -0.5, 0.5,
      -0.5, 0.5, -0.5, -0.5, -0.5, 0.5,  0.5, -0.5, 0.5,
      -0.5, 0.5, -0.5,  0.5, -0.5, 0.5,  0.5, 0.5, -0.5,
    ];
    const c = [
      -0.5, -0.5, -0.5,  0.5, -0.5, -0.5,  0.5, -0.5, 0.5,
      -0.5, -0.5, -0.5,  0.5, -0.5, 0.5,  -0.5, -0.5, 0.5,
      -0.5, -0.5, -0.5, -0.5, 0.5, -0.5,  0.5, -0.5, -0.5,
      -0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, 0.5, -0.5,
      -0.5, 0.5, -0.5,  0.5, -0.5, 0.5,  0.5, -0.5, -0.5,
      -0.5, 0.5, -0.5, -0.5, -0.5, 0.5,  0.5, -0.5, 0.5,
    ];
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(corner ? c : w, 3));
    g.computeVertexNormals();
    return g;
  }
  const GEO_WEDGE = shapeGeometry(false);
  const GEO_CORNER = shapeGeometry(true);
  const SHAPE_GEO = [GEO_SPHERE, GEO_BOX, GEO_CYL, GEO_WEDGE, GEO_CORNER];

  const MAT = {
    Plastic: { roughness: 0.62, metalness: 0 },
    "Smooth Plastic": { roughness: 0.32, metalness: 0 },
    Metal: { roughness: 0.28, metalness: 0.88 },
    Neon: { roughness: 0.4, metalness: 0, emissive: true },
    Glass: { roughness: 0.08, metalness: 0, glass: true },
  };
  const TEXTURES = ["Studs", "Inlet", "Smooth"].concat(window.TriancleTextures ? window.TriancleTextures.modes : []);
  const MATERIALS = Object.keys(MAT);

  /* =====================================================================
     small helpers
     ===================================================================== */
  function hexOf(n) { return "#" + ((n | 0) & 0xffffff).toString(16).padStart(6, "0"); }
  function quatFromRow(R) {
    if (!Array.isArray(R) || R.length !== 9) return new THREE.Quaternion();
    const m = new THREE.Matrix4().set(R[0], R[1], R[2], 0, R[3], R[4], R[5], 0, R[6], R[7], R[8], 0, 0, 0, 0, 1);
    return new THREE.Quaternion().setFromRotationMatrix(m);
  }
  function rowMajor(q) {
    const e = new THREE.Matrix4().makeRotationFromQuaternion(q).elements;
    return [e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]];
  }
  function defaultName(index) {
    return index === 0 ? "Baseplate" : index === 1 ? "SpawnLocation" : "Part";
  }
  function paintStatus(kind) {
    const doc = $("stDocState"), bar = $("stStatusBar");
    if (kind === "dirty") {
      doc.textContent = "Unsaved"; doc.className = "warn";
      bar.textContent = "Unsaved changes"; bar.className = "warn";
    } else if (kind === "saving") {
      doc.textContent = "Saving…"; doc.className = "";
      bar.textContent = "Saving…"; bar.className = "busy";
    } else if (kind === "error") {
      doc.textContent = "Not saved"; doc.className = "warn";
      bar.textContent = "Couldn't save on this device"; bar.className = "warn";
    } else if (kind === "team") {
      doc.textContent = "Team"; doc.className = "ok";
      bar.textContent = "Team Create · syncing live"; bar.className = "ok";
    } else {
      doc.textContent = "Saved"; doc.className = "";
      bar.textContent = "Saved to this device"; bar.className = "ok";
    }
  }
  let jointAssembly = new JointObjects.Assembly();
  function syncJointPreview() {
    if (!game?.map || playing) return;
    const changed = jointAssembly.solve(game.map);
    for (const id of changed) {const part=parts.find(p=>p.row[16]===id);if(!part)continue;part.pos.fromArray(part.row.slice(3,6));part.quat.copy(quatFromRow(part.row[6]));refreshTransform(part);}
    const active=$("stProps").querySelector("[data-joint-active]");if(active&&selGui)active.textContent=String(jointAssembly.active.has(selGui.id));
  }
  function markDirty() {
    syncJointPreview();
    if(game?.map&&studioHemi)SceneLighting.apply(scene,renderer,studioHemi,studioSun,game.map.lighting);
    dirty = true;
    const team = window.StudioTeam;
    if (team && team.isActive && team.isActive()) paintStatus("team"); else paintStatus("dirty");
    queueHistory();
    if (!remoteApplying && team && team.noteChange) team.noteChange();
  }

  /* =====================================================================
     textures / materials
     ===================================================================== */
  function studTexture(base, rx, ry, img) {
    const S = 128, cv = document.createElement("canvas");
    cv.width = cv.height = S;
    const g = cv.getContext("2d");
    const lit = "#" + [1, 3, 5].map(k => Math.min(255, Math.round(parseInt(base.substr(k, 2), 16) * 1.3 + 30)).toString(16).padStart(2, "0")).join("");
    const draw = () => {
      g.fillStyle = base; g.fillRect(0, 0, S, S);
      if (!img || !img.naturalWidth) return;
      g.globalAlpha = 0.2; g.drawImage(img, 0, 0, S, S);
      const c2 = document.createElement("canvas"); c2.width = c2.height = S;
      const h = c2.getContext("2d"); h.drawImage(img, 0, 0, S, S);
      h.globalCompositeOperation = "source-in"; h.fillStyle = lit; h.fillRect(0, 0, S, S);
      g.globalAlpha = 0.9; g.drawImage(c2, 0, 0); g.globalAlpha = 1;
    };
    draw();
    const t = new THREE.CanvasTexture(cv);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(Math.max(1, rx), Math.max(1, ry));
    t.anisotropy = renderer.capabilities.getMaxAnisotropy();
    if (img && !img.naturalWidth) img.addEventListener("load", () => { draw(); t.needsUpdate = true; });
    return t;
  }

  function skyTexture() {
    const cv = document.createElement("canvas");
    cv.width = 4; cv.height = 256;
    const g = cv.getContext("2d");
    const grad = g.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, "#6ea6e8");
    grad.addColorStop(0.45, "#a9c9ee");
    grad.addColorStop(0.62, "#dbe7f1");
    grad.addColorStop(0.70, "#c7cdd2");
    grad.addColorStop(1, "#a9adb2");
    g.fillStyle = grad; g.fillRect(0, 0, 4, 256);
    return new THREE.CanvasTexture(cv);
  }

  function surfaceTexture(mode, base, rx, ry) {
    if (window.TriancleTextures && TriancleTextures.make) {
      return TriancleTextures.make(mode, base, rx, ry, renderer.capabilities.getMaxAnisotropy());
    }
    return studTexture(base, rx, ry, studImg);
  }

  function ensureTextures(part, rebuild) {
    if (!part.matSide) return;
    const mode = TEXTURES.includes(part.textureMode) ? part.textureMode : "Studs";
    const smooth = mode === "Smooth";
    const topOnly = mode === "Studs" || mode === "Inlet";
    const css = hexOf(part.color);
    const rx = Math.max(1, part.size.x), ry = Math.max(1, part.size.y), rz = Math.max(1, part.size.z);
    if (smooth) {
      if (part.texSide) { part.texSide.dispose(); part.texSide = null; }
      if (part.texTop) { part.texTop.dispose(); part.texTop = null; }
      if (part.texBot) { part.texBot.dispose(); part.texBot = null; }
      part.matSide.map = null; part.matSide.needsUpdate = true;
      if (part.matTop) { part.matTop.map = null; part.matBot.map = null; part.matTop.needsUpdate = true; part.matBot.needsUpdate = true; }
      part.texMode = mode;
      return;
    }
    if (!topOnly) {
      const trx = Math.max(1, Math.round((rx + rz) / 4)), try_ = Math.max(1, Math.round(ry / 2));
      if (rebuild || !part.texSide || part.texMode !== mode) {
        if (part.texSide) part.texSide.dispose();
        part.texSide = surfaceTexture(mode, css, trx, try_);
        part.matSide.map = part.texSide;
      } else {
        part.texSide.repeat.set(trx, try_);
      }
      part.matSide.needsUpdate = true;
    } else if (part.texSide) {
      part.texSide.dispose(); part.texSide = null;
      part.matSide.map = null; part.matSide.needsUpdate = true;
    }
    if (part.shape === 1 && part.matTop) {
      if (rebuild || !part.texTop || !part.texBot || part.texMode !== mode) {
        if (part.texTop) part.texTop.dispose();
        if (part.texBot) part.texBot.dispose();
        if (topOnly) {
          part.texTop = studTexture(css, rx, rz, mode === "Inlet" ? inletImg : studImg);
          part.texBot = studTexture(css, rx, rz, inletImg);
        } else {
          const trx = Math.max(1, Math.round(rx / 2)), trz = Math.max(1, Math.round(rz / 2));
          part.texTop = surfaceTexture(mode, css, trx, trz);
          part.texBot = surfaceTexture(mode, css, trx, trz);
        }
        part.matTop.map = part.texTop;
        part.matBot.map = part.texBot;
      } else {
        const trx = Math.max(1, Math.round(rx / 2)), trz = Math.max(1, Math.round(rz / 2));
        part.texTop.repeat.set(trx, trz); part.texBot.repeat.set(trx, trz);
      }
      part.matTop.needsUpdate = true; part.matBot.needsUpdate = true;
    }
    part.texMode = mode;
  }

  function applyLook(part, rebuildTextures) {
    const preset = MAT[part.materialName] || MAT.Plastic;
    const mode = part.textureMode;
    const sideTextured = mode !== "Smooth" && mode !== "Studs" && mode !== "Inlet";
    const textured = part.shape === 1 && mode !== "Smooth";
    ensureTextures(part, rebuildTextures);
    const opacity = clamp((preset.glass ? 0.55 : 1) * (1 - part.transparent), 0.02, 1);
    const apply = (m, useMap) => {
      if (!m) return;
      m.color.setHex(useMap ? 0xffffff : part.color);
      m.roughness = preset.roughness;
      m.metalness = preset.metalness;
      if (m.emissive) m.emissive.setHex(preset.emissive ? part.color : 0x000000);
      m.emissiveIntensity = preset.emissive ? 0.8 : 0;
      m.transparent = opacity < 1;
      m.opacity = opacity;
      m.depthWrite = opacity > 0.55;
      m.needsUpdate = true;
    };
    apply(part.matSide, sideTextured);
    part.matSide.map = sideTextured ? part.texSide : null;
    if (part.matTop) {
      apply(part.matTop, textured);
      apply(part.matBot, textured);
      part.matTop.map = textured ? part.texTop : null;
      part.matBot.map = textured ? part.texBot : null;
      part.matTop.needsUpdate = true;
      part.matBot.needsUpdate = true;
    }
    part.mesh.castShadow = opacity > 0.75;
    part.mesh.receiveShadow = true;
  }

  /* =====================================================================
     parts
     ===================================================================== */
  function makePartFromRow(row, index) {
    if (typeof row[16] !== "string") row[16] = crypto.randomUUID();
    const size = new THREE.Vector3(+row[0] || 1, +row[1] || 1, +row[2] || 1);
    const pos = new THREE.Vector3(+row[3] || 0, +row[4] || 0, +row[5] || 0);
    const quat = quatFromRow(row[6]);
    const shape = [0, 1, 2, 3, 4].includes(row[10]) ? row[10] : 1;
    const part = {
      key: "part-" + (++partSeq),
      row, index, size, pos, quat, shape,
      color: (row[7] | 0) & 0xffffff,
      transparent: clamp(+row[8] || 0, 0, 1),
      collide: !(row[9] === 0 || row[9] === false),
      anchored: row[14] === 0 || row[14] === false ? false : true,
      materialName: MATERIALS.includes(row[11]) ? row[11] : "Plastic",
      textureMode: TEXTURES.includes(row[12]) ? row[12] : "Studs",
      name: typeof row[13] === "string" && row[13].trim() ? row[13].trim().slice(0, 40) : defaultName(index),
      parentId: typeof row[15] === "string" ? row[15] : "",
      texTop: null, texBot: null, texSide: null, texMode: null,
    };
    buildMesh(part);
    part.mesh.position.copy(pos);
    part.mesh.quaternion.copy(quat);
    part.mesh.scale.copy(size);
    part.mesh.userData.part = part;
    part.className = part.name === "SpawnLocation" ? "SpawnLocation" : "Part";
    applyLook(part, true);
    world.add(part.mesh);
    return part;
  }

  function buildMesh(part) {
    part.matSide = new THREE.MeshStandardMaterial();
    part.matTop = null; part.matBot = null;
    if (part.shape === 1) {
      part.matTop = new THREE.MeshStandardMaterial();
      part.matBot = new THREE.MeshStandardMaterial();
      part.mesh = new THREE.Mesh(GEO_BOX, [part.matSide, part.matSide, part.matTop, part.matBot, part.matSide, part.matSide]);
    } else {
      part.mesh = new THREE.Mesh(SHAPE_GEO[part.shape] || GEO_BOX, part.matSide);
    }
  }

  function setPartShape(part, shape) {
    shape = [0, 1, 2, 3, 4].includes(shape) ? shape : 1;
    if (part.shape === shape) return;
    world.remove(part.mesh);
    disposePart(part);
    part.shape = shape;
    part.texTop = null; part.texBot = null; part.texSide = null; part.texMode = null;
    buildMesh(part);
    part.mesh.position.copy(part.pos);
    part.mesh.quaternion.copy(part.quat);
    part.mesh.scale.copy(part.size);
    part.mesh.userData.part = part;
    applyLook(part, true);
    world.add(part.mesh);
    refreshStudioLights();
    refreshTransform(part);
    writeRow(part);
    renderProps();
    markDirty();
  }

  function refreshTransform(part) {
    part.mesh.position.copy(part.pos);
    part.mesh.quaternion.copy(part.quat);
    part.mesh.scale.copy(part.size);
    if (part.matTop || part.texSide) ensureTextures(part, false);
    if (selectedPartSet.has(part)) {
      part.mesh.updateMatrixWorld(true);
      const box = selBoxes[selectedParts.indexOf(part)];
      if (box) box.setFromObject(part.mesh);
      if (selected === part) syncPropValues(part);
    }
    updateGizmo();
  }

  function writeRow(part) {
    const r = part.row;
    r[0] = round(part.size.x, 1000); r[1] = round(part.size.y, 1000); r[2] = round(part.size.z, 1000);
    r[3] = round(part.pos.x, 1000); r[4] = round(part.pos.y, 1000); r[5] = round(part.pos.z, 1000);
    r[6] = rowMajor(part.quat);
    r[7] = part.color;
    r[8] = round(part.transparent, 1000);
    r[9] = part.collide ? 1 : 0;
    r[10] = part.shape;
    r[11] = part.materialName;
    r[12] = part.textureMode;
    r[13] = part.name;
    r[14] = part.anchored ? 1 : 0;
    r[15] = part.parentId || "";
    if (game && game.map && part.name === "SpawnLocation") {
      game.map.spawn = [round(part.pos.x, 1000), round(part.pos.y + part.size.y / 2 + 3, 1000), round(part.pos.z, 1000)];
    }
  }

  function disposePart(part) {
    const mats = [part.matSide, part.matTop, part.matBot];
    for (const m of mats) {
      if (!m) continue;
      if (m.map) m.map.dispose();
      m.dispose();
    }
  }

  function setPartSelection(list, primary) {
    dropSelBox();
    selectedParts = (list || []).slice();
    selectedPartSet = new Set(selectedParts);
    selected = primary && selectedPartSet.has(primary) ? primary : (selectedParts[selectedParts.length - 1] || null);
    for (const p of selectedParts) {
      const box = new THREE.BoxHelper(p.mesh, p === selected ? 0x0d99ff : 0x7fc4ff);
      box.material.depthTest = false;
      box.material.transparent = true;
      box.renderOrder = 999;
      scene.add(box);
      selBoxes.push(box);
    }
  }

  function clearSelection() {
    objectSelection.clear();selectionAnchor=null;
    dropSelBox();
    selected = null;
    selectedParts = [];
    selectedPartSet = new Set();
    lastPartKey = null;
    selGui = null;
    selService = null;
    selContainer = null;
    selPrompt = null;
    selLight = null;
    renderTree();
    renderProps();
    renderGui();
    updateGizmo();
    syncEditMenu();
  }

  function buildWorld(map) {
    if(studioHemi)SceneLighting.apply(scene,renderer,studioHemi,studioSun,map.lighting);
    objectSelection.clear();selectionAnchor=null;
    jointAssembly = new JointObjects.Assembly();
    ensureGui();
    ensureContainers();
    clearStudioLights();
    dropSelBox();
    selected = null;
    selectedParts = [];
    selectedPartSet = new Set();
    lastPartKey = null;
    selContainer = null;
    selPrompt = null;
    while (world.children.length) {
      const c = world.children[0];
      world.remove(c);
      if (c.userData.part) disposePart(c.userData.part);
    }
    parts = [];
    for (const row of (map && map.parts) || []) {
      if (!Array.isArray(row) || row.length < 8) continue;
      parts.push(makePartFromRow(row, parts.length));
    }
    refreshStudioLights();
    syncJointPreview();
    renderTree();
    renderProps();
    updateGizmo();
  }

  function selectPart(key, opts) {
    opts = opts || {};
    const part = key ? parts.find(p => p.key === key) : null;
    if (!part) { clearSelection(); return; }
    if(!selectionApplying)return clickObject(part.row[16],opts);
    let list;
    if (opts.range && lastPartKey) {
      const i0 = parts.findIndex(p => p.key === lastPartKey);
      const i1 = parts.indexOf(part);
      list = i0 < 0 ? [part] : parts.slice(Math.min(i0, i1), Math.max(i0, i1) + 1);
    } else if (opts.additive) {
      list = selectedParts.slice();
      const i = list.indexOf(part);
      if (i >= 0) list.splice(i, 1); else list.push(part);
      if (!list.length) { clearSelection(); return; }
    } else {
      list = [part];
    }
    setPartSelection(list, part);
    lastPartKey = part.key;
    selGui = null;
    selService = null;
    selContainer = null;
    selPrompt = null;
    selLight = null;
    renderTree();
    renderProps();
    renderGui();
    updateGizmo();
    syncEditMenu();
  }

  function addPart(shapePick, parentId) {
    if (!game) return;
    camera.getWorldDirection(tmpDir);
    let x, z;
    if (tmpDir.y < -0.015) {
      const t = (0.5 - camera.position.y) / tmpDir.y;
      const p = camera.position.clone().addScaledVector(tmpDir, Math.min(t, 400));
      x = p.x; z = p.z;
    } else {
      const p = camera.position.clone().addScaledVector(tmpDir, 20);
      x = p.x; z = p.z;
    }
    x = Math.round(x); z = Math.round(z);
    const pick = $("stToolShape");
    const shape = [0, 1, 2, 3, 4].includes(+shapePick) ? +shapePick
      : pick && [0, 1, 2, 3, 4].includes(+pick.value) ? +pick.value : 1;
    const base = ["Ball", "Part", "Cylinder", "Wedge", "Corner"][shape] || "Part";
    let name = base, n = 1;
    while (parts.some(p => p.name === name)) { n++; name = base + " " + n; }
    const row = [4, 1, 2, x, 0.5, z, [1, 0, 0, 0, 1, 0, 0, 0, 1], 0xa3a2a5, 0, 1, shape, "Plastic", "Studs", name, 1, parentId || ""];
    game.map.parts.push(row);
    const part = makePartFromRow(row, parts.length);
    parts.push(part);
    if (parentId) expanded[parentId] = true;
    renderTree();
    selectPart(part.key);
    setTool("move");
    markDirty();
  }

  function removeInstances(ids) {
    if (!ids.length) return;
    structuralCommit();
    const removed=InstanceTree.remove(game.map,ids);
    if (scriptEdit && removed.has(scriptEdit.id)) closeScriptEditor();
    buildWorld(game.map);renderTree();renderGui();renderProps();markDirty();structuralCommit();
  }
  function removePart(part) { if(part)removeInstances([part.row[16]]); }
  function removeContainer(c) { if(c)removeInstances([c.id]); }
  let objectSelection = new Set(), selectionAnchor = null, selectionApplying = false;
  function selectedInstanceIds() {
    if(objectSelection.size){const g=InstanceTree.read(game.map),ids=[...objectSelection].filter(id=>g.entries.has(id));return ids.filter(id=>!ids.some(other=>other!==id&&g.descendants(other).some(e=>e.id===id)));}
    if(selGui)return [selGui.id];if(selContainer)return [selContainer.id];if(selLight)return [selLight.id];if(selPrompt)return [selPrompt.id];
    return selectedParts.length?selectedParts.map(p=>p.row[16]):selected?[selected.row[16]]:[];
  }
  function deleteSelected() { removeInstances(selectedInstanceIds());clearSelection(); }

  /* =====================================================================
     undo / redo / cut / copy / paste
     ===================================================================== */
  const HISTORY_MAX = 80;
  let undoStack = [], redoStack = [], clip = null, baseline = null, applying = false, histTimer = 0;

  function snapshot() {
    if (!game || !game.map) return "{}";
    return JSON.stringify({
      spawn: game.map.spawn || [0, 3, 0],
      parts: game.map.parts || [],
      gui: game.map.gui || [],
      replicatedStorage: game.map.replicatedStorage || [],
      workspaceScripts: game.map.workspaceScripts || [],
      containers: game.map.containers || [],
      prompts: game.map.prompts || [],
      lights: game.map.lights || [],
      vars: game.map.vars || {},
      hierarchy: game.map.hierarchy || {},
      lighting: game.map.lighting || {},
    });
  }

  function resetHistory() {
    if (histTimer) { clearTimeout(histTimer); histTimer = 0; }
    undoStack = []; redoStack = [];
    baseline = snapshot();
    syncEditMenu();
  }

  function queueHistory() {
    if (applying || playing || !game || propertyGesture) return;
    if (histTimer) clearTimeout(histTimer);
    histTimer = setTimeout(commitHistory, 450);
  }

  function commitHistory() {
    if (histTimer) { clearTimeout(histTimer); histTimer = 0; }
    if (!game || applying) return;
    const cur = snapshot();
    if (baseline === null) { baseline = cur; return; }
    if (cur === baseline) return;
    undoStack.push(baseline);
    if (undoStack.length > HISTORY_MAX) undoStack.shift();
    redoStack = [];
    baseline = cur;
    syncEditMenu();
  }

  function structuralCommit() { commitHistory(); window.StudioTeam?.finishEdit?.(); }

  function applySnapshot(json) {
    let data = null;
    try { data = JSON.parse(json); } catch (_) { return; }
    if (!data || !Array.isArray(data.parts)) return;
    const openScript = scriptEditorState();
    applying = true;
    try {
      game.map.hierarchy = data.hierarchy || {};
      game.map.lighting = data.lighting || {};
      game.map.parts = data.parts;
      game.map.gui = Array.isArray(data.gui) ? data.gui : [];
      game.map.replicatedStorage = Array.isArray(data.replicatedStorage) ? data.replicatedStorage : [];
      game.map.workspaceScripts = Array.isArray(data.workspaceScripts) ? data.workspaceScripts : [];
      game.map.containers = Array.isArray(data.containers) ? data.containers : [];
      game.map.prompts = Array.isArray(data.prompts) ? data.prompts : [];
      game.map.lights = Array.isArray(data.lights) ? data.lights : [];
      game.map.vars = data.vars && typeof data.vars === "object" && !Array.isArray(data.vars) ? data.vars : {};
      if (Array.isArray(data.spawn)) game.map.spawn = data.spawn;
      selGui = null; selService = null;
      buildWorld(game.map);
      renderTree();
      renderGui();
      restoreScriptEditor(openScript);
    } finally { applying = false; }
    dirty = true;
    const team = window.StudioTeam;
    if (team && team.isActive && team.isActive()) paintStatus("team"); else paintStatus("dirty");
    if (!remoteApplying && team && team.noteChange) team.noteChange();
    renderProps();
    syncEditMenu();
  }

  function undo() {
    if (!game || playing) return;
    if (window.StudioTeam?.isActive()) { StudioTeam.undo(); syncEditMenu(); return; }
    commitHistory();
    if (!undoStack.length) return;
    const cur = snapshot();
    const prev = undoStack.pop();
    redoStack.push(cur);
    baseline = prev;
    applySnapshot(prev);
  }

  function redo() {
    if (!game || playing) return;
    if (window.StudioTeam?.isActive()) { StudioTeam.redo(); syncEditMenu(); return; }
    commitHistory();
    if (!redoStack.length) return;
    const cur = snapshot();
    const next = redoStack.pop();
    undoStack.push(cur);
    baseline = next;
    applySnapshot(next);
  }

  function copySelected() {
    const ids=selectedInstanceIds();if(!ids.length)return false;
    clip={kind:"instances",forest:InstanceTree.captureMany(game.map,ids)};syncEditMenu();return true;
  }
  function cutSelected() { if(copySelected())deleteSelected(); }
  function pasteClip(targetNode) {
    if(!clip||!game||playing)return;
    if(clip.kind!=="instances")return;
    structuralCommit();
    const g=InstanceTree.read(game.map),selected=targetNode?.id||selectedInstanceIds()[0]||selService;
    const parent=selected&&(g.entries.has(selected)||InstanceTree.roots.includes(selected))?selected:undefined;
    const copies=InstanceTree.pasteMany(game.map,clip.forest,parent);if(parent)expanded[parent]=true;
    buildWorld(game.map);setObjectSelection(copies,copies.at(-1));markDirty();structuralCommit();
  }
  function duplicateSelected() {
    if(!game||playing)return;
    structuralCommit();const forest=InstanceTree.captureMany(game.map,selectedInstanceIds());if(!forest.entries.length)return;
    const copies=InstanceTree.pasteMany(game.map,forest);
    buildWorld(game.map);setObjectSelection(copies,copies.at(-1));markDirty();structuralCommit();
  }

  function renameGui(node) {
    if (!node) return;
    StudioUI.dialog({
      title: "Rename",
      body: '<label class="rsField">Name<input id="stRename" type="text" maxlength="40" spellcheck="false" value="' + esc(node.name) + '"></label>',
      buttons: [
        { label: "Cancel" },
        {
          label: "Rename",
          primary: true,
          onClick: () => {
            const value = String($("stRename").value || "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 40);
            if (value) { node.name = value; renderTree(); renderProps(); renderGui(); markDirty(); }
          },
        },
      ],
    });
    setTimeout(() => { const input = $("stRename"); if (input) { input.focus(); input.select(); } }, 30);
  }

  function renameContainer(c) {
    if (!c) return;
    StudioUI.dialog({
      title: "Rename " + c.class,
      body: '<label class="rsField">Name<input id="stRenameC" type="text" maxlength="40" spellcheck="false" value="' + esc(c.name) + '"></label>',
      buttons: [
        { label: "Cancel" },
        {
          label: "Rename",
          primary: true,
          onClick: () => {
            const value = String($("stRenameC").value || "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 40);
            if (value) { c.name = value; renderTree(); renderProps(); markDirty(); }
          },
        },
      ],
    });
    setTimeout(() => { const input = $("stRenameC"); if (input) { input.focus(); input.select(); } }, 30);
  }

  function renamePrompt(pr) {
    if (!pr) return;
    StudioUI.dialog({
      title: "Rename ProximityPrompt",
      body: '<label class="rsField">Name<input id="stRenameP" type="text" maxlength="40" spellcheck="false" value="' + esc(pr.name) + '"></label>',
      buttons: [
        { label: "Cancel" },
        {
          label: "Rename",
          primary: true,
          onClick: () => {
            const value = String($("stRenameP").value || "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 40);
            if (value) { pr.name = value; renderTree(); renderProps(); markDirty(); }
          },
        },
      ],
    });
    setTimeout(() => { const input = $("stRenameP"); if (input) { input.focus(); input.select(); } }, 30);
  }

  function renameLight(light) {
    if (!light) return;
    StudioUI.dialog({
      title: "Rename " + light.class,
      body: '<label class="rsField">Name<input id="stRenameL" type="text" maxlength="40" spellcheck="false" value="' + esc(light.name) + '"></label>',
      buttons: [
        { label: "Cancel" },
        {
          label: "Rename",
          primary: true,
          onClick: () => {
            const value = String($("stRenameL").value || "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 40);
            if (value) { light.name = value; renderTree(); renderProps(); markDirty(); }
          },
        },
      ],
    });
    setTimeout(() => { const input = $("stRenameL"); if (input) { input.focus(); input.select(); } }, 30);
  }

  /* ---- right-click context menu ---- */
  let ctxTarget = null;
  function closeContextMenu() {
    const menu = $("stContextMenu");
    if (menu) menu.hidden = true;
    ctxTarget = null;
  }

  function canInsertInto(target) { return !!target && target.kind !== "block"; }

  function openContextMenu(x, y, target) {
    const menu = $("stContextMenu");
    if (!menu) return;
    ctxTarget = target;
    const item = (label, cmd, enabled, hint) =>
      '<button type="button" class="stCtxItem" data-cmd="' + cmd + '"' + (enabled ? "" : " disabled") + "><span class=\"stCtxLabel\">" + label + "</span>" +
      (hint ? "<kbd>" + hint + "</kbd>" : "") + "</button>";
    if (target.kind === "block") {
      const entry = scriptEdit && selectedBlock ? findBlockEntry(scriptEdit.blocks || [], selectedBlock.id) : null;
      let html = item("Copy", "blk-copy", !!entry, "Ctrl+C")
        + item("Cut", "blk-cut", !!entry, "Ctrl+X")
        + item("Paste after", "blk-paste", !!blockClip, "Ctrl+V")
        + item("Duplicate", "blk-dup", !!entry, "Ctrl+D")
        + '<div class="stCtxSep"></div>'
        + item("Move up", "blk-up", !!entry && entry.index > 0, "Alt+↑")
        + item("Move down", "blk-down", !!entry && entry.index < entry.list.length - 1, "Alt+↓")
        + '<div class="stCtxSep"></div>'
        + item("Delete", "blk-del", !!entry, "Del");
      menu.innerHTML = html;
      menu.hidden = false;
      const w = menu.offsetWidth, h = menu.offsetHeight;
      menu.style.left = Math.min(window.innerWidth - w - 8, Math.max(8, x)) + "px";
      menu.style.top = Math.min(window.innerHeight - h - 8, Math.max(8, y)) + "px";
      return;
    }
    const editable = target.kind !== "service";
    const isContainer = target.kind === "container" || target.kind === "prompt" || target.kind === "light";
    let html = "";
    if (canInsertInto(target)) html += item("Insert Object", "insert", true, "");
    if (html) html += '<div class="stCtxSep"></div>';
    html += item("Copy", "copy", editable, "Ctrl+C");
    html += item("Cut", "cut", editable, "Ctrl+X");
    html += item("Paste Into", "paste", !!clip, "Ctrl+V");
    html += item("Duplicate", "duplicate", editable, "Ctrl+D");
    if (target.kind === "gui" || isContainer || target.kind === "prompt") html += item("Rename", "rename", true, "F2");
    if (target.kind === "gui" && isScript(target.node)) {
      html += '<div class="stCtxSep"></div>';
      html += item(target.node.plugin && target.node.plugin.id ? "Publish plugin" : "Make plugin", "plugin-publish", true, "");
      html += item("Test plugin", "plugin-test", true, "");
    }
    html += '<div class="stCtxSep"></div>';
    html += item("Delete", "delete", editable, "Del");
    menu.innerHTML = html;
    menu.hidden = false;
    const w = menu.offsetWidth, h = menu.offsetHeight;
    menu.style.left = Math.min(window.innerWidth - w - 8, Math.max(8, x)) + "px";
    menu.style.top = Math.min(window.innerHeight - h - 8, Math.max(8, y)) + "px";
  }

  function runContextCommand(cmd, target) {
    if (!target) return;
    if (target.kind === "block") {
      if (cmd === "blk-copy") copyBlockSelection(false);
      else if (cmd === "blk-cut") copyBlockSelection(true);
      else if (cmd === "blk-paste") pasteBlockSelection();
      else if (cmd === "blk-dup") duplicateSelectedBlock();
      else if (cmd === "blk-up") moveSelectedBlock(-1);
      else if (cmd === "blk-down") moveSelectedBlock(1);
      else if (cmd === "blk-del") deleteSelectedBlock();
      return;
    }
    if (cmd === "insert") { openInsertMenu(target.el || $("stTree"), {kind:"instance",id:targetParentId(target)});return; }
    if (cmd === "copy") { copySelected(); return; }
    if (cmd === "cut") { cutSelected(); return; }
    if (cmd === "paste") { pasteClip({id:targetParentId(target)}); return; }
    if (cmd === "duplicate") { duplicateSelected(); return; }
    if (cmd === "rename") {
      if (target.kind === "container") renameContainer(target.node);
      else if (target.kind === "prompt") renamePrompt(target.node);
      else if (target.kind === "light") renameLight(target.node);
      else if (target.node) renameGui(target.node);
      return;
    }
    if (cmd === "plugin-publish") {
      if (window.StudioPlugins && target.node) StudioPlugins.publishScript(target.node);
      return;
    }
    if (cmd === "plugin-test") {
      if (window.StudioPlugins && target.node) StudioPlugins.testScript(target.node);
      return;
    }
    if (cmd === "delete") { deleteSelected(); return; }
  }

  function syncEditMenu() {
    const btn = act => document.querySelector('#stDropEdit [data-act="' + act + '"]');
    const canEdit = !!game && !playing;
    const set = (act, on) => { const b = btn(act); if (b) b.disabled = !on; };
    set("undo", canEdit && (window.StudioTeam?.isActive() ? StudioTeam.canUndo() : undoStack.length > 0));
    set("redo", canEdit && (window.StudioTeam?.isActive() ? StudioTeam.canRedo() : redoStack.length > 0));
    const canCopy = selectedInstanceIds().length > 0;
    set("cut", canEdit && canCopy);
    set("copy", canEdit && canCopy);
    set("paste", canEdit && !!clip);
  }

  /* =====================================================================
     explorer: services + GUI objects (Roblox-style)
     ===================================================================== */
  const SERVICE_ROWS = [
    { key: "workspace", name: "Workspace" },
    { key: "serverScriptService", name: "ServerScriptService" },
    { key: "replicatedStorage", name: "ReplicatedStorage" },
    { key: "starterGui", name: "StarterGUI" },
    { key: "lighting", name: "Lighting" },
  ];
  const FOLDER_ICON = '<svg class="rsTreeIco" viewBox="0 0 24 24"><path d="M3 6h7l2 2h9v11H3z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>';
  const PART_ICON = '<svg class="rsTreeIco" viewBox="0 0 24 24"><path d="M4 9h16v10H4zM4 9l3-3h10l3 3" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>';
  const PROMPT_ICON = '<svg class="rsTreeIco" viewBox="0 0 24 24"><rect x="3" y="6" width="18" height="12" rx="3" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M7 10h10M7 14h6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>';
  const LIGHT_ICON = '<svg class="rsTreeIco" viewBox="0 0 24 24"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.6.5.9 1.2.9 2h5.4c0-.8.3-1.5.9-2A6 6 0 0 0 12 3z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const LIGHT_CLASSES = ["PointLight", "SpotLight", "SurfaceLight"];
  const LIGHT_FACES = ["Front", "Back", "Left", "Right", "Top", "Bottom"];
  const LIGHT_DEFAULTS = {
    PointLight: { color: "#ffffff", brightness: 2, range: 20, angle: 90, face: "Top" },
    SpotLight: { color: "#ffffff", brightness: 3, range: 30, angle: 90, face: "Front" },
    SurfaceLight: { color: "#ffffff", brightness: 2, range: 20, angle: 120, face: "Front" },
  };
  const STUDIO_LIGHTS = new Map();
  const GUI_ICON = {
    ScreenGui: '<svg class="rsTreeIco" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M3 8h18" stroke="currentColor" stroke-width="1.7"/></svg>',
    Frame: '<svg class="rsTreeIco" viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="14" fill="none" stroke="currentColor" stroke-width="1.7"/></svg>',
    ScrollingFrame: '<svg class="rsTreeIco" viewBox="0 0 24 24"><rect x="4" y="4" width="13" height="16" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M20 6v12M18 8l2-2 2 2M18 16l2 2 2-2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    TextLabel: '<svg class="rsTreeIco" viewBox="0 0 24 24"><rect x="3" y="7" width="18" height="10" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M7 10.5h10M7 13.5h6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
    TextBox: '<svg class="rsTreeIco" viewBox="0 0 24 24"><rect x="3" y="6" width="18" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M7 10h8M7 14h5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path d="M17 9v6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
    TextButton: '<svg class="rsTreeIco" viewBox="0 0 24 24"><rect x="3" y="7" width="18" height="10" rx="2" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M8 12h8" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
    ImageLabel: '<svg class="rsTreeIco" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" fill="none" stroke="currentColor" stroke-width="1.7"/><circle cx="8.5" cy="9.5" r="1.6" fill="currentColor"/><path d="M4 17l5-5 4 4 3-3 4 4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>',
    ImageButton: '<svg class="rsTreeIco" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="1.7"/><circle cx="8.5" cy="9.5" r="1.4" fill="currentColor"/><path d="M4 17l5-5 4 4 3-3 4 4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>',
    UICorner: '<svg class="rsTreeIco" viewBox="0 0 24 24"><path d="M4 20V10a6 6 0 0 1 6-6h10" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    UIStroke: '<svg class="rsTreeIco" viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="3" fill="none" stroke="currentColor" stroke-width="2.4"/></svg>',
    UIGradient: '<svg class="rsTreeIco" viewBox="0 0 24 24"><defs><linearGradient id="ggi" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="currentColor"/><stop offset="1" stop-color="currentColor" stop-opacity=".15"/></linearGradient></defs><rect x="4" y="4" width="16" height="16" rx="2" fill="url(#ggi)"/></svg>',
    UIAspectRatioConstraint: '<svg class="rsTreeIco" viewBox="0 0 24 24"><rect x="4" y="6" width="16" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M8 10h8M8 14h8" stroke="currentColor" stroke-width="1.4"/></svg>',
    UIScale: '<svg class="rsTreeIco" viewBox="0 0 24 24"><path d="M9 4H4v5M15 20h5v-5M4 9l6-6M20 15l-6 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    UIPadding: '<svg class="rsTreeIco" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.4" stroke-dasharray="3 2"/><rect x="7" y="7" width="10" height="10" fill="none" stroke="currentColor" stroke-width="1.7"/></svg>',
    UIListLayout: '<svg class="rsTreeIco" viewBox="0 0 24 24"><path d="M4 6h16M4 12h16M4 18h16" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    UIGridLayout: '<svg class="rsTreeIco" viewBox="0 0 24 24"><path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z" fill="none" stroke="currentColor" stroke-width="1.7"/></svg>',
    Folder: '<svg class="rsTreeIco" viewBox="0 0 24 24"><path d="M3 6h7l2 2h9v11H3z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>',
    Model: '<svg class="rsTreeIco" viewBox="0 0 24 24"><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M4 7.5l8 4.5 8-4.5M12 12v9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>',
    Script: '<svg class="rsTreeIco" viewBox="0 0 24 24"><path d="M6 4h9l4 4v12H6z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M9 12l2 2-2 2M13 16h3" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
    LocalScript: '<svg class="rsTreeIco" viewBox="0 0 24 24"><path d="M6 4h9l4 4v12H6z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M9 11l-2 2 2 2M13 15l2-2-2-2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  };

  for(const cls of JointObjects.classes)GUI_ICON[cls]='<svg class="rsTreeIco" viewBox="0 0 24 24"><rect x="3" y="4" width="7" height="7" rx="1" fill="none" stroke="currentColor" stroke-width="1.7"/><rect x="14" y="13" width="7" height="7" rx="1" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M8 9l8 6M10 7h6v6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>';
  let selGui = null, selService = null, guiSeq = 0, guiDrag = null, insertTarget = null;
  let selContainer = null, containerSeq = 0, selPrompt = null, promptSeq = 0;
  let selLight = null, lightSeq = 0;
  const expanded = { workspace: true, replicatedStorage: true, starterGui: true, serverScriptService:true, lighting:true };

  function ensureGui() {
    if (!game || !game.map) return;
    if (!Array.isArray(game.map.gui)) game.map.gui = [];
    if (!Array.isArray(game.map.replicatedStorage)) game.map.replicatedStorage = [];
    if (!Array.isArray(game.map.workspaceScripts)) game.map.workspaceScripts = [];
    if (!Array.isArray(game.map.containers)) game.map.containers = [];
    if (!Array.isArray(game.map.prompts)) game.map.prompts = [];
    if (!Array.isArray(game.map.lights)) game.map.lights = [];
    if (!game.map.vars || typeof game.map.vars !== "object" || Array.isArray(game.map.vars)) game.map.vars = {};
    for (const list of [game.map.gui, game.map.replicatedStorage, game.map.workspaceScripts]) migrateScriptVars(list);
  }

  function migrateScriptVars(list) {
    for (const node of list || []) {
      if (Array.isArray(node.vars)) {
        for (const name of node.vars) if (!(name in game.map.vars)) game.map.vars[name] = "0";
        delete node.vars;
      }
      if (node.children) migrateScriptVars(node.children);
    }
  }

  const SCRIPT_CLASSES = ["Script", "LocalScript"];
  const isScript = node => !!node && SCRIPT_CLASSES.includes(node.class);
  const UI_MODIFIERS = ["UICorner", "UIStroke", "UIGradient", "UIAspectRatioConstraint", "UIScale", "UIPadding", "UIListLayout", "UIGridLayout"];
  const GUI_DESIGN_W = 1920, GUI_DESIGN_H = 1080;
  const isUIModifier = node => !!node && UI_MODIFIERS.includes(node.class);
  const uiMod = (node, cls) => ((node && node.children) || []).find(child => child.class === cls);

  function guiDefaults(cls) {
    if (JointObjects.classes.includes(cls)) return JointObjects.defaults(cls);
    if (SCRIPT_CLASSES.includes(cls)) return {};
    const base = {
      Position: [0, 0, 0, 0], Size: [0, 200, 0, 100], AnchorPoint: [0, 0], Rotation: 0,
      BackgroundColor3: "#a3a2a5", BackgroundTransparency: 0,
      BorderSizePixel: 1, BorderColor3: "#1b2a35",
      Visible: true, ZIndex: 1, ClipsDescendants: false,
      ScaleChildren: true,
      ChildScaleMode: "Fit",
    };
    if (cls === "ScreenGui") {
      return { Enabled: true, DisplayOrder: 0, IgnoreGuiInset: false, ResetOnSpawn: true, ZIndexBehavior: "Sibling", ClipToDeviceSafeArea: true, AutoScale: "Fit" };
    }
    if (cls === "Folder") {
      return { Enabled: true };
    }
    if (UI_MODIFIERS.includes(cls)) {
      if (cls === "UICorner") return { CornerRadius: 8 };
      if (cls === "UIStroke") return { Color: "#1b2a35", Thickness: 2, Transparency: 0 };
      if (cls === "UIGradient") return { Color1: "#ffbf2f", Color2: "#e5534b", Rotation: 90, Transparency: 0 };
      if (cls === "UIAspectRatioConstraint") return { AspectRatio: 1.5, DominantAxis: "Width" };
      if (cls === "UIScale") return { Scale: 1 };
      if (cls === "UIPadding") return { PaddingTop: 8, PaddingBottom: 8, PaddingLeft: 8, PaddingRight: 8 };
      if (cls === "UIListLayout") return { FillDirection: "Vertical", Padding: 8, HorizontalAlignment: "Left", VerticalAlignment: "Top" };
      if (cls === "UIGridLayout") return { CellSizeX: 64, CellSizeY: 64, PaddingX: 8, PaddingY: 8, FillDirection: "Horizontal" };
    }
    if (cls === "ScrollingFrame") {
      return Object.assign(base, {
        Size: [0, 320, 0, 240], BackgroundColor3: "#1a1a1a", BackgroundTransparency: 0.15,
        ClipsDescendants: true, CanvasSize: [0, 0, 0, 480], CanvasPosition: [0, 0, 0, 0],
        ScrollBarThickness: 8, ScrollBarImageColor3: "#8a8a8a", ScrollingDirection: "Y",
      });
    }
    if (cls === "TextLabel" || cls === "TextButton") {
      return Object.assign(base, {
        Size: [0, 200, 0, 50],
        Text: cls === "TextButton" ? "Button" : "TextLabel",
        TextColor3: "#000000", TextSize: 14, Font: "SourceSans",
        TextScaled: false, TextWrapped: false, TextXAlignment: "Center", TextYAlignment: "Center",
        RichText: false, LineHeight: 1, TextTransparency: 0,
        TextStrokeTransparency: 1, TextStrokeColor3: "#000000",
      });
    }
    if (cls === "TextBox") {
      return Object.assign(base, {
        Size: [0, 260, 0, 34], BackgroundColor3: "#151515", BorderSizePixel: 1, BorderColor3: "#3a3a3a",
        Text: "", PlaceholderText: "Search", TextColor3: "#e6e6e6", TextSize: 14, Font: "SourceSans",
        TextScaled: false, TextWrapped: false, TextXAlignment: "Left", TextYAlignment: "Center",
        ClearTextOnFocus: false, LineHeight: 1, TextTransparency: 0,
        TextStrokeTransparency: 1, TextStrokeColor3: "#000000",
      });
    }
    if (cls === "ImageLabel" || cls === "ImageButton") {
      return Object.assign(base, {
        Size: [0, 200, 0, 200], BackgroundTransparency: 1,
        Image: "", ImageColor3: "#ffffff", ImageTransparency: 0, ScaleType: "Stretch",
      });
    }
    return base;
  }

  function newGuiNode(cls, siblings) {
    ensureGui();
    let n = 0, name = cls;
    const taken = new Set((siblings || []).map(child => child.name));
    while (taken.has(name)) { n++; name = cls + n; }
    const node = {
      id: "ui" + (++guiSeq) + Math.random().toString(36).slice(2, 6),
      class: cls, name, props: guiDefaults(cls), children: [],
    };
    if (SCRIPT_CLASSES.includes(cls)) { node.blocks = []; node.code = ""; node.mode = "blocks"; }
    return node;
  }

  function findNode(id) { return findAnyNode(id); }

  function listKeyOf(node) {
    const service = InstanceTree.read(game.map).service(node.id);
    return service === "replicatedStorage" ? "replicatedStorage" : service === "starterGui" ? "gui" : "workspaceScripts";
  }

  function listByKey(key) {
    ensureGui();
    if (key === "workspaceScripts") return game.map.workspaceScripts;
    if (key === "replicatedStorage") return game.map.replicatedStorage;
    return game.map.gui;
  }

  function guiFind(id, list, parent) {
    for (const node of list || []) {
      if (node.id === id) return { node, parent: parent || null };
      const hit = guiFind(id, node.children, node);
      if (hit) return hit;
    }
    return null;
  }



  function removeGui(node) { if(node)removeInstances([node.id]); }

  function GUI_ROOTS() { ensureGui(); return game.map.gui; }



  /* ---- explorer drag & drop (scripts and UI between services, folders and parts) ---- */
  let treeDrag = null;

  function findAnyNode(id) {
    ensureGui();
    function walk(list,parent,key) { for (let index=0; index<(list||[]).length; index++) { const node=list[index]; if(node.id===id)return {node,parent,list,index,key}; const hit=walk(node.children,node,key); if(hit)return hit; } return null; }
    for (const key of ["gui","workspaceScripts","replicatedStorage"]) { const hit=walk(game.map[key],null,key);if(hit)return hit; }
    return null;
  }

  function treeDropTarget(row) {
    if (!row) return null;
    if (row.dataset.light) return {kind:"instance",id:row.dataset.light,el:row};
    if (row.dataset.prompt) return {kind:"instance",id:row.dataset.prompt,el:row};
    if (row.dataset.part) {
      const part = parts.find(p => p.key === row.dataset.part);
      return part ? { kind: "part", part, el: row } : null;
    }
    if (row.dataset.container) {
      const c = containerById(row.dataset.container);
      return c ? { kind: "container", node: c, el: row } : null;
    }
    if (row.dataset.gui) {
      const hit = findAnyNode(row.dataset.gui);
      return hit ? { kind: "gui", node: hit.node, el: row } : null;
    }
    if (row.dataset.service) return { kind: "service", key: row.dataset.service, el: row };
    return null;
  }

  function containerDescendant(ancestor, c) {
    let cur = c && (c.parent || "");
    const seen = new Set();
    while (cur && !seen.has(cur)) {
      if (cur === ancestor.id) return true;
      seen.add(cur);
      const p = containerById(cur);
      cur = p ? (p.parent || "") : "";
    }
    return false;
  }

  function targetParentId(target) {
    if (!target) return selGui?.id || selContainer?.id || selected?.row[16] || selLight?.id || selPrompt?.id || selService || "workspace";
    if (target.kind === "service") return target.key;
    if (InstanceTree.roots.includes(target.kind)) return target.kind;
    if (target.kind === "part") return target.part.row[16];
    return target.node?.id || target.id || "workspace";
  }
  function dragIds(drag) {
    if(drag.kind==="instances")return drag.ids;
    if (drag.kind === "gui" || drag.kind === "container" || drag.kind === "light" || drag.kind === "prompt") return [drag.id];
    return (drag.kind === "parts" ? drag.ids : [drag.id]).map(key => parts.find(p => p.key === key)?.row[16]).filter(Boolean);
  }
  function canDropDrag(drag, target) {
    if (!drag || !target) return false;
    const g = InstanceTree.read(game.map), parent = targetParentId(target), ids = dragIds(drag);
    return ids.length > 0 && ids.every(id => g.entries.has(id) && id !== parent && !g.descendants(id).some(e => e.id === parent));
  }
  function syncInstanceParents() { for (const p of parts) p.parentId = p.row[15] || ""; }
  function applyDropDrag(drag, target) {
    if (!canDropDrag(drag, target)) return false;
    structuralCommit();
    const parent = targetParentId(target);
    for (const id of dragIds(drag)) InstanceTree.reparent(game.map, id, parent);
    syncInstanceParents(); expanded[parent] = true;
    refreshStudioLights(); renderTree(); renderGui(); renderProps(); markDirty(); structuralCommit(); return true;
  }

  function endTreeDrag() {
    treeDrag = null;
    document.body.classList.remove("treeDragging");
    for (const el of document.querySelectorAll("#stTree .dragging, #stTree .dropInto")) el.classList.remove("dragging", "dropInto");
  }

  /* ---- GUI rendering (2D overlay over the viewport) ---- */
  function toPx(udim, total) { return (Number(udim[0]) || 0) * total + (Number(udim[1]) || 0); }

  function hexToRgba(hex, transparency) {    const h = /^#?([0-9a-f]{6})$/i.exec(String(hex || "#000000"));
    const n = parseInt(h ? h[1] : "000000", 16);
    const a = Math.max(0, Math.min(1, 1 - (Number(transparency) || 0)));
    return "rgba(" + ((n >> 16) & 255) + "," + ((n >> 8) & 255) + "," + (n & 255) + "," + a.toFixed(3) + ")";
  }

  function guiFontStack(font) {
    if (font === "Legacy") return "Arial, Helvetica, sans-serif";
    if (font === "Code") return "Consolas, ui-monospace, monospace";
    if (font === "Fantasy") return "Georgia, serif";
    return '"Inter", system-ui, -apple-system, "Segoe UI", sans-serif';
  }

  function guiImageUrl(url) {
    return ImageAssets.source(url);
  }

  function buildGuiNode(node, parentW, parentH) {
    if (isScript(node) || isUIModifier(node)) return document.createDocumentFragment();
    if (node.class === "Folder") {
      const frag = document.createDocumentFragment();
      for (const child of node.children || []) frag.appendChild(buildGuiNode(child, parentW, parentH));
      return frag;
    }
    if (node.class === "ScreenGui") {
      const screen = document.createElement("div");
      screen.className = "stGuiScreen" + ((objectSelection.has(node.id)||selGui?.id === node.id) ? " isSel" : "");
      screen.dataset.gui = node.id;
      screen.style.display = node.props.Enabled === false ? "none" : "";
      screen.style.zIndex = String(300 + (Number(node.props.DisplayOrder) || 0));
      const inset = node.props.IgnoreGuiInset ? 0 : 36;
      const availH = Math.max(1, parentH - inset);
      screen.style.top = inset + "px";
      const mode = node.props.AutoScale || "Fit";
      if (mode !== "Off") {
        const scale = mode === "Fill"
          ? Math.max(parentW / GUI_DESIGN_W, availH / GUI_DESIGN_H)
          : Math.min(parentW / GUI_DESIGN_W, availH / GUI_DESIGN_H);
        screen.style.left = "0";
        screen.style.right = "auto";
        screen.style.bottom = "auto";
        screen.style.width = parentW + "px";
        screen.style.height = availH + "px";
        screen.style.overflow = "hidden";
        const inner = document.createElement("div");
        inner.className = "stGuiAuto";
        inner.dataset.guiScale = String(scale);
        inner.style.cssText = "position:absolute;left:" + ((parentW - GUI_DESIGN_W * scale) / 2) + "px;top:" +
          ((availH - GUI_DESIGN_H * scale) / 2) + "px;width:" + GUI_DESIGN_W + "px;height:" + GUI_DESIGN_H +
          "px;transform-origin:0 0;transform:scale(" + scale.toFixed(5) + ");";
        screen.appendChild(inner);
        if ((objectSelection.has(node.id)||selGui?.id === node.id)) inner.appendChild(guiTag(node));
        for (const child of node.children || []) if (!isUIModifier(child)) inner.appendChild(buildGuiNode(child, GUI_DESIGN_W, GUI_DESIGN_H));
        return screen;
      }
      if ((objectSelection.has(node.id)||selGui?.id === node.id)) screen.appendChild(guiTag(node));
      for (const child of node.children || []) if (!isUIModifier(child)) screen.appendChild(buildGuiNode(child, parentW, availH));
      return screen;
    }
    const el = document.createElement("div");
    el.className = "stGui stGui-" + node.class + ((objectSelection.has(node.id)||selGui?.id === node.id) ? " isSel" : "");
    el.dataset.gui = node.id;
    el.dataset.parentWidth = String(parentW);
    el.dataset.parentHeight = String(parentH);
    const p = node.props;
    let width = Math.max(1, toPx(p.Size, parentW));
    let height = Math.max(1, toPx(p.Size.slice(2), parentH));
    const aspect = uiMod(node, "UIAspectRatioConstraint");
    if (aspect) {
      const ar = Math.max(0.05, Number(aspect.props.AspectRatio) || 1);
      if (aspect.props.DominantAxis === "Height") width = Math.max(1, height * ar);
      else height = Math.max(1, width / ar);
    }
    const left = toPx(p.Position, parentW);
    const top = toPx(p.Position.slice(2), parentH);
    el.style.left = left + "px";
    el.style.top = top + "px";
    el.style.width = width + "px";
    el.style.height = height + "px";
    const gradient = uiMod(node, "UIGradient");
    if (gradient) {
      const gt = Math.min(1, (Number(p.BackgroundTransparency) || 0) + (Number(gradient.props.Transparency) || 0));
      el.style.background = "linear-gradient(" + (Number(gradient.props.Rotation) || 0) + "deg, " +
        hexToRgba(gradient.props.Color1, gt) + ", " +
        hexToRgba(gradient.props.Color2, gt) + ")";
    } else {
      el.style.background = hexToRgba(p.BackgroundColor3, p.BackgroundTransparency);
    }
    const corner = uiMod(node, "UICorner");
    if (corner) el.style.borderRadius = Math.max(0, Number(corner.props.CornerRadius) || 0) + "px";
    const stroke = uiMod(node, "UIStroke");
    const strokeColor = stroke ? hexToRgba(stroke.props.Color, stroke.props.Transparency) : "";
    el.style.border = (Number(p.BorderSizePixel) || 0) + "px solid " + (Number(p.BorderSizePixel) ? String(p.BorderColor3 || "#1b2a35") : "transparent");
    if (stroke && Number(stroke.props.Thickness) > 0) el.style.boxShadow = "inset 0 0 0 " + Number(stroke.props.Thickness) + "px " + strokeColor;
    el.style.visibility = p.Visible === false ? "hidden" : "";
    el.style.zIndex = String(Number(p.ZIndex) || 0);
    el.style.overflow = p.ClipsDescendants ? "hidden" : "visible";
    const scale = uiMod(node, "UIScale");
    const scaleVal = scale ? Math.max(0.05, Number(scale.props.Scale) || 1) : 1;
    el.style.transformOrigin = ((Number(p.AnchorPoint[0]) || 0) * 100) + "% " + ((Number(p.AnchorPoint[1]) || 0) * 100) + "%";
    el.style.transform = "translate(" + (-(Number(p.AnchorPoint[0]) || 0) * 100) + "%," + (-(Number(p.AnchorPoint[1]) || 0) * 100) + "%)" +
      (Number(p.Rotation) ? " rotate(" + Number(p.Rotation) + "deg)" : "") + (scaleVal !== 1 ? " scale(" + scaleVal + ")" : "");
    if (node.class === "TextLabel" || node.class === "TextButton") {
      const text = String(p.Text == null ? "" : p.Text);
      el.textContent = text;
      el.style.color = hexToRgba(p.TextColor3, p.TextTransparency);
      el.style.justifyContent = p.TextXAlignment === "Left" ? "flex-start" : p.TextXAlignment === "Right" ? "flex-end" : "center";
      el.style.alignItems = p.TextYAlignment === "Top" ? "flex-start" : p.TextYAlignment === "Bottom" ? "flex-end" : "center";
      el.style.textAlign = p.TextXAlignment === "Left" ? "left" : p.TextXAlignment === "Right" ? "right" : "center";
      el.style.whiteSpace = p.TextWrapped || p.TextScaled ? "pre-wrap" : "pre";
      el.style.fontFamily = guiFontStack(p.Font);
      el.style.lineHeight = String(Number(p.LineHeight) || 1);
      if (p.TextScaled) {
        const byHeight = height * 0.62;
        const byWidth = width / Math.max(1, text.length * 0.52);
        el.style.fontSize = Math.max(4, Math.min(byHeight, byWidth)) + "px";
      } else {
        el.style.fontSize = Math.max(1, Number(p.TextSize) || 14) + "px";
      }
      if (Number(p.TextStrokeTransparency) < 1) {
        el.style.webkitTextStroke = "1px " + hexToRgba(p.TextStrokeColor3, p.TextStrokeTransparency);
      }
      if (stroke && Number(stroke.props.Thickness) > 0) {
        el.style.webkitTextStroke = Math.max(1, Number(stroke.props.Thickness) / 2) + "px " + strokeColor;
      }
    }
    if (node.class === "TextBox") {
      const input = document.createElement("input");
      input.type = "text";
      input.dataset.guiinput = "1";
      input.tabIndex = -1;
      input.value = String(p.Text == null ? "" : p.Text);
      input.placeholder = String(p.PlaceholderText == null ? "" : p.PlaceholderText);
      const sample = String(p.Text || p.PlaceholderText || "");
      const fontSize = p.TextScaled
        ? Math.max(4, Math.min(height * 0.6, width / Math.max(1, sample.length * 0.52)))
        : Math.max(1, Number(p.TextSize) || 14);
      input.style.cssText = "position:absolute;inset:0;width:100%;height:100%;box-sizing:border-box;" +
        "padding:0 9px;border:0;outline:none;background:transparent;pointer-events:none;" +
        "color:" + hexToRgba(p.TextColor3, p.TextTransparency) + ";" +
        "font-family:" + guiFontStack(p.Font) + ";" +
        "font-size:" + fontSize + "px;" +
        "text-align:" + (p.TextXAlignment === "Left" ? "left" : p.TextXAlignment === "Right" ? "right" : "center") + ";";
      el.appendChild(input);
    }
    if (node.class === "ImageLabel" || node.class === "ImageButton") {
      const src = guiImageUrl(p.Image);
      if (src) {
        const img = document.createElement("img");
        img.src = src;
        img.alt = "";
        img.draggable = false;
        img.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;object-fit:" +
          (p.ScaleType === "Fit" ? "contain" : "fill") + ";opacity:" + (1 - (Number(p.ImageTransparency) || 0));
        el.appendChild(img);
      }
    }
    const childReference = TriancleUIScaling.reference(node, width, height, true);
    const padM = uiMod(node, "UIPadding");
    let host = el, childW = width, childH = height;
    let referenceW = childReference ? childReference[0] : width, referenceH = childReference ? childReference[1] : height;
    if (padM && node.class !== "ScrollingFrame") {
      const pt = Math.max(0, Number(padM.props.PaddingTop) || 0), pb = Math.max(0, Number(padM.props.PaddingBottom) || 0);
      const pl = Math.max(0, Number(padM.props.PaddingLeft) || 0), pr = Math.max(0, Number(padM.props.PaddingRight) || 0);
      if (node.class === "TextLabel" || node.class === "TextButton") el.style.padding = pt + "px " + pr + "px " + pb + "px " + pl + "px";
      host = document.createElement("div");
      host.className = "stGuiContent";
      host.style.cssText = "position:absolute;left:" + pl + "px;top:" + pt + "px;right:" + pr + "px;bottom:" + pb + "px;";
      el.appendChild(host);
      childW = Math.max(1, width - pl - pr);
      childH = Math.max(1, height - pt - pb);
      referenceW = Math.max(1, referenceW - pl - pr);
      referenceH = Math.max(1, referenceH - pt - pb);
    }
    if (node.class === "ScrollingFrame") {
      el.style.overflow = "visible";
      const scroller = document.createElement("div");
      scroller.className = "stGuiScroll";
      const dir = p.ScrollingDirection || "Y";
      scroller.style.overflowY = dir === "X" ? "hidden" : "auto";
      scroller.style.overflowX = dir === "Y" ? "hidden" : "auto";
      const canvas = document.createElement("div");
      canvas.className = "stGuiScrollCanvas";
      const fit = childReference ? TriancleUIScaling.transform(node, referenceW, referenceH, width, height, false) : { scaleX: 1, scaleY: 1 };
      const sx = fit.scaleX, sy = fit.scaleY;
      const cw = Math.max(referenceW, Math.max(1, toPx(p.CanvasSize, referenceW)));
      const ch = Math.max(referenceH, Math.max(1, toPx(p.CanvasSize.slice(2), referenceH)));
      canvas.style.width = cw * sx + "px";
      canvas.style.height = ch * sy + "px";
      if (childReference) canvas.style.overflow = "hidden";
      scroller.appendChild(canvas);
      el.appendChild(scroller);
      el.style.setProperty("--sb", Math.max(0, Number(p.ScrollBarThickness) || 8) + "px");
      el.style.setProperty("--sbc", p.ScrollBarImageColor3 || "#8a8a8a");
      queueMicrotask(() => {
        if (!scroller.isConnected) return;
        scroller.scrollLeft = Math.max(0, toPx(p.CanvasPosition || [0,0,0,0], referenceW) * sx);
        scroller.scrollTop = Math.max(0, toPx((p.CanvasPosition || [0,0,0,0]).slice(2), referenceH) * sy);
      });
      host = childReference ? TriancleUIScaling.canvas(canvas, cw, ch, sx, sy, "stGuiChildCanvas") : canvas;
      childW = cw;
      childH = ch;
    } else if (childReference) {
      const fit = TriancleUIScaling.transform(node, referenceW, referenceH, childW, childH);
      host = TriancleUIScaling.canvas(host, referenceW, referenceH, fit.scaleX, fit.scaleY, "stGuiChildCanvas", fit.left, fit.top);
      childW = referenceW; childH = referenceH;
    }
    for (const child of node.children || []) {
      if (isUIModifier(child)) continue;
      host.appendChild(buildGuiNode(child, childW, childH));
    }
    const list = uiMod(node, "UIListLayout"), grid = uiMod(node, "UIGridLayout");
    if (list || grid) layoutGuiChildren(host, childW, childH, list, grid);
    if ((objectSelection.has(node.id)||selGui?.id === node.id)) {
      el.appendChild(guiTag(node));
      for (const dir of ["nw", "n", "ne", "e", "se", "s", "sw", "w"]) {
        const handle = document.createElement("span");
        handle.className = "stGuiHandle stGuiHandle-" + dir;
        handle.dataset.handle = dir;
        el.appendChild(handle);
      }
    }
    return el;
  }

  function layoutGuiChildren(host, width, height, list, grid) {
    const items = Array.from(host.children).filter(el => el.classList && el.classList.contains("stGui"));
    const px = el => parseFloat(el.style.width) || 1;
    const py = el => parseFloat(el.style.height) || 1;
    if (list) {
      const vertical = list.props.FillDirection !== "Horizontal";
      const gap = Math.max(0, Number(list.props.Padding) || 0);
      let cursor = 0;
      for (const el of items) {
        const w = px(el), h = py(el);
        if (vertical) {
          const x = list.props.HorizontalAlignment === "Center" ? (width - w) / 2 : list.props.HorizontalAlignment === "Right" ? width - w : 0;
          el.style.left = Math.max(0, x) + "px"; el.style.top = cursor + "px"; cursor += h + gap;
        } else {
          const y = list.props.VerticalAlignment === "Center" ? (height - h) / 2 : list.props.VerticalAlignment === "Bottom" ? height - h : 0;
          el.style.left = cursor + "px"; el.style.top = Math.max(0, y) + "px"; cursor += w + gap;
        }
      }
      return;
    }
    const cw = Math.max(1, Number(grid.props.CellSizeX) || 64), ch = Math.max(1, Number(grid.props.CellSizeY) || 64);
    const gx = Math.max(0, Number(grid.props.PaddingX) || 0), gy = Math.max(0, Number(grid.props.PaddingY) || 0);
    const cols = Math.max(1, Math.floor((width + gx) / (cw + gx)));
    const rows = Math.max(1, Math.floor((height + gy) / (ch + gy)));
    items.forEach((el, i) => {
      let col, row;
      if (grid.props.FillDirection === "Vertical") { row = i % rows; col = Math.floor(i / rows); }
      else { col = i % cols; row = Math.floor(i / cols); }
      el.style.width = cw + "px"; el.style.height = ch + "px";
      el.style.left = (col * (cw + gx)) + "px";
      el.style.top = (row * (ch + gy)) + "px";
    });
  }

  function guiTag(node) {
    const tag = document.createElement("span");
    tag.className = "stGuiTag";
    tag.textContent = node.name;
    return tag;
  }

  const DEVICE_PRESETS = {
    desktop: { w: 1920, h: 1080 },
    tablet: { w: 1180, h: 820 },
    phone: { w: 844, h: 390 },
  };
  let devicePreview = "desktop";
  let uiPreviewOn = true;

  function setUiPreview(on) {
    uiPreviewOn = !!on;
    const item = $("stViewUiPreview");
    if (item) {
      item.textContent = (uiPreviewOn ? "✓ " : "") + "UI preview";
      item.setAttribute("aria-pressed", uiPreviewOn ? "true" : "false");
    }
    if (game && !playing) renderGui(); else updateDeviceBar();
  }  function applyDevicePreview() {
    const layer = $("stGuiLayer"), vp = $("stViewport");
    if (!layer || !vp) return;
    if (!game || devicePreview === "auto") {
      layer.classList.remove("isDevice");
      layer.style.width = ""; layer.style.height = "";
      layer.style.left = ""; layer.style.top = ""; layer.style.right = ""; layer.style.bottom = "";
      return;
    }
    const p = DEVICE_PRESETS[devicePreview] || DEVICE_PRESETS.desktop;
    const availW = Math.max(200, vp.clientWidth - 48);
    const availH = Math.max(140, vp.clientHeight - 96);
    const s = Math.min(availW / p.w, availH / p.h);
    const w = Math.max(160, Math.round(p.w * s)), h = Math.max(110, Math.round(p.h * s));
    layer.classList.add("isDevice");
    layer.style.width = w + "px";
    layer.style.height = h + "px";
    layer.style.left = Math.round((vp.clientWidth - w) / 2) + "px";
    layer.style.top = Math.round((vp.clientHeight - h) / 2) + "px";
    layer.style.right = "auto";
    layer.style.bottom = "auto";
  }

  function updateDeviceBar() {
    const bar = $("stDeviceBar");
    if (!bar) return;
    bar.hidden = !game || playing || !uiPreviewOn;
    for (const b of bar.querySelectorAll("[data-device]")) b.classList.toggle("on", b.dataset.device === devicePreview);
  }

  function renderGui() {
    const layer = $("stGuiLayer");
    if (!layer) return;
    ensureGui();
    if (!game || playing || !uiPreviewOn) { layer.hidden = true; updateDeviceBar(); return; }
    applyDevicePreview();
    layer.hidden = false;
    layer.innerHTML = "";
    const w = Math.max(1, layer.clientWidth), h = Math.max(1, layer.clientHeight);
    for (const root of InstanceTree.guiRoots(game.map)) layer.appendChild(buildGuiNode(root, w, h));
    updateDeviceBar();
  }

  /* ---- selection ---- */
  function dropSelBox() {
    for (const box of selBoxes) {
      scene.remove(box);
      box.geometry.dispose();
      box.material.dispose();
    }
    selBoxes = [];
  }

  function selectGui(id, opts) {
    if(!selectionApplying)return clickObject(id,opts||{});
    const hit = findNode(id);
    selGui = hit ? hit.node : null;
    selService = null;
    selContainer = null;
    selPrompt = null;
    selLight = null;
    if (selGui) { setPartSelection([], null); lastPartKey = null; }
    renderTree();
    renderProps();
    renderGui();
    updateGizmo();
  }

  function selectService(key) {
    objectSelection.clear();selectionAnchor=null;
    selService = key;
    selGui = null;
    selContainer = null;
    selPrompt = null;
    selLight = null;
    setPartSelection([], null);
    lastPartKey = null;
    renderTree();
    renderProps();
    renderGui();
    updateGizmo();
  }

  function selectContainer(id, opts) {
    if(!selectionApplying)return clickObject(id,opts||{});
    const c = containerById(id);
    if (!c) { clearSelection(); return; }
    selContainer = c;
    selGui = null;
    selService = null;
    selPrompt = null;
    selLight = null;
    if (c.class === "Model") {
      const list = parts.filter(p => partInContainer(p, c.id));
      setPartSelection(list, list[0] || null);
      lastPartKey = list.length ? list[0].key : null;
    } else {
      setPartSelection([], null);
      lastPartKey = null;
    }
    renderTree();
    renderProps();
    renderGui();
    updateGizmo();
    syncEditMenu();
  }

  function selectPrompt(id, opts) {
    if(!selectionApplying)return clickObject(id,opts||{});
    const pr = promptById(id);
    if (!pr) { clearSelection(); return; }
    selPrompt = pr;
    selGui = null;
    selService = null;
    selContainer = null;
    selLight = null;
    setPartSelection([], null);
    lastPartKey = null;
    renderTree();
    renderProps();
    renderGui();
    updateGizmo();
    syncEditMenu();
  }

  function selectLight(id, opts) {
    if(!selectionApplying)return clickObject(id,opts||{});
    const light = lightById(id);
    if (!light) { clearSelection(); return; }
    selLight = light;
    selGui = null;
    selService = null;
    selContainer = null;
    selPrompt = null;
    setPartSelection([], null);
    lastPartKey = null;
    renderTree();
    renderProps();
    renderGui();
    updateGizmo();
    syncEditMenu();
  }

  function partInContainer(part,id) {
    const g=InstanceTree.read(game.map);let parent=g.entries.get(part.row[16])?.parent;
    while(g.entries.has(parent)){if(parent===id)return true;parent=g.entries.get(parent).parent;}return false;
  }

  function containerParts(id) {
    const ids=new Set(InstanceTree.read(game.map).descendants(id).filter(e=>e.kind==="part").map(e=>e.id));return parts.filter(p=>ids.has(p.row[16]));
  }

  /* ---- explorer rendering ---- */
  function twisty(key, hasKids) {
    if (!hasKids) return '<span class="rsTwistyWrap"></span>';
    return '<button class="rsTwisty' + (expanded[key] ? " open" : "") + '" type="button" data-twist="' + esc(key) + '" aria-label="Expand">' +
      '<svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>';
  }

  function insertBtn(kind, id, title) {
    return '<button class="rsInsert" type="button" data-insert="' + esc(kind) + '"' + (id ? ' data-insert-id="' + esc(id) + '"' : "") + ' title="' + esc(title) + '">+</button>';
  }

  function ensureContainers() {
    if (!game || !game.map) return [];
    if (!Array.isArray(game.map.containers)) game.map.containers = [];
    return game.map.containers;
  }
  function containerById(id) { return ensureContainers().find(c => c.id === id) || null; }
  function containerName(id) { const g=InstanceTree.read(game.map),e=g.entries.get(id);return e?InstanceTree.name(e):(SERVICE_ROWS.find(s=>s.key===id)?.name||""); }
  function instanceParentName(id) { const g=InstanceTree.read(game.map);return containerName(g.entries.get(id)?.parent); }
  function ensurePrompts() {
    if (!game || !game.map) return [];
    if (!Array.isArray(game.map.prompts)) game.map.prompts = [];
    return game.map.prompts;
  }
  function promptById(id) { return ensurePrompts().find(p => p.id === id) || null; }
  function ensureLights() {
    if (!game || !game.map) return [];
    if (!Array.isArray(game.map.lights)) game.map.lights = [];
    return game.map.lights;
  }
  function lightById(id) { return ensureLights().find(l => l.id === id) || null; }
  function lightColor(value) {
    const s = String(value || "").trim();
    return new THREE.Color(/^#[0-9a-f]{6}$/i.test(s) ? s : "#ffffff");
  }
  function faceOffset(face, dist) {
    const v = new THREE.Vector3(0, 0, 1);
    if (face === "Back") v.set(0, 0, -1);
    else if (face === "Left") v.set(-1, 0, 0);
    else if (face === "Right") v.set(1, 0, 0);
    else if (face === "Top") v.set(0, 1, 0);
    else if (face === "Bottom") v.set(0, -1, 0);
    return v.multiplyScalar(dist);
  }
  function makeStudioLight(light) {
    const color = lightColor(light.color);
    const brightness = Math.max(0, Math.min(50, +light.brightness || 0));
    const range = Math.max(0.5, Math.min(2000, +light.range || 12));
    let obj;
    if (light.class === "SpotLight") {
      const angle = Math.max(5, Math.min(175, +light.angle || 90)) * Math.PI / 360;
      obj = new THREE.SpotLight(color, brightness, range, angle, 0.35, 1.1);
      obj.position.copy(faceOffset(light.face, 0.5));
      obj.target.position.copy(faceOffset(light.face, 3));
    } else if (light.class === "SurfaceLight") {
      obj = new THREE.PointLight(color, brightness * 0.8, range, 1.1);
      obj.position.copy(faceOffset(light.face, 0.55));
    } else {
      obj = new THREE.PointLight(color, brightness, range, 1.1);
      obj.position.set(0, 0.5, 0);
    }
    obj.visible = light.enabled !== false;
    obj.castShadow = !!light.shadows;
    if (obj.castShadow) {
      obj.shadow.mapSize.set(512, 512);
      obj.shadow.bias = -0.002;
    }
    return obj;
  }
  function clearStudioLights() {
    for (const obj of STUDIO_LIGHTS.values()) {
      if (obj.target && obj.target.parent) obj.target.parent.remove(obj.target);
      if (obj.parent) obj.parent.remove(obj);
      if (obj.dispose) obj.dispose();
    }
    STUDIO_LIGHTS.clear();
  }
  function refreshStudioLights() {
    clearStudioLights();
    if (!game) return;
    for (const light of ensureLights()) {
      const part = parts.find(p => p.name === light.part);
      if (!part || !part.mesh) continue;
      const obj = makeStudioLight(light);
      part.mesh.add(obj);
      if (obj.target) part.mesh.add(obj.target);
      STUDIO_LIGHTS.set(light.id, obj);
    }
  }
  function addLight(part, cls) {
    if (!part || !game) return null;
    cls = LIGHT_CLASSES.includes(cls) ? cls : "PointLight";
    const list = ensureLights();
    let name = cls, n = 1;
    while (list.some(l => l.part === part.name && l.name === name)) { n++; name = cls + " " + n; }
    const d = LIGHT_DEFAULTS[cls];
    const light = {
      id: "lt" + (++lightSeq) + Math.random().toString(36).slice(2, 5),
      name, class: cls, part: part.name,
      color: d.color, brightness: d.brightness, range: d.range,
      angle: d.angle, face: d.face, enabled: true, shadows: false,
    };
    list.push(light);
    expanded[part.key] = true;
    refreshStudioLights();
    renderTree();
    selectLight(light.id);
    markDirty();
    return light;
  }
  function instanceRowHtml(entry, depth, g) {
    const node = entry.data, cls = InstanceTree.classOf(entry), name = InstanceTree.name(entry);
    const part = entry.kind === "part" ? parts.find(p => p.row === node) : null;
    const kind = {node:"gui",container:"container",light:"light",prompt:"prompt",part:"part"}[entry.kind];
    const key = part ? part.key : entry.id;
    const selectedRow = objectSelection.size?objectSelection.has(entry.id):part ? selectedPartSet.has(part) : node === selGui || node === selContainer || node === selLight || node === selPrompt;
    const kids = g.children.get(entry.id) || [], open = expanded[key] !== false;
    const icon = part ? PART_ICON : entry.kind === "light" ? LIGHT_ICON : entry.kind === "prompt" ? PROMPT_ICON : GUI_ICON[cls] || FOLDER_ICON;
    let html = '<div class="rsTreeRow rsChild' + (selectedRow ? ' on' : '') + '" data-' + kind + '="' + esc(key) + '" data-object="'+esc(entry.id)+'" aria-selected="'+selectedRow+'" draggable="true" role="treeitem" tabindex="-1" aria-label="' + esc(cls + " " + name) + '" style="padding-left:' + (6 + depth * 12) + 'px">'
      + twisty(key, kids.length > 0) + icon + '<span class="rsTreeName">' + esc(name) + '</span><span class="rsTreeClass">' + esc(cls) + '</span>'
      + insertBtn("instance:" + entry.id, "", "Insert object into " + name) + '</div>';
    if (open && kids.length) html += '<div class="rsTreeKids">' + kids.map(e => instanceRowHtml(e, depth + 1, g)).join("") + '</div>';
    return html;
  }
  function renderTree() {
    const box = $("stTree"); if (!box || !game) return;
    ensureGui(); const g = InstanceTree.read(game.map); let html = "";
    for (const svc of SERVICE_ROWS) {
      const kids = g.children.get(svc.key) || [], open = expanded[svc.key] !== false;
      html += '<div class="rsTreeRow rsServiceRow' + (selService === svc.key ? ' on' : '') + '" data-service="' + svc.key + '" role="treeitem" tabindex="-1" aria-label="' + esc(svc.name) + '">'
        + twisty(svc.key, kids.length > 0) + (svc.key==="lighting"?LIGHT_ICON:svc.key==="serverScriptService"?GUI_ICON.Script:FOLDER_ICON) + '<span class="rsTreeName">' + svc.name + '</span>' + insertBtn("service:" + svc.key, "", "Insert object into " + svc.name) + '</div>';
      if (open && kids.length) html += '<div class="rsTreeKids">' + kids.map(e => instanceRowHtml(e, 1, g)).join("") + '</div>';
    }
    box.innerHTML = html;
  }
  /* ---- insert menu ---- */

  function insertablesFor() {
    return [{label:"ScreenGui",cls:"ScreenGui"},{label:"Frame",cls:"Frame"},{label:"ScrollingFrame",cls:"ScrollingFrame"},
      {label:"TextLabel",cls:"TextLabel"},{label:"TextButton",cls:"TextButton"},{label:"TextBox",cls:"TextBox"},
      {label:"ImageLabel",cls:"ImageLabel"},{label:"ImageButton",cls:"ImageButton"},
      {label:"Script",cls:"Script"},{label:"LocalScript",cls:"LocalScript"},{label:"Folder",cls:"Folder"},{label:"Model",cls:"Model"}]
      .concat(SHAPES.map((name,shape)=>({label:name,shape})), LIGHT_CLASSES.map(cls=>({label:cls,cls})),
        [{label:"ProximityPrompt",cls:"ProximityPrompt"}], JointObjects.classes.map(cls=>({label:cls,cls})), UI_MODIFIERS.map(cls=>({label:cls,cls})));
  }

  function openInsertMenu(anchor, target) {
    const menu = $("stInsertMenu");
    if (!menu) return;
    const items = insertablesFor(target);
    insertTarget = target;
    menu.innerHTML = '<div class="stInsertHead">Insert Object</div>'
      + (items.length
        ? items.map(item => '<button type="button" class="stInsertItem" data-cls="' + esc(item.cls || "") + '" data-shape="' + (item.shape == null ? "" : item.shape) + '" data-code="' + (item.code ? "1" : "") + '">'
          + (item.cls ? (GUI_ICON[item.cls] || FOLDER_ICON) : PART_ICON) + '<span>' + esc(item.label) + "</span></button>").join("")
        : '<div class="stInsertEmpty">Nothing can be inserted here yet.</div>');
    const rect = anchor.getBoundingClientRect();
    menu.hidden = false;
    const mw = menu.offsetWidth, mh = menu.offsetHeight;
    const left = Math.min(window.innerWidth - mw - 8, Math.max(8, rect.right - mw));
    const top = Math.min(window.innerHeight - mh - 8, rect.bottom + 4);
    menu.style.left = left + "px";
    menu.style.top = top + "px";
  }

  function closeInsertMenu() {
    const menu = $("stInsertMenu");
    if (menu) menu.hidden = true;
    insertTarget = null;
  }

  function insertInstance(parent, cls, shape) {
    structuralCommit(); ensureGui(); let data, id;
    if (!cls || cls === "Part") { addPart(shape == null ? 1 : shape); const part = parts[parts.length - 1]; data = part.row; id = data[16]; }
    else if (cls === "Folder" || cls === "Model") { data = addContainer(cls, ""); id = data.id; }
    else if (LIGHT_CLASSES.includes(cls)) { const part = InstanceTree.read(game.map).part(parent); data = addLight({name:part ? InstanceTree.name(part) : "",key:parent}, cls); id = data.id; }
    else if (cls === "ProximityPrompt") { const part = InstanceTree.read(game.map).part(parent); data = addPrompt({name:part ? InstanceTree.name(part) : "",key:parent}); id = data.id; }
    else { data = newGuiNode(cls, game.map.gui); game.map.gui.push(data); id = data.id; }
    InstanceTree.reparent(game.map, id, parent); syncInstanceParents(); expanded[parent] = true;
    refreshStudioLights(); renderTree(); renderGui(); selectInstance(id); markDirty(); structuralCommit(); return id;
  }
  function selectInstance(id) {
    const e = InstanceTree.read(game.map).entries.get(id); if (!e) return;
    if (e.kind === "part") { const p = parts.find(p => p.row === e.data); if (p) selectPart(p.key); }
    else if (e.kind === "container") selectContainer(id);
    else if (e.kind === "light") selectLight(id);
    else if (e.kind === "prompt") selectPrompt(id);
    else selectGui(id);
  }
  function setObjectSelection(ids,primary){
    const g=InstanceTree.read(game.map);ids=[...new Set(ids)].filter(id=>g.entries.has(id));
    if(!ids.length){clearSelection();return;}
    objectSelection=new Set(ids);primary=objectSelection.has(primary)?primary:ids.at(-1);if(!selectionAnchor)selectionAnchor=primary;
    selectionApplying=true;
    try{selectInstance(primary);}finally{selectionApplying=false;}
    const partIds=new Set(ids.filter(id=>g.entries.get(id).kind==="part"));
    for(const id of ids)if(g.entries.get(id).data.class==="Model")for(const e of g.descendants(id))if(e.kind==="part")partIds.add(e.id);
    const selectedList=parts.filter(p=>partIds.has(p.row[16]));setPartSelection(selectedList,selectedList.find(p=>p.row[16]===primary));
    renderTree();renderGui();renderProps();updateGizmo();syncEditMenu();
  }
  function clickObject(id,opts={}){
    const current=[...objectSelection];let ids;
    if(opts.range&&selectionAnchor){const visible=[...$("stTree").querySelectorAll("[data-object]")].map(el=>el.dataset.object),a=visible.indexOf(selectionAnchor),b=visible.indexOf(id);ids=a>=0&&b>=0?visible.slice(Math.min(a,b),Math.max(a,b)+1):[id];if(opts.additive)ids=[...new Set([...current,...ids])];}
    else if(opts.additive){ids=current.includes(id)?current.filter(x=>x!==id):current.concat(id);selectionAnchor=id;}
    else{ids=[id];selectionAnchor=id;}
    setObjectSelection(ids,id);
  }
  function insertFromMenu(btn) {
    const target = insertTarget; closeInsertMenu(); if (!target) return;
    insertInstance(targetParentId(target), btn.dataset.cls, btn.dataset.shape === "" ? 1 : Number(btn.dataset.shape));
  }



  function addContainer(cls, parentId) {
    ensureGui();
    const kind = cls === "Model" ? "Model" : "Folder";
    const taken = new Set(ensureContainers().filter(c => (c.parent || "") === (parentId || "")).map(c => c.name));
    let name = kind, n = 1;
    while (taken.has(name)) { n++; name = kind + " " + n; }
    const c = { id: "c" + (++containerSeq) + Math.random().toString(36).slice(2, 5), name, class: kind, parent: parentId || "" };
    ensureContainers().push(c);
    if (parentId) expanded[parentId] = true;
    renderTree();
    selectContainer(c.id);
    markDirty();
    return c;
  }

  function addPrompt(part) {
    if (!part) return;
    ensurePrompts();
    let name = "ProximityPrompt", n = 1;
    while (ensurePrompts().some(pr => pr.name === name)) { n++; name = "ProximityPrompt " + n; }
    const pr = {
      id: "pr" + (++promptSeq) + Math.random().toString(36).slice(2, 5),
      name, part: part.name,
      actionText: "Use", objectText: part.name,
      holdDuration: 0, maxActivationDistance: 10, enabled: true, keyboardKey: "E",
    };
    ensurePrompts().push(pr);
    expanded[part.key] = true;
    renderTree();
    selectPrompt(pr.id);
    markDirty();
    return pr;
  }

  /* ---- GUI properties ---- */
  function fmtUdim(values) {
    return [0, 1, 2, 3].map(i => round(+values[i] || 0, 1000)).join(", ");
  }

  function parseUdim(text) {
    const nums = String(text || "").split(/[,\s]+/).map(parseFloat).filter(n => Number.isFinite(n));
    if (!nums.length) return null;
    if (nums.length === 1) {
      const n = nums[0];
      return Math.abs(n) < 1 ? [n, 0, n, 0] : [0, n, 0, n];
    }
    if (nums.length === 2) return [nums[0], 0, nums[1], 0];
    if (nums.length === 3) return [nums[0], nums[1], nums[2], 0];
    return nums.slice(0, 4);
  }

  function parseAnchor(text) {
    const nums = String(text || "").split(/[,\s]+/).map(parseFloat).filter(n => Number.isFinite(n));
    if (!nums.length) return null;
    if (nums.length === 1) return [nums[0], nums[0]];
    return [nums[0], nums[1]];
  }

  function guiVecRow(label, prop, values) {
    return '<div class="rsPropRow"><span class="rsPropLabel">' + label + '</span>'
      + '<input type="text" class="rsUdim" spellcheck="false" data-gpudim="' + prop + '" value="' + fmtUdim(values) + '" title="Scale X, Offset X, Scale Y, Offset Y"></div>';
  }

  function guiAnchorRow(value) {
    return '<div class="rsPropRow"><span class="rsPropLabel">AnchorPoint</span>'
      + '<input type="text" class="rsUdim" spellcheck="false" data-gpanchor="1" value="' + round(+value[0] || 0, 1000) + ", " + round(+value[1] || 0, 1000) + '" title="X, Y (0 to 1)"></div>';
  }

  function guiBoolRow(label, prop, value) {
    return '<div class="rsPropRow"><span class="rsPropLabel">' + label + '</span><input type="checkbox" data-gp="' + prop + '"' + (value ? " checked" : "") + "></div>";
  }

  function guiColorRow(label, prop, value) {
    return '<div class="rsPropRow"><span class="rsPropLabel">' + label + '</span><span class="rsColorWrap"><input type="color" data-gp="' + prop + '" value="' + esc(value) + '"><span class="rsHex">' + esc(value) + "</span></span></div>";
  }

  function guiSelectRow(label, prop, list, value) {
    return '<div class="rsPropRow"><span class="rsPropLabel">' + label + '</span><select data-gp="' + prop + '">' + optionList(list, value) + "</select></div>";
  }

  function guiNumberRow(label, prop, value, step, min, max) {
    return numberFieldRow(label, "data-gp", prop, value, step, min, max);
  }

  function numberFieldRow(label, attr, prop, value, step, min, max) {
    const slider = Number.isFinite(min) && Number.isFinite(max);
    if (/transparency$/i.test(prop)) step = 0.01;
    const common = ' ' + attr + '="' + prop + '" step="' + step + '"'
      + (min == null ? "" : ' min="' + min + '"') + (max == null ? "" : ' max="' + max + '"') + ' value="' + round(+value || 0, 1000) + '"';
    return '<div class="rsPropRow' + (slider ? ' rsSliderRow' : '') + '"><span class="rsPropLabel">' + label + '</span>'
      + (slider ? '<span class="rsNumberControl"><input type="range" aria-label="' + label + ' slider"' + common + '>' : '')
      + '<input type="number" aria-label="' + label + '"' + common + '>' + (slider ? '</span>' : '') + '</div>';
  }

  function syncNumberControl(input, value) {
    const group = input.closest(".rsNumberControl");
    if (group) for (const peer of group.querySelectorAll("input")) if (peer !== input) peer.value = String(value);
  }

  function uiModifierRows(node) {
    const p = node.props;
    if (node.class === "UICorner") return guiNumberRow("CornerRadius", "CornerRadius", p.CornerRadius, 1, 0, 256);
    if (node.class === "UIStroke") return guiColorRow("Color", "Color", p.Color)
      + guiNumberRow("Thickness", "Thickness", p.Thickness, 1, 0, 40)
      + guiNumberRow("Transparency", "Transparency", p.Transparency, 0.05, 0, 1);
    if (node.class === "UIGradient") return guiColorRow("Color1", "Color1", p.Color1)
      + guiColorRow("Color2", "Color2", p.Color2)
      + guiNumberRow("Rotation", "Rotation", p.Rotation, 1, -360, 360)
      + guiNumberRow("Transparency", "Transparency", p.Transparency, 0.05, 0, 1);
    if (node.class === "UIAspectRatioConstraint") return guiNumberRow("AspectRatio", "AspectRatio", p.AspectRatio, 0.05, 0.05, 100)
      + guiSelectRow("DominantAxis", "DominantAxis", ["Width", "Height"], p.DominantAxis);
    if (node.class === "UIScale") return guiNumberRow("Scale", "Scale", p.Scale, 0.05, 0.05, 20);
    if (node.class === "UIPadding") return guiNumberRow("PaddingTop", "PaddingTop", p.PaddingTop, 1, 0, 512)
      + guiNumberRow("PaddingBottom", "PaddingBottom", p.PaddingBottom, 1, 0, 512)
      + guiNumberRow("PaddingLeft", "PaddingLeft", p.PaddingLeft, 1, 0, 512)
      + guiNumberRow("PaddingRight", "PaddingRight", p.PaddingRight, 1, 0, 512);
    if (node.class === "UIListLayout") return guiSelectRow("FillDirection", "FillDirection", ["Vertical", "Horizontal"], p.FillDirection)
      + guiNumberRow("Padding", "Padding", p.Padding, 1, 0, 256)
      + guiSelectRow("HorizontalAlignment", "HorizontalAlignment", ["Left", "Center", "Right"], p.HorizontalAlignment)
      + guiSelectRow("VerticalAlignment", "VerticalAlignment", ["Top", "Center", "Bottom"], p.VerticalAlignment);
    if (node.class === "UIGridLayout") return guiNumberRow("CellSizeX", "CellSizeX", p.CellSizeX, 1, 4, 512)
      + guiNumberRow("CellSizeY", "CellSizeY", p.CellSizeY, 1, 4, 512)
      + guiNumberRow("PaddingX", "PaddingX", p.PaddingX, 1, 0, 256)
      + guiNumberRow("PaddingY", "PaddingY", p.PaddingY, 1, 0, 256)
      + guiSelectRow("FillDirection", "FillDirection", ["Horizontal", "Vertical"], p.FillDirection);
    return "";
  }

  function renderGuiProps(box, node) {
    if (isScript(node)) { renderScriptProps(box, node); return; }
    const p = node.props, alignDisabled = guiPositionManaged(node) ? ' disabled' : '';
    let html = '<div class="rsPropGroup">Data</div>'
      + '<div class="rsPropRow"><span class="rsPropLabel">Name</span><input type="text" data-gp="Name" maxlength="40" value="' + esc(node.name) + '"></div>'
      + '<div class="rsPropRow"><span class="rsPropLabel">Class</span><span class="rsPropVal">' + esc(node.class) + "</span></div>"
      + '<div class="rsPropRow"><span class="rsPropLabel">Parent</span><span class="rsPropVal">' + esc(instanceParentName(node.id)) + "</span></div>";

    if (JointObjects.classes.includes(node.class)) {
      const graph=InstanceTree.read(game.map),available=[...graph.entries.values()].filter(e=>e.kind==="part");
      for(const key of ["Part0","Part1"]) html+='<div class="rsPropRow"><span class="rsPropLabel">'+key+'</span><select data-gp="'+key+'"><option value="">None</option>'+available.map(e=>'<option value="'+esc(e.id)+'"'+(p[key]===e.id?' selected':'')+'>'+esc(InstanceTree.name(e))+'</option>').join("")+'</select></div>';
      html+=guiBoolRow("Enabled","Enabled",p.Enabled!==false)+'<div class="rsPropRow"><span class="rsPropLabel">Active</span><span class="rsPropVal" data-joint-active>'+String(jointAssembly.active.has(node.id))+'</span></div>';
      for(const key of node.class==="Motor6D"?["C0","C1","Transform"]:node.class==="Weld"?["C0","C1"]:[]){
        const values=JointObjects.components(p[key]||JointObjects.identity());html+='<div class="rsPropGroup">'+key+'</div>';
        for(const [label,start]of [["Position",0],["Rotation",3]])html+='<div class="rsPropRow"><span class="rsPropLabel">'+label+'</span><span class="rsVec">'+["X","Y","Z"].map((axis,i)=>'<label>'+axis+'<input type="number" step="'+(start?'1':'.1')+'" data-joint-frame="'+key+'" data-axis="'+(start+i)+'" value="'+round(values[start+i],1000)+'"></label>').join("")+'</span></div>';
      }
      box.innerHTML=html;return;
    }
    if (isUIModifier(node)) {
      html += '<div class="rsPropGroup">' + esc(node.class) + "</div>" + uiModifierRows(node);
      box.innerHTML = html;
      return;
    }

    if (node.class === "ScreenGui") {
      html += '<div class="rsPropGroup">ScreenGui</div>'
        + guiBoolRow("Enabled", "Enabled", p.Enabled)
        + guiNumberRow("DisplayOrder", "DisplayOrder", p.DisplayOrder, 1)
        + guiBoolRow("IgnoreGuiInset", "IgnoreGuiInset", p.IgnoreGuiInset)
        + guiBoolRow("ResetOnSpawn", "ResetOnSpawn", p.ResetOnSpawn)
        + guiBoolRow("ClipToDeviceSafeArea", "ClipToDeviceSafeArea", p.ClipToDeviceSafeArea)
        + guiSelectRow("ZIndexBehavior", "ZIndexBehavior", ["Sibling", "Global"], p.ZIndexBehavior)
        + '<div class="rsPropGroup">Responsive</div>'
        + guiSelectRow("AutoScale", "AutoScale", ["Fit", "Fill", "Off"], p.AutoScale || "Fit");
    } else if (node.class !== "Folder") {
      html += '<div class="rsPropGroup">Transform</div>'
        + guiVecRow("Position", "Position", p.Position)
        + guiVecRow("Size", "Size", p.Size)
        + guiAnchorRow(p.AnchorPoint)
        + '<div class="rsPropRow"><span class="rsPropLabel">Align</span><span class="stUiAlign"><button type="button" data-ui-center="x"' + alignDisabled + ' title="Center horizontally in parent">Center X</button><button type="button" data-ui-center="y"' + alignDisabled + ' title="Center vertically in parent">Center Y</button></span></div>'
        + guiNumberRow("Rotation", "Rotation", p.Rotation, 1)
        + '<div class="rsPropGroup">Appearance</div>'
        + guiColorRow("BackgroundColor3", "BackgroundColor3", p.BackgroundColor3)
        + guiNumberRow("BackgroundTransparency", "BackgroundTransparency", p.BackgroundTransparency, 0.05, 0, 1)
        + guiNumberRow("BorderSizePixel", "BorderSizePixel", p.BorderSizePixel, 1, 0, 100)
        + guiColorRow("BorderColor3", "BorderColor3", p.BorderColor3)
        + guiBoolRow("Visible", "Visible", p.Visible)
        + guiNumberRow("ZIndex", "ZIndex", p.ZIndex, 1)
        + guiBoolRow("ClipsDescendants", "ClipsDescendants", p.ClipsDescendants);
      if (["Frame", "ScrollingFrame"].includes(node.class)) html += guiBoolRow("ScaleChildren", "ScaleChildren", p.ScaleChildren !== false)
        + guiSelectRow("ChildScaleMode", "ChildScaleMode", ["Fit", "Stretch"], p.ChildScaleMode || "Fit");
      if (node.class === "ScrollingFrame") {
        html += '<div class="rsPropGroup">Scrolling</div>'
          + guiVecRow("CanvasSize", "CanvasSize", p.CanvasSize)
          + guiVecRow("CanvasPosition", "CanvasPosition", p.CanvasPosition)
          + guiNumberRow("ScrollBarThickness", "ScrollBarThickness", p.ScrollBarThickness, 1, 0, 40)
          + guiColorRow("ScrollBarImageColor3", "ScrollBarImageColor3", p.ScrollBarImageColor3)
          + guiSelectRow("ScrollingDirection", "ScrollingDirection", ["X", "Y", "XY"], p.ScrollingDirection);
      }
      if (node.class === "TextLabel" || node.class === "TextButton") {
        html += '<div class="rsPropGroup">Text</div>'
          + '<div class="rsPropRow"><span class="rsPropLabel">Text</span><textarea data-gp="Text" rows="2" maxlength="400">' + esc(p.Text) + "</textarea></div>"
          + guiColorRow("TextColor3", "TextColor3", p.TextColor3)
          + guiNumberRow("TextSize", "TextSize", p.TextSize, 1, 1, 200)
          + guiBoolRow("TextScaled", "TextScaled", p.TextScaled)
          + guiBoolRow("TextWrapped", "TextWrapped", p.TextWrapped)
          + guiSelectRow("TextXAlignment", "TextXAlignment", ["Left", "Center", "Right"], p.TextXAlignment)
          + guiSelectRow("TextYAlignment", "TextYAlignment", ["Top", "Center", "Bottom"], p.TextYAlignment)
          + guiSelectRow("Font", "Font", ["Legacy", "SourceSans", "Code", "Fantasy"], p.Font)
          + guiNumberRow("LineHeight", "LineHeight", p.LineHeight, 0.1, 0.1, 5)
          + guiNumberRow("TextTransparency", "TextTransparency", p.TextTransparency, 0.05, 0, 1)
          + guiNumberRow("TextStrokeTransparency", "TextStrokeTransparency", p.TextStrokeTransparency, 0.05, 0, 1)
          + guiColorRow("TextStrokeColor3", "TextStrokeColor3", p.TextStrokeColor3)
          + guiBoolRow("RichText", "RichText", p.RichText);
      }
      if (node.class === "TextBox") {
        html += '<div class="rsPropGroup">TextBox</div>'
          + '<div class="rsPropRow"><span class="rsPropLabel">Text</span><textarea data-gp="Text" rows="2" maxlength="400">' + esc(p.Text) + "</textarea></div>"
          + '<div class="rsPropRow"><span class="rsPropLabel">Placeholder</span><input type="text" data-gp="PlaceholderText" maxlength="120" value="' + esc(p.PlaceholderText || "") + '"></div>'
          + guiColorRow("TextColor3", "TextColor3", p.TextColor3)
          + guiNumberRow("TextSize", "TextSize", p.TextSize, 1, 1, 200)
          + guiBoolRow("TextScaled", "TextScaled", p.TextScaled)
          + guiSelectRow("TextXAlignment", "TextXAlignment", ["Left", "Center", "Right"], p.TextXAlignment)
          + guiSelectRow("Font", "Font", ["Legacy", "SourceSans", "Code", "Fantasy"], p.Font)
          + guiBoolRow("ClearTextOnFocus", "ClearTextOnFocus", p.ClearTextOnFocus)
          + guiNumberRow("TextTransparency", "TextTransparency", p.TextTransparency, 0.05, 0, 1);
      }
      if (node.class === "ImageLabel" || node.class === "ImageButton") {
        html += '<div class="rsPropGroup">Image</div>'
          + '<div class="rsPropRow"><span class="rsPropLabel">Image</span><input type="text" data-gp="Image" spellcheck="false" placeholder="Image ID or https://…" value="' + esc(p.Image || "") + '"></div>'
          + guiColorRow("ImageColor3", "ImageColor3", p.ImageColor3)
          + guiNumberRow("ImageTransparency", "ImageTransparency", p.ImageTransparency, 0.05, 0, 1)
          + guiSelectRow("ScaleType", "ScaleType", ["Stretch", "Fit"], p.ScaleType);
      }
    }
    box.innerHTML = html;
  }

  function renderServiceProps(box, key) {
    if(key==="lighting"){
      const settings=SceneLighting.normalize(game.map.lighting);let html='<div class="rsPropGroup">Lighting</div>';
      for(const [name,v]of Object.entries(settings)){
        const range=SceneLighting.ranges[name],attr='data-lighting="'+name+'"';
        html+='<div class="rsPropRow"><span class="rsPropLabel">'+name+'</span>';
        if(range)html+='<span class="rsNumberControl"><input type="range" '+attr+' min="'+range[0]+'" max="'+range[1]+'" step="'+range[2]+'" value="'+v+'"><input type="number" '+attr+' min="'+range[0]+'" max="'+range[1]+'" step="'+range[2]+'" value="'+v+'"></span>';
        else html+='<input type="'+(typeof v==="boolean"?'checkbox':'color')+'" '+attr+' '+(typeof v==="boolean"?(v?'checked':''):'value="'+v+'"')+'>';
        html+='</div>';
      }
      box.innerHTML=html;return;
    }
    const svc = SERVICE_ROWS.find(row => row.key === key);
    const count = (InstanceTree.read(game.map).children.get(key)||[]).length;
    box.innerHTML = '<div class="rsPropGroup">Service</div>'
      + '<div class="rsPropRow"><span class="rsPropLabel">Name</span><span class="rsPropVal">' + esc(svc ? svc.name : key) + "</span></div>"
      + '<div class="rsPropRow"><span class="rsPropLabel">Class</span><span class="rsPropVal">' + esc(svc ? svc.name : key) + "</span></div>"
      + '<div class="rsPropRow"><span class="rsPropLabel">Children</span><span class="rsPropVal">' + count + "</span></div>"
      ;
  }

  function onGuiProp(input) {
    if (!selGui) return;
    const node = selGui, p = node.props;
    if(JointObjects.classes.includes(node.class)&&input.dataset.gp!=="Name"){
      if(input.dataset.jointFrame){const key=input.dataset.jointFrame,values=JointObjects.components(p[key]);values[Number(input.dataset.axis)]=Number(input.value)||0;JointObjects.setProperty(game.map,node,key,JointObjects.euler(...values));}
      else if(!JointObjects.setProperty(game.map,node,input.dataset.gp,input.type==="checkbox"?input.checked:input.value)){if(input.type==="checkbox")input.checked=!!p[input.dataset.gp];else input.value=p[input.dataset.gp]||"";}
      markDirty();return;
    }
    const num = (v, fallback) => { const n = parseFloat(v); return Number.isFinite(n) ? n : fallback; };
    if (input.dataset.gpudim) {
      const values = parseUdim(input.value);
      if (values) p[input.dataset.gpudim] = values;
    } else if (input.dataset.gpanchor) {
      const values = parseAnchor(input.value);
      if (values) p.AnchorPoint = values;
    } else if (input.dataset.gpvec) {
      const key = input.dataset.gpvec, idx = +input.dataset.idx;
      if (!Array.isArray(p[key])) return;
      p[key][idx] = num(input.value, p[key][idx]);
    } else {
      const key = input.dataset.gp;
      if (!key) return;
      if (key === "Name") {
        node.name = String(input.value || "").replace(/[\u0000-\u001f<>]/g, "").slice(0, 40) || node.class;
        renderTree();
      } else if (input.type === "checkbox") {
        p[key] = !!input.checked;
      } else if (input.type === "color") {
        p[key] = String(input.value || "#000000");
        const hex = input.parentElement && input.parentElement.querySelector(".rsHex");
        if (hex) hex.textContent = p[key];
      } else if (typeof p[key] === "number") {
        let v = num(input.value, p[key]);
        if (input.min !== "") v = Math.max(Number(input.min), v);
        if (input.max !== "") v = Math.min(Number(input.max), v);
        if (/Transparency$/.test(key)) v = Math.max(0, Math.min(1, v));
        if (key === "TextSize") v = Math.max(1, Math.min(200, v));
        p[key] = v;
        syncNumberControl(input, v);
      } else {
        p[key] = input.value;
      }
    }
    renderGui();
    markDirty();
  }

  function syncGuiVecInputs() {
    if (!selGui) return;
    for (const input of $("stProps").querySelectorAll("[data-gpudim]")) {
      if (document.activeElement === input) continue;
      const value = selGui.props[input.dataset.gpudim];
      if (Array.isArray(value)) input.value = fmtUdim(value);
    }
    for (const input of $("stProps").querySelectorAll("[data-gpanchor]")) {
      if (document.activeElement === input) continue;
      const a = selGui.props.AnchorPoint;
      input.value = round(+a[0] || 0, 1000) + ", " + round(+a[1] || 0, 1000);
    }
  }

  /* ---- alignment, dragging and resizing on the overlay ---- */
  function guiElement(id) { return $("stGuiLayer").querySelector('[data-gui="' + CSS.escape(id) + '"]'); }
  function guiPositionManaged(node) {
    const g=InstanceTree.read(game.map); let parent=g.entries.get(g.entries.get(node.id)?.parent);
    while(parent&&!InstanceTree.visual.has(InstanceTree.classOf(parent)))parent=g.entries.get(parent.parent);
    return !!parent&&(g.children.get(parent.id)||[]).some(e=>["UIListLayout","UIGridLayout"].includes(InstanceTree.classOf(e)));
  }

  function guiMatrix(host) {
    let matrix = new DOMMatrix();
    for (let el = host; el && el !== $("stGuiLayer"); el = el.parentElement) {
      const transform = getComputedStyle(el).transform;
      if (transform && transform !== "none") matrix = new DOMMatrix(transform).multiply(matrix);
    }
    return matrix;
  }
  function guiVector(matrix, x, y) { return { x: matrix.a * x + matrix.c * y, y: matrix.b * x + matrix.d * y }; }
  function guiRect(el) {
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  }
  function guiSnapAxis(points, targets, axis) {
    let best = null;
    const start = axis === "x" ? "left" : "top", size = axis === "x" ? "width" : "height";
    for (const target of targets) {
      for (const t of [target[start] + target[size] / 2, target[start], target[start] + target[size]]) {
        for (const point of points) {
          const delta = t - point;
          if (Math.abs(delta) <= 6 && (!best || Math.abs(delta) < Math.abs(best.delta) - 0.01)) best = { delta, value: t };
        }
      }
    }
    return best;
  }
  function paintGuiGuides(guides) {
    $("stGuiLayer").querySelector(".stGuiGuides")?.remove();
    if (!guides || (!guides.x && !guides.y)) return;
    const layer = $("stGuiLayer"), rect = layer.getBoundingClientRect(), overlay = document.createElement("div");
    overlay.className = "stGuiGuides";
    for (const axis of ["x", "y"]) if (guides[axis]) {
      const line = document.createElement("div"); line.className = "stGuiGuide stGuiGuide-" + axis;
      line.setAttribute("aria-hidden", "true");
      line.style[axis === "x" ? "left" : "top"] = (guides[axis].value - (axis === "x" ? rect.left : rect.top)) + "px";
      overlay.appendChild(line);
    }
    layer.appendChild(overlay);
  }
  function centerGui(axis) {
    if (!selGui || playing || selGui.class === "ScreenGui" || isUIModifier(selGui) || guiPositionManaged(selGui)) return;
    const el = guiElement(selGui.id); if (!el) return;
    commitHistory();
    const p = selGui.props, parent = guiRect(el.parentElement), rect = guiRect(el);
    const delta = guiVector(guiMatrix(el.parentElement).inverse(), parent.left + parent.width / 2 - rect.left - rect.width / 2, parent.top + parent.height / 2 - rect.top - rect.height / 2);
    const index = axis === "x" ? 0 : 2;
    const parentSize = Number(el.dataset[axis === "x" ? "parentWidth" : "parentHeight"]);
    const position = p.Position[index] * parentSize + p.Position[index + 1];
    p.Position[index] = 0.5;
    p.Position[index + 1] = round(position + (axis === "x" ? delta.x : delta.y) - parentSize / 2, 1000);
    renderGui(); syncGuiVecInputs(); markDirty(); commitHistory();
  }
  function applyGuiResize(d, delta) {
    const p = selGui.props, h = d.handle;
    let w = Math.max(4, d.width + (h.includes("e") ? delta.x : h.includes("w") ? -delta.x : 0));
    let height = Math.max(4, d.height + (h.includes("s") ? delta.y : h.includes("n") ? -delta.y : 0));
    if (d.aspect) {
      if (h.includes("e") || h.includes("w")) { height = Math.max(4, w / d.aspect); w = height * d.aspect; }
      else { w = Math.max(4, height * d.aspect); height = w / d.aspect; }
    }
    const offset = guiVector(d.ownMatrix,
      (h.includes("w") ? d.width - w : 0) + d.anchor[0] * (w - d.width),
      (h.includes("n") ? d.height - height : 0) + d.anchor[1] * (height - d.height));
    p.Size = [d.size[0], round(w - d.size[0] * d.pw, 1000), d.size[2], round(height - d.size[2] * d.ph, 1000)];
    p.Position = [d.pos[0], round(d.pos[1] + offset.x, 1000), d.pos[2], round(d.pos[3] + offset.y, 1000)];
  }
  function bindGuiLayer() {
    const layer = $("stGuiLayer");
    if (!layer || layer.dataset.bound) return;
    layer.dataset.bound = "1";
    layer.addEventListener("pointerdown", e => {
      if (playing || e.button !== 0 || guiDrag) return;
      const handle = e.target.closest("[data-handle]"), el = e.target.closest("[data-gui]");
      if (!el) return;
      const id = el.dataset.gui, handleDir = handle ? handle.dataset.handle : "";
      if(e.ctrlKey||e.metaKey||e.shiftKey){selectGui(id,{additive:e.ctrlKey||e.metaKey,range:e.shiftKey});e.preventDefault();e.stopPropagation();return;}
      selectGui(id);
      if (!selGui || selGui.class === "ScreenGui" || guiPositionManaged(selGui)) { e.preventDefault(); e.stopPropagation(); return; }
      const current = guiElement(id), host = current.parentElement;
      commitHistory();
      const matrix = guiMatrix(host), ownMatrix = new DOMMatrix(getComputedStyle(current).transform), resizeMatrix = matrix.multiply(ownMatrix);
      const targets = [guiRect(host)];
      const screen = current.closest(".stGuiAuto, .stGuiScreen");
      if (screen && screen !== host) targets.push(guiRect(screen));
      for (const sibling of host.children) if (sibling !== current && sibling.classList.contains("stGui") && getComputedStyle(sibling).visibility !== "hidden") {
        const rect = guiRect(sibling); if (rect.width && rect.height) targets.push(rect);
      }
      const aspect = uiMod(selGui, "UIAspectRatioConstraint");
      guiDrag = { id, pointer: e.pointerId, handle: handleDir, x: e.clientX, y: e.clientY, lastX: e.clientX, lastY: e.clientY,
        pw: Number(current.dataset.parentWidth) || host.clientWidth, ph: Number(current.dataset.parentHeight) || host.clientHeight,
        inverse: matrix.inverse(), resizeInverse: resizeMatrix.inverse(), ownMatrix, targets, rect: guiRect(current),
        width: parseFloat(current.style.width), height: parseFloat(current.style.height),
        axisAligned: Math.abs(resizeMatrix.b) < 0.00001 && Math.abs(resizeMatrix.c) < 0.00001,
        rightEdge: handleDir.includes("e") ? resizeMatrix.a >= 0 : resizeMatrix.a < 0,
        bottomEdge: handleDir.includes("s") ? resizeMatrix.d >= 0 : resizeMatrix.d < 0,
        aspect: aspect ? Math.max(0.05, Number(aspect.props.AspectRatio) || 1) : 0,
        anchor: selGui.props.AnchorPoint.slice(), pos: selGui.props.Position.slice(), size: selGui.props.Size.slice() };
      if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
      document.body.classList.add("stGuiDragging");
      try { layer.setPointerCapture(e.pointerId); } catch (_) {}
      e.preventDefault(); e.stopPropagation();
    });
    window.addEventListener("pointermove", onGuiDragMove);
    window.addEventListener("pointerup", onGuiDragEnd);
    window.addEventListener("pointercancel", onGuiDragEnd);
    window.addEventListener("blur", () => onGuiDragEnd({ type: "pointercancel" }));
    for (const type of ["keydown", "keyup"]) window.addEventListener(type, e => {
      if (guiDrag && e.key === "Alt") { e.preventDefault(); onGuiDragMove({ clientX: guiDrag.lastX, clientY: guiDrag.lastY, altKey: type === "keydown" }); }
    });
    layer.addEventListener("contextmenu", e => {
      const el = e.target.closest("[data-gui]");
      if (!el) return;
      e.preventDefault(); selectGui(el.dataset.gui);
      const hit = findAnyNode(el.dataset.gui);
      if (hit) openContextMenu(e.clientX, e.clientY, { kind: "gui", node: hit.node, el: null });
    });
  }
  function onGuiDragMove(e) {
    const d = guiDrag;
    if (!d || !selGui || selGui.id !== d.id || (e.pointerId != null && e.pointerId !== d.pointer)) return;
    d.lastX = e.clientX; d.lastY = e.clientY;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    // A click selects without changing geometry or creating an undo entry.
    if (!d.moved && Math.abs(dx) + Math.abs(dy) < 2) return;
    d.moved = true;
    let guides = {};
    if (!d.handle) {
      if (guiSnap && !e.altKey) {
        const r = d.rect;
        guides.x = guiSnapAxis([r.left + dx + r.width / 2, r.left + dx, r.left + dx + r.width], d.targets, "x");
        guides.y = guiSnapAxis([r.top + dy + r.height / 2, r.top + dy, r.top + dy + r.height], d.targets, "y");
      }
      const delta = guiVector(d.inverse, dx + (guides.x?.delta || 0), dy + (guides.y?.delta || 0));
      selGui.props.Position = [d.pos[0], round(d.pos[1] + delta.x, 1000), d.pos[2], round(d.pos[3] + delta.y, 1000)];
    } else {
      const delta = guiVector(d.resizeInverse, dx, dy);
      applyGuiResize(d, delta);
      if (guiSnap && !e.altKey && d.axisAligned) {
        renderGui();
        const r = guiRect(guiElement(d.id)), h = d.handle;
        if (h.includes("e") || h.includes("w")) guides.x = guiSnapAxis([r.left + (d.rightEdge ? r.width : 0)], d.targets, "x");
        if (h.includes("s") || h.includes("n")) guides.y = guiSnapAxis([r.top + (d.bottomEdge ? r.height : 0)], d.targets, "y");
        if (d.aspect) { if (h.includes("e") || h.includes("w")) delete guides.y; else delete guides.x; }
        const correction = guiVector(d.resizeInverse, guides.x?.delta || 0, guides.y?.delta || 0);
        applyGuiResize(d, { x: delta.x + correction.x, y: delta.y + correction.y });
      }
    }
    renderGui();
    if (d.handle) {
      const rect = guiRect(guiElement(d.id));
      if (guides.x && Math.abs(rect.left + (d.rightEdge ? rect.width : 0) - guides.x.value) > 0.75) delete guides.x;
      if (guides.y && Math.abs(rect.top + (d.bottomEdge ? rect.height : 0) - guides.y.value) > 0.75) delete guides.y;
    }
    paintGuiGuides(guides); syncGuiVecInputs();
  }
  function onGuiDragEnd(e) {
    const d = guiDrag;
    if (!d || (e?.pointerId != null && e.pointerId !== d.pointer)) return;
    const cancelled = e?.type === "pointercancel";
    if (cancelled && selGui && selGui.id === d.id) { selGui.props.Position = d.pos; selGui.props.Size = d.size; }
    guiDrag = null;
    document.body.classList.remove("stGuiDragging");
    try { $("stGuiLayer").releasePointerCapture(d.pointer); } catch (_) {}
    renderGui(); renderProps();
    if (d.moved && !cancelled) { markDirty(); commitHistory(); }
  }

  /* =====================================================================
     block scripting (Script = server, LocalScript = client)
     ===================================================================== */
  const SCRIPT_BLOCKS = {
    onCharacterAdded: {cat:"rig",label:"when character spawns",args:{},hat:true},
    jointTransform: {cat:"rig",label:"pose joint {joint} offset {x} {y} {z} rotation {rx} {ry} {rz}",args:{joint:"RightShoulder",x:"0",y:"0",z:"0",rx:"0",ry:"0",rz:"0"}},
    jointEnabled: {cat:"rig",label:"set joint {joint} enabled {on}",args:{joint:"RightShoulder",on:"true"}},
    characterPartColor: {cat:"rig",label:"set character part {bodyPart} colour {color}",args:{bodyPart:"Head",color:"#ffaa44"}},
    createCharacterJoint: {cat:"rig",label:"create {jointClass} joint {joint} from {bodyPart0} to {bodyPart1}",args:{jointClass:"WeldConstraint",joint:"MyWeld",bodyPart0:"Torso",bodyPart1:"Head"}},
    onServerEvent: {cat:"security",label:"when server receives {event}",args:{event:"MyEvent"},hat:true},
    onClientEvent: {cat:"security",label:"when client receives {event}",args:{event:"MyEvent"},hat:true},
    fireServer: {cat:"security",label:"send {event} to server with text {value}",args:{event:"MyEvent",value:""}},
    fireClient: {cat:"security",label:"send {event} to user {userId} with text {value}",args:{event:"MyEvent",userId:"",value:""}},
    setRemoteField: {cat:"security",label:"set {var} to event field {field}",args:{var:"",field:"action"}},
    setPrivateVar: {cat:"security",label:"set server private {privateVar} to {value}",args:{privateVar:"Secret",value:""}},
    getPrivateVar: {cat:"security",label:"set {var} to server private {privateVar}",args:{var:"",privateVar:"Secret"}},
    ifServer: {cat:"security",label:"if running on server",args:{},body:true,elseBody:true},
    ifUserId: { cat: "flow", label: "if user is {userId}", args: { userId: "" }, body: true, elseBody: true },
    ifNotUserId: { cat: "flow", label: "if user is not {userId}", args: { userId: "" }, body: true, elseBody: true },
    ifUserInList: { cat: "flow", label: "if user ID is in {userIds}", args: { userIds: "" }, body: true, elseBody: true },
    setVarUserId: { cat: "var", label: "set {var} to user ID", args: { var: "UserId" } },
    setVarUserName: { cat: "var", label: "set {var} to username", args: { var: "Username" } },
    promptGamepass: { cat: "shop", label: "prompt player to buy gamepass {passId}", args: { passId: "" } },
    ifOwnsGamepass: { cat: "shop", label: "if player owns gamepass {passId}", args: { passId: "" }, body: true, elseBody: true },
    onGamepassPurchased: { cat: "shop", label: "when gamepass {passId} is purchased", args: { passId: "" }, hat: true },
    onStart: { cat: "event", label: "when game starts", args: {}, hat: true },
    onPlayerJoined: { cat: "event", label: "when a player joins (server)", args: {}, hat: true },
    onClick: { cat: "event", label: "when {target} is clicked", args: { target: "" }, hat: true },
    onHover: { cat: "event", label: "when {target} is hovered", args: { target: "" }, hat: true },
    onTouch: { cat: "event", label: "when player touches {part}", args: { part: "" }, hat: true },
    onTouchSelf: { cat: "event", label: "when this part is touched", args: {}, hat: true },
    onKey:   { cat: "event", label: "when key {key} is pressed", args: { key: "space" }, hat: true },
    onVariable: { cat: "event", label: "when {var} {op} {value}", args: { var: "", op: "=", value: "0" }, hat: true },
    onVarChanged: { cat: "event", label: "when {var} changes", args: { var: "" }, hat: true },
    onScroll: { cat: "event", label: "when {target} is scrolled", args: { target: "" }, hat: true },
    onPrompt: { cat: "event", label: "when prompt on {part} is triggered", args: { part: "" }, hat: true },
    onDeath: { cat: "event", label: "when player dies", args: {}, hat: true },
    onRespawn: { cat: "event", label: "when player respawns", args: {}, hat: true },
    every:   { cat: "event", label: "every {n} seconds", args: { n: "1" }, hat: true },

    wait:    { cat: "flow", label: "wait {n} seconds", args: { n: "1" } },
    waitUntil: { cat: "flow", label: "wait until {var} {op} {value}", args: { var: "", op: "=", value: "0" } },
    repeat:  { cat: "flow", label: "repeat {n} times", args: { n: "3" }, body: true },
    repeatVar: { cat: "flow", label: "repeat {var} times", args: { var: "" }, body: true },
    repeatForever: { cat: "flow", label: "repeat forever (yields 0.03s)", args: {}, body: true },
    if:      { cat: "flow", label: "if {target} · {prop} {op} {value}", args: { target: "", prop: "Text", op: "=", value: "" }, body: true },
    stop:    { cat: "flow", label: "stop this script", args: {} },

    setVar:    { cat: "var", label: "set {var} to {value}", args: { var: "", value: "0" } },
    changeVar: { cat: "var", label: "change {var} by {n}", args: { var: "", n: "1" } },
    setVarToVar: { cat: "var", label: "set {var} to variable {var2}", args: { var: "", var2: "" } },
    changeVarByVar: { cat: "var", label: "change {var} by variable {var2}", args: { var: "", var2: "" } },
    setVarRandom: { cat: "var", label: "set {var} to random {min} to {max}", args: { var: "", min: "1", max: "10" } },
    changeVarRandom: { cat: "var", label: "change {var} by random {min} to {max}", args: { var: "", min: "1", max: "10" } },
    setVarOp:  { cat: "var", label: "set {var} to {var2} {mop} {n}", args: { var: "", var2: "", mop: "+", n: "1" } },
    setVarVarOp: { cat: "var", label: "set {var} to variable {var2} {mop} variable {var3}", args: { var: "", var2: "", mop: "+", var3: "" } },
    multiplyVar: { cat: "var", label: "set {var} to {var2} × {n}", args: { var: "", var2: "", n: "2" } },
    divideVar: { cat: "var", label: "set {var} to {var2} ÷ {n}", args: { var: "", var2: "", n: "2" } },
    percentVar: { cat: "var", label: "set {var} to {n}% of variable {var2}", args: { var: "", var2: "", n: "50" } },
    setVarMax: { cat: "var", label: "set {var} to the larger of {var2} and {n}", args: { var: "", var2: "", n: "0" } },
    setVarMin: { cat: "var", label: "set {var} to the smaller of {var2} and {n}", args: { var: "", var2: "", n: "0" } },
    roundVar:  { cat: "var", label: "round {var} to {n} decimal places", args: { var: "", n: "0" } },
    floorVar:  { cat: "var", label: "round {var} down", args: { var: "" } },
    ceilVar:   { cat: "var", label: "round {var} up", args: { var: "" } },
    absVar:    { cat: "var", label: "set {var} to its absolute value", args: { var: "" } },
    toggleVar: { cat: "var", label: "set {var} to 1 if it is 0, else 0", args: { var: "" } },
    randomDecimalVar: { cat: "var", label: "set {var} to random decimal {min} to {max}", args: { var: "", min: "0", max: "1" } },
    clampVar:  { cat: "var", label: "limit {var} between {min} and {max}", args: { var: "", min: "0", max: "100" } },
    ifVar:     { cat: "var", label: "if {var} {op} {value}", args: { var: "", op: "=", value: "0" }, body: true, elseBody: true },
    ifVarVar:  { cat: "var", label: "if {var} {op} variable {var2}", args: { var: "", op: "=", var2: "" }, body: true, elseBody: true },
    ifVarBetween: { cat: "var", label: "if {var} is between {min} and {max}", args: { var: "", min: "0", max: "10" }, body: true, elseBody: true },

    setText:   { cat: "ui", label: "set text of {target} to {text}", args: { target: "", text: "Hello" } },
    setTextVar:{ cat: "ui", label: "set text of {target} to variable {var}", args: { target: "", var: "" } },
    setProp:   { cat: "ui", label: "set {prop} of {target} to {value}", args: { target: "", prop: "BackgroundColor3", value: "#ffbf2f" } },
    setPropVar:{ cat: "ui", label: "set {prop} of {target} to variable {var}", args: { target: "", prop: "Text", var: "" } },
    show:      { cat: "ui", label: "show {target}", args: { target: "" } },
    hide:      { cat: "ui", label: "hide {target}", args: { target: "" } },
    flashGui:  { cat: "ui", label: "flash {target} for {n} seconds", args: { target: "", n: "0.5" } },
    setGuiVisibleVar: { cat: "ui", label: "set {target} visible to variable {var}", args: { target: "", var: "" } },
    setGuiSize:{ cat: "ui", label: "set size of {target} to x {x} y {y}", args: { target: "", x: "0.5", y: "0.1" } },
    setGuiPos: { cat: "ui", label: "set position of {target} to x {x} y {y}", args: { target: "", x: "0.5", y: "0.5" } },
    setGuiBg:  { cat: "ui", label: "set background color of {target} to {color}", args: { target: "", color: "#ffbf2f" } },
    setGuiTextColor: { cat: "ui", label: "set text color of {target} to {color}", args: { target: "", color: "#ffffff" } },
    setGuiTextSize:  { cat: "ui", label: "set text size of {target} to {n}", args: { target: "", n: "18" } },
    setGuiRotation:  { cat: "ui", label: "set rotation of {target} to {n} degrees", args: { target: "", n: "0" } },
    setGuiBgTransparency: { cat: "ui", label: "set background transparency of {target} to {n}", args: { target: "", n: "0" } },
    setGuiTextTransparency: { cat: "ui", label: "set text transparency of {target} to {n}", args: { target: "", n: "0" } },
    scrollTo:  { cat: "ui", label: "scroll {target} to x {x} y {y}", args: { target: "", x: "0", y: "0" } },
    tweenGui:  { cat: "ui", label: "tween {target} to x {x} y {y} in {n} seconds", args: { target: "", x: "0.5", y: "0.5", n: "1" } },

    partColor:  { cat: "part", label: "set colour of part {part} to {color}", args: { part: "", color: "#ff4444" } },
    partTrans:  { cat: "part", label: "set transparency of part {part} to {n}", args: { part: "", n: "0.5" } },
    partShow:   { cat: "part", label: "show part {part}", args: { part: "" } },
    partHide:   { cat: "part", label: "hide part {part}", args: { part: "" } },
    setPartMaterial: { cat: "part", label: "set material of {part} to {material}", args: { part: "", material: "Plastic" } },
    setCollide: { cat: "part", label: "set {part} can collide {on}", args: { part: "", on: "true" } },
    setAnchored:{ cat: "part", label: "set {part} anchored {on}", args: { part: "", on: "true" } },
    movePart:   { cat: "part", label: "move part {part} by {x} {y} {z}", args: { part: "", x: "0", y: "1", z: "0" } },
    setPartPos: { cat: "part", label: "set part {part} position to {x} {y} {z}", args: { part: "", x: "0", y: "0", z: "0" } },
    setPartSize:{ cat: "part", label: "set part {part} size to {x} {y} {z}", args: { part: "", x: "4", y: "1", z: "4" } },
    rotatePart: { cat: "part", label: "rotate part {part} by {x} {y} {z} degrees", args: { part: "", x: "0", y: "90", z: "0" } },
    rotatePartTo:{ cat: "part", label: "set rotation of {part} to {x} {y} {z} degrees", args: { part: "", x: "0", y: "0", z: "0" } },
    tweenPart:  { cat: "part", label: "tween part {part} to {x} {y} {z} in {n} seconds", args: { part: "", x: "0", y: "3", z: "0", n: "1" } },
    clonePart:  { cat: "part", label: "clone {part} at offset {x} {y} {z} and store its name in {var}", args: { part: "", x: "2", y: "0", z: "0", var: "" } },
    spawnPart:  { cat: "part", label: "spawn {shape} at {x} {y} {z} size {sx} {sy} {sz} colour {color} and store its name in {var}", args: { shape: "1", x: "0", y: "3", z: "0", sx: "4", sy: "1", sz: "4", color: "#a3a2a5", var: "" } },
    movePartVar:   { cat: "part", label: "move part named by variable {partVar} by {x} {y} {z}", args: { partVar: "", x: "0", y: "1", z: "0" } },
    setPartPosVar: { cat: "part", label: "set position of part named by variable {partVar} to {x} {y} {z}", args: { partVar: "", x: "0", y: "0", z: "0" } },
    setPartSizeVar:{ cat: "part", label: "set size of part named by variable {partVar} to {x} {y} {z}", args: { partVar: "", x: "4", y: "1", z: "4" } },
    partColorVar:  { cat: "part", label: "set colour of part named by variable {partVar} to {color}", args: { partVar: "", color: "#ff4444" } },
    partTransVar:  { cat: "part", label: "set transparency of part named by variable {partVar} to {n}", args: { partVar: "", n: "0.5" } },
    rotatePartVar: { cat: "part", label: "rotate part named by variable {partVar} by {x} {y} {z} degrees", args: { partVar: "", x: "0", y: "90", z: "0" } },
    tweenPartVar:  { cat: "part", label: "tween part named by variable {partVar} to {x} {y} {z} in {n} seconds", args: { partVar: "", x: "0", y: "3", z: "0", n: "1" } },
    destroyPartVar:{ cat: "part", label: "destroy part named by variable {partVar}", args: { partVar: "" } },
    setPromptProp:{ cat: "world", label: "set prompt on {part} {promptProp} to {value}", args: { part: "", promptProp: "ActionText", value: "Use" } },
    setPartProp:{ cat: "part", label: "set {partProp} of part {part} to {value}", args: { part: "", partProp: "Transparency", value: "0" } },
    destroyPart:{ cat: "part", label: "destroy part {part}", args: { part: "" } },

    teleport:   { cat: "world", label: "teleport player to {x} {y} {z}", args: { x: "0", y: "3", z: "0" } },
    teleportPart:{ cat: "world", label: "teleport player to part {part}", args: { part: "" } },
    setGravity: { cat: "world", label: "set gravity to {n}", args: { n: "196.2" } },
    setGravityVar: { cat: "world", label: "set gravity to variable {var}", args: { var: "" } },
    forcefield: { cat: "world", label: "give player forcefield for {n} seconds", args: { n: "3" } },
    walkSpeed:  { cat: "world", label: "set walk speed to {n}", args: { n: "16" } },
    walkSpeedVar: { cat: "world", label: "set walk speed to variable {var}", args: { var: "" } },
    jumpPower:  { cat: "world", label: "set jump power to {n}", args: { n: "50" } },
    jumpPowerVar: { cat: "world", label: "set jump power to variable {var}", args: { var: "" } },
    setMaxHealth: { cat: "world", label: "set max health to {n}", args: { n: "100" } },
    setHealth:  { cat: "world", label: "set health to {n}", args: { n: "100" } },
    damage:     { cat: "world", label: "damage player by {n}", args: { n: "10" } },
    damageVar:  { cat: "world", label: "damage player by variable {var}", args: { var: "" } },
    heal:       { cat: "world", label: "heal player by {n}", args: { n: "10" } },
    healVar:    { cat: "world", label: "heal player by variable {var}", args: { var: "" } },
    kill:       { cat: "world", label: "kill player", args: {} },
    respawn:    { cat: "world", label: "respawn player", args: {} },

    print:   { cat: "debug", label: "log {text}", args: { text: "hello" } },
    printVar:{ cat: "debug", label: "log variable {var}", args: { var: "" } },

    /* ---- added: maths, positions, weather and natural disasters ---- */
    setVarSin: { cat: "var", label: "set {var} to sin of variable {var2}", args: { var: "", var2: "" } },
    setVarCos: { cat: "var", label: "set {var} to cos of variable {var2}", args: { var: "", var2: "" } },
    setVarSqrt: { cat: "var", label: "set {var} to square root of variable {var2}", args: { var: "", var2: "" } },
    setVarPow: { cat: "var", label: "set {var} to variable {var2} to the power {n}", args: { var: "", var2: "", n: "2" } },
    setVarMod: { cat: "var", label: "set {var} to variable {var2} mod {n}", args: { var: "", var2: "", n: "2" } },
    setVarSign: { cat: "var", label: "set {var} to sign of variable {var2} (-1, 0 or 1)", args: { var: "", var2: "" } },
    setVarRoundTo: { cat: "var", label: "set {var} to variable {var2} rounded to {n}", args: { var: "", var2: "", n: "0" } },
    setVarRandomInt: { cat: "var", label: "set {var} to random whole number {min} to {max}", args: { var: "", min: "1", max: "10" } },
    setVarDistanceParts: { cat: "var", label: "set {var} to distance from {part} to {part2}", args: { var: "", part: "", part2: "" } },
    setVarDistancePlayer: { cat: "var", label: "set {var} to distance from player to {part}", args: { var: "", part: "" } },
    setVarPlayerX: { cat: "var", label: "set {var} to player X", args: { var: "" } },
    setVarPlayerY: { cat: "var", label: "set {var} to player Y", args: { var: "" } },
    setVarPlayerZ: { cat: "var", label: "set {var} to player Z", args: { var: "" } },
    setVarPartX: { cat: "var", label: "set {var} to X of part {part}", args: { var: "", part: "" } },
    setVarPartY: { cat: "var", label: "set {var} to Y of part {part}", args: { var: "", part: "" } },
    setVarPartZ: { cat: "var", label: "set {var} to Z of part {part}", args: { var: "", part: "" } },
    setVarTime: { cat: "var", label: "set {var} to seconds since the game started", args: { var: "" } },
    setVarString: { cat: "var", label: "set {var} to variable {var2} followed by {text}", args: { var: "", var2: "", text: "" } },
    setVarLength: { cat: "var", label: "set {var} to length of variable {var2}", args: { var: "", var2: "" } },

    waitRandom: { cat: "flow", label: "wait random {min} to {max} seconds", args: { min: "0.5", max: "2" } },
    repeatUntil: { cat: "flow", label: "repeat until {var} {op} {value}", args: { var: "", op: "=", value: "0" }, body: true },
    ifTouching: { cat: "flow", label: "if the player is touching {part}", args: { part: "" }, body: true, elseBody: true },
    ifPlayerNear: { cat: "flow", label: "if the player is within {n} studs of {part}", args: { part: "", n: "10" }, body: true, elseBody: true },
    after: { cat: "flow", label: "after {n} seconds", args: { n: "1" }, body: true },

    toast: { cat: "ui", label: "show message {text}", args: { text: "Hello" } },
    setGuiColorVar: { cat: "ui", label: "set background color of {target} to variable {var}", args: { target: "", var: "" } },
    setGuiTextColorVar: { cat: "ui", label: "set text color of {target} to variable {var}", args: { target: "", var: "" } },
    setGuiSizeVar: { cat: "ui", label: "set size of {target} to variable {x} × variable {y}", args: { target: "", x: "", y: "" } },
    setGuiPosVar: { cat: "ui", label: "set position of {target} to variable {x}, variable {y}", args: { target: "", x: "", y: "" } },
    tweenGuiVar: { cat: "ui", label: "tween {target} to variable {x}, variable {y} in {n} seconds", args: { target: "", x: "", y: "", n: "1" } },
    pulseGui: { cat: "ui", label: "pulse {target} {times} times", args: { target: "", times: "3" } },
    setGuiRotationVar: { cat: "ui", label: "set rotation of {target} to variable {var} degrees", args: { target: "", var: "" } },
    setGuiTextSizeVar: { cat: "ui", label: "set text size of {target} to variable {var}", args: { target: "", var: "" } },

    spawnRock: { cat: "part", label: "spawn rock at {x} {y} {z} size {size} colour {color} and store it in {var}", args: { x: "0", y: "20", z: "0", size: "3", color: "#8b8b8b", var: "" } },
    spawnDebris: { cat: "part", label: "spawn {count} debris at {x} {y} {z} size {size} colour {color} and store them in {var}", args: { x: "0", y: "20", z: "0", count: "8", size: "1.5", color: "#9a8f80", var: "" } },
    explodeAt: { cat: "part", label: "explode at {x} {y} {z} radius {radius} force {force}", args: { x: "0", y: "1", z: "0", radius: "12", force: "40" } },
    explodePart: { cat: "part", label: "explode part {part} radius {radius} force {force}", args: { part: "", radius: "12", force: "40" } },
    pushPlayer: { cat: "part", label: "push player with force {x} {y} {z}", args: { x: "0", y: "30", z: "0" } },
    pushPart: { cat: "part", label: "push part {part} with force {x} {y} {z}", args: { part: "", x: "0", y: "30", z: "0" } },
    setPartVelocity: { cat: "part", label: "set velocity of part {part} to {x} {y} {z}", args: { part: "", x: "0", y: "0", z: "0" } },
    renamePart: { cat: "part", label: "rename part {part} to {text}", args: { part: "", text: "Part" } },
    setPartGlow: { cat: "part", label: "set part {part} glowing {on}", args: { part: "", on: "true" } },
    deletePartsNear: { cat: "part", label: "delete parts within {radius} of {x} {y} {z}", args: { x: "0", y: "0", z: "0", radius: "20" } },
    spawnWater: { cat: "part", label: "spawn water at {x} {y} {z} size {sx} {sy} {sz} and store it in {var}", args: { x: "0", y: "1", z: "0", sx: "30", sy: "1", sz: "30", var: "" } },
    spawnLava: { cat: "part", label: "spawn lava at {x} {y} {z} size {sx} {sy} {sz} and store it in {var}", args: { x: "0", y: "1", z: "0", sx: "30", sy: "1", sz: "30", var: "" } },
    attachLight: { cat: "part", label: "attach a {color} light to {part} brightness {n} range {radius}", args: { part: "", color: "#ffcc66", n: "2", radius: "20" } },

    spawnParticleBurst: { cat: "part", label: "burst {count} particles at {x} {y} {z} colour {color} speed {speed} size {size} life {life} gravity {gravity}", args: { x: "0", y: "5", z: "0", color: "#ff9a3c", count: "30", speed: "12", size: "0.3", life: "1.2", gravity: "8" } },
    spawnFallingPart: { cat: "part", label: "spawn falling part at {x} {y} {z} size {size} colour {color} velocity {vx} {vy} {vz} damage {damage} into {var}", args: { x: "0", y: "40", z: "0", size: "2", color: "#888888", vx: "0", vy: "0", vz: "0", damage: "0", var: "" } },
    spawnBeam: { cat: "part", label: "beam from {x} {y} {z} to {x2} {y2} {z2} colour {color} for {seconds} seconds", args: { x: "0", y: "40", z: "0", x2: "0", y2: "0", z2: "0", color: "#dff2ff", seconds: "0.2" } },
    pushPartsNear: { cat: "part", label: "push parts within {radius} of {x} {y} {z} away with force {force}", args: { x: "0", y: "1", z: "0", radius: "20", force: "8" } },
    damageNear: { cat: "part", label: "damage player {damage} if within {radius} of {x} {y} {z}", args: { x: "0", y: "1", z: "0", radius: "10", damage: "20" } },
    addLight: { cat: "world", label: "add {type} light to {part} colour {color} brightness {brightness} range {range}", args: { part: "", type: "PointLight", color: "#ffffff", brightness: "2", range: "20" } },
    setLight: { cat: "world", label: "set {prop} of light on {part} to {value}", args: { part: "", prop: "Brightness", value: "4" } },
    removeLight: { cat: "world", label: "remove lights from {part}", args: { part: "" } },
    shakeScreen: { cat: "world", label: "shake the screen {n} for {seconds} seconds", args: { n: "12", seconds: "1" } },
    flashScreen: { cat: "world", label: "flash the screen {color} for {seconds} seconds", args: { color: "#ffffff", seconds: "0.5" } },
    setFog: { cat: "world", label: "set fog to {color} near {near} far {far}", args: { color: "#aab4bb", near: "50", far: "300" } },
    setSky: { cat: "world", label: "set sky color to {color}", args: { color: "#8fb8f0" } },
    setLighting: {cat:"world",label:"set Lighting {lightingProp} to {value}",args:{lightingProp:"ClockTime",value:"14"}},
    launchPlayer: { cat: "world", label: "launch player with {x} {y} {z}", args: { x: "0", y: "50", z: "0" } },
    freezePlayer: { cat: "world", label: "freeze player for {seconds} seconds", args: { seconds: "3" } },
    setInvisible: { cat: "world", label: "make player invisible {on}", args: { on: "true" } },
    setFov: { cat: "world", label: "set camera field of view to {n}", args: { n: "70" } },
    damageOverTime: { cat: "world", label: "damage player {n} every second for {seconds} seconds", args: { n: "5", seconds: "5" } },
    healOverTime: { cat: "world", label: "heal player {n} every second for {seconds} seconds", args: { n: "5", seconds: "5" } },
  };
  const BLOCK_CATS = { security:"Server & Security",rig:"Character & Joints",shop: "Gamepasses", event: "Events", flow: "Flow", var: "Variables", ui: "UI", part: "Parts", world: "Player & Weather", debug: "Debug" };
  const BLOCK_COLORS = { security:"#8a4c26",rig:"#376d74",shop: "#793f9b", event: "#8a6a2f", flow: "#7c5a2d", var: "#9a5a2c", ui: "#2f5d8a", part: "#35664a", world: "#4a5568", debug: "#5a4a7a" };
  const BLOCK_PROPS = ["Text", "TextColor3", "TextSize", "TextTransparency", "BackgroundColor3", "BackgroundTransparency", "BorderSizePixel", "Visible", "ZIndex", "Position", "Size", "ScaleChildren", "ChildScaleMode", "Rotation", "Image", "ImageTransparency", "CanvasSize", "CanvasPosition", "ScrollBarThickness", "ScrollBarImageColor3", "ScrollingDirection"];
  const BLOCK_OPS = ["=", "≠", "<", ">", "≥", "≤"];

  let scriptEdit = null, selectedBlock = null, blockSeq = 0, blockClip = null, blockSearch = "", codeCM = null, loadingScriptCode = false;

  function scriptEditorState() {
    return scriptEdit ? { id:scriptEdit.id, mode:scriptEdit.mode, blocks:JSON.stringify(scriptEdit.blocks || []) } : null;
  }

  function loadScriptCode() {
    const cm = ensureCodeMirror(), value = scriptEdit.code || "";
    if (cm) {
      if (cm.getValue() !== value) {
        loadingScriptCode = true;
        try { cm.setValue(value); } finally { loadingScriptCode = false; }
      }
    } else $("stCodeText").value = value;
  }

  function restoreScriptEditor(previous) {
    if (!previous) return;
    const node = findAnyNode(previous.id)?.node;
    if (!isScript(node)) { closeScriptEditor(); return; }
    scriptEdit = node;
    selectedBlock = selectedBlock ? blockById(node.blocks || [], selectedBlock.id) : null;
    $("stScriptName").value = node.name;
    if (node.mode !== previous.mode) setScriptMode(node.mode, true);
    else if (node.mode === "code") loadScriptCode();
    else if (JSON.stringify(node.blocks || []) !== previous.blocks) renderBlocks();
    else updateBlockTools();
  }

  function selectBlock(id) {
    selectedBlock = blockById(scriptEdit?.blocks || [], id);
    for (const el of document.querySelectorAll("#stScriptStack [data-block]")) el.classList.toggle("isSel", el.dataset.block === selectedBlock?.id);
    updateBlockTools();
  }
  let blkDrag = null, blkDropLine = null, blkClickSuppress = 0;

  function blockColor(type) {
    const def = SCRIPT_BLOCKS[type];
    return (def && BLOCK_COLORS[def.cat]) || "#555";
  }

  function clearDropMarks() {
    if (blkDropLine && blkDropLine.parentElement) blkDropLine.remove();
    for (const el of document.querySelectorAll(".blkStack.dropOn")) el.classList.remove("dropOn");
    const trash = document.querySelector(".blkTrash");
    if (trash) trash.classList.remove("on");
    const pal = $("stPalette");
    if (pal) pal.classList.remove("dragOver");
  }

  function endBlockDrag() {
    if (blkDrag && blkDrag.ghost) blkDrag.ghost.remove();
    blkDrag = null;
    clearDropMarks();
    document.body.classList.remove("blkDragging");
    for (const el of document.querySelectorAll(".isDragging")) el.classList.remove("isDragging");
  }

  function dropLineAt(stack, index) {
    if (!blkDropLine) { blkDropLine = document.createElement("div"); blkDropLine.className = "blkDropLine"; }
    const kids = Array.from(stack.children).filter(child => child.dataset && child.dataset.block);
    const before = kids[index] || null;
    if (blkDropLine.parentElement !== stack || blkDropLine.nextSibling !== before) {
      stack.insertBefore(blkDropLine, before);
    }
  }

  /* ---- pointer dragging for blocks (palette and stack) ---- */
  function beginBlockPointerDrag(e, source) {
    if (e.button !== 0 || !scriptEdit) return;
    if (e.target.closest("input,select,button,a")) return;
    const row = e.target.closest(".blkRow");
    if (!row) return;
    let srcEl = source === "palette" ? row.closest("[data-palette]") : row.closest("[data-block]");
    if (!srcEl) return;
    if (source !== "palette" && !srcEl.closest("#stScriptStack")) return;
    const payload = source === "palette"
      ? { from: "palette", type: srcEl.dataset.palette }
      : { from: "script", id: srcEl.dataset.block };
    if (!payload.type && !payload.id) return;
    blkDrag = { payload, srcEl, x: e.clientX, y: e.clientY, started: false, ghost: null };
  }

  function startBlockGhost() {
    const drag = blkDrag;
    if (!drag || drag.ghost) return;
    const row = drag.srcEl.querySelector(":scope > .blkRow");
    const ghost = document.createElement("div");
    ghost.className = "blk blkGhost" + (drag.srcEl.classList.contains("blkHat") ? " blkHat" : "");
    ghost.style.setProperty("--blk-color", getComputedStyle(drag.srcEl).backgroundColor);
    ghost.style.width = Math.round(drag.srcEl.getBoundingClientRect().width) + "px";
    ghost.innerHTML = row ? row.outerHTML : "";
    document.body.appendChild(ghost);
    drag.ghost = ghost;
    drag.started = true;
    drag.srcEl.classList.add("isDragging");
    document.body.classList.add("blkDragging");
  }

  function moveBlockPointerDrag(e) {
    const drag = blkDrag;
    if (!drag) return;
    if (!drag.started) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return;
      startBlockGhost();
    }
    e.preventDefault();
    drag.ghost.style.transform = "translate(" + (e.clientX + 12) + "px, " + (e.clientY + 10) + "px)";
    autoScrollBlockCanvas(e.clientY);
    drag.target = blockDropTargetAt(e.clientX, e.clientY);
  }

  function autoScrollBlockCanvas(y) {
    const canvas = document.querySelector("#stScriptEditor .stScriptCanvas");
    if (!canvas) return;
    const r = canvas.getBoundingClientRect();
    if (y < r.top + 48) canvas.scrollTop -= 18;
    else if (y > r.bottom - 48) canvas.scrollTop += 18;
  }

  function blockDropTargetAt(x, y) {
    clearDropMarks();
    const el = document.elementFromPoint(x, y);
    if (!el) return null;
    const trash = el.closest(".blkTrash");
    if (trash) { trash.classList.add("on"); return { kind: "trash" }; }
    const stack = el.closest(".blkStack");
    if (stack) {
      const ownerId = stack.dataset.drop;
      const payload = blkDrag && blkDrag.payload;
      let def = null;
      if (payload) {
        if (payload.from === "palette") def = SCRIPT_BLOCKS[payload.type];
        else { const hit = findBlockEntry(scriptEdit.blocks || [], payload.id); def = hit && SCRIPT_BLOCKS[hit.block.type]; }
      }
      if (def && def.hat && ownerId !== "root") return null;
      stack.classList.add("dropOn");
      const index = dropIndex(stack, y);
      dropLineAt(stack, index);
      return { kind: "stack", ownerId, index };
    }
    if (el.closest(".stScriptCanvas")) {
      const root = document.querySelector("#stScriptStack > .blkStack");
      if (!root) return null;
      root.classList.add("dropOn");
      const count = root.querySelectorAll(":scope > .blk").length;
      dropLineAt(root, count);
      return { kind: "root", count };
    }
    return null;
  }

  function endBlockPointerDrag(e) {
    const drag = blkDrag;
    if (!drag) return;
    let target = null;
    if (drag.started) {
      target = blockDropTargetAt(e.clientX, e.clientY);
      blkClickSuppress = Date.now() + 250;
      if (e.cancelable) e.preventDefault();
    }
    blkDrag = null;
    if (drag.started && target) {
      if (target.kind === "trash" && drag.payload.from === "script") {
        const entry = findBlockEntry(scriptEdit.blocks || [], drag.payload.id);
        if (entry) {
          structuralCommit();
          entry.list.splice(entry.index, 1);
          if (selectedBlock && selectedBlock.id === drag.payload.id) selectedBlock = null;
          markDirty();
          renderBlocks();
          structuralCommit();
        }
      } else if (target.kind === "stack") {
        applyBlockDrop(drag.payload, target.ownerId, target.index);
      } else if (target.kind === "root") {
        applyBlockDrop(drag.payload, "root", target.count);
      }
    }
    if (drag.ghost) drag.ghost.remove();
    clearDropMarks();
    document.body.classList.remove("blkDragging");
    for (const el of document.querySelectorAll(".isDragging")) el.classList.remove("isDragging");
  }

  function cancelBlockPointerDrag() {
    const drag = blkDrag;
    if (!drag) return;
    if (drag.ghost) drag.ghost.remove();
    blkDrag = null;
    clearDropMarks();
    document.body.classList.remove("blkDragging");
    for (const el of document.querySelectorAll(".isDragging")) el.classList.remove("isDragging");
  }

  function newBlock(type) {
    const def = SCRIPT_BLOCKS[type];
    if (!def) return null;
    const block = {
      id: "b" + (++blockSeq) + Math.random().toString(36).slice(2, 5),
      type,
      args: Object.assign({}, def.args),
    };
    if (def.body) block.body = [];
    if (def.elseBody) block.elseBody = [];
    return block;
  }

  function ensureScriptVars(node) { if (!Array.isArray(node.vars)) node.vars = []; return node.vars; }

  function setHat(block) {
    if (!scriptEdit || !block) return;
    structuralCommit();
    const root = scriptEdit.blocks || (scriptEdit.blocks = []);
    const existing = findBlockEntry(root, block.id);
    if (existing) existing.list.splice(existing.index, 1);
    for (let i = root.length - 1; i >= 0; i--) {
      if (SCRIPT_BLOCKS[root[i].type] && SCRIPT_BLOCKS[root[i].type].hat) root.splice(i, 1);
    }
    root.unshift(block);
    selectedBlock = block;
    markDirty();
    renderBlocks();
    structuralCommit();
  }

  function promptVariable() {
    if (!scriptEdit) return;
    StudioUI.dialog({
      title: "Make a Variable",
      body: '<label class="rsField">Variable name<input id="stVarName" type="text" maxlength="30" spellcheck="false" placeholder="score"></label>'
        + '<label class="rsField">Starting value<input id="stVarValue" type="text" maxlength="40" spellcheck="false" value="0"></label>'
        + '<div class="rsAbout">Variables are shared by every script in this game.</div>',
      buttons: [
        { label: "Cancel" },
        {
          label: "Create",
          primary: true,
          onClick: () => {
            const nameInput = $("stVarName");
            const valueInput = $("stVarValue");
            const raw = String((nameInput && nameInput.value) || "").replace(/[^A-Za-z0-9_ ]/g, "").trim().slice(0, 30);
            if (!raw) return false;
            ensureGui();
            if (!(raw in game.map.vars)) game.map.vars[raw] = String((valueInput && valueInput.value) || "0").slice(0, 40);
            markDirty();
            renderPalette();
            renderBlocks();
          },
        },
      ],
    });
    setTimeout(() => { const input = $("stVarName"); if (input) input.focus(); }, 30);
  }

  function removeVariable(name) {
    if (!game || !game.map || !game.map.vars) return;
    delete game.map.vars[name];
    markDirty();
    renderPalette();
    renderBlocks();
  }

  function guiNamesForScripts() { return [...new Set(InstanceTree.nodes(game.map).filter(n=>InstanceTree.visual.has(n.class)).map(n=>n.name))]; }

  function blockSlotPlaceholder(key) {
    return ({ target: "object", prop: "property", promptProp: "property", partProp: "property", op: "=", n: "number", text: "text", value: "value", on: "yes / no", key: "key", var2: "variable", var3: "variable", partVar: "variable", part2: "part", mop: "+", min: "number", max: "number", sx: "size", sy: "size", sz: "size", material: "material", shape: "shape" })[key] || key;
  }

  function blockInputHtml(key, block) {
    const value = block.args[key] == null ? "" : block.args[key];
    const common = ' data-arg="' + key + '" draggable="false"';
    const choices = list => value !== "" && !list.includes(value) ? list.concat(value) : list;
    if (key === "jointClass") return '<select class="blkInput"' + common + ">" + optionList(["Motor6D","Weld","WeldConstraint"],value) + "</select>";
    if (key === "target") {
      const names = choices(guiNamesForScripts());
      return '<select class="blkInput"' + common + '><option value="">— object —</option>'
        + names.map(n => '<option value="' + esc(n) + '"' + (n === value ? " selected" : "") + ">" + esc(n) + "</option>").join("")
        + "</select>";
    }
    if (key === "part" || key === "part2") {
      const names = choices(Array.from(new Set(parts.map(p => p.name))));
      return '<select class="blkInput"' + common + '><option value="">— part —</option>'
        + names.map(n => '<option value="' + esc(n) + '"' + (n === value ? " selected" : "") + ">" + esc(n) + "</option>").join("")
        + "</select>";
    }
    if (key === "var" || key === "var3" || key === "partVar") {
      const vars = choices((game && game.map && game.map.vars) ? Object.keys(game.map.vars) : []);
      return '<select class="blkInput"' + common + '><option value="">— variable —</option>'
        + vars.map(n => '<option value="' + esc(n) + '"' + (n === value ? " selected" : "") + ">" + esc(n) + "</option>").join("")
        + "</select>";
    }
    if (key === "material") {
      return '<select class="blkInput"' + common + ">" + optionList(MATERIALS, value || "Plastic") + "</select>";
    }
    if (key === "shape") {
      return '<select class="blkInput"' + common + ">" + SHAPES.map((name, i) => '<option value="' + i + '"' + (String(i) === String(value) ? " selected" : "") + ">" + esc(name) + "</option>").join("") + "</select>";
    }
    if (key === "prop") return '<select class="blkInput"' + common + ">" + optionList(BLOCK_PROPS, value || "Text") + "</select>";
    if (key === "lightingProp") return '<select class="blkInput"' + common + ">" + optionList(Object.keys(SceneLighting.defaults), value || "ClockTime") + "</select>";
    if (key === "promptProp") return '<select class="blkInput"' + common + ">" + optionList(["ActionText", "ObjectText", "Enabled", "HoldDuration", "MaxActivationDistance", "KeyboardKey"], value || "ActionText") + "</select>";
    if (key === "partProp") return '<select class="blkInput"' + common + ">" + optionList(["Color", "Transparency", "Anchored", "CanCollide", "Material"], value || "Transparency") + "</select>";
    if (key === "op") return '<select class="blkInput"' + common + ">" + optionList(BLOCK_OPS, value || "=") + "</select>";
    if (key === "key") {
      const list = [["space", "Space"], ["w", "W"], ["a", "A"], ["s", "S"], ["d", "D"], ["shift", "Shift"], ["e", "E"], ["q", "Q"], ["r", "R"], ["f", "F"], ["g", "G"], ["enter", "Enter"], ["arrowup", "Up"], ["arrowdown", "Down"], ["arrowleft", "Left"], ["arrowright", "Right"]];
      return '<select class="blkInput"' + common + ">" + list.map(([v, label]) => '<option value="' + v + '"' + (v === value ? " selected" : "") + ">" + label + "</option>").join("") + "</select>";
    }
    if (key === "var2") {
      const vars = choices((game && game.map && game.map.vars) ? Object.keys(game.map.vars) : []);
      return '<select class="blkInput"' + common + '><option value="">— variable —</option>'
        + vars.map(n => '<option value="' + esc(n) + '"' + (n === value ? " selected" : "") + ">" + esc(n) + "</option>").join("")
        + "</select>";
    }
    if (key === "mop") {
      return '<select class="blkInput"' + common + ">" + optionList(["+", "-", "×", "÷"], value || "+") + "</select>";
    }
    if (key === "min" || key === "max") return '<input class="blkInput blkNum" type="number" step="0.1"' + common + ' value="' + esc(value) + '">';
    if (key === "on") {
      const on = value !== "false";
      return '<select class="blkInput"' + common + '><option value="true"' + (on ? " selected" : "") + ">yes</option><option value=\"false\"" + (on ? "" : " selected") + ">no</option></select>";
    }
    if (key === "color") return '<input class="blkInput blkColor" type="color"' + common + ' value="' + esc(value || "#ff4444") + '">';
    if (key === "rx" || key === "ry" || key === "rz" || key === "x" || key === "y" || key === "z" || key === "x2" || key === "y2" || key === "z2" || key === "vx" || key === "vy" || key === "vz") return '<input class="blkInput blkAxis" type="number" step="1"' + common + ' value="' + esc(value) + '">';
    if (["n", "sx", "sy", "sz", "seconds", "strength", "height", "speed", "intensity", "radius", "force", "damage", "count", "size", "near", "far", "times", "life", "gravity"].includes(key)) return '<input class="blkInput blkNum" type="number" step="0.1"' + common + ' value="' + esc(value) + '">';
    return '<input class="blkInput blkText" type="text"' + common + ' value="' + esc(value) + '">';
  }

  function blockLabelHtml(def, block, palette) {
    const parts = def.label.split(/\{(\w+)\}/g);
    let html = "";
    for (let i = 0; i < parts.length; i++) {
      if (i % 2 === 0) { if (parts[i]) html += '<span class="blkText">' + esc(parts[i]) + "</span>"; }
      else if (palette) html += '<span class="blkSlot">' + blockSlotPlaceholder(parts[i]) + "</span>";
      else html += blockInputHtml(parts[i], block);
    }
    return html;
  }

  function renderScriptProps(box, node) {
    const key = listKeyOf(node);
    const parentName = instanceParentName(node.id);
    const blocks = (node.blocks || []).length;
    box.innerHTML =
      '<div class="rsPropGroup">Data</div>'
      + '<div class="rsPropRow"><span class="rsPropLabel">Name</span><input type="text" data-gp="Name" maxlength="40" value="' + esc(node.name) + '"></div>'
      + '<div class="rsPropRow"><span class="rsPropLabel">Class</span><span class="rsPropVal">' + esc(node.class) + "</span></div>"
      + '<div class="rsPropRow"><span class="rsPropLabel">Parent</span><span class="rsPropVal">' + esc(parentName) + "</span></div>"
      + '<div class="rsPropGroup">Script</div>'
      + '<div class="rsPropRow"><span class="rsPropLabel">Runs</span><span class="rsPropVal">' + (node.class === "Script" ? "Server · on start" : "Client · on start") + "</span></div>"
      + '<div class="rsPropRow"><span class="rsPropLabel">Mode</span><span class="rsPropVal">' + (node.mode === "code" ? "Luau code" : "Blocks") + "</span></div>"
      + '<div class="rsPropRow"><span class="rsPropLabel">' + (node.mode === "code" ? "Lines" : "Blocks") + '</span><span class="rsPropVal">' + (node.mode === "code" ? String((node.code || "").split("\n").length) : blocks) + "</span></div>"
      + '<div class="rsPropRow"><button type="button" class="rsBtn rsOpenScript" data-open-script="1">Open block editor</button></div>';
  }

  function ensureCodeMirror() {
    if (codeCM || !window.CodeMirror || !$("stCodeText")) return codeCM;
    codeCM = window.CodeMirror.fromTextArea($("stCodeText"), {
      mode: "lua", lineNumbers: true, indentUnit: 2, tabSize: 2, lineWrapping: false,
      viewportMargin: 20, matchBrackets: true, autoCloseBrackets: true, styleActiveLine: true,
      extraKeys: {
        Tab: cm => cm.replaceSelection("  "),
        "Ctrl-Enter": () => { closeScriptEditor(); startPlay(false); },
      },
    });
    codeCM.on("change", () => {
      if (!scriptEdit || loadingScriptCode) return;
      scriptEdit.code = codeCM.getValue();
      markDirty();
    });
    return codeCM;
  }

  function setScriptMode(mode, silent) {
    if (!scriptEdit) return;
    mode = mode === "code" ? "code" : "blocks";
    scriptEdit.mode = mode;
    for (const b of document.querySelectorAll("#stScriptMode button")) b.classList.toggle("on", b.dataset.smode === mode);
    const code = mode === "code";
    $("stScriptMain").hidden = code;
    $("stScriptTools").hidden = code;
    $("stCodeMain").hidden = !code;
    $("stScriptHint").textContent = code
      ? ((scriptEdit.plugin || /studio\./.test(String(scriptEdit.code || ""))) ? "Plugin script · studio.* API · Esc closes" : "Luau · Esc closes")
      : "Drag blocks into the stack · right-click a block for copy/paste · Del removes the selected block · Esc closes";
    if (code) {
      if (!scriptEdit.code) scriptEdit.code = 'print("Hello World")\n';
      const cm = ensureCodeMirror();
      if (cm) {
        loadScriptCode();
        setTimeout(() => { cm.refresh(); if (!silent) cm.focus(); }, 0);
      } else {
        const ta = $("stCodeText");
        ta.value = scriptEdit.code;
        if (!silent) setTimeout(() => ta.focus(), 0);
      }
    } else {
      renderPalette();
      renderBlocks();
    }
    if (!silent) markDirty();
  }

  async function openScriptEditor(node) {
    if (!isScript(node) || playing) return;
    if (window.StudioTeam?.isActive() && !await StudioTeam.acquireScript(node.id)) return;
    if (!running || playing) return;
    const current = findAnyNode(node.id);
    if (current) node = current.node;
    endBlockDrag();
    closeInsertMenu();
    closeContextMenu();
    closeMenus();
    scriptEdit = node;
    selectedBlock = null;
    if (!Array.isArray(scriptEdit.blocks)) scriptEdit.blocks = [];
    if (typeof scriptEdit.code !== "string") scriptEdit.code = "";
    $("stScriptEditor").hidden = false;
    $("stScriptName").value = node.name;
    const badge = $("stScriptClass");
    badge.textContent = node.class;
    badge.className = "stScriptBadge " + (node.class === "Script" ? "isServer" : "isLocal");
    setScriptMode(node.mode === "code" ? "code" : "blocks", true);
    if (node.mode !== "code") $("stScriptStack").focus();
  }

  function closeScriptEditor() {
    const panel = $("stScriptEditor");
    if (!panel || panel.hidden) return;
    endBlockDrag();
    panel.hidden = true;
    scriptEdit = null;
    if (window.StudioTeam?.isActive()) StudioTeam.releaseScript();
    selectedBlock = null;
    renderTree();
    renderProps();
  }

  function renderPalette() {
    const box = $("stPalette");
    if (!box) return;
    let html = '<div class="blkPaletteHead">Blocks</div>'
      + '<label class="blkSearch"><input id="stBlockSearch" type="search" maxlength="40" placeholder="Search blocks" autocomplete="off" spellcheck="false" value="' + esc(blockSearch) + '"></label>';
    const needle = blockSearch.trim().toLowerCase();
    for (const cat of Object.keys(BLOCK_CATS)) {
      const rows = Object.entries(SCRIPT_BLOCKS).filter(([type, def]) => def.cat === cat && (!needle || (def.label + " " + type).toLowerCase().includes(needle)));
      if (!rows.length) continue;
      const color = BLOCK_COLORS[cat] || "#555";
      html += '<div class="blkCat"><i class="blkCatDot" style="background:' + color + '"></i>' + BLOCK_CATS[cat] + "</div>";
      for (const [type, def] of rows) {
        html += '<div class="blk blkPaletteItem blk-' + cat + (def.hat ? " blkHat" : "") + '" role="button" tabindex="0" data-palette="' + type + '" style="--blk-color:' + color + '">'
          + '<div class="blkRow">' + blockLabelHtml(def, { args: {} }, true) + "</div></div>";
      }
    }
    const vars = (game && game.map && game.map.vars) ? Object.keys(game.map.vars) : [];
    html += '<div class="blkCat"><i class="blkCatDot" style="background:#9a5a2c"></i>My Variables</div>'
      + '<div class="blkVars">' + (vars.length
        ? vars.map(v => '<span class="blkVarChip">' + esc(v) + '<button type="button" data-del-var="' + esc(v) + '" aria-label="Delete ' + esc(v) + '">&times;</button></span>').join("")
        : '<span class="blkVarsEmpty">No variables yet</span>') + "</div>"
      + '<button type="button" class="blkAddVar" data-add-var="1">+ Make a Variable</button>'
      + '<div class="blkTrash" data-trash="1" tabindex="0" aria-label="Delete blocks"><b>Delete</b><span>Drop a block here to remove it</span></div>';
    box.innerHTML = html;
  }

  function renderBlocks() {
    const stack = $("stScriptStack");
    if (!stack || !scriptEdit) return;
    stack.innerHTML = "";
    stack.classList.toggle("isBlank", !(scriptEdit.blocks || []).length);
    stack.appendChild(renderStack(scriptEdit.blocks || [], "root", true));
    updateBlockTools();
  }

  function renderStack(list, ownerId, showIntro) {
    const wrap = document.createElement("div");
    wrap.className = "blkStack";
    wrap.dataset.drop = ownerId;
    if (ownerId === "root") { wrap.tabIndex = 0; wrap.setAttribute("aria-label", "Script stack"); }
    if (showIntro && !list.length) {
      const intro = document.createElement("div");
      intro.className = "blkIntro";
      intro.innerHTML = '<b>Build your script</b><span>Drag an event block from the left, then stack action blocks underneath it.</span>';
      wrap.appendChild(intro);
    }
    let prevColor = "";
    for (const block of list) {
      if (!SCRIPT_BLOCKS[block.type]) continue;
      const el = renderBlock(block);
      if (prevColor) { el.style.setProperty("--prev-color", prevColor); el.classList.add("hasPrev"); }
      prevColor = blockColor(block.type);
      wrap.appendChild(el);
    }
    wireStackDrop(wrap);
    return wrap;
  }

  function renderBlock(block) {
    const def = SCRIPT_BLOCKS[block.type];
    const el = document.createElement("div");
    if (!def) return el;
    el.className = "blk blk-" + def.cat + (def.hat ? " blkHat" : "") + (selectedBlock === block ? " isSel" : "");
    el.dataset.block = block.id;
    el.tabIndex = 0;
    el.style.setProperty("--blk-color", blockColor(block.type));
    el.innerHTML = '<div class="blkRow">' + blockLabelHtml(def, block) + "</div>";
    if (def.body) {
      const body = renderStack(block.body || [], block.id);
      body.classList.add("blkBody");
      el.appendChild(body);
    }
    if (def.elseBody) {
      const label = document.createElement("div");
      label.className = "blkElseLabel";
      label.textContent = "else";
      el.appendChild(label);
      const alt = renderStack(block.elseBody || [], block.id + ":else");
      alt.classList.add("blkBody", "blkElseBody");
      el.appendChild(alt);
    }
    // Bind only this row. Descendant rows have their own block handlers.
    for (const input of el.querySelectorAll(":scope > .blkRow [data-arg]")) {
      const set = () => {
        // Team refreshes and undo replace map objects, even when values match.
        const current = blockById(scriptEdit?.blocks || [], block.id);
        if (!current) return;
        current.args[input.dataset.arg] = input.value;
        markDirty();
      };
      input.addEventListener("input", set);
      input.addEventListener("change", set);
      input.addEventListener("focus", () => { structuralCommit(); selectBlock(block.id); });
      input.addEventListener("blur", structuralCommit);
      input.addEventListener("pointerdown", e => e.stopPropagation());
      input.addEventListener("dragstart", e => e.preventDefault());
    }
    el.addEventListener("click", e => {
      e.stopPropagation();
      if (Date.now() < blkClickSuppress) return;
      if (e.target.closest("input,select")) return;
      selectBlock(block.id);
    });
    return el;
  }

  function blockById(blocks, id) {
    for (const block of blocks || []) {
      if (block.id === id) return block;
      for (const list of [block.body, block.elseBody]) {
        if (!list) continue;
        const hit = blockById(list, id);
        if (hit) return hit;
      }
    }
    return null;
  }

  function findBlockEntry(blocks, id, list) {
    const arr = list || blocks;
    for (let i = 0; i < arr.length; i++) {
      if (arr[i].id === id) return { block: arr[i], list: arr, index: i };
      for (const sub of [arr[i].body, arr[i].elseBody]) {
        if (!sub) continue;
        const hit = findBlockEntry(sub, id, sub);
        if (hit) return hit;
      }
    }
    return null;
  }

  function blockContainsId(block, id) {
    for (const kid of (block.body || []).concat(block.elseBody || [])) {
      if (kid.id === id || blockContainsId(kid, id)) return true;
    }
    return false;
  }

  function dropIndex(stackEl, clientY) {
    const kids = Array.from(stackEl.children).filter(child => child.dataset && child.dataset.block);
    for (let i = 0; i < kids.length; i++) {
      const r = kids[i].getBoundingClientRect();
      if (clientY < r.top + r.height / 2) return i;
    }
    return kids.length;
  }

  function wireStackDrop(el) {
    el.addEventListener("dragover", e => {
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) e.dataTransfer.dropEffect = (blkDrag && blkDrag.from === "palette") ? "copy" : "move";
      el.classList.add("dropOn");
      dropLineAt(el, dropIndex(el, e.clientY));
    });
    el.addEventListener("dragleave", e => {
      if (el.contains(e.relatedTarget)) return;
      el.classList.remove("dropOn");
      if (blkDropLine && blkDropLine.parentElement === el) blkDropLine.remove();
    });
    el.addEventListener("drop", e => {
      e.preventDefault();
      e.stopPropagation();
      clearDropMarks();
      if (!scriptEdit) return;
      let payload = null;
      try { payload = JSON.parse(e.dataTransfer.getData("text/plain") || "null"); } catch (_) {}
      applyBlockDrop(payload, el.dataset.drop, dropIndex(el, e.clientY));
    });
  }

  function applyBlockDrop(payload, ownerId, index) {
    if (!payload || !scriptEdit) return;
    const payloadDef = payload.from === "palette"
      ? SCRIPT_BLOCKS[payload.type]
      : (() => { const found = findBlockEntry(scriptEdit.blocks || [], payload.id); return found ? SCRIPT_BLOCKS[found.block.type] : null; })();
    if (payloadDef && payloadDef.hat) {
      if (ownerId !== "root") return;
      if (payload.from === "palette") setHat(newBlock(payload.type));
      else {
        const entry = findBlockEntry(scriptEdit.blocks || [], payload.id);
        if (entry) setHat(entry.block);
      }
      return;
    }
    const parentId = ownerId.replace(/:else$/, "");
    const owner = ownerId === "root" ? null : blockById(scriptEdit.blocks || [], parentId);
    const targetList = ownerId === "root"
      ? (scriptEdit.blocks || (scriptEdit.blocks = []))
      : ownerId.slice(-5) === ":else"
        ? (owner ? (owner.elseBody || (owner.elseBody = [])) : null)
        : (owner && owner.body ? owner.body : null);
    if (!targetList) return;
    if (payload.from === "palette") {
      const block = newBlock(payload.type);
      if (!block) return;
      structuralCommit();
      targetList.splice(Math.max(0, Math.min(index, targetList.length)), 0, block);
      selectedBlock = block;
    } else {
      const entry = findBlockEntry(scriptEdit.blocks || [], payload.id);
      if (!entry) return;
      if (payload.id === parentId || blockContainsId(entry.block, parentId)) return;
      structuralCommit();
      const sameList = entry.list === targetList;
      entry.list.splice(entry.index, 1);
      let at = index;
      if (sameList && entry.index < index) at--;
      targetList.splice(Math.max(0, Math.min(at, targetList.length)), 0, entry.block);
      selectedBlock = entry.block;
    }
    markDirty();
    renderBlocks();
    structuralCommit();
  }

  function deleteSelectedBlock() {
    if (!scriptEdit || !selectedBlock) return;
    structuralCommit();
    const entry = findBlockEntry(scriptEdit.blocks || [], selectedBlock.id);
    if (entry) entry.list.splice(entry.index, 1);
    selectedBlock = null;
    markDirty();
    renderBlocks();
    structuralCommit();
  }

  function cloneBlockTree(block) {
    const copy = JSON.parse(JSON.stringify(block));
    (function regen(b) {
      b.id = "b" + (++blockSeq) + Math.random().toString(36).slice(2, 5);
      for (const list of [b.body, b.elseBody]) for (const kid of list || []) regen(kid);
    })(copy);
    return copy;
  }

  function copyBlockSelection(cut) {
    if (!scriptEdit || !selectedBlock) return;
    blockClip = JSON.parse(JSON.stringify(selectedBlock));
    if (cut) {
      structuralCommit();
      const entry = findBlockEntry(scriptEdit.blocks || [], selectedBlock.id);
      if (entry) entry.list.splice(entry.index, 1);
      selectedBlock = null;
      markDirty();
      renderBlocks();
      structuralCommit();
    }
    updateBlockTools();
  }

  function pasteBlockSelection() {
    if (!scriptEdit || !blockClip) return;
    const copy = cloneBlockTree(blockClip);
    const def = SCRIPT_BLOCKS[copy.type];
    if (!def) return;
    if (def.hat) { setHat(copy); return; }
    structuralCommit();
    let list = scriptEdit.blocks || (scriptEdit.blocks = []);
    let index = list.length;
    if (selectedBlock) {
      const entry = findBlockEntry(scriptEdit.blocks || [], selectedBlock.id);
      if (entry) { list = entry.list; index = entry.index + 1; }
    }
    list.splice(Math.max(0, Math.min(index, list.length)), 0, copy);
    selectedBlock = copy;
    markDirty();
    renderBlocks();
    structuralCommit();
  }

  function duplicateSelectedBlock() {
    if (!scriptEdit || !selectedBlock) return;
    blockClip = JSON.parse(JSON.stringify(selectedBlock));
    pasteBlockSelection();
  }

  function moveSelectedBlock(delta) {
    if (!scriptEdit || !selectedBlock) return;
    const entry = findBlockEntry(scriptEdit.blocks || [], selectedBlock.id);
    if (!entry) return;
    const at = entry.index + delta;
    if (at < 0 || at >= entry.list.length) return;
    structuralCommit();
    entry.list.splice(entry.index, 1);
    entry.list.splice(at, 0, entry.block);
    markDirty();
    renderBlocks();
    structuralCommit();
  }

  function updateBlockTools() {
    const set = (id, on) => { const b = $(id); if (b) b.disabled = !on; };
    const has = !!scriptEdit && !!selectedBlock;
    set("stBlkCopy", has);
    set("stBlkCut", has);
    set("stBlkPaste", !!scriptEdit && !!blockClip);
    set("stBlkDup", has);
    set("stBlkDel", has);
    let up = false, down = false;
    if (has) {
      const entry = findBlockEntry(scriptEdit.blocks || [], selectedBlock.id);
      if (entry) { up = entry.index > 0; down = entry.index < entry.list.length - 1; }
    }
    set("stBlkUp", up);
    set("stBlkDown", down);
  }

  function bindScriptEditor() {
    const close = $("stScriptClose");
    if (close) close.addEventListener("click", closeScriptEditor);
    const name = $("stScriptName");
    if (name) name.addEventListener("input", () => {
      if (!scriptEdit) return;
      scriptEdit.name = String(name.value || "").replace(/[\u0000-\u001f<>]/g, "").slice(0, 40) || scriptEdit.class;
      renderTree();
      markDirty();
    });
    for (const b of document.querySelectorAll("#stScriptMode button")) {
      b.addEventListener("click", () => setScriptMode(b.dataset.smode, false));
    }
    const codeText = $("stCodeText");
    if (codeText) {
      codeText.addEventListener("input", () => {
        if (codeCM || !scriptEdit) return;
        scriptEdit.code = codeText.value;
        markDirty();
      });
      codeText.addEventListener("keydown", e => {
        e.stopPropagation();
        if (e.key === "Tab") {
          e.preventDefault();
          const s = codeText.selectionStart, en = codeText.selectionEnd;
          codeText.setRangeText("  ", s, en, "end");
          codeText.dispatchEvent(new Event("input", { bubbles: true }));
        }
        if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
          e.preventDefault();
          closeScriptEditor();
          startPlay(false);
        }
      });
    }
    const runCode = $("stCodeRun");
    if (runCode) runCode.addEventListener("click", () => { closeScriptEditor(); startPlay(false); });
    const palette = $("stPalette");
    if (palette) {
      palette.addEventListener("input", e => {
        if (!e.target || e.target.id !== "stBlockSearch") return;
        blockSearch = e.target.value || "";
        const pos = e.target.selectionStart || 0;
        renderPalette();
        const inp = $("stBlockSearch");
        if (inp) { inp.focus(); try { inp.setSelectionRange(pos, pos); } catch (_) {} }
      });
      palette.addEventListener("keydown", e => { if (e.target && e.target.id === "stBlockSearch") e.stopPropagation(); });
      palette.addEventListener("click", e => {
        const add = e.target.closest("[data-add-var]");
        if (add) { promptVariable(); return; }
        const del = e.target.closest("[data-del-var]");
        if (del) { removeVariable(del.dataset.delVar); return; }
        const item = e.target.closest("[data-palette]");
        if (!item || !scriptEdit) return;
        if (Date.now() < blkClickSuppress) return;
        const block = newBlock(item.dataset.palette);
        if (!block) return;
        if (SCRIPT_BLOCKS[block.type].hat) { setHat(block); return; }
        structuralCommit();
        (scriptEdit.blocks || (scriptEdit.blocks = [])).push(block);
        selectedBlock = block;
        markDirty();
        renderBlocks();
        structuralCommit();
      });
      palette.addEventListener("pointerdown", e => beginBlockPointerDrag(e, "palette"));
    }
    const stackBox = $("stScriptStack");
    if (stackBox) stackBox.addEventListener("pointerdown", e => beginBlockPointerDrag(e, "script"));
    if (stackBox) stackBox.addEventListener("contextmenu", e => {
      const el = e.target.closest("[data-block]");
      if (!el || !scriptEdit) return;
      e.preventDefault(); e.stopPropagation();
      const entry = findBlockEntry(scriptEdit.blocks || [], el.dataset.block);
      if (!entry) return;
      selectedBlock = entry.block;
      renderBlocks();
      openContextMenu(e.clientX, e.clientY, { kind: "block", id: entry.block.id });
    });
    const tools = [
      ["stBlkCopy", () => copyBlockSelection(false)],
      ["stBlkCut", () => copyBlockSelection(true)],
      ["stBlkPaste", () => pasteBlockSelection()],
      ["stBlkDup", () => duplicateSelectedBlock()],
      ["stBlkUp", () => moveSelectedBlock(-1)],
      ["stBlkDown", () => moveSelectedBlock(1)],
      ["stBlkDel", () => deleteSelectedBlock()],
    ];
    for (const [id, fn] of tools) {
      const b = $(id);
      if (b) b.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); fn(); });
    }
    document.addEventListener("pointermove", moveBlockPointerDrag);
    document.addEventListener("pointerup", endBlockPointerDrag);
    document.addEventListener("pointercancel", cancelBlockPointerDrag);
    document.addEventListener("keydown", e => {
      const panel = $("stScriptEditor");
      if (!panel || panel.hidden) return;
      const typing = e.target && (e.target.closest && e.target.closest("input,select,textarea"));
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeScriptEditor(); return; }
      const mod = e.ctrlKey || e.metaKey;
      if (!typing && mod) {
        const k = String(e.key || "").toLowerCase();
        if (k === "z" || k === "y") { e.preventDefault(); e.stopPropagation(); if (k === "y" || e.shiftKey) redo(); else undo(); return; }
        if (k === "c" && selectedBlock) { e.preventDefault(); e.stopPropagation(); copyBlockSelection(false); return; }
        if (k === "x" && selectedBlock) { e.preventDefault(); e.stopPropagation(); copyBlockSelection(true); return; }
        if (k === "v") { e.preventDefault(); e.stopPropagation(); pasteBlockSelection(); return; }
        if (k === "d" && selectedBlock) { e.preventDefault(); e.stopPropagation(); duplicateSelectedBlock(); return; }
      }
      if (!typing && e.altKey && selectedBlock && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
        e.preventDefault(); e.stopPropagation();
        moveSelectedBlock(e.key === "ArrowUp" ? -1 : 1);
        return;
      }
      if (!typing && (e.key === "Delete" || e.key === "Backspace") && selectedBlock) {
        e.preventDefault(); e.stopPropagation(); deleteSelectedBlock();
      }
    }, true);
  }

  /* =====================================================================
     properties
     ===================================================================== */
  function vecRow(label, prefix, values, step) {
    return `<div class="rsPropRow"><span class="rsPropLabel">${label}</span><span class="rsVec">
      ${["x", "y", "z"].map((axis, i) => `<label>${axis.toUpperCase()}<input type="number" data-prop="${prefix}${axis}" step="${step}" value="${values[i]}"></label>`).join("")}
    </span></div>`;
  }

  function optionList(list, active) {
    return list.map(v => `<option value="${esc(v)}"${v === active ? " selected" : ""}>${esc(v)}</option>`).join("");
  }

  function renderProps() {
    const box = $("stProps");
    if(objectSelection.size>1){const g=InstanceTree.read(game.map),entries=[...objectSelection].map(id=>g.entries.get(id)).filter(Boolean);if(!entries.every(e=>e.kind==="part")){const types=[...new Set(entries.map(InstanceTree.classOf))];box.innerHTML='<div class="rsPropGroup">'+entries.length+' objects selected</div><div class="rsPropRow"><span class="rsPropLabel">Class</span><span class="rsPropVal">'+esc(types.length===1?types[0]:"Mixed")+'</span></div>';return;}}

    if (selPrompt) {
      const pr = selPrompt;
      box.innerHTML =
        `<div class="rsPropGroup">ProximityPrompt</div>`
        + `<div class="rsPropRow"><span class="rsPropLabel">Name</span><input type="text" data-pprop="name" maxlength="40" value="${esc(pr.name)}"></div>`
        + `<div class="rsPropRow"><span class="rsPropLabel">Part</span><span class="rsPropVal">${esc(pr.part)}</span></div>`
        + `<div class="rsPropRow"><span class="rsPropLabel">ActionText</span><input type="text" data-pprop="actionText" maxlength="80" value="${esc(pr.actionText)}"></div>`
        + `<div class="rsPropRow"><span class="rsPropLabel">ObjectText</span><input type="text" data-pprop="objectText" maxlength="80" value="${esc(pr.objectText)}"></div>`
        + `<div class="rsPropRow"><span class="rsPropLabel">HoldDuration</span><input type="number" step="0.1" min="0" max="30" data-pprop="holdDuration" value="${round(+pr.holdDuration || 0, 10)}"></div>`
        + `<div class="rsPropRow"><span class="rsPropLabel">MaxDistance</span><input type="number" step="1" min="1" max="500" data-pprop="maxActivationDistance" value="${round(+pr.maxActivationDistance || 10, 10)}"></div>`
        + `<div class="rsPropRow"><span class="rsPropLabel">Enabled</span><input type="checkbox" data-pprop="enabled"${pr.enabled !== false ? " checked" : ""}></div>`
        + `<div class="rsPropRow"><span class="rsPropLabel">Key</span><select data-pprop="keyboardKey">${optionList(["E", "F", "G", "Q", "R"], pr.keyboardKey || "E")}</select></div>`;
      return;
    }
    if (selLight) {
      const lt = selLight;
      box.innerHTML =
        `<div class="rsPropGroup">${esc(lt.class)}</div>`
        + `<div class="rsPropRow"><span class="rsPropLabel">Name</span><input type="text" data-lprop="name" maxlength="40" value="${esc(lt.name)}"></div>`
        + `<div class="rsPropRow"><span class="rsPropLabel">Part</span><span class="rsPropVal">${esc(lt.part)}</span></div>`
        + `<div class="rsPropGroup">Light</div>`
        + `<div class="rsPropRow"><span class="rsPropLabel">Color</span><span class="rsColorWrap"><input type="color" data-lprop="color" value="${esc(lt.color || "#ffffff")}"><span class="rsHex">${esc(lt.color || "#ffffff")}</span></span></div>`
        + `<div class="rsPropRow"><span class="rsPropLabel">Brightness</span><input type="number" data-lprop="brightness" min="0" max="50" step="0.1" value="${round(+lt.brightness || 0, 100)}"></div>`
        + `<div class="rsPropRow"><span class="rsPropLabel">Range</span><input type="number" data-lprop="range" min="0.5" max="2000" step="0.5" value="${round(+lt.range || 0, 100)}"></div>`
        + `<div class="rsPropRow"><span class="rsPropLabel">Enabled</span><input type="checkbox" data-lprop="enabled"${lt.enabled !== false ? " checked" : ""}></div>`
        + `<div class="rsPropRow"><span class="rsPropLabel">Shadows</span><input type="checkbox" data-lprop="shadows"${lt.shadows ? " checked" : ""}></div>`
        + (lt.class === "PointLight" ? "" : `<div class="rsPropRow"><span class="rsPropLabel">Face</span><select data-lprop="face">${optionList(LIGHT_FACES, lt.face)}</select></div>`)
        + (lt.class === "PointLight" ? "" : `<div class="rsPropRow"><span class="rsPropLabel">Angle</span><input type="number" data-lprop="angle" min="5" max="175" step="1" value="${round(+lt.angle || 90, 100)}"></div>`);
      return;
    }
    if (selGui) { renderGuiProps(box, selGui); return; }
    if (selService) { renderServiceProps(box, selService); return; }
    if (selContainer) {
      box.innerHTML =
        `<div class="rsPropGroup">Data</div>`
        + `<div class="rsPropRow"><span class="rsPropLabel">Name</span><input type="text" data-prop="name" maxlength="40" value="${esc(selContainer.name)}"></div>`
        + `<div class="rsPropRow"><span class="rsPropLabel">Class</span><span class="rsPropVal">${esc(selContainer.class)}</span></div>`
        + `<div class="rsPropRow"><span class="rsPropLabel">Parent</span><span class="rsPropVal">${esc(containerName(selContainer.parent) || "Workspace")}</span></div>`
        + `<div class="rsPropRow"><span class="rsPropLabel">Contents</span><span class="rsPropVal">${containerParts(selContainer.id).length} parts</span></div>`;
      return;
    }
    if (!selected) {
      box.innerHTML = '<div class="rsPropsEmpty">Select an object in the Explorer or click it in the viewport.</div>';
      return;
    }
    if (selectedParts.length > 1) {
      box.innerHTML = `<div class="rsPropsEmpty">${selectedParts.length} parts selected</div>`
        + `<div class="rsPropsEmpty">Drag the gizmo to move them together. Delete removes all of them; Ctrl+C / Ctrl+V copies them.</div>`;
      return;
    }
    const p = selected;
    const e = new THREE.Euler().setFromQuaternion(p.quat, "XYZ");
    const deg = v => round(v * 180 / Math.PI, 10);
    box.innerHTML =
      `<div class="rsPropGroup">Data</div>`
      + `<div class="rsPropRow"><span class="rsPropLabel">Name</span><input type="text" data-prop="name" maxlength="40" value="${esc(p.name)}"></div>`
      + `<div class="rsPropRow"><span class="rsPropLabel">Class</span><span class="rsPropVal">${esc(p.className)}</span></div>`
      + `<div class="rsPropRow"><span class="rsPropLabel">Shape</span><select data-prop="shape">${SHAPES.map((n, i) => `<option value="${i}"${i === p.shape ? " selected" : ""}>${esc(n)}</option>`).join("")}</select></div>`
      + `<div class="rsPropRow"><span class="rsPropLabel">Parent</span><span class="rsPropVal">${esc(containerName(p.parentId) || "Workspace")}</span></div>`
      + `<div class="rsPropGroup">Transform</div>`
      + vecRow("Position", "p", [round(p.pos.x, 1000), round(p.pos.y, 1000), round(p.pos.z, 1000)], 1)
      + vecRow("Size", "s", [round(p.size.x, 1000), round(p.size.y, 1000), round(p.size.z, 1000)], 0.5)
      + vecRow("Orientation", "r", [deg(e.x), deg(e.y), deg(e.z)], 5)
      + `<div class="rsPropGroup">Appearance</div>`
      + `<div class="rsPropRow"><span class="rsPropLabel">Color</span><span class="rsColorWrap"><input type="color" data-prop="color" value="${hexOf(p.color)}"><span class="rsHex" id="stHex">${hexOf(p.color)}</span></span></div>`
      + `<div class="rsPropRow"><span class="rsPropLabel">Material</span><select data-prop="material">${optionList(MATERIALS, p.materialName)}</select></div>`
      + `<div class="rsPropRow"><span class="rsPropLabel">Texture</span><select data-prop="texture">${optionList(TEXTURES, p.textureMode)}</select></div>`
      + numberFieldRow("Transparency", "data-prop", "transparency", p.transparent, 0.01, 0, 1)
      + `<div class="rsPropGroup">Behavior</div>`
      + `<div class="rsPropRow"><span class="rsPropLabel">Anchored</span><input type="checkbox" data-prop="anchored"${p.anchored ? " checked" : ""}></div>`
      + `<div class="rsPropRow"><span class="rsPropLabel">CanCollide</span><input type="checkbox" data-prop="collide"${p.collide ? " checked" : ""}></div>`;
  }

  function propInput(prop) { return $("stProps").querySelector(`[data-prop="${prop}"]`); }
  function setPropValue(prop, value, activeCheck) {
    const el = propInput(prop);
    if (!el) return;
    if (activeCheck && document.activeElement === el) return;
    if (el.type === "checkbox") el.checked = !!value;
    else el.value = value;
  }
  function syncPropValues(p) {
    if (!selected || selected !== p) return;
    const e = new THREE.Euler().setFromQuaternion(p.quat, "XYZ");
    const deg = v => round(v * 180 / Math.PI, 10);
    setPropValue("px", round(p.pos.x, 1000), true);
    setPropValue("py", round(p.pos.y, 1000), true);
    setPropValue("pz", round(p.pos.z, 1000), true);
    setPropValue("sx", round(p.size.x, 1000), true);
    setPropValue("sy", round(p.size.y, 1000), true);
    setPropValue("sz", round(p.size.z, 1000), true);
    setPropValue("rx", deg(e.x), true);
    setPropValue("ry", deg(e.y), true);
    setPropValue("rz", deg(e.z), true);
    setPropValue("color", hexOf(p.color), true);
    const hx = $("stHex"); if (hx) hx.textContent = hexOf(p.color);
  }

  function onPropInput(e) {
    if(e.target.dataset.lighting&&selService==="lighting"){
      const input=e.target,key=input.dataset.lighting,v=SceneLighting.value(key,input.type==="checkbox"?input.checked:input.value);
      if(v===undefined)return;
      game.map.lighting={...(game.map.lighting||{}),[key]:v};
      for(const field of $("stProps").querySelectorAll('[data-lighting="'+key+'"]'))if(field!==input)field.value=String(v);
      markDirty();return;
    }
    const input = e.target;
    if (input.dataset && (input.dataset.gp || input.dataset.gpvec || input.dataset.gpudim || input.dataset.gpanchor || input.dataset.jointFrame)) { onGuiProp(input); return; }
    if (selLight && input.dataset && input.dataset.lprop) {
      const key = input.dataset.lprop;
      if (key === "enabled" || key === "shadows") selLight[key] = !!input.checked;
      else if (key === "brightness") selLight.brightness = Math.max(0, Math.min(50, parseFloat(input.value) || 0));
      else if (key === "range") selLight.range = Math.max(0.5, Math.min(2000, parseFloat(input.value) || 12));
      else if (key === "angle") selLight.angle = Math.max(5, Math.min(175, parseFloat(input.value) || 90));
      else if (key === "name") { selLight.name = String(input.value || "").replace(/[\u0000-\u001f<>]/g, "").slice(0, 40) || selLight.class; renderTree(); }
      else selLight[key] = String(input.value == null ? "" : input.value);
      refreshStudioLights();
      markDirty();
      return;
    }
    if (selPrompt && input.dataset && input.dataset.pprop) {
      const key = input.dataset.pprop;
      if (key === "enabled") selPrompt.enabled = !!input.checked;
      else if (key === "holdDuration") selPrompt.holdDuration = Math.max(0, Math.min(30, parseFloat(input.value) || 0));
      else if (key === "maxActivationDistance") selPrompt.maxActivationDistance = Math.max(1, Math.min(500, parseFloat(input.value) || 10));
      else if (key === "name") { selPrompt.name = String(input.value || "").replace(/[\u0000-\u001f<>]/g, "").slice(0, 40) || "ProximityPrompt"; renderTree(); }
      else selPrompt[key] = String(input.value == null ? "" : input.value);
      markDirty();
      return;
    }
    const prop = input.dataset ? input.dataset.prop : null;
    if (selContainer && prop === "name") {
      selContainer.name = String(input.value || "").replace(/[\u0000-\u001f<>]/g, "").slice(0, 40);
      renderTree(); markDirty();
      return;
    }
    if (!prop || !selected) return;
    const part = selected;
    const num = (v, fallback) => { const n = parseFloat(v); return Number.isFinite(n) ? n : fallback; };
    if (prop === "name") {
      const oldName = part.name;
      part.name = String(input.value || "").replace(/[\u0000-\u001f<>]/g, "").slice(0, 40);
      part.className = part.name === "SpawnLocation" ? "SpawnLocation" : "Part";
      if (oldName && oldName !== part.name) {
        for (const s of game.map.workspaceScripts || []) if (s.parentPart === oldName) s.parentPart = part.name;
        for (const pr of game.map.prompts || []) if (pr.part === oldName) pr.part = part.name;
        for (const lt of game.map.lights || []) if (lt.part === oldName) lt.part = part.name;
      }
      refreshStudioLights();
      renderTree();
    } else if (prop[0] === "p" && prop.length === 2) {
      const axis = "xyz".indexOf(prop[1]);
      part.pos.setComponent(axis, num(input.value, part.pos.getComponent(axis)));
      refreshTransform(part);
    } else if (prop[0] === "s" && prop.length === 2) {
      const axis = "xyz".indexOf(prop[1]);
      const v = clamp(num(input.value, part.size.getComponent(axis)), 0.1, 2048);
      part.size.setComponent(axis, v);
      refreshTransform(part);
    } else if (prop[0] === "r" && prop.length === 2) {
      const axis = "xyz".indexOf(prop[1]);
      const cur = new THREE.Euler().setFromQuaternion(part.quat, "XYZ");
      const values = [cur.x, cur.y, cur.z];
      values[axis] = num(input.value, values[axis] * 180 / Math.PI) * Math.PI / 180;
      part.quat.setFromEuler(new THREE.Euler(values[0], values[1], values[2], "XYZ"));
      refreshTransform(part);
    } else if (prop === "color") {
      part.color = parseInt(String(input.value).replace("#", ""), 16) || 0;
      const hx = $("stHex"); if (hx) hx.textContent = hexOf(part.color);
      part.matSide.color.setHex(part.color);
      clearTimeout(colorTimer);
      colorTimer = setTimeout(() => { applyLook(part, true); }, 70);
    } else if (prop === "material") {
      part.materialName = MAT[input.value] ? input.value : "Plastic";
      applyLook(part, false);
    } else if (prop === "shape") {
      const idx = +input.value;
      if (idx >= 0 && idx <= 4) { setPartShape(part, idx); return; }
    } else if (prop === "texture") {
      part.textureMode = TEXTURES.includes(input.value) ? input.value : "Studs";
      applyLook(part, true);
    } else if (prop === "transparency") {
      part.transparent = clamp(num(input.value, part.transparent), 0, 1);
      syncNumberControl(input, part.transparent);
      applyLook(part, false);
    } else if (prop === "anchored") {
      part.anchored = !!input.checked;
    } else if (prop === "collide") {
      part.collide = !!input.checked;
    }
    writeRow(part);
    markDirty();
  }

  /* =====================================================================
     scene
     ===================================================================== */
  let studioHemi,studioSun;
  function init() {
    if (renderer) return;
    const canvas = $("stCanvas");
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x9ec7f5, 1);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;

    scene = new THREE.Scene();
    scene.background = skyTexture();
    scene.fog = new THREE.Fog(0xc7d4de, 340, 900);

    camera = new THREE.PerspectiveCamera(70, 1, 0.1, 4000);
    camera.rotation.order = "YXZ";

    studioHemi=new THREE.HemisphereLight(0xdfe9ff, 0x77777f, 0.75);scene.add(studioHemi);
    const sun = new THREE.DirectionalLight(0xfff3dd, 0.7);
    studioSun=sun;
    sun.position.set(140, 260, 90);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera;
    sc.left = -340; sc.right = 340; sc.top = 340; sc.bottom = -340; sc.near = 10; sc.far = 900;
    sun.shadow.bias = -0.0006;
    scene.add(sun);
    scene.add(new THREE.AmbientLight(0xffffff, 0.12));

    world = new THREE.Group();
    world.name = "Workspace";
    scene.add(world);

    studImg = new Image(); studImg.src = "assets/textures/stud.png";
    inletImg = new Image(); inletImg.src = "assets/textures/inlet.png";

    clock = new THREE.Clock();
    initAxis();
    buildGizmo();
    bindInput();
    bindUi();
    bindScriptEditor();
    layout = loadLayout();
    resize();
    window.addEventListener("resize", resize);
    if (window.ResizeObserver) {
      new ResizeObserver(resize).observe($("stViewport"));
      new ResizeObserver(() => saveLayoutDebounced()).observe($("stPropsPanel"));
    }
    window.addEventListener("beforeunload", () => { if (running) save(true); });
  }

  function initAxis() {
    const canvas = $("stAxisCanvas");
    axisRenderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    axisRenderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    axisRenderer.setSize(108, 108, false);
    axisScene = new THREE.Scene();
    axisCamera = new THREE.PerspectiveCamera(38, 1, 0.1, 20);
    axisCamera.position.set(3.1, 2.35, 4.2);
    axisCamera.lookAt(0, 0, 0);

    const group = new THREE.Group();
    axisGroup = group;
    const boxGeo = new THREE.BoxGeometry(1.35, 1.35, 1.35);
    group.add(new THREE.Mesh(boxGeo, new THREE.MeshBasicMaterial({ color: 0xe4e4e4, transparent: true, opacity: 0.13, depthWrite: false })));
    group.add(new THREE.LineSegments(new THREE.EdgesGeometry(boxGeo), new THREE.LineBasicMaterial({ color: 0xc2c2c2, transparent: true, opacity: 0.55 })));

    const axes = [
      [new THREE.Vector3(1, 0, 0), 0xff5b57, "X"],
      [new THREE.Vector3(0, 1, 0), 0x62c96b, "Y"],
      [new THREE.Vector3(0, 0, 1), 0x4f9dff, "Z"],
    ];
    for (const [dir, color, label] of axes) {
      const len = 1.78;
      const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), dir.clone().multiplyScalar(len)]);
      group.add(new THREE.Line(geo, new THREE.LineBasicMaterial({ color })));
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.32, 12), new THREE.MeshBasicMaterial({ color }));
      cone.position.copy(dir).multiplyScalar(len);
      cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      group.add(cone);
      const c = document.createElement("canvas"); c.width = c.height = 64;
      const g = c.getContext("2d");
      g.font = "600 40px Inter, Arial, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
      g.fillStyle = "#" + color.toString(16).padStart(6, "0"); g.fillText(label, 32, 33);
      const tex = new THREE.CanvasTexture(c);
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
      sprite.position.copy(dir).multiplyScalar(len + 0.36);
      sprite.scale.set(0.52, 0.52, 0.52);
      group.add(sprite);
    }
    axisScene.add(group);
  }

  function resize() {
    if (!renderer) return;
    const vp = $("stViewport");
    const w = Math.max(1, vp.clientWidth || window.innerWidth);
    const h = Math.max(1, vp.clientHeight || window.innerHeight);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderGui();
  }

  /* =====================================================================
     gizmo
     ===================================================================== */
  function gizmoMaterial(color) {
    return new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.95 });
  }
  function orientHandle(group, axis) {
    if (axis === 0) group.rotation.z = -Math.PI / 2;
    else if (axis === 2) group.rotation.x = Math.PI / 2;
  }
  function createHandle(mode, axis, color) {
    const group = new THREE.Group();
    const mat = gizmoMaterial(color);
    if (mode === "rotate") {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(1.3, 0.055, 8, 64), mat);
      if (axis === 0) ring.rotation.y = Math.PI / 2;
      else if (axis === 1) ring.rotation.x = Math.PI / 2;
      ring.renderOrder = 1005;
      group.add(ring);
    } else {
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, mode === "move" ? 1.05 : 0.92, 8), mat);
      shaft.position.y = mode === "move" ? 0.55 : 0.5;
      shaft.renderOrder = 1005;
      group.add(shaft);
      if (mode === "move") {
        const head = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.34, 12), mat);
        head.position.y = 1.2;
        head.renderOrder = 1005;
        group.add(head);
      } else {
        const head = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), mat);
        head.position.y = 1.04;
        head.renderOrder = 1005;
        group.add(head);
      }
      orientHandle(group, axis);
    }
    group.userData.mode = mode;
    group.userData.axis = axis;
    return group;
  }
  function buildGizmo() {
    gizmo = new THREE.Group();
    gizmo.visible = false;
    const colors = [0xff4d4d, 0x5ad469, 0x4d9dff];
    for (const mode of ["move", "scale", "rotate"]) {
      const group = new THREE.Group();
      group.visible = false;
      for (let axis = 0; axis < 3; axis++) group.add(createHandle(mode, axis, colors[axis]));
      gizmoModes[mode] = group;
      gizmo.add(group);
    }
    scene.add(gizmo);
  }
  function updateGizmo() {
    if (!gizmo) return;
    const show = running && !!selected && tool !== "select";
    gizmo.visible = show;
    if (!show) return;
    gizmo.position.copy(selected.pos);
    gizmo.quaternion.copy(selected.quat);
    gizmo.scale.setScalar(Math.max(0.6, camera.position.distanceTo(selected.pos) * 0.12));
    for (const mode of Object.keys(gizmoModes)) gizmoModes[mode].visible = mode === tool;
  }
  function handleFromObject(obj) {
    let o = obj;
    while (o && o !== gizmo) {
      if (o.userData && o.userData.mode === tool && o.userData.axis !== undefined) return o;
      o = o.parent;
    }
    return null;
  }
  function setRay(e) {
    const rect = $("stCanvas").getBoundingClientRect();
    ndc.set((e.clientX - rect.left) / rect.width * 2 - 1, -(e.clientY - rect.top) / rect.height * 2 + 1);
    ray.setFromCamera(ndc, camera);
  }
  function pickGizmo(e) {
    if (!gizmo || !gizmo.visible) return null;
    setRay(e);
    const hits = ray.intersectObject(gizmo, true);
    for (const hit of hits) {
      const handle = handleFromObject(hit.object);
      if (handle) return handle;
    }
    return null;
  }
  function axisParam(origin, dir) {
    const r = ray.ray;
    const b = dir.dot(r.direction);
    const w0 = origin.clone().sub(r.origin);
    const den = 1 - b * b;
    if (Math.abs(den) < 1e-4) return null;
    return (b * r.direction.dot(w0) - dir.dot(w0)) / den;
  }
  function axisBasis(axis) {
    const ref = Math.abs(axis.x) > 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
    const u = ref.clone().addScaledVector(axis, -ref.dot(axis)).normalize();
    const v = new THREE.Vector3().crossVectors(axis, u).normalize();
    return { u, v };
  }
  function angleAround(point, center, basis) {
    const d = point.clone().sub(center);
    return Math.atan2(d.dot(basis.v), d.dot(basis.u));
  }
  function startGizmoDrag(handle, e) {
    const list = selectedParts.length ? selectedParts.slice() : (selected ? [selected] : []);
    if (!list.length) return false;
    const part = selected || list[0];
    const axis = new THREE.Vector3();
    axis.setComponent(handle.userData.axis, 1);
    axis.applyQuaternion(part.quat).normalize();
    setRay(e);
    const starts = list.map(p => ({ p, pos: p.pos.clone(), size: p.size.clone(), quat: p.quat.clone() }));
    if (tool === "rotate") {
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(axis, part.pos);
      const hit = ray.ray.intersectPlane(plane, new THREE.Vector3());
      if (!hit) return false;
      const basis = axisBasis(axis);
      gizmoDrag = { kind: "rotate", part, pivot: part.pos.clone(), starts, axis, axisIndex: handle.userData.axis, plane, basis, startAngle: angleAround(hit, part.pos, basis), startQuat: part.quat.clone() };
    } else {
      const s0 = axisParam(part.pos.clone(), axis);
      if (s0 === null) return false;
      gizmoDrag = { kind: tool, part, pivot: part.pos.clone(), starts, axis, axisIndex: handle.userData.axis, startPos: part.pos.clone(), startSize: part.size.clone(), s0 };
    }
    return true;
  }
  function updateGizmoDrag(e) {
    const g = gizmoDrag;
    if (!g) return;
    setRay(e);
    if (g.kind === "rotate") {
      const hit = ray.ray.intersectPlane(g.plane, new THREE.Vector3());
      if (!hit) return;
      let delta = angleAround(hit, g.pivot, g.basis) - g.startAngle;
      while (delta > Math.PI) delta -= Math.PI * 2;
      while (delta < -Math.PI) delta += Math.PI * 2;
      const snap = (e.shiftKey ? 1 : 5) * Math.PI / 180;
      delta = Math.round(delta / snap) * snap;
      const q = new THREE.Quaternion().setFromAxisAngle(g.axis, delta);
      for (const s of g.starts) {
        const offset = s.pos.clone().sub(g.pivot).applyQuaternion(q);
        s.p.pos.copy(g.pivot).add(offset);
        s.p.quat.copy(q).multiply(s.quat).normalize();
        refreshTransform(s.p); writeRow(s.p);
      }
    } else {
      const s = axisParam(g.kind === "move" ? g.startPos : g.pivot, g.axis);
      if (s === null) return;
      let d = s - g.s0;
      if (g.kind === "move") {
        const step = e.shiftKey ? 0.1 : 1;
        d = Math.round(d / step) * step;
        for (const st of g.starts) {
          st.p.pos.copy(st.pos).addScaledVector(g.axis, d);
          refreshTransform(st.p); writeRow(st.p);
        }
      } else {
        const step = e.shiftKey ? 0.1 : 0.5;
        const single = g.starts.length === 1;
        for (const st of g.starts) {
          let n = st.size.getComponent(g.axisIndex) + d;
          n = Math.max(0.1, Math.round(n / step) * step);
          st.p.size.setComponent(g.axisIndex, n);
          if (!single) {
            const shift = (n - st.size.getComponent(g.axisIndex)) / 2;
            st.p.pos.copy(st.pos).addScaledVector(g.axis, shift);
          }
          refreshTransform(st.p); writeRow(st.p);
        }
      }
    }
    markDirty();
  }

  /* =====================================================================
     camera / input
     ===================================================================== */
  function resetCamera() {
    yaw = 0; pitch = -0.36;
    camera.position.set(0, 26, 42);
    camera.rotation.set(pitch, yaw, 0);
  }
  function pickAt(clientX, clientY, opts) {
    const rect = $("stCanvas").getBoundingClientRect();
    ndc.set((clientX - rect.left) / rect.width * 2 - 1, -(clientY - rect.top) / rect.height * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hits = ray.intersectObjects(world.children.filter(m => m.isMesh), false);
    selectPart(hits.length ? hits[0].object.userData.part.key : null, opts);
  }
  function bindInput() {
    const canvas = $("stCanvas");
    canvas.addEventListener("contextmenu", e => e.preventDefault());
    canvas.addEventListener("pointerdown", e => {
      if (!running || playing || (e.button !== 0 && e.button !== 1 && e.button !== 2)) return;
      e.preventDefault();
      if (e.button === 0 && tool !== "select" && selected) {
        const handle = pickGizmo(e);
        if (handle && startGizmoDrag(handle, e)) {
          down = { button: 0, x: e.clientX, y: e.clientY, moved: true };
          drag = null;
          try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
          canvas.classList.add("grabbing");
          return;
        }
      }
      drag = { button: e.button, x: e.clientX, y: e.clientY };
      down = { button: e.button, x: e.clientX, y: e.clientY, moved: false };
      try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
      canvas.classList.add("grabbing");
    });
    canvas.addEventListener("pointermove", e => {
      if (!running || playing) return;
      if (gizmoDrag) { updateGizmoDrag(e); return; }
      if (!drag) {
        if (tool !== "select" && selected) canvas.style.cursor = pickGizmo(e) ? "pointer" : "";
        return;
      }
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      drag.x = e.clientX; drag.y = e.clientY;
      if (down && Math.abs(e.clientX - down.x) + Math.abs(e.clientY - down.y) > 5) down.moved = true;
      if (drag.button === 2 || drag.button === 0) {
        yaw -= dx * 0.0045;
        pitch -= dy * 0.0045;
        const lim = Math.PI / 2 - 0.03;
        pitch = Math.max(-lim, Math.min(lim, pitch));
      } else {
        camera.getWorldDirection(tmpDir);
        tmpRight.set(Math.cos(yaw), 0, -Math.sin(yaw));
        camera.position.addScaledVector(tmpRight, -dx * 0.055);
        camera.position.y += dy * 0.055;
      }
    });
    const stop = e => {
      if (!drag && !gizmoDrag) return;
      const wasClick = down && down.button === 0 && !down.moved && !gizmoDrag;
      const wasGizmo = !!gizmoDrag;
      gizmoDrag = null;
      drag = null; down = null;
      canvas.classList.remove("grabbing");
      canvas.style.cursor = "";
      try { canvas.releasePointerCapture(e.pointerId); } catch (_) {}
      if (wasGizmo) return;
      if (wasClick && running) pickAt(e.clientX, e.clientY, { additive: e.ctrlKey || e.metaKey, range: e.shiftKey });
    };
    canvas.addEventListener("pointerup", stop);
    canvas.addEventListener("pointercancel", stop);
    canvas.addEventListener("wheel", e => {
      if (!running || playing) return;
      e.preventDefault();
      camera.getWorldDirection(tmpDir);
      camera.position.addScaledVector(tmpDir, -e.deltaY * 0.035);
    }, { passive: false });

    window.addEventListener("keydown", e => {
      if (!running) return;
      const tag = (e.target && e.target.tagName || "").toLowerCase();
      const typing = tag === "input" || tag === "textarea" || tag === "select" || (e.target && e.target.isContentEditable);
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); save(); return; }
      const scriptPanel = $("stScriptEditor");
      if (scriptPanel && !scriptPanel.hidden) return;
      if (e.key === "Escape") {
        if (playing) { e.preventDefault(); stopPlay(); return; }
        if (guiDrag) { e.preventDefault(); onGuiDragEnd({ type: "pointercancel" }); return; }
        closeInsertMenu();
        closeContextMenu();
        closeMenus(); return;
      }
      if (typing || playing) return;
      if (guiDrag && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault(); onGuiDragEnd({ type: "pointercancel" }); return;
      }
      if (selGui && Array.isArray(selGui.props?.Position) && !guiDrag && !e.ctrlKey && !e.metaKey && /^Arrow(Left|Right|Up|Down)$/.test(e.key) && !guiPositionManaged(selGui)) {
        e.preventDefault();
        const amount = e.shiftKey ? 10 : 1;
        selGui.props.Position[(e.key === "ArrowLeft" || e.key === "ArrowRight") ? 1 : 3] += (e.key === "ArrowLeft" || e.key === "ArrowUp") ? -amount : amount;
        renderGui(); syncGuiVecInputs(); markDirty(); return;
      }
      if (e.key === "F2" && selGui) { e.preventDefault(); renameGui(selGui); return; }
      if (e.key === "F2" && selContainer) { e.preventDefault(); renameContainer(selContainer); return; }
      if (e.key === "F2" && selPrompt) { e.preventDefault(); renamePrompt(selPrompt); return; }
      if (e.ctrlKey || e.metaKey) {                       // Edit menu shortcuts
        const k = e.key.toLowerCase();
        if (k === "a") {e.preventDefault();const ids=[...$("stTree").querySelectorAll("[data-object]")].map(el=>el.dataset.object);setObjectSelection(ids,ids.at(-1));return;}
        if (k === "z") { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
        if (k === "y") { e.preventDefault(); redo(); return; }
        if (k === "x") { e.preventDefault(); cutSelected(); return; }
        if (k === "c") { e.preventDefault(); copySelected(); return; }
        if (k === "v") { e.preventDefault(); pasteClip(pasteTargetNode()); return; }
        if (k === "d") { e.preventDefault(); duplicateSelected(); return; }
      }
      if (e.key === "F5") { e.preventDefault(); startPlay(e.shiftKey); return; }
      if ((e.key === "Delete" || e.key === "Backspace") && (objectSelection.size || selected || selGui || selContainer || selPrompt)) { e.preventDefault(); deleteSelected(); return; }
      const k = e.key.toLowerCase();
      if (["w", "a", "s", "d", "q", "e", " ", "shift", "control"].includes(k)) e.preventDefault();
      keys.add(k);
    });
    window.addEventListener("keyup", e => keys.delete(e.key.toLowerCase()));
    window.addEventListener("blur", () => keys.clear());
  }

  function step(dt) {
    camera.rotation.set(pitch, yaw, 0);
    camera.getWorldDirection(tmpDir);
    tmpRight.set(Math.cos(yaw), 0, -Math.sin(yaw));
    const boost = keys.has("shift") ? 3 : 1;
    const amount = speed * boost * dt;
    let moved = false;
    if (keys.has("w")) { camera.position.addScaledVector(tmpDir, amount); moved = true; }
    if (keys.has("s")) { camera.position.addScaledVector(tmpDir, -amount); moved = true; }
    if (keys.has("d")) { camera.position.addScaledVector(tmpRight, amount); moved = true; }
    if (keys.has("a")) { camera.position.addScaledVector(tmpRight, -amount); moved = true; }
    if (keys.has("e")) { camera.position.y += amount; moved = true; }
    if (keys.has("q")) { camera.position.y -= amount; moved = true; }
    if (moved) camera.position.y = Math.max(-40, camera.position.y);
  }

  function loop() {
    raf = requestAnimationFrame(loop);
    if (!running) return;
    if (playing) return;               // the embedded real game draws itself
    const dt = Math.min(0.05, clock.getDelta());
    step(dt);
    updateGizmo();
    window.StudioTeamMarkers?.tick(dt);
    renderer.render(scene, camera);
    if (axisGroup) axisGroup.quaternion.copy(camera.quaternion).invert();
    axisRenderer.render(axisScene, axisCamera);
  }

  /* =====================================================================
     layout / panels
     ===================================================================== */
  function loadLayout() {
    try { return JSON.parse(localStorage.getItem(LAYOUT_LS) || "{}") || {}; } catch (_) { return {}; }
  }
  function saveLayoutNow() {
    if (!running) return;
    const panel = $("stPropsPanel");
    const float = panel.classList.contains("rsFloating");
    const rect = float ? panel.getBoundingClientRect() : null;
    layout = {
      dockWidth: $("stDock").hidden ? (layout.dockWidth || null) : Math.round($("stDock").getBoundingClientRect().width),
      explorerHeight: $("stExplorerPanel").hidden ? (layout.explorerHeight || null) : Math.round($("stExplorerPanel").getBoundingClientRect().height),
      propsFloat: float && rect ? { left: Math.round(rect.left), top: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) } : null,
    };
    try { localStorage.setItem(LAYOUT_LS, JSON.stringify(layout)); } catch (_) {}
  }
  function saveLayoutDebounced() {
    clearTimeout(layoutTimer);
    layoutTimer = setTimeout(saveLayoutNow, 180);
  }
  function updateSplit() {
    $("stDockSplit").hidden = !(explorerOn && propsOn && !$("stPropsPanel").classList.contains("rsFloating"));
  }
  function updateDockVisibility() {
    const floating = $("stPropsPanel").classList.contains("rsFloating");
    const dockedProps = propsOn && !floating;
    const hasDock = explorerOn || dockedProps;
    $("stDock").hidden = !hasDock;
    $("stDockGrip").hidden = !hasDock;
    updateSplit();
  }
  function setPanel(which, show) {
    if (which === "explorer") {
      explorerOn = show;
      $("stExplorerPanel").hidden = !show;
      $("stToolExplorer").classList.toggle("on", show);
    } else {
      propsOn = show;
      $("stPropsPanel").hidden = !show;
      $("stToolProps").classList.toggle("on", show);
    }
    updateDockVisibility();
    saveLayoutDebounced();
  }

  function setFloating(on, rect) {
    const panel = $("stPropsPanel");
    const dock = $("stDock");
    const editor = document.querySelector(".rsEditor");
    if (on) {
      if (panel.parentElement !== editor) editor.appendChild(panel);
      panel.classList.add("rsFloating");
      const w = clamp(rect && rect.width || 300, 220, Math.max(220, window.innerWidth - 30));
      const h = clamp(rect && rect.height || 360, 150, Math.max(150, window.innerHeight - 30));
      const left = clamp(rect && rect.left !== undefined ? rect.left : window.innerWidth - w - 40, 0, Math.max(0, window.innerWidth - w));
      const top = clamp(rect && rect.top !== undefined ? rect.top : window.innerHeight - h - 80, 0, Math.max(0, window.innerHeight - h));
      panel.style.width = w + "px";
      panel.style.height = h + "px";
      panel.style.left = left + "px";
      panel.style.top = top + "px";
      $("stPropsDock").hidden = false;
    } else {
      panel.classList.remove("rsFloating");
      panel.style.left = panel.style.top = panel.style.width = panel.style.height = "";
      if (panel.parentElement !== dock) dock.appendChild(panel);
      $("stPropsDock").hidden = true;
    }
    panel.hidden = !propsOn;
    updateDockVisibility();
  }

  function applyLayout() {
    layout = loadLayout();
    const dock = $("stDock");
    const explorer = $("stExplorerPanel");
    if (layout.dockWidth) dock.style.width = clamp(layout.dockWidth, 240, 560) + "px";
    if (layout.explorerHeight) explorer.style.flex = "0 0 " + clamp(layout.explorerHeight, 80, 700) + "px";
    if (layout.propsFloat) setFloating(true, layout.propsFloat);
    else setFloating(false);
    updateDockVisibility();
  }

  function resetLayout() {
    try { localStorage.removeItem(LAYOUT_LS); } catch (_) {}
    layout = {};
    $("stDock").style.width = "";
    $("stExplorerPanel").style.flex = "";
    setFloating(false);
    setPanel("explorer", true);
    setPanel("props", true);
    resize();
  }

  function bindLayout() {
    const grip = $("stDockGrip");
    let dockDrag = null;
    grip.addEventListener("pointerdown", e => {
      if (e.button !== 0) return;
      e.preventDefault();
      dockDrag = { x: e.clientX, w: $("stDock").getBoundingClientRect().width };
      grip.classList.add("dragging");
      try { grip.setPointerCapture(e.pointerId); } catch (_) {}
    });
    grip.addEventListener("pointermove", e => {
      if (!dockDrag) return;
      const w = clamp(dockDrag.w - (e.clientX - dockDrag.x), 240, 560);
      $("stDock").style.width = Math.round(w) + "px";
      resize();
    });
    const endDock = () => { if (dockDrag) { dockDrag = null; grip.classList.remove("dragging"); resize(); saveLayoutDebounced(); } };
    grip.addEventListener("pointerup", endDock);
    grip.addEventListener("pointercancel", endDock);

    const split = $("stDockSplit");
    let splitDrag = null;
    split.addEventListener("pointerdown", e => {
      if (e.button !== 0) return;
      e.preventDefault();
      splitDrag = { y: e.clientY, h: $("stExplorerPanel").getBoundingClientRect().height };
      split.classList.add("dragging");
      try { split.setPointerCapture(e.pointerId); } catch (_) {}
    });
    split.addEventListener("pointermove", e => {
      if (!splitDrag) return;
      const max = $("stDock").clientHeight - 110;
      const h = clamp(splitDrag.h + (e.clientY - splitDrag.y), 80, Math.max(90, max));
      $("stExplorerPanel").style.flex = "0 0 " + Math.round(h) + "px";
    });
    const endSplit = () => { if (splitDrag) { splitDrag = null; split.classList.remove("dragging"); saveLayoutDebounced(); } };
    split.addEventListener("pointerup", endSplit);
    split.addEventListener("pointercancel", endSplit);

    const head = $("stPropsHead");
    let floatDrag = null;
    head.addEventListener("pointerdown", e => {
      if (e.button !== 0 || e.target.closest("button")) return;
      const panel = $("stPropsPanel");
      floatDrag = { x: e.clientX, y: e.clientY, rect: panel.getBoundingClientRect(), active: panel.classList.contains("rsFloating") };
      try { head.setPointerCapture(e.pointerId); } catch (_) {}
    });
    head.addEventListener("pointermove", e => {
      if (!floatDrag) return;
      const dx = e.clientX - floatDrag.x, dy = e.clientY - floatDrag.y;
      if (!floatDrag.active && Math.abs(dx) + Math.abs(dy) > 4) {
        setFloating(true, floatDrag.rect);
        floatDrag.active = true;
      }
      if (!floatDrag.active) return;
      const panel = $("stPropsPanel");
      const w = panel.offsetWidth, h = panel.offsetHeight;
      panel.style.left = clamp(floatDrag.rect.left + dx, 0, Math.max(0, window.innerWidth - w)) + "px";
      panel.style.top = clamp(floatDrag.rect.top + dy, 0, Math.max(0, window.innerHeight - h)) + "px";
    });
    const endFloat = () => {
      if (!floatDrag) return;
      if (floatDrag.active) {
        const panel = $("stPropsPanel");
        const pr = panel.getBoundingClientRect();
        const dr = $("stDock").getBoundingClientRect();
        if (!$("stDock").hidden && pr.left + pr.width / 2 > dr.left) setFloating(false);
      }
      floatDrag = null;
      saveLayoutDebounced();
    };
    head.addEventListener("pointerup", endFloat);
    head.addEventListener("pointercancel", endFloat);
    head.addEventListener("dblclick", e => {
      if (e.target.closest("button")) return;
      setFloating(!$("stPropsPanel").classList.contains("rsFloating"));
      saveLayoutDebounced();
    });
    $("stPropsDock").addEventListener("click", () => {
      setFloating(false);
      saveLayoutDebounced();
    });
  }

  /* =====================================================================
     menus / ribbon
     ===================================================================== */
  function setTool(name) {
    tool = ["select", "move", "scale", "rotate"].includes(name) ? name : "select";
    for (const b of document.querySelectorAll("[data-tool]")) b.classList.toggle("on", b.dataset.tool === tool);
    updateGizmo();
  }
  function setRibbonTab(name) {
    for (const b of document.querySelectorAll("[data-rtab]")) b.classList.toggle("on", b.dataset.rtab === name);
    $("stRibbonHome").hidden = name !== "home";
    $("stRibbonPlugins").hidden = name !== "plugins";
    $("stRibbonSoon").hidden = name === "home" || name === "plugins";
    if (name === "plugins" && window.StudioPlugins && StudioPlugins.renderToolbar) {
      try { StudioPlugins.renderToolbar(); } catch (_) {}
    }
    if (name !== "home" && name !== "plugins") {
      const notes = {
        model: "Model tools come in a later update. For now insert parts from the Workspace row with +.",
        avatar: "Avatar tools come in a later update. Your real avatar skin is used when you press Play.",
        ui: "Select StarterGUI in the Explorer and press + to add a ScreenGui. Inside a ScreenGui, Frame or Folder, + adds Frame, TextLabel, TextButton, ImageLabel and Folder. Right-click any object for Copy, Paste Into, Duplicate, Rename and Delete. Drag to move, handles to resize.",
        script: "Scripts are block stacks. Start with a hat: when game starts, when <object> is clicked, or every N seconds. Use Variables for score/health, UI blocks to change labels, and Parts & Player blocks for colour, transparency, visibility, teleport and walk/jump speed.",
        plugins: "Plugins come in a later update.",
      };
      $("stRibbonSoon").textContent = notes[name] || "These tools will be added in a later version of Studio.";
    }
  }
  function closeMenus() {
    for (const d of document.querySelectorAll(".rsDrop")) d.hidden = true;
    for (const b of document.querySelectorAll(".rsMenus button")) b.classList.remove("open");
  }
  function openMenu(button) {
    const name = button.dataset.menu;
    const drop = $("stDrop" + name.charAt(0).toUpperCase() + name.slice(1));
    if (!drop) return;
    const wasOpen = !drop.hidden;
    closeMenus();
    if (wasOpen) return;
    const bar = document.querySelector(".rsMenubar").getBoundingClientRect();
    const r = button.getBoundingClientRect();
    drop.style.left = Math.max(4, r.left - bar.left) + "px";
    drop.hidden = false;
    button.classList.add("open");
    if (name === "edit") syncEditMenu();
  }
  function doAction(act) {
    if (act === "save") save();
    else if (act === "publish") publish();
    else if (act === "undo") undo();
    else if (act === "redo") redo();
    else if (act === "cut") cutSelected();
    else if (act === "copy") copySelected();
    else if (act === "paste") pasteClip(pasteTargetNode());
    else if (act === "saveExit" || act === "exit") close();
    else if (act === "play") startPlay(false);
    else if (act === "playHere") startPlay(true);
    else if (act === "stop") stopPlay();
    else if (act === "toggleExplorer") setPanel("explorer", !explorerOn);
    else if (act === "toggleProps") setPanel("props", !propsOn);
    else if (act === "toggleCommunity") { if (window.StudioPlugins) StudioPlugins.toggle(); }
    else if (act === "toggleUiPreview") setUiPreview(!uiPreviewOn);
    else if (act === "resetCamera") resetCamera();
    else if (act === "resetLayout") resetLayout();
    else if (act === "controls") StudioUI.cameraHelp();
    else if (act === "docs") window.open("studio-docs.html", "_blank", "noopener");
    else if (act === "about") StudioUI.about();
  }
  function bindUi() {
    if (bound) return;
    bound = true;
    for (const b of document.querySelectorAll(".rsMenus button")) {
      b.addEventListener("click", e => { e.stopPropagation(); openMenu(b); });
    }
    for (const drop of document.querySelectorAll(".rsDrop")) {
      drop.addEventListener("click", e => {
        const b = e.target.closest("[data-act]");
        if (!b || b.disabled) return;
        closeMenus();
        doAction(b.dataset.act);
      });
    }
    document.addEventListener("pointerdown", e => { if (!e.target.closest(".rsMenubar")) closeMenus(); });

    for (const b of document.querySelectorAll("[data-rtab]")) b.addEventListener("click", () => setRibbonTab(b.dataset.rtab));
    for (const b of document.querySelectorAll("[data-tool]")) b.addEventListener("click", () => setTool(b.dataset.tool));
    $("stToolPart").addEventListener("click", addPart);
    $("stToolExplorer").addEventListener("click", () => setPanel("explorer", !explorerOn));
    $("stToolProps").addEventListener("click", () => setPanel("props", !propsOn));
    $("stToolSave").addEventListener("click", () => save());
    $("stToolHome").addEventListener("click", () => close());
    $("stToolCommunity").addEventListener("click", () => { if (window.StudioPlugins) StudioPlugins.toggle(); });
    $("stCommunity").addEventListener("click", () => { if (window.StudioPlugins) StudioPlugins.toggle(); });    $("stBack").addEventListener("click", () => close());
    $("stToolCamera").addEventListener("click", () => resetCamera());
    const playBtn = $("stToolPlay");
    if (playBtn) playBtn.addEventListener("click", () => startPlay(false));
    const stopBtn = $("stToolStop");
    if (stopBtn) stopBtn.addEventListener("click", () => stopPlay());

    $("stTree").addEventListener("click", e => {
      const twist = e.target.closest("[data-twist]");
      if (twist) { const key = twist.dataset.twist; expanded[key] = expanded[key] === false; renderTree(); return; }
      const ins = e.target.closest("[data-insert]");
      if (ins) {
        const kind = ins.dataset.insert;
        let target = null;
        if (kind.startsWith("service:")&&InstanceTree.roots.includes(kind.slice(8))) target = { kind: "service",key:kind.slice(8) };
        else if (kind.startsWith("instance:")) target = { kind: "instance", id: kind.slice(9) };
        else if (kind === "service:replicatedStorage") target = { kind: "replicatedStorage" };
        else if (kind === "service:starterGui") target = { kind: "starterGui" };
        else if (kind.indexOf("gui:") === 0) {
          const hit = findAnyNode(kind.slice(4));
          if (hit) target = { kind: "gui", node: hit.node };
        }
        else if (kind.indexOf("part:") === 0) {
          const part = parts.find(p => p.key === kind.slice(5));
          if (part) target = { kind: "part", part };
        }
        else if (kind.indexOf("container:") === 0) {
          const c = containerById(kind.slice(10));
          if (c) target = { kind: "container", node: c };
        }
        if (target) openInsertMenu(ins, target);
        return;
      }
      const objectRow=e.target.closest("[data-object]");
      if(objectRow){clickObject(objectRow.dataset.object,{additive:e.ctrlKey||e.metaKey,range:e.shiftKey});return;}
      const part = e.target.closest("[data-part]");
      if (part) { selectPart(part.dataset.part, { additive: e.ctrlKey || e.metaKey, range: e.shiftKey }); return; }
      const prompt = e.target.closest("[data-prompt]");
      if (prompt) { selectPrompt(prompt.dataset.prompt); return; }
      const lightRow = e.target.closest("[data-light]");
      if (lightRow) { selectLight(lightRow.dataset.light); return; }
      const cont = e.target.closest("[data-container]");
      if (cont) { selectContainer(cont.dataset.container); return; }
      const gui = e.target.closest("[data-gui]");
      if (gui) { selectGui(gui.dataset.gui); return; }
      const svc = e.target.closest("[data-service]");
      if (svc) { selectService(svc.dataset.service); return; }
    });
    const treeBox = $("stTree");
    treeBox.addEventListener("dragstart", e => {
      const guiRow = e.target.closest("[data-gui]");
      const partRow = e.target.closest("[data-part]");
      const contRow = e.target.closest("[data-container]");
      const specialRow=e.target.closest("[data-light],[data-prompt]");
      if(specialRow){treeDrag={kind:specialRow.dataset.light?"light":"prompt",id:specialRow.dataset.light||specialRow.dataset.prompt};}
      else if (guiRow) {
        const hit = findAnyNode(guiRow.dataset.gui);
        if (!hit) return;
        treeDrag = { kind: "gui", id: hit.node.id };
      } else if (partRow) {
        const part = parts.find(p => p.key === partRow.dataset.part);
        if (part && selectedPartSet.has(part) && selectedParts.length > 1) {
          treeDrag = { kind: "parts", ids: selectedParts.map(p => p.key) };
        } else {
          treeDrag = { kind: "part", id: partRow.dataset.part };
        }
      } else if (contRow) {
        treeDrag = { kind: "container", id: contRow.dataset.container };
      } else return;
      const draggedRow=e.target.closest("[data-object]");if(draggedRow&&objectSelection.has(draggedRow.dataset.object)&&objectSelection.size>1)treeDrag={kind:"instances",ids:selectedInstanceIds()};
      try { e.dataTransfer.setData("text/plain", JSON.stringify({ tree: 1, kind: treeDrag.kind, id: treeDrag.id, ids: treeDrag.ids })); } catch (_) {}
      e.dataTransfer.effectAllowed = "move";
      (guiRow || partRow || contRow || specialRow).classList.add("dragging");
      document.body.classList.add("treeDragging");
    });
    treeBox.addEventListener("dragend", endTreeDrag);
    treeBox.addEventListener("dragover", e => {
      if (!treeDrag) return;
      const row = e.target.closest("[data-gui], [data-part], [data-container], [data-light], [data-prompt], [data-service]");
      if (!row) return;
      const target = treeDropTarget(row);
      if (!canDropDrag(treeDrag, target)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      for (const el of treeBox.querySelectorAll(".dropInto")) el.classList.remove("dropInto");
      row.classList.add("dropInto");
    });
    treeBox.addEventListener("dragleave", e => {
      if (treeBox.contains(e.relatedTarget)) return;
      for (const el of treeBox.querySelectorAll(".dropInto")) el.classList.remove("dropInto");
    });
    treeBox.addEventListener("drop", e => {
      if (!treeDrag) return;
      const row = e.target.closest("[data-gui], [data-part], [data-container], [data-light], [data-prompt], [data-service]");
      const target = treeDropTarget(row);
      if (canDropDrag(treeDrag, target)) {
        e.preventDefault();
        applyDropDrag(treeDrag, target);
      }
      endTreeDrag();
    });
    $("stInsertMenu").addEventListener("click", e => {
      const b = e.target.closest("[data-cls]");
      if (b) insertFromMenu(b);
    });
    $("stTree").addEventListener("contextmenu", e => {
      const row = e.target.closest("[data-gui], [data-part], [data-prompt], [data-light], [data-container], [data-service]");
      if (!row) return;
      e.preventDefault();
      let target;
      const preserve=objectSelection.has(row.dataset.object);
      if (row.dataset.gui) {
        if(!preserve)selectGui(row.dataset.gui);
        const hit = findAnyNode(row.dataset.gui);
        if (!hit) return;
        target = { kind: "gui", node: hit.node };
      } else if (row.dataset.part) {
        if(!preserve)selectPart(row.dataset.part);
        target = { kind: "part", part:parts.find(p=>p.key===row.dataset.part), el: row };
      } else if (row.dataset.prompt) {
        if(!preserve)selectPrompt(row.dataset.prompt);
        target = { kind: "prompt", node:promptById(row.dataset.prompt), el: row };
      } else if (row.dataset.light) {
        if(!preserve)selectLight(row.dataset.light);
        target = { kind: "light", node:lightById(row.dataset.light), el: row };
      } else if (row.dataset.container) {
        if(!preserve)selectContainer(row.dataset.container);
        target = { kind: "container", node:containerById(row.dataset.container), el: row };
      } else {
        selectService(row.dataset.service);
        target = { kind: "service", key: row.dataset.service };
      }
      target.el = row;
      openContextMenu(e.clientX, e.clientY, target);
    });
    $("stContextMenu").addEventListener("click", e => {
      const b = e.target.closest("[data-cmd]");
      if (!b || b.disabled) return;
      const cmd = b.dataset.cmd, target = ctxTarget;
      closeContextMenu();
      runContextCommand(cmd, target);
    });
    $("stTree").addEventListener("dblclick", e => {
      const pr = e.target.closest("[data-prompt]");
      if (pr) { const p = promptById(pr.dataset.prompt); if (p) renamePrompt(p); return; }
      const lt = e.target.closest("[data-light]");
      if (lt) { const l = lightById(lt.dataset.light); if (l) renameLight(l); return; }
      const cont = e.target.closest("[data-container]");
      if (cont) { const c = containerById(cont.dataset.container); if (c) renameContainer(c); return; }
      const row = e.target.closest("[data-gui]");
      if (!row) return;
      const hit = findNode(row.dataset.gui);
      if (!hit) return;
      if (isScript(hit.node)) openScriptEditor(hit.node);
      else renameGui(hit.node);
    });
    document.addEventListener("pointerdown", e => {
      const menu = $("stInsertMenu");
      if (menu && !menu.hidden && !e.target.closest("#stInsertMenu") && !e.target.closest("[data-insert]")) closeInsertMenu();
      const ctx = $("stContextMenu");
      if (ctx && !ctx.hidden && !e.target.closest("#stContextMenu")) closeContextMenu();
    });
    bindGuiLayer();
    const deviceBar = $("stDeviceBar");
    if (deviceBar) deviceBar.addEventListener("click", e => {
      const b = e.target.closest("[data-device]");
      if (!b) return;
      devicePreview = b.dataset.device || "desktop";
      renderGui();
    });
    const deviceHide = $("stDeviceHide");
    if (deviceHide) deviceHide.addEventListener("click", e => { e.stopPropagation(); setUiPreview(false); });
    $("stProps").addEventListener("input", onPropInput);
    $("stProps").addEventListener("change", e => {
      const input = e.target;
      if (!input.closest(".rsNumberControl")) return;
      const value = input.dataset.gp && selGui ? selGui.props[input.dataset.gp] : input.dataset.prop === "transparency" && selected ? selected.transparent : null;
      if (value != null) { input.value = String(value); syncNumberControl(input, value); }
    });
    $("stProps").addEventListener("pointerdown", e => {
      if (e.target.matches('input[type="range"]')) { commitHistory(); propertyGesture = true; }
    });
    const endPropertyGesture = () => { if (propertyGesture) { propertyGesture = false; commitHistory(); } };
    window.addEventListener("pointerup", endPropertyGesture);
    window.addEventListener("pointercancel", endPropertyGesture);
    window.addEventListener("blur", endPropertyGesture);
    $("stUiSnap").classList.toggle("on", guiSnap);
    $("stUiSnap").setAttribute("aria-pressed", String(guiSnap));
    $("stUiSnap").addEventListener("click", () => {
      guiSnap = !guiSnap;
      $("stUiSnap").classList.toggle("on", guiSnap);
      $("stUiSnap").setAttribute("aria-pressed", String(guiSnap));
      try { localStorage.setItem("triangle_studio_ui_snap", guiSnap ? "1" : "0"); } catch (_) {}
    });
    $("stProps").addEventListener("click", e => {
      const center = e.target.closest("[data-ui-center]");
      if (center) { centerGui(center.dataset.uiCenter); return; }
      const open = e.target.closest("[data-open-script]");
      if (open && selGui && isScript(selGui)) openScriptEditor(selGui);
    });

    $("stName").addEventListener("input", () => {
      if (game) game.name = studioCleanName($("stName").value) || game.name;
      markDirty();
    });
    $("stName").addEventListener("keydown", e => {
      if (e.key === "Enter") { e.target.blur(); save(); }
    });
    bindLayout();
  }

  /* =====================================================================
     play test
     ===================================================================== */
  function paintPlayState() {
    const play = $("stToolPlay"), stop = $("stToolStop");
    if (play) play.disabled = playing;
    if (stop) stop.disabled = !playing;
  }

  function startPlay(here, teamTest) {
    if (!running || playing || !game) return;
    if (typeof StudioPlay === "undefined") return;
    onGuiDragEnd({ type: "pointercancel" });
    propertyGesture = false;
    closeMenus();
    for (const p of parts) writeRow(p);
    playing = true;
    keys.clear();
    drag = null; down = null; gizmoDrag = null;
    playCam = { pos: camera.position.clone(), yaw, pitch };
    if (selBoxes.length) for (const b of selBoxes) b.visible = false;
    if (gizmo) gizmo.visible = false;

    let spawn = null;
    if (here) {
      // "Play here": drop the character at the camera's ground position
      camera.getWorldDirection(tmpDir);
      const x = camera.position.x, z = camera.position.z;
      let top = -Infinity;
      for (const p of parts) {
        if (!p.collide) continue;
        p.mesh.updateWorldMatrix(true, false);
        const b = new THREE.Box3().setFromObject(p.mesh);
        if (x < b.min.x || x > b.max.x || z < b.min.z || z > b.max.z) continue;
        if (b.max.y > top) top = b.max.y;
      }
      spawn = [x, isFinite(top) ? top + 0.1 : camera.position.y, z];
    }

    const ok = StudioPlay.start({
      viewport: $("stViewport"),
      map: teamTest ? teamTest.map : game.map,
      name: game.name,
      gameId: teamTest?.gameId || window.StudioTeam?.gameId() || (game.publish && game.publish.id) || publishId(game.id),
      teamTest: teamTest ? { id: teamTest.id, teamId: teamTest.teamId } : null,
      spawnHere: !!here,
      spawn,
      onStop: () => stopPlay(),
    });
    if (!ok) {
      playing = false;
      playCam = null;
      if (selBoxes.length) for (const b of selBoxes) b.visible = true;
      if (gizmo) gizmo.visible = true;
      return;
    }
    $("stEditor").classList.add("isPlaying");
    renderGui();
    paintPlayState();
    if (window.StudioPlugins && StudioPlugins.onPlayStart) { try { StudioPlugins.onPlayStart(); } catch (_) {} }
    clock.getDelta();
  }

  function stopPlay() {
    if (!playing) return;
    playing = false;
    if (window.StudioPlugins && StudioPlugins.onPlayStop) { try { StudioPlugins.onPlayStop(); } catch (_) {} }
    try { StudioPlay.stop(); } catch (_) {}
    if (playCam) {
      camera.position.copy(playCam.pos);
      yaw = playCam.yaw; pitch = playCam.pitch;
      camera.rotation.set(pitch, yaw, 0);
      playCam = null;
    }
    if (selBoxes.length) for (const b of selBoxes) b.visible = true;
    if (gizmo) gizmo.visible = true;
    $("stEditor").classList.remove("isPlaying");
    keys.clear();
    drag = null; down = null; gizmoDrag = null;
    paintPlayState();
    renderGui();
    clock.getDelta();
    resize();
    paintStatus(dirty ? "dirty" : "saved");
  }

  /* =====================================================================
     publish to Triancle
     ===================================================================== */
  function publishId(studioId) {
    return studioProjectId(studioId);
  }

  async function publish() {
    if (!game) return;
    if (window.StudioTeam && !StudioTeam.canPublish()) {
      StudioUI.dialog({ title: "Publish", body: "Only the game owner can publish this project." }); return;
    }
    const sb = typeof StudioAuth !== "undefined" && StudioAuth.client ? StudioAuth.client() : null;
    const user = typeof StudioAuth !== "undefined" && StudioAuth.user ? StudioAuth.user() : null;
    if (!sb || !user) {
      StudioUI.dialog({
        title: "Publish to Triancle",
        body: `<div class="rsAbout">Publishing uses your Triancle account. Sign in to Studio first, then try again.</div>`,
      });
      return;
    }
    const allowed = typeof StudioAuth.canPublish === "function" ? await StudioAuth.canPublish(user) : true;
    if (!allowed) {
      const checkFailed = typeof StudioAuth.badgeError === "function" && StudioAuth.badgeError();
      StudioUI.dialog({
        title: "Publish to Triancle",
        body: `<div class="rsAbout">${checkFailed
          ? "We couldn't check your Alpha Publisher badge. Check your connection and try again."
          : "Publishing to Triancle requires the <b>Alpha Publisher</b> badge. You can keep building and saving your game privately. Apply for the badge on the Triancle Discord server."}</div>`,
      });
      return;
    }
    const prev = { ...(game.publish || {}), ...studioMetadata(game) };
    prev.maxPlayers = game.max_players || prev.maxPlayers;
    const max = clamp(parseInt(prev.maxPlayers, 10) || 12, 1, 100);
    StudioUI.dialog({
      title: prev.id ? "Republish to Triancle" : "Publish to Triancle",
      body:
        `<label class="rsField">Game name<input id="stPubName" type="text" maxlength="40" spellcheck="false" value="${esc(prev.name || game.name || "Untitled game")}"></label>` +
        `<label class="rsField">Description<textarea id="stPubDesc" maxlength="600" rows="3" spellcheck="false" placeholder="What do players do in your game?">${esc(prev.description || "")}</textarea></label>` +
        `<label class="rsField">Max players per server<input id="stPubMax" type="number" min="1" max="100" step="1" value="${max}"></label>` +
        `<div id="stPubMsg" class="rsAbout"></div>`,
      buttons: [
        { label: "Cancel" },
        { label: prev.id ? "Republish" : "Publish", primary: true, onClick: () => { submitPublish(user); return false; } },
      ],
    });
    setTimeout(() => { const n = $("stPubName"); if (n) n.focus(); }, 30);
  }

  async function submitPublish(user) {
    const msg = $("stPubMsg");
    const name = studioCleanName($("stPubName").value) || "Untitled game";
    const description = String($("stPubDesc").value || "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 600);
    const maxPlayers = clamp(parseInt($("stPubMax").value, 10) || 12, 1, 100);
    if (msg) { msg.className = "rsAbout"; msg.textContent = "Publishing…"; }
    try {
      if (window.StudioTeam?.isActive()) await StudioTeam.flush();
      const sb = StudioAuth.client();
      if (!sb) throw new Error("not signed in");
      for (const p of parts) writeRow(p);
      save(true);
      if(InstanceTree.read(game.map).descendants("serverScriptService").length){
        const probe={workspaceScripts:[{id:"service-check",class:"LocalScript",code:"probe"}],hierarchy:{"service-check":"serverScriptService"}};
        const checked=await sb.rpc("runtime_public_map",{v:probe});
        if(checked.error||checked.data?.workspaceScripts?.length!==0)throw new Error("ServerScriptService publishing isn't configured yet. Contact the platform owner.");
      }
      const id = publishId(game.id);
      const owner = (StudioAuth.name && StudioAuth.name()) || (user.user_metadata && user.user_metadata.username) || "Unknown";
      const row = {
        id, name, owner_name: owner,
        map: JSON.stringify(game.map),
        thumb: game.thumb || null,
        icon: game.icon || game.thumb || null,
        description, max_players: maxPlayers,
        created_by: user.id,
        updated_at: new Date().toISOString(),
      };
      let r = await sb.from("custom_games").upsert(row, { onConflict: "id" });
      let basicOnly = false;
      if (r.error && /column|could not find|schema cache/i.test(r.error.message || "")) {     // older table: publish the basics
        const { description: d, max_players: m, updated_at: u, ...base } = row;
        r = await sb.from("custom_games").upsert(base, { onConflict: "id" });
        basicOnly = !r.error;
      }
      if (r.error) throw r.error;
      game.publish = { id, name, description, maxPlayers, at: Date.now() };
      Object.assign(game, { name, description, max_players: maxPlayers, metadataDirty: { name, description, max_players: maxPlayers } });
      $("stName").value = name;
      if (window.StudioTeam?.isActive()) {
        const details = await sb.rpc("update_studio_game_details", { p_id: id, p_name: name, p_owner_name: owner,
          p_description: description, p_max_players: maxPlayers, p_icon: game.icon || game.thumb || null });
        if (details.error) throw details.error;
        StudioTeam.noteChange(); await StudioTeam.flush();
      } else studioUpsert(game);
      paintStatus(dirty ? "dirty" : "saved");
      if (msg) {
        msg.textContent = basicOnly
          ? "Published, but the description and max players weren't saved: run supabase_publish.sql once, then publish again."
          : "Published! Open Triancle and look for “" + name + "”.";
      }
      setTimeout(() => StudioUI.close(), basicOnly ? 3200 : 1100);
    } catch (e) {
      const text = e && e.message ? e.message : String(e);
      const denied = /row-level security|violates row|permission denied|alpha_publisher|not authorized/i.test(text);
      if (msg) { msg.className = "rsAbout"; msg.textContent = denied ? "Couldn't publish: the Alpha Publisher badge is required." : "Couldn't publish: " + text; }
    }
  }

  /* =====================================================================
     open / save / close
     ===================================================================== */
  function thumbnail() {
    if (!renderer) return "";
    try {
      const prevVisible = gizmo ? gizmo.visible : false;
      const prevSel = selBoxes.map(b => b.visible);
      if (gizmo) gizmo.visible = false;
      for (const b of selBoxes) b.visible = false;
      renderer.render(scene, camera);
      if (gizmo) gizmo.visible = prevVisible;
      selBoxes.forEach((b, i) => { b.visible = prevSel[i]; });
      const src = renderer.domElement;
      const out = document.createElement("canvas");
      out.width = 480; out.height = 270;
      const g = out.getContext("2d");
      const sw = src.width, sh = src.height, want = out.width / out.height;
      let cw = sw, ch = Math.round(sw / want);
      if (ch > sh) { ch = sh; cw = Math.round(sh * want); }
      g.drawImage(src, (sw - cw) / 2, (sh - ch) / 2, cw, ch, 0, 0, out.width, out.height);
      return out.toDataURL("image/jpeg", 0.72);
    } catch (_) {
      return game && game.thumb ? game.thumb : "";
    }
  }

  function applyRemoteGame(payload) {
    if (!game || !payload || !payload.map) return;
    const selectedObjects=[...objectSelection];
    const selIds = selectedParts.map(p => p.row[16]);
    const guiId = selGui?.id, containerId = selContainer?.id, promptId = selPrompt?.id, lightId = selLight?.id;
    const openScript = scriptEditorState();
    remoteApplying = true;
    try {
      game.map = payload.map;
      if (payload.name) {
        game.name = String(payload.name).slice(0, 40) || game.name;
        $("stName").value = game.name;
        document.title = game.name + " - Triancle Studio";
      }
      buildWorld(game.map);
      selGui = guiId ? findAnyNode(guiId)?.node || null : null;
      selContainer = containerId ? containerById(containerId) : null;
      selPrompt = promptId ? promptById(promptId) : null;
      selLight = lightId ? lightById(lightId) : null;
      renderGui();
      const restore = selIds.map(id => parts.find(p => p.row[16] === id)).filter(Boolean);
      if (restore.length) setPartSelection(restore, restore[0]);
      restoreScriptEditor(openScript);
      if(selectedObjects.length)setObjectSelection(selectedObjects,selectedObjects.at(-1));
      renderTree(); renderProps(); updateGizmo();
      dirty = true;
      paintStatus("team");
      if (!window.StudioTeam?.isActive()) resetHistory();
    } finally { remoteApplying = false; }
  }

  function save(quiet) {
    if (!game) return;
    if (window.StudioTeam && StudioTeam.shouldBlockSave && StudioTeam.shouldBlockSave()) {
      game.name = studioCleanName($("stName").value) || game.name;
      for (const p of parts) writeRow(p);
      StudioTeam.noteChange(); StudioTeam.flush().catch(() => {});
      paintStatus("team"); return;
    }
    const clean = studioCleanName($("stName").value) || game.name || "Untitled game";
    $("stName").value = clean;
    game.name = clean;
    document.title = clean + " - Triancle Studio";
    for (const p of parts) writeRow(p);
    game.updated = Date.now();
    const thumb = thumbnail();
    if (thumb) game.thumb = thumb;
    const ok = studioUpsert(game);
    dirty = false;
    const inTeam = !!(window.StudioTeam && StudioTeam.isActive && StudioTeam.isActive());
    paintStatus(ok ? (inTeam ? "team" : "saved") : "error");
    if (!quiet && ok) paintStatus(inTeam ? "team" : "saved");
  }

  function open(g) {
    onGuiDragEnd({ type: "pointercancel" });
    propertyGesture = false;
    init();
    game = g;
    document.title = (g.name || "Untitled game") + " - Triancle Studio";
    $("stName").value = g.name || "Untitled game";
    buildWorld(g.map);
    resetHistory();
    resetCamera();
    dirty = false;
    paintStatus("saved");
    $("stLoading").hidden = true;
    $("stMenu").hidden = true;
    $("stEditor").hidden = false;
    playing = false;
    playCam = null;
    $("stEditor").classList.remove("isPlaying");
    paintPlayState();
    running = true;
    window.StudioTeamMarkers?.attach(scene, camera);
    setTool("select");
    setRibbonTab("home");
    closeMenus();
    applyLayout();
    setPanel("explorer", true);
    setPanel("props", true);
    clock.getDelta();
    resize();
    if (!raf) raf = requestAnimationFrame(loop);
    clearInterval(autoSave);
    autoSave = setInterval(() => { if (playing) return; if (running && dirty) save(true); }, 15000);
    if (window.StudioPlugins && StudioPlugins.onGameOpen) { try { StudioPlugins.onGameOpen(g); } catch (_) {} }
    if (window.StudioTeam?.onEditorOpen) StudioTeam.onEditorOpen(g);
  }

  window.addEventListener("studio-games-changed", event => {
    if (!game || !running) return;
    const latest = studioGet(game.id);
    if (latest) {
      const input = $("stName"), previousName = event.detail && event.detail.previousName;
      if (input.value === game.cloudName || input.value === previousName || (!dirty && input.value === game.name)) {
        input.value = latest.name; game.name = latest.name;
        document.title = latest.name + " - Triancle Studio";
      }
      for (const key of ["description", "owner_name", "max_players", "icon", "cloudName", "cloudVersion"]) game[key] = latest[key];
    }
    if (event.detail && event.detail.error) $("stStatusBar").textContent = "Saved on this device · Cloud sync unavailable";
    else if (event.detail && event.detail.synced && !dirty) $("stStatusBar").textContent = "Saved to your account · Private draft";
  });

  function close(saveNow) {
    if (!running) return;
    onGuiDragEnd({ type: "pointercancel" });
    propertyGesture = false;
    if (playing) stopPlay();
    if (window.StudioPlugins && StudioPlugins.onGameClose) { try { StudioPlugins.onGameClose(); } catch (_) {} }
    closeScriptEditor();
    if (saveNow !== false) save(true);
    if (window.StudioTeam && StudioTeam.onEditorClose) { try { StudioTeam.onEditorClose(); } catch (_) {} }
    saveLayoutNow();
    running = false;
    undoStack = []; redoStack = []; baseline = null; clip = null; syncEditMenu();
    if (histTimer) { clearTimeout(histTimer); histTimer = 0; }
    clearInterval(autoSave);
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    drag = null; down = null; gizmoDrag = null; keys.clear();
    closeMenus();
    $("stEditor").hidden = true;
    $("stMenu").hidden = false;
    document.title = "Triancle Studio";
    if (typeof StudioEditor.onExit === "function") StudioEditor.onExit();
  }

  /* =====================================================================
     plugin bridge (called by StudioPlugins, never exposed as UI directly)
     ===================================================================== */
  function pluginPartByName(name) {
    const wanted = String(name == null ? "" : name).toLowerCase();
    return wanted ? parts.find(p => String(p.name).toLowerCase() === wanted) || null : null;
  }
  function pluginNumber(value, fallback) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  }
  function pluginColor(value) {
    const n = parseInt(String(value == null ? "" : value).replace(/^#/, ""), 16);
    return Number.isFinite(n) ? n & 0xffffff : 0xa3a2a5;
  }
  function pluginShape(value) {
    if (typeof value === "string") {
      const names = ["Ball", "Block", "Cylinder", "Wedge", "Corner wedge"];
      const i = names.findIndex(n => n.toLowerCase() === value.toLowerCase());
      if (i >= 0) return i;
    }
    const n = Math.round(pluginNumber(value, 1));
    return [0, 1, 2, 3, 4].includes(n) ? n : 1;
  }
  function pluginAddPart(name, shape, x, y, z, sx, sy, sz, color) {
    if (!game || !game.map || playing) return "";
    let base = String(name == null ? "" : name).replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 40) || "PluginPart";
    let chosen = base, n = 1;
    while (parts.some(p => String(p.name).toLowerCase() === chosen.toLowerCase())) { n++; chosen = base + " " + n; }
    const row = [
      Math.max(0.05, Math.min(2048, pluginNumber(sx, 4))),
      Math.max(0.05, Math.min(2048, pluginNumber(sy, 1))),
      Math.max(0.05, Math.min(2048, pluginNumber(sz, 4))),
      pluginNumber(x, 0), pluginNumber(y, 1), pluginNumber(z, 0),
      [1, 0, 0, 0, 1, 0, 0, 0, 1], pluginColor(color), 0, 1, pluginShape(shape),
      "Plastic", "Studs", chosen, 1, "",
    ];
    game.map.parts.push(row);
    const part = makePartFromRow(row, parts.length);
    parts.push(part);
    renderTree();
    renderProps();
    markDirty();
    return part.name;
  }
  function pluginSetPart(name, prop, value) {
    const part = pluginPartByName(name);
    if (!part) return false;
    const key = String(prop == null ? "" : prop).toLowerCase();
    if (key === "x" || key === "y" || key === "z") {
      part.pos.setComponent("xyz".indexOf(key), pluginNumber(value, part.pos.getComponent("xyz".indexOf(key))));
      refreshTransform(part);
      writeRow(part);
      updateGizmo();
      markDirty();
      return true;
    }
    if (key === "sx" || key === "sy" || key === "sz") {
      const axis = "xyz".indexOf(key.charAt(1));
      const current = [part.size.x, part.size.y, part.size.z][axis];
      const next = Math.max(0.05, Math.min(2048, pluginNumber(value, current)));
      part.size.setComponent(axis, next);
      part.mesh.scale.copy(part.size);
      writeRow(part);
      if (selectedPartSet.has(part)) setPartSelection(selectedParts.slice(), selected);
      updateGizmo();
      markDirty();
      return true;
    }
    if (key === "color") {
      part.color = pluginColor(value);
      applyLook(part, true);
      writeRow(part);
      markDirty();
      return true;
    }
    if (key === "transparency") {
      part.transparent = Math.max(0, Math.min(1, pluginNumber(value, part.transparent)));
      applyLook(part, true);
      writeRow(part);
      markDirty();
      return true;
    }
    if (key === "material") {
      const material = String(value == null ? "" : value);
      if (!MATERIALS.includes(material)) return false;
      part.materialName = material;
      applyLook(part, true);
      writeRow(part);
      markDirty();
      return true;
    }
    if (key === "texture") {
      const texture = String(value == null ? "" : value);
      if (!TEXTURES.includes(texture)) return false;
      part.textureMode = texture;
      applyLook(part, true);
      writeRow(part);
      markDirty();
      return true;
    }
    if (key === "anchored" || key === "collide") {
      const on = !/^(false|0|no|off|)$/i.test(String(value));
      if (key === "anchored") part.anchored = on; else part.collide = on;
      writeRow(part);
      markDirty();
      return true;
    }
    if (key === "shape") {
      setPartShape(part, pluginShape(value));
      return true;
    }
    return false;
  }
  function pluginGetPart(name, prop) {
    const part = pluginPartByName(name);
    if (!part) return "";
    const key = String(prop == null ? "" : prop).toLowerCase();
    if (key === "name") return part.name;
    if (key === "x") return round(part.pos.x, 1000);
    if (key === "y") return round(part.pos.y, 1000);
    if (key === "z") return round(part.pos.z, 1000);
    if (key === "sx") return round(part.size.x, 1000);
    if (key === "sy") return round(part.size.y, 1000);
    if (key === "sz") return round(part.size.z, 1000);
    if (key === "color") return hexOf(part.color);
    if (key === "transparency") return round(part.transparent, 1000);
    if (key === "material") return part.materialName;
    if (key === "texture") return part.textureMode;
    if (key === "anchored") return !!part.anchored;
    if (key === "collide") return !!part.collide;
    if (key === "shape") return part.shape;
    return "";
  }
  function pluginDeletePart(name) {
    const part = pluginPartByName(name);
    if (!part || !game || playing) return false;
    const wasSelected = selectedPartSet.has(part);
    removePart(part);
    if (wasSelected) clearSelection(); else { renderTree(); renderProps(); }
    markDirty();
    return true;
  }
  function pluginSetSpawn(x, y, z) {
    if (!game || !game.map || playing) return false;
    game.map.spawn = [pluginNumber(x, 0), pluginNumber(y, 3), pluginNumber(z, 0)];
    markDirty();
    return true;
  }
  function pluginGetVar(name) {
    const key = String(name == null ? "" : name);
    if (!key || !game || !game.map || !game.map.vars) return "";
    return Object.prototype.hasOwnProperty.call(game.map.vars, key) ? String(game.map.vars[key] == null ? "" : game.map.vars[key]) : "";
  }
  function pluginSetVar(name, value) {
    const key = String(name == null ? "" : name).replace(/[\u0000-\u001f<>]/g, "").slice(0, 60);
    if (!key || !game || !game.map || playing) return "";
    if (!game.map.vars || typeof game.map.vars !== "object" || Array.isArray(game.map.vars)) game.map.vars = {};
    game.map.vars[key] = String(value == null ? "" : value).slice(0, 1000);
    markDirty();
    return game.map.vars[key];
  }
  function pluginCleanName(value, fallback, limit) {
    return String(value == null ? "" : value).replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, limit || 40) || fallback;
  }
  function pluginUniqueName(base, list) {
    let name = base, n = 1;
    const taken = new Set((list || []).map(x => String(x.name || "").toLowerCase()));
    while (taken.has(name.toLowerCase())) { n++; name = base + " " + n; }
    return name;
  }
  function pluginRenamePart(name, newName) {
    const part = pluginPartByName(name);
    if (!part || playing) return false;
    const oldName = part.name;
    const clean = pluginCleanName(newName, oldName, 40);
    if (clean.toLowerCase() !== oldName.toLowerCase() && parts.some(p => p !== part && p.name.toLowerCase() === clean.toLowerCase())) return false;
    part.name = clean;
    part.className = clean === "SpawnLocation" ? "SpawnLocation" : "Part";
    for (const s of game.map.workspaceScripts || []) if (s.parentPart === oldName) s.parentPart = part.name;
    for (const pr of game.map.prompts || []) if (pr.part === oldName) pr.part = part.name;
    for (const lt of game.map.lights || []) if (lt.part === oldName) lt.part = part.name;
    writeRow(part);
    refreshStudioLights();
    renderTree();
    renderProps();
    markDirty();
    return true;
  }
  function pluginDuplicatePart(name,dx,dy,dz) {
    const part=pluginPartByName(name);if(!part||!game||playing)return "";
    structuralCommit();const g=InstanceTree.read(game.map),id=InstanceTree.paste(game.map,InstanceTree.capture(game.map,part.row[16]),g.entries.get(part.row[16]).parent);
    const copy=InstanceTree.read(game.map).entries.get(id).data;copy[3]=part.pos.x+pluginNumber(dx,0);copy[4]=part.pos.y+pluginNumber(dy,0);copy[5]=part.pos.z+pluginNumber(dz,0);
    buildWorld(game.map);renderTree();renderGui();renderProps();markDirty();structuralCommit();return copy[13];
  }

  function pluginRotatePart(name, x, y, z) {
    const part = pluginPartByName(name);
    if (!part || playing) return false;
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(
      pluginNumber(x, 0) * Math.PI / 180,
      pluginNumber(y, 0) * Math.PI / 180,
      pluginNumber(z, 0) * Math.PI / 180
    ));
    part.quat.multiply(q).normalize();
    part.mesh.quaternion.copy(part.quat);
    writeRow(part);
    updateGizmo();
    markDirty();
    return true;
  }
  function pluginAddObject(cls, name, parentName) {
    if(!game||playing)return "";const g=InstanceTree.read(game.map),parent=parentName?g.resolve(parentName):"workspace";
    if(!parent)return "";const item=insertablesFor().find(x=>x.cls===cls||x.label===cls);if(!item&&cls!=="Part")return "";
    const id=insertInstance(parent,item?.shape!=null?"Part":item?.cls||cls,item?.shape),entry=InstanceTree.read(game.map).entries.get(id);
    if(name){const siblings=(InstanceTree.read(game.map).children.get(parent)||[]).filter(e=>e.id!==id).map(e=>({name:InstanceTree.name(e)}));const chosen=pluginUniqueName(pluginCleanName(name,cls,40),siblings);
      if(entry.kind==="part"){entry.data[13]=chosen;const p=parts.find(p=>p.row===entry.data);if(p)p.name=chosen;}else entry.data.name=chosen;}
    renderTree();renderGui();markDirty();return id;
  }
  function pluginSetParent(child,parentName) {
    if(!game||playing)return false;const g=InstanceTree.read(game.map),id=g.resolve(child),parent=parentName?g.resolve(parentName):"workspace";
    if(!id||!parent)return false;structuralCommit();if(!InstanceTree.reparent(game.map,id,parent))return false;
    syncInstanceParents();expanded[parent]=true;refreshStudioLights();renderTree();renderGui();renderProps();markDirty();structuralCommit();return true;
  }
  function pluginAddFolder(name,parentName) { return pluginAddObject("Folder",name,parentName); }

  function pluginDeleteFolder(id) {
    const folder = containerById(id);
    if (!folder || playing) return false;
    removeContainer(folder);
    clearSelection();
    renderTree();
    markDirty();
    return true;
  }
  function pluginSetPartParent(name,parent) { return pluginSetParent(name,parent); }

  function pluginAddLight(parentName, cls, color, brightness, range, face, angle) {
    if(!game||playing)return "";const g=InstanceTree.read(game.map),parent=g.resolve(parentName);if(!parent)return "";
    const type=LIGHT_CLASSES.find(c=>c.toLowerCase()===String(cls).toLowerCase())||"PointLight";
    const id=insertInstance(parent,type),light=lightById(id),d=LIGHT_DEFAULTS[type];
    Object.assign(light,{color:color||d.color,brightness:pluginNumber(brightness,d.brightness),range:pluginNumber(range,d.range),face:face||d.face,angle:pluginNumber(angle,d.angle)});
    refreshStudioLights();renderTree();markDirty();return id;
  }

  function pluginSetLight(id, prop, value) {
    const light = lightById(id);
    if (!light || playing) return false;
    const key = String(prop == null ? "" : prop).toLowerCase();
    if (key === "parent") return pluginSetParent(id,value);
    if (key === "name") light.name = pluginCleanName(value, light.name, 40);
    else if (key === "color") light.color = String(value || "#ffffff");
    else if (key === "brightness") light.brightness = Math.max(0, Math.min(50, pluginNumber(value, light.brightness)));
    else if (key === "range") light.range = Math.max(0.5, Math.min(2000, pluginNumber(value, light.range)));
    else if (key === "angle") light.angle = Math.max(5, Math.min(175, pluginNumber(value, light.angle)));
    else if (key === "face") { if (LIGHT_FACES.includes(value)) light.face = value; }
    else if (key === "enabled") light.enabled = !/^(false|0|no|off|)$/i.test(String(value));
    else if (key === "shadows") light.shadows = !/^(false|0|no|off|)$/i.test(String(value));
    else return false;
    refreshStudioLights();
    renderTree();
    renderProps();
    markDirty();
    return true;
  }
  function pluginRemoveLight(id) { if(!lightById(id)||playing)return false;removeInstances([id]);return true; }

  function pluginAddPrompt(parentName, actionText, objectText, hold, distance, key) {
    if(!game||playing)return "";const g=InstanceTree.read(game.map),parent=g.resolve(parentName);if(!parent)return "";
    const id=insertInstance(parent,"ProximityPrompt"),prompt=promptById(id);
    Object.assign(prompt,{actionText:String(actionText||"Use"),objectText:String(objectText||""),holdDuration:Math.max(0,pluginNumber(hold,0)),maxActivationDistance:Math.max(1,pluginNumber(distance,10)),keyboardKey:String(key||"E").slice(0,1).toUpperCase()});
    renderTree();markDirty();return id;
  }

  function pluginSetPrompt(id, prop, value) {
    const prompt = promptById(id);
    if (!prompt || playing) return false;
    const key = String(prop == null ? "" : prop).toLowerCase();
    if (key === "parent") return pluginSetParent(id,value);
    if (key === "actiontext") prompt.actionText = String(value == null ? "" : value).slice(0, 80);
    else if (key === "objecttext") prompt.objectText = String(value == null ? "" : value).slice(0, 80);
    else if (key === "holdduration") prompt.holdDuration = Math.max(0, Math.min(30, pluginNumber(value, prompt.holdDuration)));
    else if (key === "maxactivationdistance") prompt.maxActivationDistance = Math.max(1, Math.min(500, pluginNumber(value, prompt.maxActivationDistance)));
    else if (key === "enabled") prompt.enabled = !/^(false|0|no|off|)$/i.test(String(value));
    else if (key === "keyboardkey") prompt.keyboardKey = String(value || "E").slice(0, 1).toUpperCase();
    else if (key === "name") prompt.name = pluginCleanName(value, prompt.name, 40);
    else return false;
    renderTree();
    renderProps();
    markDirty();
    return true;
  }
  function pluginRemovePrompt(id) { if(!promptById(id)||playing)return false;removeInstances([id]);return true; }



  function pluginGuiByName(name) {
    const g=InstanceTree.read(game?.map||{}),id=g.resolve(name),e=g.entries.get(id);return e?.kind==="node"||e?.kind==="container"?e.data:null;
  }

  function pluginGuiClass(name) {
    const node = pluginGuiByName(name);
    return node ? node.class : "";
  }
  function pluginGuiParent(name) {
    const g=InstanceTree.read(game.map),e=g.entries.get(g.resolve(name));return e?(g.entries.has(e.parent)?InstanceTree.name(g.entries.get(e.parent)):e.parent==="starterGui"?"StarterGUI":e.parent==="workspace"?"Workspace":"ReplicatedStorage"):"";
  }

  function pluginGuiExists(name) { return !!pluginGuiByName(name); }
  function pluginSelectGui(name) {
    const node = pluginGuiByName(name);
    if (!node) return false;
    selectInstance(node.id);
    return true;
  }
  function pluginSelectedGui() {
    return selGui && !isScript(selGui) ? selGui.name : "";
  }
  function pluginAddGui(cls, name, parentName) {
    if (!game || playing) return "";
    const item=insertablesFor().find(x=>x.cls===cls||x.label===cls); if(!item&&cls!=="Part")return "";
    let g=InstanceTree.read(game.map),parent=parentName?g.resolve(parentName):null;
    if(parentName&&!parent)return "";
    if(!parent&&cls!=="ScreenGui"){
      parent=[...g.entries.values()].find(e=>InstanceTree.classOf(e)==="ScreenGui")?.id;
      if(!parent){parent=insertInstance("starterGui","ScreenGui");g=InstanceTree.read(game.map);}
    }
    parent=parent||"starterGui";
    const id=insertInstance(parent,item?.shape!=null?"Part":item?.cls||cls,item?.shape),entry=InstanceTree.read(game.map).entries.get(id);
    if(name){const siblings=(InstanceTree.read(game.map).children.get(parent)||[]).filter(e=>e.id!==id).map(e=>({name:InstanceTree.name(e)}));const chosen=pluginUniqueName(pluginCleanName(name,cls,40),siblings);if(entry.kind==="part"){entry.data[13]=chosen;const p=parts.find(p=>p.row===entry.data);if(p)p.name=chosen;}else entry.data.name=chosen;}
    renderTree();renderGui();markDirty();return InstanceTree.name(entry);
  }

  function pluginGuiSetProp(node, prop, raw) {
    if (!node || !node.props) return false;
    const key = String(prop == null ? "" : prop);
    const low = key.toLowerCase();
    const p = node.props;
    if(JointObjects.classes.includes(node.class)) {
      if(low==="name"){node.name=String(raw).slice(0,40)||node.class;return true;}
      const actual=Object.keys(p).find(k=>k.toLowerCase()===low)||key;
      const value=["c0","c1","transform"].includes(low)?(Array.isArray(raw)?raw:String(raw).split(/[,\s]+/).filter(Boolean).map(Number)):raw;
      return JointObjects.setProperty(game.map,node,actual,value);
    }
    const actual = Object.keys(p).find(k => k.toLowerCase() === low) || key;
    const bool = !/^(false|0|no|off|)$/i.test(String(raw));
    if (["position", "size", "canvassize", "canvasposition"].includes(low)) {
      const udim = parseUdim(String(raw == null ? "" : raw));
      if (!udim) return false;
      p[actual] = udim;
      return true;
    }
    if (low === "anchorpoint") {
      const anchor = parseAnchor(String(raw == null ? "" : raw));
      if (!anchor) return false;
      p[actual] = anchor;
      return true;
    }
    if (["visible", "enabled", "textscaled", "textwrapped", "clipsdescendants", "scalechildren", "richtext"].includes(low)) {
      p[actual] = bool;
      return true;
    }
    if (["rotation", "textsize", "texttransparency", "backgroundtransparency", "imagetransparency", "zindex", "bordersizepixel", "scrollbarthickness", "lineheight", "textstroketransparency", "displayorder", "cornerradius", "thickness", "padding", "cellsizex", "cellsizey", "paddingx", "paddingy", "paddingtop", "paddingbottom", "paddingleft", "paddingright", "scale", "aspectratio"].includes(low)) {
      p[actual] = pluginNumber(raw, Number(p[actual]) || 0);
      return true;
    }
    if (["backgroundcolor3", "textcolor3", "bordercolor3", "imagecolor3", "textstrokecolor3", "scrollbarimagecolor3", "color", "color1", "color2"].includes(low)) {
      const value = String(raw == null ? "" : raw);
      p[actual] = value.charAt(0) === "#" ? value : "#" + value;
      return true;
    }
    p[actual] = String(raw == null ? "" : raw);
    return true;
  }
  function pluginSetGui(name, prop, value) {
    const node = pluginGuiByName(name);
    if (!node || playing) return false;
    if (String(prop).toLowerCase() === "parent") return pluginSetParent(node.id,value);
    if (!node.props) return false;
    if (!pluginGuiSetProp(node, prop, value)) return false;
    renderGui();
    renderTree();
    renderProps();
    markDirty();
    return true;
  }
  function pluginGetGui(name, prop) {
    const node = pluginGuiByName(name);
    if (!node) return "";
    const key = String(prop == null ? "" : prop);
    const low = key.toLowerCase();
    if (low === "class") return node.class;
    if (low === "parent") return pluginGuiParent(name);
    if (low === "name") return node.name;
    if (!node.props) return "";
    const value = node.props[key];
    if (Array.isArray(value)) return JointObjects.classes.includes(node.class)?value.join(", "):low === "anchorpoint" ? value.slice(0, 2).join(", ") : fmtUdim(value);
    return value == null ? "" : value;
  }
  function pluginDeleteGui(name) {
    const node = pluginGuiByName(name);
    if (!node || playing) return false;
    removeGui(node);
    return true;
  }
  function pluginGuiNames() { return [...InstanceTree.read(game?.map||{}).entries.values()].filter(e=>e.kind==="container"||e.kind==="node"&&!isScript(e.data)).map(InstanceTree.name); }

  function pluginScriptFind(name) {
    const node=InstanceTree.nodes(game?.map||{}).find(n=>isScript(n)&&n.name.toLowerCase()===String(name||"").toLowerCase());return node?findAnyNode(node.id):null;
  }

  function pluginAddScript(cls, name, parentName, code) {
    if (!game || playing) return "";
    const g=InstanceTree.read(game.map),parent=parentName?g.resolve(parentName):"replicatedStorage";if(!parent)return "";
    const id=insertInstance(parent,cls==="LocalScript"?"LocalScript":"Script"),node=InstanceTree.read(game.map).entries.get(id).data;
    node.name=pluginUniqueName(pluginCleanName(name,cls,40),(InstanceTree.read(game.map).children.get(parent)||[]).filter(e=>e.id!==id).map(e=>({name:InstanceTree.name(e)})));
    node.code=String(code??"");node.mode="code";renderTree();markDirty();return node.name;
  }

  function pluginSetScript(name, prop, value) {
    const hit = pluginScriptFind(name);
    if (!hit || playing) return false;
    const key = String(prop == null ? "" : prop).toLowerCase();
    if (key === "parent") return pluginSetParent(hit.node.id,value);
    if (key === "code") { hit.node.code = String(value == null ? "" : value); hit.node.mode = "code"; }
    else if (key === "mode") { hit.node.mode = String(value).toLowerCase() === "blocks" ? "blocks" : "code"; }
    else if (key === "name") {
      const clean = pluginCleanName(value, hit.node.name, 40);
      if (hit.list.some(n => n !== hit.node && n.name.toLowerCase() === clean.toLowerCase())) return false;
      hit.node.name = clean;
    } else return false;
    renderTree();
    renderProps();
    markDirty();
    return true;
  }
  function pluginDeleteScript(name) {
    const hit = pluginScriptFind(name);
    if (!hit || playing) return false;
    if (scriptEdit === hit.node) closeScriptEditor();
    if (selGui === hit.node) selGui = null;
    removeInstances([hit.node.id]);
    return true;
  }

  const api = {
    open,
    close,
    save,
    applyRemoteGame,
    startPlay,
    stopPlay,
    closeTeamScript: closeScriptEditor,
    teamBusy: () => !!(drag || gizmoDrag || guiDrag || propertyGesture || blkDrag),
    teamCamera: () => running && !playing ? { position:camera.position.toArray(), rotation:camera.quaternion.toArray() } : null,
    isPlaying: () => playing,
    onExit: null,
    isOpen: () => running,
    isDirty: () => dirty,
    get game() { return game; },
    selection:()=>[...objectSelection],
    pluginAddPart,
    pluginSetPart,
    pluginGetPart,
    pluginDeletePart,
    pluginRenamePart,
    pluginDuplicatePart,
    pluginRotatePart,
    pluginPartNames: () => parts.map(p => p.name),
    pluginSelectedPart: () => selected ? selected.name : "",
    pluginSelectPart: name => {
      const part = pluginPartByName(name);
      if (!part) return false;
      selectPart(part.key);
      return true;
    },
    pluginAddFolder,
    pluginAddObject,
    pluginSetParent,
    pluginDeleteFolder,
    pluginSetPartParent,
    pluginAddLight,
    pluginSetLight,
    pluginRemoveLight,
    pluginAddPrompt,
    pluginSetPrompt,
    pluginRemovePrompt,
    pluginAddGui,
    pluginSetGui,
    pluginGetGui,
    pluginDeleteGui,
    pluginGuiNames,
    pluginGuiClass,
    pluginGuiParent,
    pluginGuiExists,
    pluginSelectGui,
    pluginSelectedGui,
    pluginAddScript,
    pluginSetScript,
    pluginDeleteScript,
    pluginSetSpawn,
    pluginGetVar,
    pluginSetVar,
    pluginGameName: () => game ? game.name : "",
    pluginGameId: () => game ? game.id : "",
    pluginMarkDirty: () => { markDirty(); renderTree(); renderProps(); },
  };
  return api;
})();
window.StudioEditor = StudioEditor;
