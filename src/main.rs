// Waken Village 0.1 — a tick-based village loop.
// Numbers only: grid tiles + villager stats. No meshes, no engine dependency.

use std::collections::VecDeque;

const W: usize = 15;
const H: usize = 15;
const TARGET_WALLS: u32 = 3;
const MAX_TICKS: u64 = 1000;

#[derive(Clone, Copy, PartialEq, Debug)]
enum Tile {
    Grass,
    Dirt,
    Tree,
    Water,
    Wall,
    House,
}

impl Tile {
    fn ch(self) -> char {
        match self {
            Tile::Grass => '.',
            Tile::Dirt => ',',
            Tile::Tree => 'T',
            Tile::Water => '~',
            Tile::Wall => '#',
            Tile::House => 'H',
        }
    }
    fn is_buildable(self) -> bool {
        matches!(self, Tile::Grass | Tile::Dirt)
    }
    fn is_passable(self) -> bool {
        // Walls are walkable (top-down village), water and house are not.
        !matches!(self, Tile::Water | Tile::House)
    }
}

struct Villager {
    x: usize,
    y: usize,
    energy: u32,
    max_energy: u32,
    wood: u32,
    mud: u32,
    walls: u32,
}

struct World {
    grid: Vec<Vec<Tile>>,
    v: Villager,
    tick: u64,
}

const MAP: [&str; H] = [
    "...............",
    "...TTT.........",
    "...T...........",
    "...TTT.........",
    ",,,,,,,,,,.....",
    ",,,,,,,,,,.....",
    ",,,,,,,,,,.....",
    "......H........",
    "......H........",
    "...............",
    ".....~~~.......",
    "...............",
    "..T......T.....",
    "...............",
    "...............",
];

impl World {
    fn new() -> Self {
        let mut grid = vec![vec![Tile::Grass; W]; H];
        for y in 0..H {
            let row = MAP[y];
            assert_eq!(row.chars().count(), W, "map row {} must be {} chars", y, W);
            for (x, c) in row.chars().enumerate() {
                grid[y][x] = match c {
                    ',' => Tile::Dirt,
                    'T' => Tile::Tree,
                    '~' => Tile::Water,
                    '#' => Tile::Wall,
                    'H' => Tile::House,
                    _ => Tile::Grass,
                };
            }
        }
        let v = Villager {
            x: 10,
            y: 1,
            energy: 30,
            max_energy: 40,
            wood: 0,
            mud: 0,
            walls: 0,
        };
        World {
            grid,
            v,
            tick: 0,
        }
    }

    fn at(&self, x: usize, y: usize) -> Tile {
        self.grid[y][x]
    }

    fn at_mut(&mut self, x: usize, y: usize) -> &mut Tile {
        &mut self.grid[y][x]
    }

    // BFS: nearest tile (other than the villager's own) matching pred.
    fn nearest(&self, pred: &dyn Fn(Tile) -> bool) -> Option<(usize, usize)> {
        let mut visited = vec![vec![false; W]; H];
        let mut q = VecDeque::new();
        q.push_back((self.v.x, self.v.y));
        visited[self.v.y][self.v.x] = true;
        let dirs = [(0isize, -1isize), (0, 1), (-1, 0), (1, 0)];
        while let Some((x, y)) = q.pop_front() {
            if (x != self.v.x || y != self.v.y) && pred(self.grid[y][x]) {
                return Some((x, y));
            }
            for (dx, dy) in dirs {
                let nx = x as isize + dx;
                let ny = y as isize + dy;
                if nx < 0 || ny < 0 {
                    continue;
                }
                let (nx, ny) = (nx as usize, ny as usize);
                if nx >= W || ny >= H || visited[ny][nx] {
                    continue;
                }
                if !self.grid[ny][nx].is_passable() {
                    continue;
                }
                visited[ny][nx] = true;
                q.push_back((nx, ny));
            }
        }
        None
    }

    // BFS path to (tx,ty); return the first step from the villager.
    fn next_step(&self, tx: usize, ty: usize) -> Option<(usize, usize)> {
        if self.v.x == tx && self.v.y == ty {
            return None;
        }
        let mut prev: Vec<Vec<Option<(usize, usize)>>> =
            vec![vec![None; W]; H];
        let mut visited = vec![vec![false; W]; H];
        let mut q = VecDeque::new();
        q.push_back((self.v.x, self.v.y));
        visited[self.v.y][self.v.x] = true;
        let dirs = [(0isize, -1isize), (0, 1), (-1, 0), (1, 0)];
        while let Some((x, y)) = q.pop_front() {
            if x == tx && y == ty {
                let (mut cx, mut cy) = (x, y);
                loop {
                    let (px, py) = prev[cy][cx]?;
                    if px == self.v.x && py == self.v.y {
                        return Some((cx, cy));
                    }
                    cx = px;
                    cy = py;
                }
            }
            for (dx, dy) in dirs {
                let nx = x as isize + dx;
                let ny = y as isize + dy;
                if nx < 0 || ny < 0 {
                    continue;
                }
                let (nx, ny) = (nx as usize, ny as usize);
                if nx >= W || ny >= H || visited[ny][nx] {
                    continue;
                }
                if !self.grid[ny][nx].is_passable() {
                    continue;
                }
                visited[ny][nx] = true;
                prev[ny][nx] = Some((x, y));
                q.push_back((nx, ny));
            }
        }
        None
    }

