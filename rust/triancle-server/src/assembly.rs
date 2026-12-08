//! Saved scene instances and rigid part assemblies, independent of characters.
use crate::rig::{frame, inverse, multiply, parse, Frame};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};
pub fn joint(class: &str) -> bool {
    matches!(class, "Motor6D" | "Weld" | "WeldConstraint")
}
fn text(v: &Value) -> String {
    v.as_str().unwrap_or("").to_owned()
}
fn number(v: &Value) -> f64 {
    v.as_f64().filter(|n| n.is_finite()).unwrap_or(0.)
}
fn row_frame(row: &Value) -> Frame {
    let mut f = frame(number(&row[3]), number(&row[4]), number(&row[5]));
    for i in 0..9 {
        f[i + 3] = row[6][i]
            .as_f64()
            .unwrap_or(if i % 4 == 0 { 1. } else { 0. });
    }
    f
}
fn valid_lighting(key: &str, v: &Value) -> bool {
    let range = match key {
        "Brightness" => Some((0., 10.)),
        "ClockTime" => Some((0., 24.)),
        "GeographicLatitude" => Some((-90., 90.)),
        "ShadowSoftness" => Some((0., 1.)),
        "ExposureCompensation" => Some((-5., 5.)),
        "FogStart" => Some((0., 100000.)),
        "FogEnd" => Some((1., 100001.)),
        _ => None,
    };
    if let Some((lo, hi)) = range {
        return v
            .as_f64()
            .is_some_and(|n| n.is_finite() && n >= lo && n <= hi);
    }
    if key == "GlobalShadows" {
        return v.is_boolean();
    }
    matches!(
        key,
        "Ambient" | "OutdoorAmbient" | "ColorShift_Top" | "SkyColor" | "FogColor"
    ) && v.as_str().is_some_and(|s| {
        s.len() == 7 && s.starts_with('#') && s[1..].chars().all(|c| c.is_ascii_hexdigit())
    })
}
fn same(a: Frame, b: Frame) -> bool {
    a.iter().zip(b).all(|(a, b)| (a - b).abs() < 1e-8)
}
fn defaults(class: &str) -> Value {
    let mut n = json!({"Part0":"","Part1":"","Enabled":true});
    if class != "WeldConstraint" {
        n["C0"] = json!(frame(0., 0., 0.));
        n["C1"] = json!(frame(0., 0., 0.));
    }
    if class == "Motor6D" {
        n["Transform"] = json!(frame(0., 0., 0.));
    }
    n
}
#[derive(Clone)]
struct Edge {
    id: String,
    a: String,
    b: String,
    t: Frame,
}
pub struct Objects {
    pub nodes: BTreeMap<String, Value>,
    pub roots: HashMap<usize, usize>,
    pub groups: HashMap<usize, Vec<usize>>,
    indices: HashMap<String, usize>,
    previous: HashMap<String, Frame>,
    active: HashSet<String>,
    next: u64,
}
impl Objects {
    pub fn new(map: &mut Value) -> Self {
        let mut out = Self {
            nodes: BTreeMap::new(),
            roots: HashMap::new(),
            groups: HashMap::new(),
            indices: HashMap::new(),
            previous: HashMap::new(),
            active: HashSet::new(),
            next: 0,
        };
        for (id, name) in [
            ("workspace", "Workspace"),
            ("starterGui", "StarterGui"),
            ("replicatedStorage", "ReplicatedStorage"),
            ("serverScriptService", "ServerScriptService"),
            ("lighting", "Lighting"),
        ] {
            out.nodes
                .insert(id.into(), json!({"ClassName":name,"Name":name,"Parent":""}));
        }
        let lighting: Value =
            serde_json::from_str(include_str!("../../../js/core/lighting-defaults.json")).unwrap();
        for (key, default) in lighting.as_object().unwrap() {
            let v = map["lighting"]
                .get(key)
                .filter(|v| valid_lighting(key, v))
                .unwrap_or(default);
            out.nodes.get_mut("lighting").unwrap()[key] = v.clone();
        }
        fn walk(out: &mut Objects, list: &Value, parent: &str) {
            if let Some(list) = list.as_array() {
                for n in list {
                    let id = text(&n["id"]);
                    if !id.is_empty() {
                        let cls = text(&n["class"]);
                        let mut data = if joint(&cls) {
                            defaults(&cls)
                        } else {
                            json!({})
                        };
                        if joint(&cls) {
                            if let Some(p) = n["props"].as_object() {
                                for (k, v) in p {
                                    if [
                                        "Part0",
                                        "Part1",
                                        "Enabled",
                                        "C0",
                                        "C1",
                                        "Transform",
                                        "_offset",
                                        "_offsetParts",
                                    ]
                                    .contains(&k.as_str())
                                    {
                                        data[k] = v.clone();
                                    }
                                }
                            }
                        }
                        data["Name"] = json!(text(&n["name"]));
                        data["ClassName"] = json!(cls);
                        data["Parent"] = json!(parent);
                        out.nodes.insert(id.clone(), data);
                        walk(out, &n["children"], &id);
                    }
                }
            }
        }
        for (key, parent) in [
            ("workspaceScripts", "workspace"),
            ("gui", "starterGui"),
            ("replicatedStorage", "replicatedStorage"),
        ] {
            walk(&mut out, &map[key], parent);
        }
        for n in map["containers"].as_array().into_iter().flatten() {
            let id = text(&n["id"]);
            out.nodes.insert(id,json!({"Name":n["name"],"ClassName":n["class"],"Parent":n["parent"].as_str().filter(|s|!s.is_empty()).unwrap_or("workspace")}));
        }
        out.refresh(map);
        if let Some(h) = map["hierarchy"].as_object() {
            for (id, parent) in h {
                if out.nodes.contains_key(id) {
                    out.nodes.get_mut(id).unwrap()["Parent"] = parent.clone();
                }
            }
        }
        let ids: Vec<_> = out
            .nodes
            .iter()
            .filter(|(_, n)| joint(&text(&n["ClassName"])))
            .map(|(id, _)| id.clone())
            .collect();
        for id in ids {
            for key in ["Part0", "Part1"] {
                let value = text(&out.nodes[&id][key]);
                if let Some(resolved) = out.resolve(&value) {
                    if out.indices.contains_key(&resolved) {
                        out.nodes.get_mut(&id).unwrap()[key] = json!(resolved);
                    }
                }
            }
        }
        out.sync(map);
        out
    }
    fn refresh(&mut self, map: &mut Value) {
        self.indices.clear();
        if let Some(rows) = map["parts"].as_array_mut() {
            for (i, row) in rows.iter_mut().enumerate() {
                if !row.is_array() || row.as_array().unwrap().len() < 8 {
                    continue;
                }
                let mut id = text(&row[16]);
                if id.is_empty() {
                    id = format!("legacy-part-{i}");
                    let a = row.as_array_mut().unwrap();
                    a.resize(a.len().max(17), Value::Null);
                    a[16] = json!(id);
                }
                self.indices.insert(id.clone(), i);
                let parent = row[15]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .unwrap_or("workspace");
                let n = self
                    .nodes
                    .entry(id.clone())
                    .or_insert_with(|| json!({"ClassName":"Part","Parent":parent}));
                n["Name"] =
                    json!(row[13]
                        .as_str()
                        .filter(|s| !s.is_empty())
                        .unwrap_or(if i == 0 {
                            "Baseplate"
                        } else if i == 1 {
                            "SpawnLocation"
                        } else {
                            "Part"
                        }));
                n["CFrame"] = json!(row_frame(row));
                n["Size"] = json!([number(&row[0]), number(&row[1]), number(&row[2])]);
                n["Anchored"] = json!(row[14] != 0 && row[14] != false);
                n["CanCollide"] = json!(row[9] != 0 && row[9] != false);
                n["Transparency"] = json!(number(&row[8]));
                n["Color"] = json!(format!(
                    "#{:06x}",
                    row[7].as_u64().unwrap_or(0xa3a2a5) & 0xffffff
                ));
            }
        }
        self.nodes
            .retain(|id, n| n["ClassName"] != "Part" || self.indices.contains_key(id));
        for n in self.nodes.values_mut() {
            if joint(&text(&n["ClassName"])) {
                for key in ["Part0", "Part1"] {
                    if n[key]
                        .as_str()
                        .is_some_and(|id| !id.is_empty() && !self.indices.contains_key(id))
                    {
                        n[key] = json!("");
                        n.as_object_mut().unwrap().remove("_offset");
                        n.as_object_mut().unwrap().remove("_offsetParts");
                    }
                }
            }
        }
    }
    pub fn resolve(&self, value: &str) -> Option<String> {
        if self.nodes.contains_key(value) {
            Some(value.into())
        } else {
            self.nodes
                .iter()
                .find(|(_, n)| {
                    n["Name"]
                        .as_str()
                        .is_some_and(|s| s.eq_ignore_ascii_case(value))
                })
                .map(|(id, _)| id.clone())
        }
    }
    pub fn children(&self, parent: &str, recursive: bool) -> Vec<String> {
        let mut out = vec![];
        let mut queue = vec![parent.to_owned()];
        let mut seen = HashSet::new();
        while let Some(p) = queue.pop() {
            if !seen.insert(p.clone()) {
                continue;
            }
            for (id, n) in &self.nodes {
                if n["Parent"] == p {
                    out.push(id.clone());
                    if recursive {
                        queue.push(id.clone());
                    }
                }
            }
        }
        out
    }
    pub fn sync(&mut self, map: &mut Value) {
        self.refresh(map);
        self.active.clear();
        self.roots.clear();
        self.groups.clear();
        let mut ordered: Vec<_> = self.indices.keys().cloned().collect();
        ordered.sort_by_key(|id| self.indices[id]);
        let mut poses: HashMap<_, _> = ordered
            .iter()
            .map(|id| (id.clone(), parse(&self.nodes[id]["CFrame"]).unwrap()))
            .collect();
        let mut links: HashMap<String, Vec<usize>> = HashMap::new();
        let mut edges = vec![];
        for (id, n) in self.nodes.iter_mut() {
            if !joint(&text(&n["ClassName"])) || n["Enabled"] == false {
                continue;
            }
            let a = text(&n["Part0"]);
            let b = text(&n["Part1"]);
            if a == b || !poses.contains_key(&a) || !poses.contains_key(&b) {
                continue;
            }
            let t = if n["ClassName"] == "WeldConstraint" {
                if parse(&n["_offset"]).is_none() || n["_offsetParts"] != json!([a, b]) {
                    n["_offset"] = json!(multiply(inverse(poses[&a]), poses[&b]));
                    n["_offsetParts"] = json!([a, b]);
                }
                parse(&n["_offset"]).unwrap()
            } else {
                multiply(
                    multiply(
                        parse(&n["C0"]).unwrap_or(frame(0., 0., 0.)),
                        if n["ClassName"] == "Motor6D" {
                            parse(&n["Transform"]).unwrap_or(frame(0., 0., 0.))
                        } else {
                            frame(0., 0., 0.)
                        },
                    ),
                    inverse(parse(&n["C1"]).unwrap_or(frame(0., 0., 0.))),
                )
            };
            let index = edges.len();
            for key in [&a, &b] {
                links.entry(key.clone()).or_default().push(index);
            }
            edges.push(Edge {
                id: id.clone(),
                a,
                b,
                t,
            });
        }
        let mut seen = HashSet::new();
        for start in ordered {
            if !seen.insert(start.clone()) {
                continue;
            }
            let mut group = vec![];
            let mut q = VecDeque::from([start]);
            while let Some(id) = q.pop_front() {
                group.push(id.clone());
                for ei in links.get(&id).into_iter().flatten() {
                    let e = &edges[*ei];
                    let to = if e.a == id { &e.b } else { &e.a };
                    if seen.insert(to.clone()) {
                        q.push_back(to.clone());
                    }
                }
            }
            if let Some(changed) = group.iter().find(|id| {
                self.previous
                    .get(*id)
                    .is_some_and(|old| !same(*old, poses[*id]))
            }) {
                let delta = multiply(poses[changed], inverse(self.previous[changed]));
                for id in &group {
                    if id != changed
                        && self
                            .previous
                            .get(id)
                            .is_some_and(|old| same(*old, poses[id]))
                    {
                        poses.insert(id.clone(), multiply(delta, poses[id]));
                    }
                }
            }
            let anchors: Vec<_> = group
                .iter()
                .filter(|id| self.nodes[*id]["Anchored"] == true)
                .cloned()
                .collect();
            let incoming: HashSet<_> = edges
                .iter()
                .filter(|e| group.contains(&e.a))
                .map(|e| &e.b)
                .collect();
            let root = anchors
                .first()
                .or_else(|| group.iter().find(|id| !incoming.contains(id)))
                .unwrap_or(&group[0])
                .clone();
            let mut visited: HashSet<_> = if anchors.is_empty() {
                HashSet::from([root.clone()])
            } else {
                anchors.iter().cloned().collect()
            };
            let mut walk: VecDeque<_> = visited.iter().cloned().collect();
            while let Some(id) = walk.pop_front() {
                for ei in links.get(&id).into_iter().flatten() {
                    let e = &edges[*ei];
                    let to = if e.a == id { &e.b } else { &e.a };
                    if !visited.insert(to.clone()) {
                        continue;
                    }
                    poses.insert(
                        to.clone(),
                        multiply(poses[&id], if e.a == id { e.t } else { inverse(e.t) }),
                    );
                    walk.push_back(to.clone());
                    self.active.insert(e.id.clone());
                }
            }
            let ri = self.indices[&root];
            let indices: Vec<_> = group.iter().map(|id| self.indices[id]).collect();
            for index in &indices {
                self.roots.insert(*index, ri);
            }
            self.groups.insert(ri, indices);
        }
        for (id, f) in &poses {
            let index = self.indices[id];
            for i in 0..3 {
                map["parts"][index][i + 3] = json!(f[i]);
            }
            map["parts"][index][6] = json!(f[3..].to_vec());
            self.nodes.get_mut(id).unwrap()["CFrame"] = json!(f);
        }
        self.previous = poses;
    }
    pub fn get(&self, id: &str, key: &str) -> Value {
        if id == "Character" && key == "Generation" {
            return json!(1);
        }
        let Some(n) = self.nodes.get(id) else {
            return Value::Null;
        };
        match key {
            "Children" => json!(self.children(id, false)),
            "Descendants" => json!(self.children(id, true)),
            "Active" => json!(self.active.contains(id)),
            "_offset" | "_offsetParts" => Value::Null,
            _ => n.get(key).cloned().unwrap_or(Value::Null),
        }
    }
    pub fn set(&mut self, map: &mut Value, id: &str, key: &str, v: Value) -> bool {
        if id == "lighting" && valid_lighting(key, &v) {
            self.nodes.get_mut(id).unwrap()[key] = v.clone();
            if !map["lighting"].is_object() {
                map["lighting"] = json!({});
            }
            map["lighting"][key] = v;
            return true;
        }
        if [
            "workspace",
            "starterGui",
            "replicatedStorage",
            "serverScriptService",
            "lighting",
        ]
        .contains(&id)
        {
            return false;
        }
        let Some(n) = self.nodes.get(id) else {
            return false;
        };
        let cls = text(&n["ClassName"]);
        let allowed = match key {
            "Name" => {
                v.as_str().is_some_and(|s| !s.is_empty() && s.len() <= 80)
                    && (!self.indices.contains_key(id)
                        || !self.nodes.iter().any(|(other, n)| {
                            other != id && n["ClassName"] == "Part" && n["Name"] == v
                        }))
            }
            "Parent" => {
                v.as_str().is_some_and(|s| {
                    s != id
                        && self.nodes.contains_key(s)
                        && !self.children(id, true).contains(&s.to_owned())
                }) && !["workspace", "replicatedStorage", "starterGui"].contains(&id)
            }
            "Part0" | "Part1" => {
                joint(&cls)
                    && (v.is_null()
                        || v == ""
                        || v.as_str().is_some_and(|s| {
                            self.indices.contains_key(s)
                                && n[if key == "Part0" { "Part1" } else { "Part0" }] != v
                        }))
            }
            "Enabled" => joint(&cls) && v.is_boolean(),
            "C0" | "C1" => matches!(cls.as_str(), "Weld" | "Motor6D") && parse(&v).is_some(),
            "Transform" => cls == "Motor6D" && parse(&v).is_some(),
            "CFrame" => cls == "Part" && parse(&v).is_some(),
            "Size" => {
                cls == "Part"
                    && v.as_array().is_some_and(|a| {
                        a.len() == 3
                            && a.iter()
                                .all(|n| n.as_f64().is_some_and(|n| n > 0.01 && n <= 1000.))
                    })
            }
            "Anchored" | "CanCollide" => cls == "Part" && v.is_boolean(),
            "Transparency" => cls == "Part" && v.as_f64().is_some_and(|n| (0.0..=1.0).contains(&n)),
            "Color" => {
                cls == "Part"
                    && v.as_str().is_some_and(|s| {
                        s.len() == 7
                            && s.starts_with('#')
                            && s[1..].chars().all(|c| c.is_ascii_hexdigit())
                    })
            }
            _ => false,
        };
        if !allowed {
            return false;
        }
        if joint(&cls) && matches!(key, "Part0" | "Part1" | "Enabled") {
            self.nodes
                .get_mut(id)
                .unwrap()
                .as_object_mut()
                .unwrap()
                .remove("_offset");
        }
        self.nodes.get_mut(id).unwrap()[key] = if v.is_null() { json!("") } else { v.clone() };
        if let Some(index) = self.indices.get(id).copied() {
            let row = &mut map["parts"][index];
            match key {
                "Name" => row[13] = v,
                "Parent" => row[15] = v,
                "CFrame" => {
                    let f = parse(&v).unwrap();
                    for i in 0..3 {
                        row[i + 3] = json!(f[i]);
                    }
                    row[6] = json!(f[3..].to_vec());
                }
                "Size" => {
                    for i in 0..3 {
                        row[i] = v[i].clone()
                    }
                }
                "Anchored" => row[14] = json!(if v == true { 1 } else { 0 }),
                "CanCollide" => row[9] = json!(if v == true { 1 } else { 0 }),
                "Transparency" => row[8] = v,
                "Color" => {
                    row[7] = json!(u32::from_str_radix(
                        v.as_str().unwrap().trim_start_matches('#'),
                        16
                    )
                    .unwrap())
                }
                _ => {}
            }
        }
        if matches!(
            key,
            "CFrame" | "C0" | "C1" | "Transform" | "Part0" | "Part1" | "Enabled" | "Anchored"
        ) {
            self.sync(map);
        }
        true
    }
    pub fn create(&mut self, map: &mut Value, class: &str, parent: &str) -> Option<String> {
        if !(joint(class) || matches!(class, "Part" | "Folder" | "Model"))
            || !self.nodes.contains_key(parent)
            || self.nodes.len() > 10000
        {
            return None;
        }
        if class == "Part" && self.indices.len() >= 2000 {
            return None;
        }
        self.next += 1;
        let mut id = format!("runtime-object-{}", self.next);
        while self.nodes.contains_key(&id) {
            self.next += 1;
            id = format!("runtime-object-{}", self.next)
        }
        let mut name = class.to_owned();
        if class == "Part" {
            while self
                .nodes
                .values()
                .any(|n| n["Name"] == name && n["ClassName"] == "Part")
            {
                name = format!("Part{}", self.next);
                self.next += 1;
            }
        }
        let mut n = if joint(class) {
            defaults(class)
        } else {
            json!({})
        };
        n["ClassName"] = json!(class);
        n["Name"] = json!(name);
        n["Parent"] = json!(parent);
        self.nodes.insert(id.clone(), n);
        if class == "Part" {
            map["parts"].as_array_mut()?.push(json!([
                1,
                1,
                1,
                0,
                0,
                0,
                [1, 0, 0, 0, 1, 0, 0, 0, 1],
                0xa3a2a5,
                0,
                1,
                1,
                "Plastic",
                "Smooth",
                name,
                1,
                parent,
                id
            ]));
        }
        self.sync(map);
        Some(id)
    }
    pub fn destroy(&mut self, map: &mut Value, id: &str) -> bool {
        if !self.nodes.contains_key(id)
            || [
                "workspace",
                "replicatedStorage",
                "starterGui",
                "serverScriptService",
                "lighting",
            ]
            .contains(&id)
        {
            return false;
        }
        let mut ids: HashSet<_> = self.children(id, true).into_iter().collect();
        ids.insert(id.into());
        self.nodes.retain(|id, _| !ids.contains(id));
        map["parts"]
            .as_array_mut()
            .unwrap()
            .retain(|r| !ids.contains(&text(&r[16])));
        self.sync(map);
        true
    }
    pub fn private_ids(&self) -> HashSet<String> {
        self.children("serverScriptService", true)
            .into_iter()
            .chain(["serverScriptService".to_owned()])
            .collect()
    }
    pub fn snapshot(&self) -> Value {
        let mut nodes = self.nodes.clone();
        for id in self.private_ids() {
            nodes.remove(&id);
        }
        for (id, n) in nodes.iter_mut() {
            if joint(&text(&n["ClassName"])) {
                n["Active"] = json!(self.active.contains(id));
            }
        }
        json!({"generation":1,"nodes":nodes})
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn services_keep_private_children_and_validate_lighting() {
        let mut m = map();
        m["hierarchy"] = json!({"w":"serverScriptService","b":"w"});
        m["lighting"] = json!({"Brightness":3,"ClockTime":20});
        let mut o = Objects::new(&mut m);
        assert_eq!(
            o.get("serverScriptService", "ClassName"),
            "ServerScriptService"
        );
        assert_eq!(o.get("lighting", "ClockTime"), 20);
        assert!(o.get("w", "ClassName").is_string());
        let public = o.snapshot();
        assert!(public["nodes"]["w"].is_null());
        assert!(public["nodes"]["b"].is_null());
        assert_eq!(public["nodes"]["a"]["ClassName"], "Part");
        assert!(o.set(&mut m, "b", "Parent", json!("workspace")));
        assert_eq!(o.snapshot()["nodes"]["b"]["ClassName"], "Part");
        assert!(o.set(&mut m, "lighting", "ClockTime", json!(7.5)));
        assert_eq!(m["lighting"]["ClockTime"], 7.5);
        assert!(!o.set(&mut m, "lighting", "ClockTime", json!(99)));
        assert!(!o.set(&mut m, "lighting", "Name", json!("Broken")));
        assert!(!o.destroy(&mut m, "serverScriptService"));
    }
    fn map() -> Value {
        json!({"parts":[[2,2,2,0,10,0,[1,0,0,0,1,0,0,0,1],123,0,1,1,"Plastic","Smooth","A",1,"","a"],[2,2,2,4,10,0,[1,0,0,0,1,0,0,0,1],123,0,1,1,"Plastic","Smooth","B",0,"","b"]],"workspaceScripts":[{"id":"w","name":"Connection","class":"WeldConstraint","props":{"Part0":"a","Part1":"b","Enabled":true}}]})
    }
    #[test]
    fn saved_welds_move_as_one_assembly() {
        let mut m = map();
        let mut o = Objects::new(&mut m);
        assert!(o.active.contains("w"));
        m["parts"][0][3] = json!(10);
        o.sync(&mut m);
        assert_eq!(m["parts"][1][3], 14.);
        assert_eq!(o.roots[&1], 0);
        assert!(o.set(&mut m, "w", "Enabled", json!(false)));
        m["parts"][0][3] = json!(20);
        o.sync(&mut m);
        assert_eq!(m["parts"][1][3], 14.);
    }
    #[test]
    fn instance_creation_and_joint_properties_have_real_effects() {
        let mut m = map();
        let mut o = Objects::new(&mut m);
        o.destroy(&mut m, "w");
        let id = o.create(&mut m, "Motor6D", "a").unwrap();
        assert!(o.set(&mut m, &id, "Part0", json!("a")));
        assert!(o.set(&mut m, &id, "Part1", json!("b")));
        assert!(o.set(&mut m, &id, "C0", json!(frame(0., 3., 0.))));
        assert_eq!(m["parts"][1][4], 13.);
        assert!(!o.set(&mut m, &id, "Part1", json!("a")));
        assert_eq!(o.get(&id, "Parent"), "a");
        o.destroy(&mut m, &id);
        assert!(o.get(&id, "ClassName").is_null());
    }
}
