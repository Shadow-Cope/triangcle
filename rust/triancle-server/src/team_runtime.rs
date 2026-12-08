//! Authoritative published games and private Studio/team preview rooms.
//! one sandboxed Luau simulation survives any editor disconnecting.
use super::{close_with, send_json, Player};
use mlua::{Lua, LuaSerdeExt, MultiValue, Value as LuaValue, VmState};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet, VecDeque},
    env, fs,
    sync::{
        mpsc::{self, SyncSender},
        Arc, Mutex, OnceLock,
    },
    thread,
    time::{Duration, Instant},
};

enum Command {
    Join(Player, Admission),
    Message(String, Value),
    Leave(String),
    Validated(String, bool),
    Purchase(String, String, bool),
}
struct Admission {
    movement: bool,
    colors: Value,
    items: Value,
    user: String,
    name: String,
    token: String,
    team: String,
    play: String,
    map: Value,
    passes: HashSet<String>,
    owned: HashSet<String>,
    mode: String,
    cap: usize,
}
struct Peer {
    movement: Option<MovementInputs>,
    colors: Value,
    items: Value,
    socket: Player,
    user: String,
    name: String,
    token: String,
    state: Value,
    last_input: Instant,
    rate: Instant,
    count: u32,
}
#[derive(Clone, Copy)]
struct MovementInput {
    seq: u64,
    direction: [f64; 2],
    jump: bool,
}
struct MovementInputs {
    queue: VecDeque<MovementInput>,
    received: u64,
    ack: u64,
    credit: f64,
    clock: Instant,
}
impl MovementInputs {
    fn new() -> Self {
        Self {
            queue: VecDeque::new(),
            received: 0,
            ack: 0,
            credit: 0.,
            clock: Instant::now(),
        }
    }
    fn receive(&mut self, values: &Value) {
        let Some(values) = values.as_array().filter(|v| v.len() <= 32) else {
            return;
        };
        // Validate the entire batch before advancing the sequence. WebSockets are
        // ordered and reliable; gaps/duplicates must never buy simulation time.
        let mut batch = Vec::new();
        for value in values {
            if value["seq"].as_u64().is_some_and(|s| s <= self.received) {
                continue;
            }
            let Some(seq) = value["seq"]
                .as_u64()
                .filter(|s| *s == self.received + batch.len() as u64 + 1)
            else {
                return;
            };
            let (Some(x), Some(z)) = (value["mx"].as_f64(), value["mz"].as_f64()) else {
                return;
            };
            if !x.is_finite() || !z.is_finite() || x.abs() > 1. || z.abs() > 1. {
                return;
            }
            batch.push(MovementInput {
                seq,
                direction: [x, z],
                jump: value["jump"] == true,
            });
        }
        if let Some(last) = batch.last() {
            self.received = last.seq
        }
        self.queue.extend(batch);
        // Drop excess old commands after stalls rather than allowing a client to
        // accumulate seconds of movement or exhaust room memory.
        while self.queue.len() > 8 {
            self.ack = self.queue.pop_front().unwrap().seq;
        }
    }
    fn replenish(&mut self) {
        self.credit = (self.credit + self.clock.elapsed().as_secs_f64()).min(0.1);
        self.clock = Instant::now();
    }
    fn next(&mut self) -> Option<MovementInput> {
        if self.credit + 1e-9 < 1. / 30. {
            return None;
        }
        let input = self.queue.pop_front()?;
        self.credit -= 1. / 30.;
        self.ack = input.seq;
        Some(input)
    }
}
type Rooms = Mutex<HashMap<String, SyncSender<Command>>>;
static ROOMS: OnceLock<Rooms> = OnceLock::new();
fn rooms() -> &'static Rooms {
    ROOMS.get_or_init(|| Mutex::new(HashMap::new()))
}
fn config() -> (String, String) {
    let text =
        fs::read_to_string(env::var("TRIANCLE_ROOT").unwrap_or(".".into()) + "/js/core/config.js")
            .unwrap_or_default();
    let read = |name: &str| {
        text.lines()
            .find(|line| line.trim_start().starts_with(&format!("{name}:")))
            .and_then(|line| line.split('"').nth(1))
            .unwrap_or("")
            .to_owned()
    };
    (
        env::var("SUPABASE_URL").unwrap_or_else(|_| read("SUPABASE_URL")),
        env::var("SUPABASE_ANON_KEY").unwrap_or_else(|_| read("SUPABASE_ANON_KEY")),
    )
}
fn client() -> reqwest::blocking::Client {
    reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(8))
        .build()
        .expect("HTTP client")
}
fn snapshot(token: &str, team: &str) -> Result<Value, String> {
    let (url, key) = config();
    client()
        .post(format!("{url}/rest/v1/rpc/studio_team_snapshot"))
        .header("apikey", key)
        .bearer_auth(token)
        .json(&json!({"p_team":team}))
        .send()
        .and_then(|r| r.error_for_status())
        .and_then(|r| r.json())
        .map_err(|_| "Team access could not be verified.".into())
}
fn account(token: &str) -> Result<Value, String> {
    let (url, key) = config();
    client()
        .get(format!("{url}/auth/v1/user"))
        .header("apikey", key)
        .bearer_auth(token)
        .send()
        .and_then(|r| r.error_for_status())
        .and_then(|r| r.json())
        .map_err(|_| "Sign in before joining the simulation server.".into())
}
fn inventory(token: &str, user: &str) -> HashSet<String> {
    let (url, key) = config();
    let rows: Vec<Value> = client()
        .get(format!("{url}/rest/v1/gamepass_inventory"))
        .header("apikey", key)
        .bearer_auth(token)
        .query(&[("select", "pass_id"), ("user_id", &format!("eq.{user}"))])
        .send()
        .and_then(|r| r.error_for_status())
        .and_then(|r| r.json())
        .unwrap_or_default();
    rows.iter()
        .filter_map(|r| r["pass_id"].as_str().map(str::to_owned))
        .collect()
}
fn admit(message: &Value) -> Result<Admission, String> {
    let token = message["token"]
        .as_str()
        .filter(|s| !s.is_empty() && s.len() < 16000)
        .ok_or("Sign in before joining the simulation server.")?;
    let user = account(token)?;
    let id = user["id"].as_str().ok_or("Invalid account.")?.to_owned();
    let (url, key) = config();
    let is_team = message["t"] == "teamJoin";
    let (map, team, play, game_id, mode, cap) = if is_team {
        let team = message["teamId"].as_str().ok_or("Missing team.")?;
        let data = snapshot(token, team)?;
        let play = data["play"]["id"]
            .as_str()
            .ok_or("This team test has ended.")?;
        if Some(play) != message["playId"].as_str() {
            return Err("This team test has ended.".into());
        }
        (
            data["play"]["map"].clone(),
            team.to_owned(),
            play.to_owned(),
            text(&data["game_id"]),
            "team".to_owned(),
            100,
        )
    } else if message["preview"] == true {
        let preview = message["previewId"]
            .as_str()
            .filter(|s| s.len() <= 64 && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'))
            .ok_or("Missing preview ID.")?;
        (
            message["map"].clone(),
            String::new(),
            format!("preview:{id}:{preview}"),
            text(&message["gameId"]),
            "preview".to_owned(),
            1,
        )
    } else {
        let game = message["gameId"]
            .as_str()
            .filter(|s| s.len() <= 32 && s.chars().all(|c| c.is_ascii_alphanumeric()))
            .ok_or("Invalid game ID.")?;
        let secret = env::var("SUPABASE_SERVICE_ROLE_KEY")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .ok_or_else(|| {
                "The simulation server needs its private Supabase service key configured."
            })?;
        let request = client()
            .post(format!("{url}/rest/v1/rpc/game_runtime_load"))
            .header("apikey", &secret);
        // New Supabase secret keys are API keys, not bearer JWTs.
        let request = if secret.starts_with("sb_secret_") {
            request
        } else {
            request.bearer_auth(&secret)
        };
        let data:Value=request
            .json(&json!({"p_game":game})).send().and_then(|r|r.error_for_status()).and_then(|r|r.json())
            .map_err(|_|"Published server scripts are unavailable. Install supabase_server_runtime.sql on the server.")?;
        if !data["map"].is_object() {
            return Err("This game is unavailable.".into());
        }
        let hash = super::hex(&super::sha1(data["map"].to_string().as_bytes()));
        (
            data["map"].clone(),
            String::new(),
            format!("game:{game}:{}", &hash[..12]),
            game.to_owned(),
            "published".to_owned(),
            data["maxPlayers"].as_u64().unwrap_or(12).clamp(1, 100) as usize,
        )
    };
    if map["parts"].as_array().is_none_or(|a| a.len() > 2000) || map.to_string().len() > 900_000 {
        return Err("The map exceeds the simulation limit (2000 parts / 900 KB).".into());
    }
    let passes: Vec<Value> = client()
        .get(format!("{url}/rest/v1/gamepasses"))
        .header("apikey", &key)
        .bearer_auth(token)
        .query(&[("select", "id"), ("game_id", &format!("eq.{game_id}"))])
        .send()
        .and_then(|r| r.error_for_status())
        .and_then(|r| r.json())
        .unwrap_or_default();
    let owned = inventory(token, &id);
    Ok(Admission {
        movement: message["movement"] == 1,
        colors: message["colors"].clone(),
        items: message["items"].clone(),
        user: id,
        name: user["user_metadata"]["username"]
            .as_str()
            .unwrap_or("Player")
            .chars()
            .take(24)
            .collect(),
        token: token.into(),
        team,
        play,
        map,
        passes: passes
            .iter()
            .filter_map(|p| p["id"].as_str().map(str::to_owned))
            .collect(),
        owned,
        mode,
        cap,
    })
}
pub(super) fn join(player: &Player, message: &Value) {
    if player.joined.load(std::sync::atomic::Ordering::Relaxed) {
        return;
    }
    match admit(message) {
        Err(error) => {
            send_json(player, &json!({"t":"teamError","message":error}));
            close_with(player, 1008)
        }
        Ok(admission) => {
            let id = admission.play.clone();
            let tx = {
                let mut list = rooms().lock().unwrap();
                let preview_prefix = format!("preview:{}:", admission.user);
                if (list.len() >= 16
                    || admission.mode == "preview"
                        && list
                            .keys()
                            .filter(|key| key.starts_with(&preview_prefix))
                            .count()
                            >= 2)
                    && !list.contains_key(&id)
                {
                    send_json(
                        player,
                        &json!({"t":"teamError","message":"The simulation server is busy. Try again shortly."}),
                    );
                    close_with(player, 1013);
                    return;
                }
                list.entry(id.clone())
                    .or_insert_with(|| {
                        let (tx, rx) = mpsc::sync_channel(512);
                        let reply = tx.clone();
                        let key = id.clone();
                        let initial = admission.map.clone();
                        thread::spawn(move || {
                            run(&key, initial, rx, reply);
                            rooms().lock().unwrap().remove(&key);
                        });
                        tx
                    })
                    .clone()
            };
            player.details.lock().unwrap().team_room = Some(id);
            player
                .joined
                .store(true, std::sync::atomic::Ordering::Relaxed);
            if tx
                .try_send(Command::Join(player.clone(), admission))
                .is_err()
            {
                close_with(player, 1013)
            }
        }
    }
}
pub(super) fn message(player: &Player, message: Value) {
    let id = player.details.lock().unwrap().team_room.clone();
    if let Some(tx) = id.and_then(|id| rooms().lock().unwrap().get(&id).cloned()) {
        if tx
            .try_send(Command::Message(player.id.clone(), message))
            .is_err()
        {
            close_with(player, 1013)
        }
    }
}
pub(super) fn leave(player: &Player) {
    let id = player.details.lock().unwrap().team_room.clone();
    if let Some(tx) = id.and_then(|id| rooms().lock().unwrap().get(&id).cloned()) {
        let _ = tx.try_send(Command::Leave(player.id.clone()));
    }
}
fn text(v: &Value) -> String {
    v.as_str().map(str::to_owned).unwrap_or_else(|| {
        if v.is_null() {
            String::new()
        } else {
            v.to_string()
        }
    })
}
fn num(v: &Value) -> f64 {
    v.as_f64()
        .or_else(|| v.as_str().and_then(|s| s.parse().ok()))
        .filter(|v| v.is_finite())
        .unwrap_or(0.0)
}
fn on(v: &Value) -> bool {
    !matches!(
        text(v).to_lowercase().as_str(),
        "false" | "0" | "no" | "off" | ""
    )
}
fn color(v: &Value) -> Value {
    if v.is_number() {
        v.clone()
    } else {
        json!(u32::from_str_radix(text(v).trim_start_matches('#'), 16).unwrap_or(0xa3a2a5))
    }
}
#[derive(Clone)]
struct Event {
    kind: String,
    name: String,
    user: String,
    data: Value,
}
struct World {
    objects: crate::assembly::Objects,
    avatars: HashMap<String, Avatar>,
    inputs: HashSet<String>,
    remotes: HashSet<String>,
    private_vars: HashMap<String, Value>,
    rigs: HashMap<String, super::rig::Rig>,
    map: Value,
    context: String,
    names: HashMap<String, String>,
    positions: HashMap<String, [f64; 3]>,
    owned: HashMap<String, HashSet<String>>,
    actions: Vec<Value>,
    ui: HashMap<String, Value>,
    events: Vec<Event>,
    velocity: HashMap<String, [f64; 3]>,
    tweens: HashMap<String, ([f64; 3], [f64; 3], f64, f64)>,
    gravity: f64,
    time: f64,
    random: u64,
}
impl World {
    fn new(mut map: Value) -> Self {
        let objects = crate::assembly::Objects::new(&mut map);
        Self {
            objects,
            inputs: HashSet::new(),
            remotes: HashSet::new(),
            private_vars: HashMap::new(),
            rigs: HashMap::new(),
            avatars: HashMap::new(),
            map,
            context: String::new(),
            names: HashMap::new(),
            positions: HashMap::new(),
            owned: HashMap::new(),
            actions: vec![],
            ui: HashMap::new(),
            events: vec![],
            velocity: HashMap::new(),
            tweens: HashMap::new(),
            gravity: 196.2,
            time: 0.,
            random: 883993,
        }
    }
    fn rows(&self) -> &Vec<Value> {
        self.map["parts"].as_array().unwrap()
    }
    fn part(&self, name: &str) -> Option<usize> {
        self.rows()
            .iter()
            .position(|r| r[13].as_str().unwrap_or("").eq_ignore_ascii_case(name))
    }
    fn event(&mut self, kind: &str, name: &str, user: &str) {
        if self.events.len() < 512 {
            self.events.push(Event {
                kind: kind.into(),
                name: name.into(),
                user: user.into(),
                data: Value::Null,
            })
        }
    }
    fn emit(&mut self, kind: &str, args: &[Value], persistent: bool) {
        let value = json!({"kind":kind,"args":args,"userId":self.context});
        if persistent {
            let key = format!(
                "{}:{}:{}:{}",
                self.context,
                kind,
                args.first().map(text).unwrap_or_default(),
                if kind == "guiProp" {
                    args.get(1).map(text).unwrap_or_default()
                } else {
                    String::new()
                }
            );
            if self.ui.len() < 5000 || self.ui.contains_key(&key) {
                self.ui.insert(key, value.clone());
            }
        }
        if self.actions.len() < 512 {
            self.actions.push(value)
        }
    }
    fn set_var(&mut self, name: &str, value: Value) {
        if !self.map["vars"].is_object() {
            self.map["vars"] = json!({})
        }
        if self.map["vars"][name] != value {
            self.map["vars"][name] = value;
            self.event("var", name, &self.context.clone())
        }
    }
    fn call(&mut self, kind: &str, a: &[Value]) -> Value {
        let nil = Value::Null;
        let v = |i: usize| a.get(i).unwrap_or(&nil);
        let s = |i| text(v(i));
        let n = |i| num(v(i));
        let index = self.part(&s(0));
        match kind {
            "assemblyParts" => {
                let index = self.rows().iter().position(|row| row[16] == s(0));
                let ids = index
                    .map(|i| {
                        let root = self.objects.roots.get(&i).copied().unwrap_or(i);
                        let mut members = self
                            .objects
                            .groups
                            .get(&root)
                            .cloned()
                            .unwrap_or_else(|| vec![i]);
                        members.sort_by_key(|j| (*j != root, *j));
                        members
                            .iter()
                            .map(|j| text(&self.rows()[*j][16]))
                            .collect::<Vec<_>>()
                    })
                    .unwrap_or_default();
                json!(serde_json::to_string(&ids).unwrap_or_default())
            }
            "raycast" => {
                let read = |value: &Value| -> Option<[f64; 3]> {
                    let list: Value = serde_json::from_str(value.as_str()?).ok()?;
                    let a = list.as_array()?;
                    if a.len() != 3 {
                        return None;
                    }
                    let mut out = [0.; 3];
                    for i in 0..3 {
                        out[i] = a[i].as_f64()?;
                        if !out[i].is_finite() || out[i].abs() > 1e6 {
                            return None;
                        }
                    }
                    Some(out)
                };
                if let (Some(origin), Some(direction), Some(padding)) =
                    (read(v(0)), read(v(1)), read(v(4)))
                {
                    json!(cast_parts(
                        self.rows(),
                        origin,
                        direction,
                        n(2).clamp(0., 1000.),
                        &serde_json::from_str::<Vec<String>>(&s(3))
                            .unwrap_or_default()
                            .into_iter()
                            .collect(),
                        padding.map(|v| v.clamp(0., 100.))
                    )
                    .map(|(id, point, distance)| json!({"id":id,"point":point,"distance":distance}))
                    .unwrap_or(Value::Null)
                    .to_string())
                } else {
                    json!("null")
                }
            }
            "findInstance" => {
                let names = if s(0) == "@world" {
                    self.objects.children(&s(1), v(3) == &json!(true))
                } else {
                    self.rigs
                        .get(&s(0))
                        .map_or(vec![], |r| r.children(&s(1), v(3) == &json!(true)))
                };
                let wanted = s(2).replace(' ', "").to_lowercase();
                json!(names
                    .into_iter()
                    .find(|id| {
                        let value = if s(0) == "@world" {
                            self.objects.get(
                                id,
                                if v(4) == &json!(true) {
                                    "ClassName"
                                } else {
                                    "Name"
                                },
                            )
                        } else {
                            self.rigs
                                .get(&s(0))
                                .and_then(|r| r.nodes.get(id))
                                .map(|n| {
                                    n[if v(4) == &json!(true) {
                                        "ClassName"
                                    } else {
                                        "Name"
                                    }]
                                    .clone()
                                })
                                .unwrap_or(Value::Null)
                        };
                        text(&value).replace(' ', "").to_lowercase() == wanted
                    })
                    .unwrap_or_default())
            }
            "worldCreate" => json!(self.objects.create(&mut self.map, &s(0), &s(1))),
            "instanceCreate" => {
                if s(0) == "@world" {
                    json!(self.objects.create(&mut self.map, &s(1), &s(2)))
                } else {
                    json!(self
                        .rigs
                        .get_mut(&s(0))
                        .and_then(|r| r.create_instance(&s(1), &s(2))))
                }
            }
            "playersJson" => json!(
                serde_json::to_string(&self.names.keys().collect::<Vec<_>>()).unwrap_or_default()
            ),
            "isServer" => json!(true),
            "getPrivateVar" => self.private_vars.get(&s(0)).cloned().unwrap_or(Value::Null),
            "setPrivateVar" => {
                if s(0).len() <= 64
                    && v(1).to_string().len() <= 8192
                    && (self.private_vars.len() < 256 || self.private_vars.contains_key(&s(0)))
                {
                    self.private_vars.insert(s(0), v(1).clone());
                }
                Value::Null
            }
            "registerRemote" => {
                if s(0).len() <= 64 && self.remotes.len() < 128 {
                    self.remotes.insert(s(0));
                }
                Value::Null
            }
            "fireClient" => {
                let user = s(0);
                if self.names.contains_key(&user)
                    && s(1).len() <= 64
                    && v(2).to_string().len() <= 8192
                {
                    let old = std::mem::replace(&mut self.context, user);
                    self.emit(
                        "remoteClient",
                        &[
                            v(1).clone(),
                            serde_json::from_str(&s(2)).unwrap_or(Value::Null),
                        ],
                        false,
                    );
                    self.context = old;
                }
                Value::Null
            }
            "fireAllClients" => {
                if s(0).len() <= 64 && v(1).to_string().len() <= 8192 {
                    let old = std::mem::take(&mut self.context);
                    self.emit(
                        "remoteClient",
                        &[
                            v(0).clone(),
                            serde_json::from_str(&s(1)).unwrap_or(Value::Null),
                        ],
                        false,
                    );
                    self.context = old;
                }
                Value::Null
            }
            "rigGet" | "rigSet" | "rigCreate" | "rigDestroy" | "rigPart" => {
                let uid = if s(0).is_empty() {
                    self.context.clone()
                } else {
                    s(0)
                };
                if uid == "@world" {
                    let id = s(1);
                    let prop = s(2);
                    return match kind {
                        "rigGet" => json!(self.objects.get(&id, &prop).to_string()),
                        "rigSet" => json!(self.objects.set(
                            &mut self.map,
                            &id,
                            &prop,
                            serde_json::from_str(&s(3)).unwrap_or(Value::Null)
                        )),
                        "rigDestroy" => json!(self.objects.destroy(&mut self.map, &id)),
                        "rigCreate" => {
                            let Some(id) = self.objects.create(&mut self.map, &s(1), "workspace")
                            else {
                                return json!(false);
                            };
                            let a = self.objects.resolve(&s(3)).unwrap_or_default();
                            let b = self.objects.resolve(&s(4)).unwrap_or_default();
                            let ok = self.objects.set(&mut self.map, &id, "Name", json!(s(2)))
                                && self.objects.set(&mut self.map, &id, "Part0", json!(a))
                                && self.objects.set(&mut self.map, &id, "Part1", json!(b));
                            if ok {
                                json!(id)
                            } else {
                                json!(false)
                            }
                        }
                        _ => json!(false),
                    };
                }
                let Some(avatar) = self.avatars.get_mut(&uid) else {
                    return json!("null");
                };
                let mut root = super::rig::frame(avatar.pos[0], avatar.pos[1], avatar.pos[2]);
                let (sn, cs) = avatar.facing.sin_cos();
                root[3] = cs;
                root[5] = sn;
                root[9] = -sn;
                root[11] = cs;
                let Some(rig) = self.rigs.get_mut(&uid) else {
                    return json!("null");
                };
                let id = s(1);
                let prop = s(2);
                let property: Value = serde_json::from_str(&s(3)).unwrap_or(Value::Null);
                if kind == "rigGet" && id == "Humanoid" {
                    let value = match prop.as_str() {
                        "Health" => json!(avatar.health),
                        "MaxHealth" => json!(avatar.max_health),
                        "WalkSpeed" => json!(avatar.speed),
                        "JumpPower" => json!(avatar.jump),
                        _ => rig.get(&id, &prop, root),
                    };
                    return json!(value.to_string());
                }
                if kind == "rigSet" && id == "Humanoid" {
                    match prop.as_str() {
                        "Health" => avatar.health = n(3).clamp(0., avatar.max_health),
                        "MaxHealth" => {
                            avatar.max_health = n(3).clamp(1., 100000.);
                            avatar.health = avatar.health.min(avatar.max_health)
                        }
                        "WalkSpeed" => avatar.speed = n(3).clamp(0., 200.),
                        "JumpPower" => avatar.jump = n(3).clamp(0., 500.),
                        _ => return json!(rig.set(&id, &prop, property.clone(), root)),
                    }
                    return json!(true);
                }
                if kind == "rigSet" && id == "HumanoidRootPart" && prop == "CFrame" {
                    if let Some(f) = super::rig::parse(&property) {
                        avatar.pos = [f[0], f[1] - 3., f[2]];
                        avatar.facing = f[5].atan2(f[3]);
                        return json!(true);
                    }
                    return json!(false);
                }
                match kind {
                    "rigGet" => json!(rig.get(&id, &prop, root).to_string()),
                    "rigSet" => json!(rig.set(&id, &prop, property.clone(), root)),
                    "rigCreate" => json!(rig.create(&s(1), &s(2), &s(3), &s(4))),
                    "rigPart" => json!(rig.add_part(
                        &s(1),
                        &serde_json::from_str(&s(2)).unwrap_or(Value::Null),
                        &serde_json::from_str(&s(3)).unwrap_or(Value::Null)
                    )),
                    _ => json!(rig.destroy(&id)),
                }
            }
            "userId" => json!(self.context),
            "userName" => json!(self.names.get(&self.context).cloned().unwrap_or_default()),
            "isUser" => json!(!self.context.is_empty() && self.context.eq_ignore_ascii_case(&s(0))),
            "getVar" => self.map["vars"][s(0)].clone(),
            "setVar" => {
                self.set_var(&s(0), json!(s(1)));
                json!(s(1))
            }
            "changeVar" => {
                let val = num(&self.map["vars"][s(0)]) + n(1);
                self.set_var(&s(0), json!(val.to_string()));
                json!(val)
            }
            "random" => {
                self.random ^= self.random << 13;
                self.random ^= self.random >> 7;
                self.random ^= self.random << 17;
                json!(n(0).min(n(1)) + (n(1) - n(0)).abs() * (self.random as f64 / u64::MAX as f64))
            }
            "time" => json!(self.time),
            "ownsGamepass" => json!(self
                .owned
                .get(&self.context)
                .is_some_and(|p| p.contains(&s(0)))),
            "partExists" => json!(index.is_some()),
            "getProp" => {
                let key = format!("{}:guiProp:{}:{}", self.context, s(0), s(1));
                self.ui
                    .get(&key)
                    .or_else(|| self.ui.get(&format!(":guiProp:{}:{}", s(0), s(1))))
                    .map(|a| a["args"][2].clone())
                    .or_else(|| gui_prop(&self.map["gui"], &s(0), &s(1)))
                    .unwrap_or(Value::Null)
            }
            "renamePart" => {
                if let Some(i) = index {
                    let name = s(1);
                    if !name.is_empty() && self.part(&name).is_none() {
                        self.map["parts"][i][13] = json!(name);
                    }
                }
                json!("")
            }
            "deletePartsNear" | "pushPartsNear" => {
                let rows = self.rows().clone();
                for r in rows {
                    let direction = [num(&r[3]) - n(0), num(&r[4]) - n(1), num(&r[5]) - n(2)];
                    let dist = direction.iter().map(|d| d * d).sum::<f64>().sqrt();
                    if dist <= n(3) {
                        let name = text(&r[13]);
                        if kind == "deletePartsNear" {
                            self.call("destroyPart", &[json!(name)]);
                        } else {
                            let v = direction.map(|v| v / dist.max(1.) * n(4));
                            self.velocity.insert(name, v);
                        }
                    }
                }
                json!("")
            }
            "teleport" | "damage" | "heal" | "kill" | "respawn" | "setHealth" | "maxHealth"
            | "forcefield" | "teleportPart" | "walkSpeed" | "jumpPower" | "launch" | "freeze"
            | "invisible" => {
                if kind == "respawn" {
                    let ids: Vec<_> = self
                        .avatars
                        .keys()
                        .filter(|id| self.context.is_empty() || **id == self.context)
                        .cloned()
                        .collect();
                    for id in ids {
                        let generation = self.rigs.get(&id).map_or(1, |r| r.generation + 1);
                        self.rigs
                            .insert(id.clone(), super::rig::Rig::new(generation));
                        self.event("characterAdded", &id, &id);
                    }
                }
                let destination = if kind == "teleportPart" {
                    index.map(|i| {
                        let row = &self.rows()[i];
                        [
                            num(&row[3]),
                            num(&row[4]) + num(&row[1]) / 2. + 0.1,
                            num(&row[5]),
                        ]
                    })
                } else {
                    None
                };
                let spawn = spawn(&self.map);
                for (id, avatar) in self.avatars.iter_mut() {
                    if !self.context.is_empty() && id != &self.context {
                        continue;
                    }
                    match kind {
                        "teleport" => avatar.pos = [n(0), n(1), n(2)],
                        "teleportPart" => {
                            if let Some(pos) = destination {
                                avatar.pos = pos
                            }
                        }
                        "damage" => {
                            if avatar.ff <= 0. {
                                avatar.health = (avatar.health - n(0).max(0.)).max(0.)
                            }
                        }
                        "heal" => {
                            avatar.health = (avatar.health + n(0).max(0.)).min(avatar.max_health)
                        }
                        "kill" => avatar.health = 0.,
                        "setHealth" => avatar.health = n(0).clamp(0., avatar.max_health),
                        "maxHealth" => {
                            avatar.max_health = n(0).clamp(1., 100000.);
                            avatar.health = avatar.health.min(avatar.max_health)
                        }
                        "respawn" => *avatar = Avatar::new(spawn),
                        "forcefield" => avatar.ff = n(0).clamp(0., 60.),
                        "walkSpeed" => avatar.speed = n(0).clamp(0., 200.),
                        "jumpPower" => avatar.jump = n(0).clamp(0., 500.),
                        "launch" => avatar.vel = [n(0), n(1), n(2)],
                        "freeze" => avatar.frozen = self.time + n(0).max(0.),
                        "invisible" => avatar.hidden = on(v(0)),
                        _ => {}
                    }
                }
                json!("")
            }
            "partCount" => json!(self.rows().len()),
            "partName" => self
                .rows()
                .get((n(0) as usize).saturating_sub(1))
                .map(|r| r[13].clone())
                .unwrap_or(json!("")),
            "partNames" => json!(self
                .rows()
                .iter()
                .map(|r| text(&r[13]))
                .collect::<Vec<_>>()
                .join(&s(0))),
            "partPos" => index
                .map(|i| {
                    json!(format!(
                        "{},{},{}",
                        self.rows()[i][3],
                        self.rows()[i][4],
                        self.rows()[i][5]
                    ))
                })
                .unwrap_or(json!("")),
            "playerPos" => json!(self
                .positions
                .get(&self.context)
                .map(|p| format!("{},{},{}", p[0], p[1], p[2]))
                .unwrap_or_default()),
            "distancePlayer" => json!(index
                .and_then(|i| self.positions.get(&self.context).map(|p| {
                    let r = &self.rows()[i];
                    ((p[0] - num(&r[3])).powi(2)
                        + (p[1] - num(&r[4])).powi(2)
                        + (p[2] - num(&r[5])).powi(2))
                    .sqrt()
                }))
                .unwrap_or(0.)),
            "isTouching" => json!(index.is_some_and(|i| self
                .positions
                .get(&self.context)
                .is_some_and(|p| touching(&self.rows()[i], p)))),
            "gravity" => {
                self.gravity = n(0).clamp(0., 1000.);
                self.emit(kind, a, true);
                json!("")
            }
            "partColor" | "partTransparency" | "partVisible" | "partMaterial" | "partSize"
            | "setPartPos" | "movePart" | "partProp" => {
                if let Some(i) = index {
                    let r = &mut self.map["parts"][i];
                    match kind {
                        "partColor" => r[7] = color(v(1)),
                        "partTransparency" => r[8] = json!(n(1).clamp(0., 1.)),
                        "partVisible" => r[8] = json!(if on(v(1)) { 0. } else { 1. }),
                        "partMaterial" => r[11] = v(1).clone(),
                        "partSize" => {
                            for j in 0..3 {
                                r[j] = json!(n(j + 1).clamp(0.05, 2048.))
                            }
                        }
                        "setPartPos" => {
                            for j in 0..3 {
                                r[j + 3] = json!(n(j + 1))
                            }
                        }
                        "movePart" => {
                            for j in 0..3 {
                                r[j + 3] = json!(num(&r[j + 3]) + n(j + 1))
                            }
                        }
                        "partProp" => match s(1).as_str() {
                            "Color" => r[7] = color(v(2)),
                            "Transparency" => r[8] = json!(n(2).clamp(0., 1.)),
                            "CanCollide" => r[9] = json!(if on(v(2)) { 1 } else { 0 }),
                            "Anchored" => r[14] = json!(if on(v(2)) { 1 } else { 0 }),
                            "Material" => r[11] = v(2).clone(),
                            _ => {}
                        },
                        _ => {}
                    }
                }
                json!("")
            }
            "rotatePart" | "rotatePartTo" => {
                if let Some(i) = index {
                    let (x, y, z) = (n(1).to_radians(), n(2).to_radians(), n(3).to_radians());
                    let (sx, cx) = x.sin_cos();
                    let (sy, cy) = y.sin_cos();
                    let (sz, cz) = z.sin_cos();
                    let matrix = [
                        cy * cz,
                        -cy * sz,
                        sy,
                        cx * sz + sx * sy * cz,
                        cx * cz - sx * sy * sz,
                        -sx * cy,
                        sx * sz - cx * sy * cz,
                        sx * cz + cx * sy * sz,
                        cx * cy,
                    ];
                    let old = &self.rows()[i][6];
                    let result: Vec<f64> = (0..9)
                        .map(|j| {
                            if kind == "rotatePartTo" {
                                matrix[j]
                            } else {
                                (0..3)
                                    .map(|k| num(&old[j / 3 * 3 + k]) * matrix[k * 3 + j % 3])
                                    .sum()
                            }
                        })
                        .collect();
                    self.map["parts"][i][6] = json!(result)
                }
                json!("")
            }
            "tweenPart" => {
                if let Some(i) = index {
                    let r = &self.rows()[i];
                    self.tweens.insert(
                        s(0),
                        (
                            [num(&r[3]), num(&r[4]), num(&r[5])],
                            [n(1), n(2), n(3)],
                            0.,
                            n(4).clamp(0.05, 60.),
                        ),
                    );
                }
                json!("")
            }
            "pushPart" => {
                if let Some(i) = index {
                    self.map["parts"][i][14] = json!(0);
                }
                self.velocity.insert(s(0), [n(1), n(2), n(3)]);
                json!("")
            }
            "destroyPart" => {
                if let Some(i) = index {
                    self.map["parts"].as_array_mut().unwrap().remove(i);
                }
                json!("")
            }
            "spawnPart" | "clonePart" | "water" | "lava" | "fallingPart" => {
                if self.rows().len() >= 2000 {
                    return json!("");
                }
                let name = format!(
                    "Runtime {}",
                    self.rows().len() + self.time.mul_add(1000., 0.) as usize
                );
                let mut row = if kind == "clonePart" {
                    index.map(|i| self.rows()[i].clone()).unwrap_or(json!([
                        4,
                        1,
                        4,
                        0,
                        1,
                        0,
                        [1, 0, 0, 0, 1, 0, 0, 0, 1],
                        10724261,
                        0,
                        1,
                        1,
                        "Plastic",
                        "Smooth",
                        name,
                        1,
                        "",
                        name
                    ]))
                } else {
                    json!([
                        4,
                        1,
                        4,
                        0,
                        1,
                        0,
                        [1, 0, 0, 0, 1, 0, 0, 0, 1],
                        10724261,
                        0,
                        1,
                        1,
                        "Plastic",
                        "Smooth",
                        name,
                        1,
                        "",
                        name
                    ])
                };
                row[13] = json!(name);
                row[16] = json!(name);
                match kind {
                    "spawnPart" => {
                        for j in 0..3 {
                            row[j] = json!(n(j + 4).max(0.05));
                            row[j + 3] = json!(n(j + 1));
                        }
                        row[10] = json!(n(0));
                        row[7] = color(v(7))
                    }
                    "clonePart" => {
                        for j in 0..3 {
                            row[j + 3] = json!(num(&row[j + 3]) + n(j + 1))
                        }
                    }
                    "fallingPart" => {
                        for j in 0..3 {
                            row[j] = json!(n(3).max(0.05));
                            row[j + 3] = json!(n(j));
                        }
                        row[7] = color(v(4));
                        row[14] = json!(0);
                        self.velocity.insert(name.clone(), [n(5), n(6), n(7)]);
                    }
                    _ => {
                        for j in 0..3 {
                            row[j] = json!(n(j + 3).max(0.05));
                            row[j + 3] = json!(n(j));
                        }
                        row[7] = json!(if kind == "lava" { 0xff5a1f } else { 0x2f86c9 });
                        row[8] = json!(0.45);
                        row[9] = json!(0)
                    }
                }
                self.map["parts"].as_array_mut().unwrap().push(row);
                json!(name)
            }
            "text"
            | "textVar"
            | "guiVisible"
            | "guiColor"
            | "guiTextColor"
            | "guiTextSize"
            | "guiRotation"
            | "guiTextTransparency"
            | "guiBgTransparency" => {
                let property = match kind {
                    "text" | "textVar" => "Text",
                    "guiVisible" => "Visible",
                    "guiColor" => "BackgroundColor3",
                    "guiTextColor" => "TextColor3",
                    "guiTextSize" => "TextSize",
                    "guiRotation" => "Rotation",
                    "guiTextTransparency" => "TextTransparency",
                    _ => "BackgroundTransparency",
                };
                let value = if kind == "textVar" {
                    self.map["vars"][s(1)].clone()
                } else {
                    v(1).clone()
                };
                self.emit("guiProp", &[v(0).clone(), json!(property), value], true);
                json!("")
            }
            "addLight" => {
                if !self.map["lights"].is_array() {
                    self.map["lights"] = json!([])
                }
                let id = format!(
                    "server-light-{}-{}",
                    self.time,
                    self.map["lights"].as_array().unwrap().len()
                );
                self.map["lights"].as_array_mut().unwrap().push(json!({"id":id,"class":s(1),"part":s(0),"color":s(2),"brightness":n(3),"range":n(4),"face":if s(5).is_empty(){"Top".into()}else{s(5)},"angle":if n(6)>0.{n(6)}else{90.},"enabled":true,"shadows":false}));
                json!(id)
            }
            "setLight" | "removeLight" => {
                if let Some(list) = self.map["lights"].as_array_mut() {
                    if kind == "removeLight" {
                        list.retain(|l| {
                            !text(&l["id"]).eq_ignore_ascii_case(&s(0))
                                && !text(&l["part"]).eq_ignore_ascii_case(&s(0))
                        })
                    } else {
                        for light in list.iter_mut().filter(|l| {
                            text(&l["id"]).eq_ignore_ascii_case(&s(0))
                                || text(&l["part"]).eq_ignore_ascii_case(&s(0))
                        }) {
                            let prop = s(1);
                            let field = match prop.as_str() {
                                "Enabled" => "enabled",
                                "Shadows" => "shadows",
                                "Brightness" => "brightness",
                                "Range" => "range",
                                "Angle" => "angle",
                                "Color" => "color",
                                "Face" => "face",
                                _ => continue,
                            };
                            light[field] = if matches!(field, "enabled" | "shadows") {
                                json!(on(v(2)))
                            } else if matches!(field, "brightness" | "range" | "angle") {
                                json!(n(2))
                            } else {
                                v(2).clone()
                            };
                        }
                    }
                }
                json!("")
            }
            "guiProp" | "guiSize" | "guiPos" | "fog" | "sky" | "promptProp" => {
                self.emit(kind, a, true);
                json!("")
            }
            "print" => {
                self.emit("log", a, false);
                json!("")
            }
            "damageNear" | "explodeAt" | "explodePart" => {
                let (p, radius, damage) = if kind == "explodePart" {
                    let p = index
                        .map(|i| {
                            let r = &self.rows()[i];
                            [num(&r[3]), num(&r[4]), num(&r[5])]
                        })
                        .unwrap_or([0.; 3]);
                    (p, n(1), 12. + n(2).max(20.) * 0.3)
                } else {
                    (
                        [n(0), n(1), n(2)],
                        n(3),
                        if kind == "damageNear" {
                            n(4)
                        } else {
                            12. + n(4).max(20.) * 0.3
                        },
                    )
                };
                let users: Vec<_> = self
                    .positions
                    .iter()
                    .filter(|(_, q)| {
                        (0..3).map(|i| (p[i] - q[i]).powi(2)).sum::<f64>() <= radius.powi(2)
                    })
                    .map(|(id, _)| id.clone())
                    .collect();
                let old = self.context.clone();
                for id in users {
                    self.context = id;
                    if damage > 0. {
                        self.call("damage", &[json!(damage)]);
                    }
                }
                self.context = old;
                if kind != "damageNear" {
                    self.emit(
                        "explosionVisual",
                        &[json!(p[0]), json!(p[1]), json!(p[2]), json!(radius)],
                        false,
                    )
                }
                json!("")
            }
            // These are presentation or player-scoped commands. Only the server
            // can emit them; UI commands use the authenticated event actor.
            "promptGamepass" | "fov" | "partGlow" | "particleBurst" | "beam" | "tweenGui"
            | "scroll" | "toast" | "shake" | "flash" => {
                self.emit(kind, a, false);
                json!("")
            }
            _ => {
                self.emit(
                    "log",
                    &[json!(format!("Unsupported server action: {kind}"))],
                    false,
                );
                json!("")
            }
        }
    }
    fn physics(&mut self, dt: f64) {
        self.time += dt;
        let tweens: Vec<_> = self.tweens.keys().cloned().collect();
        for name in tweens {
            if let Some(i) = self.part(&name) {
                let tw = self.tweens.get_mut(&name).unwrap();
                tw.2 += dt;
                let k = (tw.2 / tw.3).min(1.);
                let ease = k * k * (3. - 2. * k);
                let pos = std::array::from_fn::<_, 3, _>(|j| tw.0[j] + (tw.1[j] - tw.0[j]) * ease);
                for j in 0..3 {
                    self.map["parts"][i][j + 3] = json!(pos[j]);
                }
                if k >= 1. {
                    self.tweens.remove(&name);
                }
            } else {
                self.tweens.remove(&name);
            }
        }
        self.objects.sync(&mut self.map);
        let original = self.rows().clone();
        let transfers: Vec<_> = self
            .objects
            .roots
            .iter()
            .filter(|(i, r)| i != r)
            .filter_map(|(i, r)| {
                self.velocity.get(&text(&original[*i][13])).map(|v| {
                    (
                        text(&original[*i][13]),
                        text(&original[*r][13]),
                        *v,
                        original[*r][14] == 0 || original[*r][14] == false,
                    )
                })
            })
            .collect();
        for (from, to, v, movable) in transfers {
            self.velocity.remove(&from);
            if movable {
                self.velocity.insert(to, v);
            }
        }
        for (i, r) in original.iter().enumerate() {
            if self.objects.roots.get(&i).is_some_and(|root| *root != i) {
                continue;
            }
            let name = text(&r[13]);
            if r[14] != 0 && r[14] != false {
                self.velocity.remove(&name);
                continue;
            }
            if self.tweens.contains_key(&name) {
                continue;
            }
            let velocity = self.velocity.entry(name).or_insert([0.; 3]);
            velocity[1] = (velocity[1] - self.gravity * dt).max(-200.);
            let mut pos = [num(&r[3]), num(&r[4]), num(&r[5])];
            let members = self
                .objects
                .groups
                .get(&i)
                .cloned()
                .unwrap_or_else(|| vec![i]);
            let colliders: Vec<_> = members
                .iter()
                .copied()
                .filter(|j| original[*j][9] != 0 && original[*j][9] != false)
                .collect();
            // Keep each member's collider: empty space between welded parts
            // remains empty rather than becoming one solid enclosing box.
            let offsets: Vec<_> = colliders
                .iter()
                .map(|j| {
                    let b = bounds(&original[*j]);
                    std::array::from_fn::<_, 3, _>(|axis| {
                        [b[axis][0] - pos[axis], b[axis][1] - pos[axis]]
                    })
                })
                .collect();
            for axis in 0..3 {
                let direction = velocity[axis];
                let mut value = pos[axis] + direction * dt;
                let mut blocked = false;
                for (j, other) in original.iter().enumerate() {
                    if members.contains(&j) || other[9] == 0 || other[9] == false {
                        continue;
                    }
                    let b = bounds(other);
                    for offset in &offsets {
                        if !(0..3).filter(|a| *a != axis).all(|a| {
                            pos[a] + offset[a][1] > b[a][0] + 0.001
                                && pos[a] + offset[a][0] < b[a][1] - 0.001
                        }) {
                            continue;
                        }
                        if direction < 0.
                            && pos[axis] + offset[axis][0] >= b[axis][1] - 0.2
                            && value + offset[axis][0] < b[axis][1]
                        {
                            value = b[axis][1] - offset[axis][0];
                            blocked = true;
                        } else if direction > 0.
                            && pos[axis] + offset[axis][1] <= b[axis][0] + 0.2
                            && value + offset[axis][1] > b[axis][0]
                        {
                            value = b[axis][0] - offset[axis][1];
                            blocked = true;
                        }
                    }
                }
                if blocked {
                    velocity[axis] = 0.;
                }
                pos[axis] = value;
            }
            for j in 0..3 {
                self.map["parts"][i][j + 3] = json!(pos[j])
            }
        }
        self.objects.sync(&mut self.map);
    }
}
fn bounds(row: &Value) -> [[f64; 2]; 3] {
    std::array::from_fn(|j| {
        let extent = (0..3)
            .map(|k| num(&row[6][j * 3 + k]).abs() * num(&row[k]) / 2.)
            .sum::<f64>()
            .max(0.025);
        let p = num(&row[j + 3]);
        [p - extent, p + extent]
    })
}
fn cast_parts(
    rows: &[Value],
    origin: [f64; 3],
    direction: [f64; 3],
    distance: f64,
    ignore: &HashSet<String>,
    padding: [f64; 3],
) -> Option<(String, [f64; 3], f64)> {
    let length = direction.iter().map(|n| n * n).sum::<f64>().sqrt();
    if !length.is_finite() || length < 1e-8 || distance <= 0. {
        return None;
    }
    let direction = direction.map(|n| n / length);
    let mut closest = distance;
    let mut result = None;
    for row in rows {
        if ignore.contains(&text(&row[16])) || row[9] == 0 || row[9] == false {
            continue;
        }
        let b = bounds(row);
        let mut enter = 0f64;
        let mut exit = distance;
        let mut hit = true;
        for axis in 0..3 {
            let min = b[axis][0] - padding[axis];
            let max = b[axis][1] + padding[axis];
            if direction[axis].abs() < 1e-9 {
                if origin[axis] < min + 1e-6 || origin[axis] > max - 1e-6 {
                    hit = false;
                    break;
                }
            } else {
                let a = (min - origin[axis]) / direction[axis];
                let z = (max - origin[axis]) / direction[axis];
                enter = enter.max(a.min(z));
                exit = exit.min(a.max(z));
                if enter > exit {
                    hit = false;
                    break;
                }
            }
        }
        if hit && exit > 1e-6 && enter <= closest {
            closest = enter;
            result = Some((
                text(&row[16]),
                std::array::from_fn(|i| origin[i] + direction[i] * enter),
                enter,
            ));
        }
    }
    result
}
fn touching(row: &Value, p: &[f64; 3]) -> bool {
    let b = bounds(row);
    p[0] + 1. > b[0][0]
        && p[0] - 1. < b[0][1]
        && p[2] + 1. > b[2][0]
        && p[2] - 1. < b[2][1]
        && p[1] + 5. > b[1][0]
        && p[1] < b[1][1] + 0.5
}

fn spawn(map: &Value) -> [f64; 3] {
    if map["spawn"].is_array() {
        [
            num(&map["spawn"][0]),
            num(&map["spawn"][1]),
            num(&map["spawn"][2]),
        ]
    } else {
        [0., 3., 0.]
    }
}
struct Avatar {
    hidden: bool,
    facing: f64,
    pos: [f64; 3],
    vel: [f64; 3],
    input: [f64; 2],
    jumping: bool,
    ground: bool,
    health: f64,
    max_health: f64,
    speed: f64,
    jump: f64,
    ff: f64,
    frozen: f64,
    dead: f64,
    reported_alive: bool,
}
impl Avatar {
    fn new(pos: [f64; 3]) -> Self {
        Self {
            pos,
            hidden: false,
            facing: std::f64::consts::FRAC_PI_2,
            vel: [0.; 3],
            input: [0.; 2],
            jumping: false,
            ground: false,
            health: 100.,
            max_health: 100.,
            speed: 16.,
            jump: 50.,
            ff: 3.,
            frozen: 0.,
            dead: 0.,
            reported_alive: true,
        }
    }
    fn step(&mut self, dt: f64, gravity: f64, rows: &[Value], spawn: [f64; 3], time: f64) {
        if self.health <= 0. {
            self.dead += dt;
            if self.dead > 1.5 {
                *self = Self::new(spawn)
            }
            return;
        }
        self.ff = (self.ff - dt).max(0.);
        let boxes: Vec<_> = rows
            .iter()
            .filter(|r| r[9] != 0 && r[9] != false)
            .map(bounds)
            .collect();
        for _ in 0..8 {
            let dt = dt / 8.;
            let speed = if time < self.frozen { 0. } else { self.speed };
            let input = self.input;
            let norm = (input[0] * input[0] + input[1] * input[1]).sqrt().max(1.);
            let rate = if self.ground {
                200.
            } else if norm > 1. || input != [0.; 2] {
                100.
            } else {
                120.
            };
            for (j, axis) in [0, 2].into_iter().enumerate() {
                let target = input[j] / norm * speed;
                self.vel[axis] += (target - self.vel[axis]).clamp(-rate * dt, rate * dt);
            }
            if self.ground && self.jumping && time >= self.frozen {
                self.vel[1] = self.jump;
                self.ground = false
            }
            self.vel[1] -= gravity * dt;
            for axis in [0, 2, 1] {
                let mut next = self.pos;
                next[axis] += self.vel[axis] * dt;
                for b in &boxes {
                    let overlap = next[0] + 1. > b[0][0] + 0.001
                        && next[0] - 1. < b[0][1] - 0.001
                        && next[2] + 1. > b[2][0] + 0.001
                        && next[2] - 1. < b[2][1] - 0.001
                        && next[1] + 5. > b[1][0] + 0.001
                        && next[1] < b[1][1] - 0.001;
                    if !overlap {
                        continue;
                    }
                    if axis != 1 {
                        let rise = b[1][1] - self.pos[1];
                        let clear = rise > 0.
                            && rise <= 2.
                            && self.ground
                            && !boxes.iter().any(|other| {
                                next[0] + 1. > other[0][0]
                                    && next[0] - 1. < other[0][1]
                                    && next[2] + 1. > other[2][0]
                                    && next[2] - 1. < other[2][1]
                                    && b[1][1] + 5. > other[1][0]
                                    && b[1][1] < other[1][1]
                            });
                        if clear {
                            next[1] = b[1][1];
                            continue;
                        }
                        next[axis] = if self.vel[axis] > 0. {
                            b[axis][0] - 1.
                        } else {
                            b[axis][1] + 1.
                        };
                        self.vel[axis] = 0.;
                    } else {
                        if self.vel[1] <= 0. {
                            next[1] = b[1][1];
                            self.ground = true
                        } else {
                            next[1] = b[1][0] - 5.
                        }
                        self.vel[1] = 0.;
                    }
                }
                if axis == 1 && self.vel[1] < 0. {
                    self.ground = false
                }
                self.pos = next;
            }
            if self.pos[1] < -100. {
                self.health = 0.;
                break;
            }
        }
    }
}
fn gui_prop(list: &Value, name: &str, prop: &str) -> Option<Value> {
    for n in list.as_array()? {
        if n["name"]
            .as_str()
            .is_some_and(|s| s.eq_ignore_ascii_case(name))
        {
            return n["props"].get(prop).cloned();
        }
        if let Some(v) = gui_prop(&n["children"], name, prop) {
            return Some(v);
        }
    }
    None
}

struct Script {
    lua: Lua,
    queue: Arc<Mutex<VecDeque<Value>>>,
    deadline: Arc<Mutex<Instant>>,
}
impl Script {
    fn new(node: &Value, world: Arc<Mutex<World>>) -> mlua::Result<Self> {
        let lua = Lua::new();
        lua.set_memory_limit(16 * 1024 * 1024)?;
        lua.sandbox(true)?;
        let deadline = Arc::new(Mutex::new(Instant::now() + Duration::from_millis(100)));
        let limit = deadline.clone();
        lua.set_interrupt(move |_| {
            if Instant::now() > *limit.lock().unwrap() {
                Err(mlua::Error::RuntimeError(
                    "Script exceeded its time budget; use task.wait in loops.".into(),
                ))
            } else {
                Ok(VmState::Continue)
            }
        });
        let shared = world.clone();
        lua.globals().set(
            "__action",
            lua.create_function(move |lua, args: MultiValue| {
                let mut values = args.into_iter();
                let kind = match values.next() {
                    Some(LuaValue::String(s)) => s.to_string_lossy(),
                    _ => String::new(),
                };
                let a: Vec<Value> = values
                    .map(|v| lua.from_value(v).unwrap_or(Value::Null))
                    .collect();
                let result = shared.lock().unwrap().call(&kind, &a);
                lua.to_value(&result)
            })?,
        )?;
        let shared = world.clone();
        lua.globals().set(
            "__setContext",
            lua.create_function(move |_, user: String| {
                shared.lock().unwrap().context = user;
                Ok(())
            })?,
        )?;
        let queue = Arc::new(Mutex::new(VecDeque::<Value>::new()));
        let events = queue.clone();
        lua.globals().set(
            "__nextCodeEvent",
            lua.create_function(move |lua, ()| {
                lua.to_value(&events.lock().unwrap().pop_front().unwrap_or(Value::Null))
            })?,
        )?;
        let input_world = world.clone();
        lua.globals().set(
            "__registerClick",
            lua.create_function(move |_, name: String| {
                input_world.lock().unwrap().inputs.insert(name);
                Ok(())
            })?,
        )?;
        let input_world = world.clone();
        lua.globals().set(
            "__registerInput",
            lua.create_function(move |_, (kind, name): (String, String)| {
                if matches!(kind.as_str(), "click" | "hover" | "scroll") {
                    input_world.lock().unwrap().inputs.insert(name);
                }
                Ok(())
            })?,
        )?;
        let shared = world.clone();
        lua.globals().set(
            "print",
            lua.create_function(move |lua, args: MultiValue| {
                let args: Vec<Value> = args
                    .into_iter()
                    .map(|v| lua.from_value(v).unwrap_or(Value::Null))
                    .collect();
                shared.lock().unwrap().emit("log", &args, false);
                Ok(())
            })?,
        )?;
        lua.load(include_str!("team_bootstrap.lua")).exec()?;
        lua.load(include_str!("../../../js/game/rig-api.lua"))
            .exec()?;
        if node["mode"] == "code" {
            lua.load(format!(
                "task.spawn(function()\n{}\nend)",
                node["code"].as_str().unwrap_or("")
            ))
            .set_name(node["name"].as_str().unwrap_or("Script"))
            .exec()?;
        } else {
            lua.globals()
                .set("__blocks", lua.to_value(&node["blocks"])?)?;
            lua.globals()
                .set("__parentPart", text(&node["parentPart"]))?;
            lua.load(include_str!("team_blocks.lua")).exec()?;
        }
        let script = Self {
            lua,
            queue,
            deadline,
        };
        // Install handlers before the first admitted player's join event.
        script.tick(0.)?;
        Ok(script)
    }
    fn tick(&self, dt: f64) -> mlua::Result<()> {
        *self.deadline.lock().unwrap() = Instant::now() + Duration::from_millis(20);
        self.lua
            .globals()
            .get::<mlua::Function>("__tick")?
            .call::<()>(dt)
    }
    fn event(&self, event: &Event) {
        let mut q = self.queue.lock().unwrap();
        if q.len() < 256 {
            q.push_back(
                json!({"kind":event.kind,"name":event.name,"user":event.user,"data":event.data}),
            );
        }
    }
}
fn scripts(list: &Value, out: &mut Vec<Value>) {
    if let Some(list) = list.as_array() {
        for n in list {
            if n["class"] == "Script" && n["plugin"] != true {
                out.push(n.clone())
            }
            scripts(&n["children"], out)
        }
    }
}

fn run(id: &str, map: Value, rx: mpsc::Receiver<Command>, tx: SyncSender<Command>) {
    let mut nodes = vec![];
    for k in ["gui", "workspaceScripts", "replicatedStorage"] {
        scripts(&map[k], &mut nodes)
    }
    let world = Arc::new(Mutex::new(World::new(map)));
    let mut runners = Vec::new();
    let mut errors = vec![];
    for node in nodes.iter().take(64) {
        match Script::new(node, world.clone()) {
            Ok(s) => runners.push(s),
            Err(e) => errors.push(format!("{}: {e}", text(&node["name"]))),
        }
    }
    let mut peers = HashMap::<String, Peer>::new();
    let mut team = String::new();
    let mut mode = String::new();
    let mut valid_passes = HashSet::new();
    let mut empty = Instant::now();
    let mut validation = Instant::now();
    let mut touched = HashSet::<(String, String)>::new();
    loop {
        let start = Instant::now();
        while let Ok(command) = rx.try_recv() {
            match command {
                Command::Join(socket, a) => {
                    if peers.len() >= a.cap || peers.values().any(|p| p.user == a.user) {
                        send_json(
                            &socket,
                            &json!({"t":"teamError","message":"This room is full or your account is already connected."}),
                        );
                        close_with(&socket, 1008);
                        continue;
                    }
                    team = a.team;
                    mode = a.mode.clone();
                    valid_passes.extend(a.passes);
                    let user = a.user.clone();
                    let key = socket.id.clone();
                    let existing: Vec<_> = peers
                        .values()
                        .map(|p| json!({"id":p.socket.id,"name":p.name,"userId":p.user,"colors":p.colors,"items":p.items,"s":p.state}))
                        .collect();
                    send_json(
                        &socket,
                        &json!({"t":"welcome","id":key,"players":existing,"movement":1}),
                    );
                    for p in peers.values() {
                        send_json(
                            &p.socket,
                            &json!({"t":"join","id":key,"name":a.name,"userId":a.user,"colors":a.colors,"items":a.items}),
                        )
                    }
                    {
                        let mut w = world.lock().unwrap();
                        let spawn = spawn(&w.map);
                        w.avatars
                            .entry(user.clone())
                            .or_insert_with(|| Avatar::new(spawn));
                        w.names.insert(user.clone(), a.name.clone());
                        w.rigs
                            .entry(user.clone())
                            .or_insert_with(|| super::rig::Rig::new(1));
                        w.owned.insert(user.clone(), a.owned);
                        w.event("characterAdded", &user, &user);
                        w.event("playerJoined", &user, &user);
                    }
                    for err in errors.iter().filter(|_| a.mode != "published") {
                        send_json(&socket, &json!({"t":"teamLog","message":err}))
                    }
                    peers.insert(
                        key,
                        Peer {
                            movement: a.movement.then(MovementInputs::new),
                            colors: a.colors,
                            items: a.items,
                            socket,
                            user,
                            name: a.name,
                            token: a.token,
                            state: json!({}),
                            last_input: Instant::now(),
                            rate: Instant::now(),
                            count: 0,
                        },
                    );
                }
                Command::Leave(key) => {
                    if let Some(p) = peers.remove(&key) {
                        for peer in peers.values() {
                            send_json(&peer.socket, &json!({"t":"leave","id":key}))
                        }
                        let mut w = world.lock().unwrap();
                        w.positions.remove(&p.user);
                        w.avatars.remove(&p.user);
                        w.rigs.remove(&p.user);
                        w.names.remove(&p.user);
                        w.event("playerLeft", &p.user, &p.user);
                    }
                }
                Command::Validated(key, valid) => {
                    if !valid {
                        if let Some(p) = peers.remove(&key) {
                            send_json(
                                &p.socket,
                                &json!({"t":"teamError","message":"This test ended or your team access was removed."}),
                            );
                            close_with(&p.socket, 1008)
                        }
                    }
                }
                Command::Purchase(key, pass, owned) => {
                    if owned {
                        if let Some(p) = peers.get(&key) {
                            let mut w = world.lock().unwrap();
                            if w.owned
                                .entry(p.user.clone())
                                .or_default()
                                .insert(pass.clone())
                            {
                                w.event("gamepass", &pass, &p.user);
                            }
                        }
                    }
                }
                Command::Message(key, m) => {
                    let Some(p) = peers.get_mut(&key) else {
                        continue;
                    };
                    if p.rate.elapsed() > Duration::from_secs(1) {
                        p.count = 0;
                        p.rate = Instant::now()
                    }
                    p.count += 1;
                    if p.count > 90 {
                        continue;
                    }
                    let kind = m["t"].as_str().unwrap_or("");
                    if kind == "s" {
                        if let Some(inputs) = p.movement.as_mut() {
                            inputs.receive(&m["inputs"]);
                        }
                        let state = json!({"id":key,"f":num(&m["f"]).clamp(-100.,100.),"a":[num(&m["a"][0]).clamp(-10.,10.),num(&m["a"][1]).clamp(-10.,10.),num(&m["a"][2]).clamp(-10.,10.),num(&m["a"][3]).clamp(-10.,10.)],"l":num(&m["l"]).clamp(-2.,2.),"r":num(&m["r"]).clamp(-2.,2.),"b":num(&m["b"]).clamp(-2.,2.)});
                        p.state = state.clone();
                        p.last_input = Instant::now();
                        let mut w = world.lock().unwrap();
                        let auto = w
                            .rigs
                            .get(&p.user)
                            .is_none_or(|r| r.nodes["Humanoid"]["AutoRotate"] != false);
                        if let Some(avatar) = w.avatars.get_mut(&p.user) {
                            if auto {
                                avatar.facing = num(&m["f"]).clamp(-100., 100.);
                            }
                            if p.movement.is_none() {
                                avatar.input =
                                    [num(&m["mx"]).clamp(-1., 1.), num(&m["mz"]).clamp(-1., 1.)];
                                avatar.jumping = m["jump"] == true;
                            }
                        }
                    } else if kind == "chat" || kind == "died" {
                        if kind == "died" {
                            // Death is decided by server health, never a client notification.
                            continue;
                        }
                        let mut msg = m.clone();
                        msg["id"] = json!(key);
                        if kind == "chat" {
                            msg["text"] =
                                json!(text(&m["text"]).chars().take(200).collect::<String>())
                        }
                        for peer in peers.values().filter(|peer| peer.socket.id != key) {
                            send_json(&peer.socket, &msg)
                        }
                    } else if kind == "remoteEvent" {
                        let name = text(&m["name"]);
                        let data = m["data"].clone();
                        let mut w = world.lock().unwrap();
                        if p.count <= 30
                            && name.len() <= 64
                            && data.to_string().len() <= 8192
                            && w.remotes.contains(&name)
                            && w.events.len() < 512
                        {
                            w.events.push(Event {
                                kind: "remoteServer".into(),
                                name,
                                user: p.user.clone(),
                                data,
                            });
                        }
                    } else if kind == "teamEvent" || kind == "runtimeEvent" {
                        let event = text(&m["kind"]);
                        let name = text(&m["name"]);
                        if name.len() > 200 {
                            continue;
                        }
                        let mut w = world.lock().unwrap();
                        let allowed = match event.as_str() {
                            "click" | "hover" | "scroll" => gui_exists(&w.map["gui"], &name),
                            "key" => name.len() < 24,
                            "death" | "respawn" => false,
                            "gamepass" => valid_passes.contains(&name),
                            "prompt" => w.part(&name).is_some_and(|i| {
                                w.positions.get(&p.user).is_some_and(|pos| {
                                    let r = &w.rows()[i];
                                    (0..3)
                                        .map(|j| (pos[j] - num(&r[j + 3])).powi(2))
                                        .sum::<f64>()
                                        <= 225.
                                })
                            }),
                            _ => false,
                        };
                        if allowed {
                            if event == "gamepass" {
                                if mode == "published" {
                                    let token = p.token.clone();
                                    let user = p.user.clone();
                                    let pass = name.clone();
                                    let tx = tx.clone();
                                    thread::spawn(move || {
                                        let owned = inventory(&token, &user).contains(&pass);
                                        let _ = tx.try_send(Command::Purchase(key, pass, owned));
                                    });
                                    continue;
                                }
                                if !w
                                    .owned
                                    .entry(p.user.clone())
                                    .or_default()
                                    .insert(name.clone())
                                {
                                    continue;
                                }
                            }
                            w.event(&event, &name, &p.user);
                        }
                    }
                }
            }
        }
        if peers.is_empty() {
            if mode == "preview" || empty.elapsed() > Duration::from_secs(120) {
                break;
            }
        } else {
            empty = Instant::now()
        }
        if mode == "team" && validation.elapsed() > Duration::from_secs(10) {
            validation = Instant::now();
            for p in peers.values() {
                let token = p.token.clone();
                let team = team.clone();
                let id = id.to_owned();
                let key = p.socket.id.clone();
                let tx = tx.clone();
                thread::spawn(move || {
                    let valid = snapshot(&token, &team)
                        .is_ok_and(|s| s["play"]["id"].as_str() == Some(id.as_str()));
                    let _ = tx.try_send(Command::Validated(key, valid));
                });
            }
        }
        {
            let mut w = world.lock().unwrap();
            w.physics(1. / 30.);
            let parts = w.rows().clone();
            let spawn = spawn(&w.map);
            let gravity = w.gravity;
            let time = w.time;
            let mut life_events = vec![];
            for (id, avatar) in w.avatars.iter_mut() {
                let was = avatar.reported_alive;
                if let Some(peer) = peers
                    .values_mut()
                    .find(|p| p.user == *id && p.movement.is_some())
                {
                    let inputs = peer.movement.as_mut().unwrap();
                    inputs.replenish();
                    while let Some(input) = inputs.next() {
                        avatar.input = input.direction;
                        avatar.jumping = input.jump;
                        avatar.step(1. / 30., gravity, &parts, spawn, time);
                    }
                    // A suspended/disconnected client cannot freeze in mid-air.
                    if peer.last_input.elapsed() > Duration::from_millis(200)
                        && inputs.credit >= 1. / 30.
                    {
                        avatar.input = [0.; 2];
                        avatar.jumping = false;
                        avatar.step(1. / 30., gravity, &parts, spawn, time);
                        inputs.credit -= 1. / 30.;
                    }
                } else {
                    avatar.step(1. / 30., gravity, &parts, spawn, time);
                }
                if was != (avatar.health > 0.) {
                    life_events.push((id.clone(), if was { "death" } else { "respawn" }))
                }
                avatar.reported_alive = avatar.health > 0.;
            }
            for (id, kind) in life_events {
                if kind == "respawn" {
                    let generation = w.rigs.get(&id).map_or(1, |r| r.generation + 1);
                    w.rigs.insert(id.clone(), super::rig::Rig::new(generation));
                    w.event("characterAdded", &id, &id);
                }
                w.event(kind, "*", &id)
            }
            for p in peers.values() {
                if let Some(avatar) = w.avatars.get_mut(&p.user) {
                    if p.last_input.elapsed() > Duration::from_secs(1) {
                        avatar.input = [0.; 2];
                        avatar.jumping = false
                    }
                    let pos = avatar.pos;
                    w.positions.insert(p.user.clone(), pos);
                }
            }
            let positions = w.positions.clone();
            let rows = w.rows().clone();
            let mut current = HashSet::new();
            for (user, pos) in &positions {
                for row in &rows {
                    if touching(row, pos) {
                        let name = text(&row[13]);
                        let key = (user.clone(), name.clone());
                        if !touched.contains(&key) {
                            w.event("touch", &name, user)
                        }
                        current.insert(key);
                    }
                }
            }
            touched = current;
        }
        let events = std::mem::take(&mut world.lock().unwrap().events);
        for event in &events {
            for script in &runners {
                script.event(event)
            }
        }
        runners.retain(|script| match script.tick(1. / 30.) {
            Ok(()) => true,
            Err(e) => {
                for p in peers.values() {
                    if mode != "published" {
                        send_json(&p.socket, &json!({"t":"teamLog","message":e.to_string()}))
                    }
                }
                false
            }
        });
        {
            let mut w = world.lock().unwrap();
            {
                let World { objects, map, .. } = &mut *w;
                objects.sync(map);
            }
            let objects = w.objects.snapshot();
            let mut hidden = w.objects.private_ids();
            if let Some(hierarchy) = w.map["hierarchy"].as_object() {
                loop {
                    let before = hidden.len();
                    for (id, parent) in hierarchy {
                        if !w.objects.nodes.contains_key(id) && hidden.contains(&text(parent)) {
                            hidden.insert(id.clone());
                        }
                    }
                    if hidden.len() == before {
                        break;
                    }
                }
            }
            let private_names: HashSet<_> = w
                .rows()
                .iter()
                .filter(|r| hidden.contains(&text(&r[16])))
                .map(|r| text(&r[13]))
                .collect();
            let lights: Vec<_> = w.map["lights"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|l| {
                    !hidden.contains(&text(&l["id"])) && !private_names.contains(&text(&l["part"]))
                })
                .cloned()
                .collect();
            let parts: Vec<_> = w
                .rows()
                .iter()
                .filter(|r| !hidden.contains(&text(&r[16])))
                .collect();
            let parts = json!(parts);
            let mut actions = std::mem::take(&mut w.actions);
            if mode == "published" {
                for action in actions.iter().filter(|a| a["kind"] == "log") {
                    eprintln!("[Runtime {id}] {}", action["args"]);
                }
                actions.retain(|a| a["kind"] != "log");
            }
            for p in peers.values() {
                let visible = |action: &&Value| {
                    action["userId"]
                        .as_str()
                        .is_none_or(|id| id.is_empty() || id == p.user)
                };
                let ui: Vec<_> = w.ui.values().filter(visible).cloned().collect();
                let actions: Vec<_> = actions.iter().filter(visible).cloned().collect();
                let rigs: HashMap<_, _> = w
                    .rigs
                    .iter()
                    .map(|(id, r)| (id.clone(), r.snapshot()))
                    .collect();
                let packet = json!({"t":"teamState","parts":parts,"lighting":w.map["lighting"],"lights":lights,"vars":w.map["vars"],"ui":ui,"actions":actions,"time":w.time,"inputs":w.inputs,"rigs":rigs,"objects":objects});
                send_json(&p.socket, &packet);
            }
            for p in peers.values() {
                if let Some(a) = w.avatars.get(&p.user) {
                    send_json(
                        &p.socket,
                        &json!({"t":"teamPlayer","ack":p.movement.as_ref().map(|m|m.ack),"received":p.movement.as_ref().map(|m|m.received),"pos":a.pos,"vel":a.vel,"health":a.health,"maxHealth":a.max_health,"ground":a.ground,"speed":a.speed,"jumpPower":a.jump,"ff":a.ff,"gravity":w.gravity,"frozen":w.time<a.frozen,"hidden":a.hidden,"facing":a.facing,"autoRotate":w.rigs.get(&p.user).is_none_or(|r|r.nodes["Humanoid"]["AutoRotate"]!=false)}),
                    );
                    let mut state = p.state.clone();
                    state["t"] = json!("s");
                    state["id"] = json!(p.socket.id);
                    state["f"] = json!(a.facing);
                    state["x"] = json!(a.pos[0]);
                    state["y"] = json!(a.pos[1]);
                    state["z"] = json!(a.pos[2]);
                    state["al"] = json!(if a.health > 0. { 1 } else { 0 });
                    state["ff"] = json!(if a.ff > 0. { 1 } else { 0 });
                    state["hidden"] = json!(a.hidden);
                    for other in peers
                        .values()
                        .filter(|other| other.socket.id != p.socket.id)
                    {
                        send_json(&other.socket, &state)
                    }
                }
            }
        }
        if let Some(delay) = Duration::from_millis(33).checked_sub(start.elapsed()) {
            thread::sleep(delay)
        }
    }
}
fn gui_exists(list: &Value, name: &str) -> bool {
    list.as_array().is_some_and(|list| {
        list.iter().any(|n| {
            n["name"]
                .as_str()
                .is_some_and(|s| s.eq_ignore_ascii_case(name))
                || gui_exists(&n["children"], name)
        })
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn movement_inputs_validate_order_bound_memory_and_enforce_server_time() {
        let mut inputs = MovementInputs::new();
        inputs.receive(&json!([{"seq":1,"mx":1.,"mz":0.,"jump":true,"dt":1000.}]));
        assert!(
            inputs.next().is_none(),
            "Client durations cannot buy server time"
        );
        inputs.credit = 1. / 30.;
        let first = inputs.next().unwrap();
        assert_eq!(first.seq, 1);
        assert!(first.jump);
        inputs.receive(&json!([{"seq":1,"mx":1.,"mz":0.}]));
        inputs.receive(&json!([{"seq":3,"mx":1.,"mz":0.}]));
        inputs.receive(&json!([{"seq":2,"mx":2.,"mz":0.}]));
        inputs.receive(&json!([{"seq":2,"mx":1.,"mz":0.},{"seq":4,"mx":1.,"mz":0.}]));
        assert_eq!(inputs.received, 1);
        assert!(inputs.queue.is_empty());
        inputs.receive(&json!([{"seq":1,"mx":1.,"mz":0.},{"seq":2,"mx":1.,"mz":0.}]));
        inputs.receive(&json!([{"seq":2,"mx":1.,"mz":0.}]));
        assert_eq!(inputs.received, 2);
        assert_eq!(
            inputs.queue.len(),
            1,
            "Overlapping retries are queued only once"
        );
        for seq in 3..=100 {
            inputs.receive(&json!([{"seq":seq,"mx":1.,"mz":0.}]))
        }
        assert_eq!(inputs.queue.len(), 8);
        assert_eq!(inputs.ack, 92);
        inputs.credit = 0.1;
        for seq in 93..=95 {
            assert_eq!(inputs.next().unwrap().seq, seq)
        }
        assert!(
            inputs.next().is_none(),
            "Even a burst of valid inputs has a server-time budget"
        );
    }
    #[test]
    fn raycasts_handle_obstructions_ignored_parts_and_clearance() {
        let rows = map()["parts"].as_array().unwrap().clone();
        let hit = cast_parts(
            &rows,
            [0., 30., 0.],
            [0., -1., 0.],
            40.,
            &HashSet::new(),
            [0.; 3],
        )
        .unwrap();
        assert_eq!(hit.0, "fall");
        assert!((hit.2 - 9.).abs() < 1e-8);
        let hit = cast_parts(
            &rows,
            [0., 30., 0.],
            [0., -1., 0.],
            40.,
            &HashSet::from(["fall".into()]),
            [0.; 3],
        )
        .unwrap();
        assert_eq!(hit.0, "base");
        assert!((hit.2 - 30.).abs() < 1e-8);
        let hit = cast_parts(
            &rows,
            [0., 30., 0.],
            [0., -1., 0.],
            40.,
            &HashSet::new(),
            [1.; 3],
        )
        .unwrap();
        assert!((hit.2 - 8.).abs() < 1e-8);
        assert!(cast_parts(
            &rows,
            [0., 1., 0.],
            [0., 1., 0.],
            5.,
            &HashSet::new(),
            [1.; 3]
        )
        .is_none());
    }
    #[test]
    fn gravity_gun_example_enforces_ownership_and_releases_on_timeout() {
        let mut data = map();
        data["containers"] =
            json!([{"id":"props","class":"Folder","name":"Grabbable","parent":"workspace"}]);
        data["parts"][1][3] = json!(4);
        data["parts"][1][4] = json!(3);
        data["parts"][1][13] = json!("Crate");
        data["parts"][1][15] = json!("props");
        let world = Arc::new(Mutex::new(World::new(data)));
        {
            let mut w = world.lock().unwrap();
            for user in ["owner", "builder"] {
                w.avatars.insert(user.into(), Avatar::new([0., 0., 0.]));
                w.rigs.insert(user.into(), crate::rig::Rig::new(1));
                w.names.insert(user.into(), user.into());
            }
        }
        let script = Script::new(
            &json!({"mode":"code","code":include_str!("../../../examples/gravity-gun/Server.lua")}),
            world.clone(),
        )
        .unwrap();
        script.event(&Event {
            kind: "remoteServer".into(),
            name: "GravityGun".into(),
            user: "owner".into(),
            data: json!({"action":"grab","partId":"fall","requestId":1}),
        });
        for _ in 0..5 {
            world.lock().unwrap().physics(0.05);
            script.tick(0.05).unwrap();
        }
        assert_eq!(world.lock().unwrap().map["parts"][1][14], 1);
        assert_eq!(world.lock().unwrap().map["parts"][1][9], 0);
        script.event(&Event {
            kind: "remoteServer".into(),
            name: "GravityGun".into(),
            user: "builder".into(),
            data: json!({"action":"grab","partId":"fall","requestId":1,"userId":"owner"}),
        });
        for _ in 0..5 {
            world.lock().unwrap().physics(0.05);
            script.tick(0.05).unwrap();
        }
        assert!(world
            .lock()
            .unwrap()
            .actions
            .iter()
            .any(|a| a["kind"] == "remoteClient"
                && a["userId"] == "builder"
                && a["args"][1]["held"] == false));
        script.event(&Event {
            kind: "remoteServer".into(),
            name: "GravityGun".into(),
            user: "owner".into(),
            data: json!({"action":"move","requestId":1,"x":8,"y":6,"z":0}),
        });
        for _ in 0..5 {
            world.lock().unwrap().physics(0.05);
            script.tick(0.05).unwrap();
        }
        assert!(num(&world.lock().unwrap().map["parts"][1][3]) > 4.);
        for _ in 0..30 {
            world.lock().unwrap().physics(0.05);
            script.tick(0.05).unwrap();
        }
        assert_eq!(world.lock().unwrap().map["parts"][1][14], 0);
        assert_eq!(world.lock().unwrap().map["parts"][1][9], 1);
    }
    #[test]
    fn welded_parts_fall_and_collide_as_one_assembly() {
        let mut data = map();
        data["parts"][1][4] = json!(12);
        data["parts"][1][0] = json!(2);
        data["parts"][1][1] = json!(2);
        data["parts"][1][13] = json!("Root");
        let mut follower = data["parts"][1].clone();
        follower[4] = json!(8);
        follower[13] = json!("Follower");
        follower[16] = json!("follower");
        data["parts"].as_array_mut().unwrap().push(follower);
        data["workspaceScripts"] = json!([{"id":"w","name":"Weld","class":"WeldConstraint","props":{"Part0":"fall","Part1":"follower","Enabled":true}}]);
        let mut world = World::new(data);
        for _ in 0..120 {
            world.physics(1. / 60.);
        }
        assert!((num(&world.map["parts"][1][4]) - 5.).abs() < 0.05);
        assert!((num(&world.map["parts"][2][4]) - 1.).abs() < 0.05);
        assert!(
            (num(&world.map["parts"][1][4]) - num(&world.map["parts"][2][4]) - 4.).abs() < 1e-8
        );
    }
    #[test]
    fn welded_assemblies_keep_empty_gaps_between_their_colliders() {
        let mut data = map();
        data["parts"][1][4] = json!(12);
        data["parts"][1][0] = json!(2);
        data["parts"][1][1] = json!(2);
        data["parts"][1][13] = json!("Root");
        let mut follower = data["parts"][1].clone();
        follower[3] = json!(8);
        follower[13] = json!("Follower");
        follower[16] = json!("follower");
        data["parts"].as_array_mut().unwrap().push(follower);
        let pillar = json!([
            2,
            4,
            4,
            4,
            4,
            0,
            [1, 0, 0, 0, 1, 0, 0, 0, 1],
            123,
            0,
            1,
            1,
            "Plastic",
            "Smooth",
            "Pillar",
            1,
            "",
            "pillar"
        ]);
        data["parts"].as_array_mut().unwrap().push(pillar);
        data["workspaceScripts"] = json!([{"id":"w","name":"Weld","class":"WeldConstraint","props":{"Part0":"fall","Part1":"follower","Enabled":true}}]);
        let mut world = World::new(data);
        for _ in 0..120 {
            world.physics(1. / 60.);
        }
        assert!((num(&world.map["parts"][1][4]) - 1.).abs() < 0.05);
        assert!((num(&world.map["parts"][2][4]) - 1.).abs() < 0.05);
    }
    #[test]
    fn server_blocks_can_pose_rigs_and_keep_private_variables() {
        let w = Arc::new(Mutex::new(World::new(map())));
        {
            let mut world = w.lock().unwrap();
            world
                .avatars
                .insert("owner".into(), Avatar::new([0., 0., 0.]));
            world
                .rigs
                .insert("owner".into(), super::super::rig::Rig::new(1));
        }
        let script=Script::new(&json!({"mode":"blocks","blocks":[{"type":"onCharacterAdded","args":{}},{"type":"characterPartColor","args":{"bodyPart":"Head","color":"#123456"}},{"type":"jointTransform","args":{"joint":"RightShoulder","rx":"0","ry":"0","rz":"45"}},{"type":"setPrivateVar","args":{"privateVar":"Secret","value":"hidden"}}]}),w.clone()).unwrap();
        script.event(&Event {
            kind: "characterAdded".into(),
            name: "owner".into(),
            user: "owner".into(),
            data: Value::Null,
        });
        for _ in 0..5 {
            script.tick(0.05).unwrap();
        }
        let world = w.lock().unwrap();
        assert_eq!(world.rigs["owner"].nodes["Head"]["Color"], "#123456");
        assert_eq!(world.private_vars["Secret"], "hidden");
        assert!(world.map["vars"].get("Secret").is_none());
    }
    #[test]
    fn remote_payload_and_identity_survive_interleaved_waits() {
        let w = Arc::new(Mutex::new(World::new(map())));
        let script=Script::new(&json!({"mode":"code","code":"game.onServerEvent('Test',function(data,user) task.wait(.1); game.setVar(user, game.remoteField('action')..':'..game.userId()) end)"}),w.clone()).unwrap();
        for user in ["owner", "builder"] {
            script.event(&Event {
                kind: "remoteServer".into(),
                name: "Test".into(),
                user: user.into(),
                data: json!({"action":user}),
            });
        }
        for _ in 0..10 {
            script.tick(0.05).unwrap();
        }
        let world = w.lock().unwrap();
        assert_eq!(world.map["vars"]["owner"], "owner:owner");
        assert_eq!(world.map["vars"]["builder"], "builder:builder");
    }
    fn map() -> Value {
        json!({"parts":[[100,2,100,0,-1,0,[1,0,0,0,1,0,0,0,1],123,0,1,1,"Plastic","Smooth","Base",1,"","base"],[4,2,4,0,20,0,[1,0,0,0,1,0,0,0,1],123,0,1,1,"Plastic","Smooth","Falling",0,"","fall"]],"vars":{},"gui":[]})
    }
    #[test]
    fn one_simulation_and_authenticated_context() {
        let w = Arc::new(Mutex::new(World::new(map())));
        let code = json!({"name":"Once","class":"Script","mode":"code","code":"game.changeVar('starts', 1)\ngame.onClick('Admin', function() if game.isUser('owner') then game.partColor('Base', '#ff6600') end end)"});
        let script = Script::new(&code, w.clone()).unwrap();
        script.tick(0.).unwrap();
        assert_eq!(num(&w.lock().unwrap().map["vars"]["starts"]), 1.);
        script.event(&Event {
            kind: "click".into(),
            name: "Admin".into(),
            user: "guest".into(),
            data: Value::Null,
        });
        for _ in 0..4 {
            script.tick(0.05).unwrap()
        }
        assert_eq!(w.lock().unwrap().rows()[0][7], 123);
        script.event(&Event {
            kind: "click".into(),
            name: "Admin".into(),
            user: "owner".into(),
            data: Value::Null,
        });
        for _ in 0..4 {
            script.tick(0.05).unwrap()
        }
        assert_eq!(w.lock().unwrap().rows()[0][7], 0xff6600);
        for _ in 0..120 {
            w.lock().unwrap().physics(1. / 60.)
        }
        assert!((num(&w.lock().unwrap().rows()[1][4]) - 1.).abs() < 0.05);
    }
    #[test]
    fn runaway_scripts_stop() {
        let w = Arc::new(Mutex::new(World::new(map())));
        let start = Instant::now();
        assert!(Script::new(&json!({"mode":"code","code":"while true do end"}), w).is_err());
        assert!(start.elapsed() < Duration::from_secs(1));
    }
    #[test]
    fn join_identity_survives_waits_and_interleaved_players() {
        let w = Arc::new(Mutex::new(World::new(map())));
        let script=Script::new(&json!({"mode":"code","code":"game.onPlayerJoined(function(id) task.wait(.1); game.setVar(id, game.userId()) end)"}),w.clone()).unwrap();
        for id in ["owner", "builder"] {
            script.event(&Event {
                kind: "playerJoined".into(),
                name: id.into(),
                user: id.into(),
                data: Value::Null,
            });
        }
        for _ in 0..10 {
            script.tick(0.05).unwrap()
        }
        let w = w.lock().unwrap();
        assert_eq!(w.map["vars"]["owner"], "owner");
        assert_eq!(w.map["vars"]["builder"], "builder");
    }
    #[test]
    fn server_avatar_collides_and_uses_server_controls() {
        let mut map = map();
        map["parts"].as_array_mut().unwrap().push(json!([
            2,
            10,
            20,
            10,
            5,
            0,
            [1, 0, 0, 0, 1, 0, 0, 0, 1],
            1,
            0,
            1,
            1,
            "Plastic",
            "Smooth",
            "Wall",
            1,
            "",
            "wall"
        ]));
        let mut avatar = Avatar::new([0., 0., 0.]);
        avatar.input = [1., 0.];
        for i in 0..180 {
            avatar.step(
                1. / 60.,
                196.2,
                map["parts"].as_array().unwrap(),
                [0., 3., 0.],
                i as f64 / 60.,
            );
        }
        assert!(avatar.pos[0] > 7. && avatar.pos[0] <= 8.01);
        assert!(avatar.pos[1] >= 0.);
        avatar.jumping = true;
        avatar.step(
            1. / 60.,
            196.2,
            map["parts"].as_array().unwrap(),
            [0., 3., 0.],
            3.,
        );
        assert!(avatar.vel[1] > 40.);
    }
}