    fn decide(&self) -> Action {
        if self.v.energy == 0 {
            return Action::Rest;
        }
        let on = self.at(self.v.x, self.v.y);

        // Build if we have materials and stand on buildable ground.
        if self.v.wood >= 1 && self.v.mud >= 1 && on.is_buildable() {
            return Action::Build;
        }
        if self.v.wood == 0 {
            if on == Tile::Tree {
                return Action::Chop;
            }
            if let Some((x, y)) = self.nearest(&|t: Tile| t == Tile::Tree) {
                return Action::MoveTo(x, y);
            }
            return Action::Rest;
        }
        if self.v.mud == 0 {
            if on == Tile::Dirt {
                return Action::Dig;
            }
            if let Some((x, y)) = self.nearest(&|t: Tile| t == Tile::Dirt) {
                return Action::MoveTo(x, y);
            }
            return Action::Rest;
        }
        // Has materials but not on buildable ground.
        if let Some((x, y)) = self.nearest(&|t: Tile| t.is_buildable()) {
            return Action::MoveTo(x, y);
        }
        Action::Rest
    }

    // Apply one action. Returns a short message (empty if nothing notable).
    fn apply(&mut self, action: Action) -> String {
        match action {
            Action::Rest => {
                self.v.energy = (self.v.energy + 3).min(self.v.max_energy);
                format!("tick {}: rest (+{} energy)", self.tick, 3)
            }
            Action::Build => {
                if self.v.wood >= 1
                    && self.v.mud >= 1
                    && self.at(self.v.x, self.v.y).is_buildable()
                {
                    *self.at_mut(self.v.x, self.v.y) = Tile::Wall;
                    self.v.wood -= 1;
                    self.v.mud -= 1;
                    self.v.walls += 1;
                    self.v.energy = self.v.energy.saturating_sub(1);
                    format!(
                        "tick {}: built wall at ({},{}) -> walls={}",
                        self.tick, self.v.x, self.v.y, self.v.walls
                    )
                } else {
                    self.v.energy = self.v.energy.saturating_sub(1);
                    String::new()
                }
            }
            Action::Chop => {
                if self.at(self.v.x, self.v.y) == Tile::Tree {
                    *self.at_mut(self.v.x, self.v.y) = Tile::Grass;
                    self.v.wood += 1;
                    self.v.energy = self.v.energy.saturating_sub(1);
                    format!("tick {}: chopped tree -> wood={}", self.tick, self.v.wood)
                } else {
                    self.v.energy = self.v.energy.saturating_sub(1);
                    String::new()
                }
            }
            Action::Dig => {
                if self.at(self.v.x, self.v.y) == Tile::Dirt {
                    *self.at_mut(self.v.x, self.v.y) = Tile::Grass;
                    self.v.mud += 1;
                    self.v.energy = self.v.energy.saturating_sub(1);
                    format!("tick {}: dug dirt -> mud={}", self.tick, self.v.mud)
                } else {
                    self.v.energy = self.v.energy.saturating_sub(1);
                    String::new()
                }
            }
            Action::MoveTo(tx, ty) => {
                if let Some((nx, ny)) = self.next_step(tx, ty) {
                    self.v.x = nx;
                    self.v.y = ny;
                    self.v.energy = self.v.energy.saturating_sub(1);
                } else {
                    // Unreachable target: rest instead of stalling.
                    self.v.energy = (self.v.energy + 3).min(self.v.max_energy);
                }
                String::new()
            }
        }
    }

    fn render(&self) -> String {
        let mut out = String::new();
        for y in 0..H {
            for x in 0..W {
                let c = if x == self.v.x && y == self.v.y {
                    '@'
                } else {
                    self.at(x, y).ch()
                };
                out.push(c);
            }
            out.push('\n');
        }
        out
    }

    fn status(&self) -> String {
        format!(
            "tick={:<4} energy={:<3}/{} wood={} mud={} walls={}/{} pos=({}, {})",
            self.tick,
            self.v.energy,
            self.v.max_energy,
            self.v.wood,
            self.v.mud,
            self.v.walls,
            TARGET_WALLS,
            self.v.x,
            self.v.y
        )
    }
}

