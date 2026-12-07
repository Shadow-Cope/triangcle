//! Kinematic character assemblies. Geometry stays in the client avatar renderer.
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashSet};
pub type Frame = [f64; 12];
pub fn frame(x: f64, y: f64, z: f64) -> Frame {
    [x, y, z, 1., 0., 0., 0., 1., 0., 0., 0., 1.]
}
pub fn multiply(a: Frame, b: Frame) -> Frame {
    let mut c = frame(0., 0., 0.);
    for i in 0..3 {
        c[i] = a[i] + (0..3).map(|k| a[3 + i * 3 + k] * b[k]).sum::<f64>();
        for j in 0..3 {
            c[3 + i * 3 + j] = (0..3).map(|k| a[3 + i * 3 + k] * b[3 + k * 3 + j]).sum();
        }
    }
    c
}
pub fn inverse(a: Frame) -> Frame {
    let mut b = frame(0., 0., 0.);
    for i in 0..3 {
        for j in 0..3 {
            b[3 + i * 3 + j] = a[3 + j * 3 + i];
        }
        b[i] = -(0..3).map(|j| b[3 + i * 3 + j] * a[j]).sum::<f64>();
    }
    b
}
pub fn parse(v: &Value) -> Option<Frame> {
    let a = v.as_array()?;
    if a.len() != 12 {
        return None;
    }
    let mut f = [0.; 12];
    for (i, v) in a.iter().enumerate() {
        f[i] = v.as_f64()?;
        if !f[i].is_finite() || f[i].abs() > 1e6 {
            return None;
        }
    }
    // Rigid transforms must contain an orthonormal, right-handed rotation.
    for i in 0..3 {
        for j in 0..3 {
            let dot = (0..3)
                .map(|k| f[3 + i * 3 + k] * f[3 + j * 3 + k])
                .sum::<f64>();
            if (dot - if i == j { 1. } else { 0. }).abs() > 0.01 {
                return None;
            }
        }
    }
    let determinant = f[3] * (f[7] * f[11] - f[8] * f[10]) - f[4] * (f[6] * f[11] - f[8] * f[9])
        + f[5] * (f[6] * f[10] - f[7] * f[9]);
    if determinant < 0.99 {
        return None;
    }
    Some(f)
}
pub fn canonical(name: &str) -> String {
    match name.replace(' ', "").to_lowercase().as_str() {
        "leftarm" => "LeftArm",
        "rightarm" => "RightArm",
        "leftleg" => "LeftLeg",
        "rightleg" => "RightLeg",
        "leftshoulder" => "LeftShoulder",
        "rightshoulder" => "RightShoulder",
        "lefthip" => "LeftHip",
        "righthip" => "RightHip",
        _ => name,
    }
    .into()
}
#[derive(Clone)]
pub struct Rig {
    pub nodes: BTreeMap<String, Value>,
    pub generation: u64,
}
impl Rig {
    pub fn new(generation: u64) -> Self {
        let mut nodes = BTreeMap::new();
        nodes.insert("Character".into(),json!({"ClassName":"Model","Name":"Character","PrimaryPart":"HumanoidRootPart","Parent":""}));
        nodes.insert("Humanoid".into(),json!({"ClassName":"Humanoid","Name":"Humanoid","Parent":"Character","AutoRotate":true}));
        for (name, pos, size) in [
            ("HumanoidRootPart", [0., 3., 0.], [1., 2., 2.]),
            ("Torso", [0., 3., 0.], [1., 2., 2.]),
            ("Head", [0., 4.5, 0.], [1.1, 1.1, 1.1]),
            ("RightArm", [0., 2.95, 1.475], [1., 2.1, 0.95]),
            ("LeftArm", [0., 2.95, -1.475], [1., 2.1, 0.95]),
            ("RightLeg", [0., 1., 0.5], [1., 2., 1.]),
            ("LeftLeg", [0., 1., -0.5], [1., 2., 1.]),
        ] {
            nodes.insert(name.into(),json!({"ClassName":"Part","Name":name,"Parent":"Character","Size":size,"CFrame":frame(pos[0],pos[1],pos[2]),"Transparency":if name=="HumanoidRootPart"{1.}else{0.},"CanCollide":false}));
        }
        let mut rig = Self { nodes, generation };
        for (name, a, b, c0, c1) in [
            (
                "RootJoint",
                "HumanoidRootPart",
                "Torso",
                [0., 0., 0.],
                [0., 0., 0.],
            ),
            ("Neck", "Torso", "Head", [0., 1., 0.], [0., -0.5, 0.]),
            (
                "RightShoulder",
                "Torso",
                "RightArm",
                [0., 0.5, 1.],
                [0., 0.55, -0.475],
            ),
            (
                "LeftShoulder",
                "Torso",
                "LeftArm",
                [0., 0.5, -1.],
                [0., 0.55, 0.475],
            ),
            (
                "RightHip",
                "Torso",
                "RightLeg",
                [0., -1., 0.5],
                [0., 1., 0.],
            ),
            ("LeftHip", "Torso", "LeftLeg", [0., -1., -0.5], [0., 1., 0.]),
        ] {
            rig.create("Motor6D", name, a, b);
            let n = rig.nodes.get_mut(name).unwrap();
            n["C0"] = json!(frame(c0[0], c0[1], c0[2]));
            n["C1"] = json!(frame(c1[0], c1[1], c1[2]));
        }
        rig
    }
    pub fn children(&self, parent: &str, recursive: bool) -> Vec<String> {
        let parent = canonical(parent);
        let mut out = vec![];
        let mut queue = vec![parent];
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
    pub fn create(&mut self, class: &str, name: &str, a: &str, b: &str) -> bool {
        if !["Motor6D", "Weld", "WeldConstraint"].contains(&class)
            || self.nodes.len() >= 128
            || name.is_empty()
            || name.len() > 64
            || self.nodes.contains_key(name)
        {
            return false;
        }
        let a = canonical(a);
        let b = canonical(b);
        if a == b
            || self.nodes.get(&a).is_none_or(|n| n["ClassName"] != "Part")
            || self.nodes.get(&b).is_none_or(|n| n["ClassName"] != "Part")
        {
            return false;
        }
        let poses = self.solve(frame(0., 0., 0.));
        let offset = multiply(inverse(poses[&a]), poses[&b]);
        self.nodes.insert(name.into(),json!({"ClassName":class,"Name":name,"Parent":a,"Part0":a,"Part1":b,"C0":if class=="WeldConstraint"{offset}else{frame(0.,0.,0.)},"C1":frame(0.,0.,0.),"Transform":frame(0.,0.,0.),"Enabled":true}));
        true
    }
    pub fn add_part(&mut self, name: &str, size: &Value, pose: &Value) -> bool {
        if name.is_empty()
            || name.len() > 64
            || self.nodes.len() >= 128
            || self.nodes.contains_key(name)
            || parse(pose).is_none()
            || !size.as_array().is_some_and(|a| {
                a.len() == 3
                    && a.iter()
                        .all(|n| n.as_f64().is_some_and(|n| n > 0.01 && n <= 100.))
            })
        {
            return false;
        }
        self.nodes.insert(name.into(),json!({"Name":name,"ClassName":"Part","Parent":"Character","Size":size,"CFrame":pose,"Transparency":0.,"Color":"#a3a2a5","CanCollide":false}));
        true
    }
    pub fn create_instance(&mut self, class: &str, parent: &str) -> Option<String> {
        if !(matches!(
            class,
            "Part" | "Folder" | "Model" | "Weld" | "Motor6D" | "WeldConstraint"
        )) || !self.nodes.contains_key(parent)
            || self.nodes.len() >= 128
        {
            return None;
        }
        let mut id = class.to_owned();
        let mut i = 1;
        while self.nodes.contains_key(&id) {
            i += 1;
            id = format!("{class}{i}");
        }
        if class == "Part" {
            if !self.add_part(&id, &json!([1, 1, 1]), &json!(frame(0., 0., 0.))) {
                return None;
            }
        } else if matches!(class, "Folder" | "Model") {
            self.nodes
                .insert(id.clone(), json!({"Name":id,"ClassName":class}));
        } else {
            self.nodes.insert(id.clone(),json!({"Name":id,"ClassName":class,"Part0":"","Part1":"","Enabled":true,"C0":frame(0.,0.,0.),"C1":frame(0.,0.,0.),"Transform":frame(0.,0.,0.)}));
        }
        self.nodes.get_mut(&id).unwrap()["Parent"] = json!(parent);
        Some(id)
    }
    pub fn solve(&self, root: Frame) -> BTreeMap<String, Frame> {
        let mut poses = BTreeMap::new();
        poses.insert(
            "HumanoidRootPart".into(),
            multiply(
                root,
                parse(&self.nodes["HumanoidRootPart"]["CFrame"]).unwrap_or(frame(0., 3., 0.)),
            ),
        );
        for (id, n) in &self.nodes {
            if n["ClassName"] == "Part" && id != "HumanoidRootPart" {
                poses.insert(
                    id.clone(),
                    multiply(root, parse(&n["CFrame"]).unwrap_or(frame(0., 0., 0.))),
                );
            }
        }
        // Solve outward from the root. Cyclic/conflicting joints never recurse.
        let mut solved = HashSet::from(["HumanoidRootPart".to_owned()]);
        for _ in 0..self.nodes.len() {
            let mut changed = false;
            for n in self.nodes.values() {
                let a = n["Part0"].as_str().unwrap_or("");
                let b = n["Part1"].as_str().unwrap_or("");
                if n["Enabled"] != true
                    || !solved.contains(a)
                    || solved.contains(b)
                    || !poses.contains_key(b)
                {
                    continue;
                }
                let c0 = parse(&n["C0"]).unwrap_or(frame(0., 0., 0.));
                let c1 = parse(&n["C1"]).unwrap_or(frame(0., 0., 0.));
                let transform = if n["ClassName"] == "Motor6D" {
                    parse(&n["Transform"]).unwrap_or(frame(0., 0., 0.))
                } else {
                    frame(0., 0., 0.)
                };
                poses.insert(
                    b.into(),
                    multiply(multiply(multiply(poses[a], c0), transform), inverse(c1)),
                );
                solved.insert(b.into());
                changed = true;
            }
            if !changed {
                break;
            }
        }
        poses
    }
    pub fn get(&self, id: &str, prop: &str, root: Frame) -> Value {
        let id = canonical(id);
        if id == "Character" && prop == "Generation" {
            return json!(self.generation);
        }
        let Some(n) = self.nodes.get(&id) else {
            return Value::Null;
        };
        if prop == "Children" {
            return json!(self.children(&id, false));
        }
        if prop == "Descendants" {
            return json!(self.children(&id, true));
        }
        if prop == "CFrame" && n["ClassName"] == "Part" {
            return json!(self.solve(root).get(&id));
        }
        if prop == "Active" {
            return json!(
                n["Enabled"] == true
                    && self.nodes.contains_key(n["Part0"].as_str().unwrap_or(""))
                    && self.nodes.contains_key(n["Part1"].as_str().unwrap_or(""))
            );
        }
        n.get(prop).cloned().unwrap_or(Value::Null)
    }
    pub fn set(&mut self, id: &str, prop: &str, v: Value, root: Frame) -> bool {
        let id = canonical(id);
        let Some(node) = self.nodes.get(&id) else {
            return false;
        };
        let class = node["ClassName"].as_str().unwrap_or("");
        let allowed = match prop {
            "Name" => v.as_str().is_some_and(|s| !s.is_empty() && s.len() <= 80),
            "Enabled" => ["Motor6D", "Weld", "WeldConstraint"].contains(&class) && v.is_boolean(),
            "AutoRotate" => class == "Humanoid" && v.is_boolean(),
            "C0" | "C1" => ["Motor6D", "Weld"].contains(&class) && parse(&v).is_some(),
            "Transform" => class == "Motor6D" && parse(&v).is_some(),
            "Part0" | "Part1" => {
                ["Motor6D", "Weld", "WeldConstraint"].contains(&class)
                    && (v.is_null()
                        || v == ""
                        || v.as_str().is_some_and(|s| {
                            self.nodes
                                .get(&canonical(s))
                                .is_some_and(|n| n["ClassName"] == "Part")
                        }) && v != node[if prop == "Part0" { "Part1" } else { "Part0" }])
            }
            "Size" => {
                class == "Part"
                    && v.as_array().is_some_and(|a| {
                        a.len() == 3
                            && a.iter()
                                .all(|n| n.as_f64().is_some_and(|n| n > 0.01 && n <= 100.))
                    })
            }
            "Color" => {
                class == "Part"
                    && v.as_str().is_some_and(|s| {
                        s.len() == 7
                            && s.starts_with('#')
                            && s[1..].chars().all(|c| c.is_ascii_hexdigit())
                    })
            }
            "Transparency" => {
                class == "Part" && v.as_f64().is_some_and(|n| (0.0..=1.0).contains(&n))
            }
            "CFrame" => class == "Part" && parse(&v).is_some(),
            "Parent" => v.as_str().is_some_and(|p| {
                p != id
                    && self.nodes.contains_key(p)
                    && !self.children(&id, true).contains(&p.to_owned())
            }),
            _ => false,
        };
        if !allowed {
            return false;
        }
        if matches!(prop, "Part0" | "Part1") {
            let value = json!(canonical(v.as_str().unwrap_or("")));
            if class == "WeldConstraint" {
                let poses = self.solve(root);
                let a = if prop == "Part0" {
                    value.as_str().unwrap()
                } else {
                    node["Part0"].as_str().unwrap()
                };
                let b = if prop == "Part1" {
                    value.as_str().unwrap()
                } else {
                    node["Part1"].as_str().unwrap()
                };
                if let (Some(a), Some(b)) = (poses.get(a), poses.get(b)) {
                    self.nodes.get_mut(&id).unwrap()["C0"] = json!(multiply(inverse(*a), *b));
                    self.nodes.get_mut(&id).unwrap()["C1"] = json!(frame(0., 0., 0.));
                }
            }
            self.nodes.get_mut(&id).unwrap()[prop] = value;
            return true;
        }
        if prop == "CFrame" && id != "HumanoidRootPart" {
            let poses = self.solve(root);
            let joint = self
                .nodes
                .iter()
                .find(|(_, n)| n["Part1"] == id && n["Enabled"] == true)
                .map(|(k, _)| k.clone());
            if let Some(j) = joint {
                let n = &self.nodes[&j];
                if n["ClassName"] == "WeldConstraint" {
                    return false;
                }
                let Some(p0) = n["Part0"].as_str().and_then(|a| poses.get(a)) else {
                    return false;
                };
                let c0 = multiply(
                    multiply(
                        multiply(inverse(*p0), parse(&v).unwrap()),
                        parse(&n["C1"]).unwrap(),
                    ),
                    inverse(parse(&n["Transform"]).unwrap_or(frame(0., 0., 0.))),
                );
                self.nodes.get_mut(&j).unwrap()["C0"] = json!(c0);
                return true;
            }
        }
        self.nodes.get_mut(&id).unwrap()[prop] = if prop == "CFrame" {
            json!(multiply(inverse(root), parse(&v).unwrap()))
        } else {
            v
        };
        true
    }
    pub fn destroy(&mut self, id: &str) -> bool {
        let id = canonical(id);
        if id == "Character" || id == "HumanoidRootPart" || id == "Humanoid" {
            return false;
        }
        let mut remove = self.children(&id, true);
        remove.push(id.clone());
        for k in &remove {
            self.nodes.remove(k);
        }
        for node in self.nodes.values_mut() {
            for key in ["Part0", "Part1"] {
                if node[key]
                    .as_str()
                    .is_some_and(|id| remove.contains(&id.to_owned()))
                {
                    node[key] = json!("");
                }
            }
        }
        true
    }
    pub fn snapshot(&self) -> Value {
        json!({"generation":self.generation,"nodes":self.nodes})
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn default_pose_preserves_the_existing_avatar() {
        let rig = Rig::new(1);
        let p = rig.solve(frame(10., 0., 0.));
        assert_eq!(p["Head"], frame(10., 4.5, 0.));
        assert!((p["RightArm"][1] - 2.95).abs() < 1e-8);
        assert_eq!(rig.children("Character", true).len(), 14);
    }
    #[test]
    fn joints_move_children_and_validate_rigid_frames() {
        let mut rig = Rig::new(1);
        assert!(rig.set("Neck", "C0", json!(frame(0., 2., 0.)), frame(0., 0., 0.)));
        assert_eq!(rig.solve(frame(0., 0., 0.))["Head"][1], 5.5);
        assert!(!rig.set("Neck", "C1", json!([0, 0, 0]), frame(0., 0., 0.)));
        assert!(rig.set("Neck", "Enabled", json!(false), frame(0., 0., 0.)));
        assert_eq!(rig.solve(frame(0., 0., 0.))["Head"][1], 4.5);
    }
    #[test]
    fn weld_constraint_keeps_the_captured_offset() {
        let mut rig = Rig::new(1);
        rig.destroy("Neck");
        assert!(rig.create("WeldConstraint", "HeadWeld", "Torso", "Head"));
        assert_eq!(rig.solve(frame(0., 0., 0.))["Head"][1], 4.5);
        assert!(rig.set("HeadWeld", "Part0", json!("RightArm"), frame(0., 0., 0.)));
        assert!((rig.solve(frame(0., 0., 0.))["Head"][1] - 4.5).abs() < 1e-8);
        assert!(!rig.set(
            "HeadWeld",
            "C0",
            json!(frame(0., 0., 0.)),
            frame(0., 0., 0.)
        ));
    }
}
