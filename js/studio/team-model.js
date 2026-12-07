"use strict";

/* Stable entities, property patches, and conditional undo shared by collaboration
   and its tests. Arrays such as UDim2/rotation/blocks are single property values. */
const StudioTeamModel = (() => {
  const clone = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
  const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const object = v => v && typeof v === "object" && !Array.isArray(v);
  const lists = ["gui", "replicatedStorage", "workspaceScripts", "containers", "prompts", "lights"];
  const treeLists = new Set(lists.slice(0, 3));
  const uid = () => crypto.randomUUID();
  function encode(game) {
    const map = game.map, doc = { name: game.name, world: {}, parts: {}, nodes: {} }, used = new Set();
    for (const [k, v] of Object.entries(map)) if (k !== "parts" && !lists.includes(k)) doc.world[k] = clone(v);
    (map.parts || []).forEach((row, i) => {
      if (typeof row[16] !== "string" || used.has(row[16])) row[16] = uid();
      used.add(row[16]);
      const data = {};
      row.forEach((v, n) => { if (n !== 16) data["v" + n] = clone(v); });
      doc.parts[row[16]] = { rank: i, data };
    });
    function walk(nodes, kind, parent) {
      (nodes || []).forEach((node, i) => {
        if (!node.id || used.has(node.id)) node.id = uid();
        used.add(node.id);
        const data = clone(node); delete data.children; delete data.id;
        doc.nodes[node.id] = { kind, parent, rank: i, data };
        if (treeLists.has(kind)) walk(node.children, kind, node.id);
      });
    }
    for (const kind of lists) walk(map[kind], kind, "");
    return doc;
  }
  function decode(doc) {
    const map = clone(doc.world), ordered = entries => entries.sort((a, b) => a[1].rank - b[1].rank || a[0].localeCompare(b[0]));
    map.parts = ordered(Object.entries(doc.parts)).map(([id, p]) => {
      const row = [];
      for (const [key, val] of Object.entries(p.data)) row[Number(key.slice(1))] = clone(val);
      row[16] = id; return row;
    });
    function walk(kind, parent, depth) {
      if (depth > 64) return [];
      return ordered(Object.entries(doc.nodes).filter(([, n]) => n.kind === kind && n.parent === parent)).map(([id, n]) => {
        const node = { ...clone(n.data), id };
        if (treeLists.has(kind)) node.children = walk(kind, id, depth + 1);
        return node;
      });
    }
    for (const kind of lists) map[kind] = walk(kind, "", 0);
    return { name: doc.name, map };
  }
  function diff(before, after, path = [], ops = []) {
    if (equal(before, after)) return ops;
    // Entity insertion/deletion is atomic; fields on existing entities merge.
    if (object(before) && object(after)) {
      for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) diff(before[key], after[key], path.concat(key), ops);
    } else ops.push({ path, value: clone(after), remove: after === undefined, before: clone(before), missing: before === undefined });
    return ops;
  }
  function read(doc, path) { let v = doc; for (const k of path) { if (!object(v)) return undefined; v = v[k]; } return v; }
  function apply(doc, ops, conditional = false) {
    const result = clone(doc);
    for (const op of ops) {
      if (op.path.some(k => ["__proto__", "prototype", "constructor"].includes(k))) continue;
      if (conditional && !equal(read(result, op.path), op.before)) continue;
      if (["parts", "nodes"].includes(op.path[0]) && op.path.length > 2 && !result[op.path[0]][op.path[1]]) continue;
      let host = result;
      for (const k of op.path.slice(0, -1)) { if (!object(host[k])) host[k] = {}; host = host[k]; }
      if (op.remove) delete host[op.path.at(-1)]; else host[op.path.at(-1)] = clone(op.value);
    }
    return result;
  }
  function inverse(ops) { return ops.slice().reverse().map(op => ({ path: op.path, value: clone(op.before), remove: op.missing, before: clone(op.value), missing: op.remove, conditional: true })); }
  return { encode, decode, diff, read, apply, inverse, clone, equal };
})();
if (typeof module !== "undefined") module.exports = StudioTeamModel;