enum Action {
    Rest,
    Build,
    Chop,
    Dig,
    MoveTo(usize, usize),
}

impl World {
    fn step(&mut self) -> String {
        self.tick += 1;
        let action = self.decide();
        self.apply(action)
    }
}

struct Row {
    tick: u64,
    x: usize,
    y: usize,
    energy: u32,
    max_energy: u32,
    wood: u32,
    mud: u32,
    walls: u32,
    rows: Vec<String>,
    msg: String,
}

impl World {
    fn snapshot(&self, tick: u64, msg: String) -> Row {
        let rows: Vec<String> = (0..H)
            .map(|y| self.grid[y].iter().map(|t| t.ch().to_string()).collect())
            .collect();
        Row {
            tick,
            x: self.v.x,
            y: self.v.y,
            energy: self.v.energy,
            max_energy: self.v.max_energy,
            wood: self.v.wood,
            mud: self.v.mud,
            walls: self.v.walls,
            rows,
            msg,
        }
    }
}

fn js_str(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            _ => out.push(c),
        }
    }
    out.push('"');
    out
}

fn trace_js(trace: &[Row]) -> String {
    let mut s = String::from("[");
    for (i, r) in trace.iter().enumerate() {
        if i > 0 {
            s.push(',');
        }
        s.push('{');
        s.push_str("\"tick\":");
        s.push_str(&r.tick.to_string());
        s.push_str(",\"x\":");
        s.push_str(&r.x.to_string());
        s.push_str(",\"y\":");
        s.push_str(&r.y.to_string());
        s.push_str(",\"energy\":");
        s.push_str(&r.energy.to_string());
        s.push_str(",\"max_energy\":");
        s.push_str(&r.max_energy.to_string());
        s.push_str(",\"wood\":");
        s.push_str(&r.wood.to_string());
        s.push_str(",\"mud\":");
        s.push_str(&r.mud.to_string());
        s.push_str(",\"walls\":");
        s.push_str(&r.walls.to_string());
        s.push_str(",\"rows\":[");
        for (j, row) in r.rows.iter().enumerate() {
            if j > 0 {
                s.push(',');
            }
            s.push_str(&js_str(row));
        }
        s.push(']');
        s.push_str(",\"msg\":");
        s.push_str(&js_str(&r.msg));
        s.push('}');
    }
    s.push(']');
    s
}

const HTML_TEMPLATE: &str = r##"<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Waken Village 0.1</title>
<style>
  :root { --bg:#14161a; --panel:#1c2028; --line:#2a303a; --fg:#e8eaed; --muted:#9aa3ad; --accent:#ff9f1c; }
  * { box-sizing: border-box; }
  body { margin:0; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; background:var(--bg); color:var(--fg); }
  .wrap { max-width: 680px; margin: 0 auto; padding: 16px; }
  h1 { font-size: 18px; margin: 0 0 4px; }
  .sub { color: var(--muted); font-size: 13px; margin: 0 0 12px; }
  #stats { font-size: 14px; margin: 8px 0; font-variant-numeric: tabular-nums; }
  #grid { display: grid; grid-template-columns: repeat(15, 1fr); gap: 2px; background: var(--line); padding: 2px; border-radius: 8px; }
  .cell { aspect-ratio: 1 / 1; display: flex; align-items: center; justify-content: center; font-size: 12px; border-radius: 3px; line-height: 1; }
  .grass { background: #4f7a3a; }
  .dirt  { background: #8a5f36; }
  .tree  { background: #23401f; }
  .water { background: #2b5f8a; }
  .wall  { background: #6b6f76; }
  .house { background: #7a4b24; }
  .me { background: var(--accent) !important; color: #14161a; font-weight: 700; }
  .controls { display: flex; gap: 8px; align-items: center; margin: 12px 0; flex-wrap: wrap; }
  button { background: var(--panel); color: var(--fg); border: 1px solid var(--line); border-radius: 6px; padding: 6px 12px; font-size: 14px; cursor: pointer; }
  button:hover { border-color: var(--accent); }
  input[type=range] { width: 120px; }
  #log { white-space: pre-line; font-size: 13px; color: var(--muted); background: var(--panel); border: 1px solid var(--line); border-radius: 8px; padding: 10px; min-height: 56px; max-height: 180px; overflow: auto; }
  .legend { display: flex; gap: 12px; flex-wrap: wrap; font-size: 12px; color: var(--muted); margin-top: 10px; }
  .legend span { display: inline-flex; align-items: center; gap: 5px; }
  .sw { width: 12px; height: 12px; border-radius: 3px; display: inline-block; }
</style>
</head>
<body>
<div class="wrap">
  <h1>Waken Village 0.1</h1>
  <div class="sub">Chop trees, dig dirt, build walls. Recorded from the Rust sim.</div>
  <div id="stats"></div>
  <div id="grid"></div>
  <div class="controls">
    <button id="play">Play</button>
    <button id="prev">&#9664;</button>
    <button id="next">&#9654;</button>
    <input id="speed" type="range" min="40" max="800" value="250">
    <span id="tick" style="font-size:13px;color:var(--muted)"></span>
  </div>
  <div id="log"></div>
  <div class="legend">
    <span><i class="sw" style="background:#4f7a3a"></i>grass</span>
    <span><i class="sw" style="background:#8a5f36"></i>dirt</span>
    <span><i class="sw" style="background:#23401f"></i>tree</span>
    <span><i class="sw" style="background:#2b5f8a"></i>water</span>
    <span><i class="sw" style="background:#6b6f76"></i>wall</span>
    <span><i class="sw" style="background:#7a4b24"></i>house</span>
    <span><i class="sw" style="background:var(--accent)"></i>you</span>
  </div>
</div>
<script>
const TRACE = __TRACE__;
const W = 15, H = 15;
let idx = 0, playing = false, timer = null;
const gridEl = document.getElementById('grid');
const statsEl = document.getElementById('stats');
const logEl = document.getElementById('log');
const tickEl = document.getElementById('tick');
const playBtn = document.getElementById('play');
const speedEl = document.getElementById('speed');

function tileInfo(ch) {
  switch (ch) {
    case '.': return ['grass', '.'];
    case ',': return ['dirt', ','];
    case 'T': return ['tree', 'T'];
    case '~': return ['water', '~'];
    case '#': return ['wall', '#'];
    case 'H': return ['house', 'H'];
  }
  return ['grass', '.'];
}

function render() {
  const r = TRACE[idx];
  let html = '';
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const ch = r.rows[y][x];
      const info = tileInfo(ch);
      const isMe = (x === r.x && y === r.y);
      html += '<div class="cell ' + info[0] + (isMe ? ' me' : '') + '">' + (isMe ? '@' : info[1]) + '</div>';
    }
  }
  gridEl.innerHTML = html;
  statsEl.textContent = 'tick ' + r.tick + ' · energy ' + r.energy + '/' + r.max_energy +
    ' · wood ' + r.wood + ' · mud ' + r.mud + ' · walls ' + r.walls + '/3 · pos (' + r.x + ', ' + r.y + ')';
  tickEl.textContent = (idx + 1) + ' / ' + TRACE.length;
  const events = [];
  for (let i = 0; i <= idx; i++) {
    if (TRACE[i].msg) events.push(TRACE[i].msg);
  }
  logEl.textContent = events.length ? events.join('\n') : '—';
}

function stop() {
  playing = false;
  if (timer) { clearInterval(timer); timer = null; }
  playBtn.textContent = 'Play';
}
function play() {
  if (idx >= TRACE.length - 1) idx = 0;
  playing = true;
  playBtn.textContent = 'Pause';
  timer = setInterval(function () {
    if (idx >= TRACE.length - 1) { stop(); return; }
    idx++; render();
  }, parseInt(speedEl.value, 10));
}
function stepTo(n) {
  if (n < 0 || n >= TRACE.length) return;
  idx = n; render();
}

playBtn.onclick = function () { playing ? stop() : play(); };
document.getElementById('prev').onclick = function () { stop(); stepTo(idx - 1); };
document.getElementById('next').onclick = function () { stop(); stepTo(idx + 1); };
speedEl.oninput = function () { if (playing) { stop(); play(); } };

render();
setTimeout(play, 400);
</script>
</body>
</html>
"##;

fn main() {
    let mut world = World::new();
    let mut trace: Vec<Row> = vec![world.snapshot(0, String::new())];

    println!("Waken Village 0.1 — tick-based village loop");
    println!("Goal: build {} walls (1 wood + 1 mud each).\n", TARGET_WALLS);
    print!("{}", world.render());
    println!("{}", world.status());
    println!();

    while world.v.walls < TARGET_WALLS && world.tick < MAX_TICKS {
        let msg = world.step();
        trace.push(world.snapshot(world.tick, msg.clone()));
        if !msg.is_empty() {
            println!("{}", msg);
        }
        if world.tick % 25 == 0 {
            print!("{}", world.render());
            println!("{}", world.status());
            println!();
        }
    }

    print!("{}", world.render());
    println!("{}", world.status());
    if world.v.walls >= TARGET_WALLS {
        println!(
            "\nVILLAGE COMPLETE: {} walls built in {} ticks.",
            world.v.walls, world.tick
        );
    } else {
        println!("\nStopped at tick {} (target not reached).", world.tick);
    }

    let js = trace_js(&trace);
    let html = HTML_TEMPLATE.replace("__TRACE__", &js);
    std::fs::write("village.html", html).expect("failed to write village.html");
    println!("\nWrote village.html — open it in a browser to watch the run.");
}