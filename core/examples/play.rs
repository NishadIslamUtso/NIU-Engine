// Waken play shell: the playable-game front end over the same world the
// editor builds. Load the shipped village, then live in it: advance
// time, edit the land, give jobs, cast spells — every command goes
// through apply_editor_command, so play and editing are one world.
// Usage: play [scenario-or-save.json]
// Commands: tick [n] | look | goals | help | quit — anything else is an
// editor command (try `help` inside, or `job <agent> farmer`, `cast ...`).
use std::io::{BufRead, Write};
use waken_core::{apply_editor_command, World};

fn initial_world(arg: Option<&String>) -> World {
    if let Some(path) = arg {
        let text = std::fs::read_to_string(path).unwrap_or_else(|e| panic!("read {}: {}", path, e));
        if text.contains("\"heights\"") {
            return World::from_scenario_json(&text).expect("scenario");
        }
        return World::from_json(&text).expect("save file");
    }
    let village = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../data/village.json");
    match std::fs::read_to_string(&village) {
        Ok(text) => World::from_scenario_json(&text).expect("shipped village scenario"),
        Err(_) => World::new(1),
    }
}

fn goals(world: &World) {
    let agents = world.agents();
    let coins: f64 = agents.iter().map(|(_, a)| a.coins).sum();
    let food: f64 = agents.iter().map(|(_, a)| a.food).sum();
    let goods: f64 = agents.iter().map(|(_, a)| a.goods).sum();
    println!("goals — villagers: {} (want 10) | village coins: {:.0} (want 200) | carried food: {:.0} (want 30)",
        agents.len(), coins, food);
    println!("stores — carried goods: {:.0} | parcels: {} | grain piles: {} | tick: {}",
        goods, world.parcels().len(), world.grain_piles().len(), world.clock.tick);
}

fn look(world: &mut World) {
    println!("{}", apply_editor_command(world, "stats").unwrap_or_default());
    for (id, a) in world.agents() {
        println!("villager {} job={} hunger={:.0} health={:.0} food={:.1} goods={:.1} coins={:.0} age={:.0}",
            id.0, a.job, a.hunger, a.health, a.food, a.goods, a.coins, a.age);
    }
    goals(world);
}

const PLAY_HELP: &str = "play commands:\\n  tick [n]   advance the village n ticks (default 1)\\n  look         who is alive, how rich, what stores hold\\n  goals        the village goals\\n  quit         save to autosave_play.json and exit\\nEverything else is an editor command (`help` lists them):\\n  job <agent> <farmer|fisher|cook|herder|trader|herbalist|builder|lumberjack|none>\\n  raise|dig|pour|plant|place ...   shape the land\\n  cast <aspect> <actor> <target> <flux>   magic\\n  craft <agent> <recipe> | promise <a> <b> food <amt>\\n  save <path> | undo | redo | stats";

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let mut world = initial_world(args.get(1));
    eprintln!("waken play — grow the village: 10 villagers, 200 coins, 30 food stored/carried.");
    eprintln!("type `look` to meet everyone, `tick 10` to live a little, `help` for all commands.");
    goals(&world);
    let stdin = std::io::stdin();
    let mut lines = stdin.lock().lines();
    loop {
        eprint!("play> ");
        let _ = std::io::stderr().flush();
        let Some(line) = lines.next() else { break };
        let line = match line { Ok(l) => l, Err(_) => break };
        let t = line.trim();
        if t.is_empty() { continue; }
        match t {
            "quit" | "exit" => {
                let _ = std::fs::write("autosave_play.json", world.to_json());
                eprintln!("saved to autosave_play.json");
                break;
            }
            "help" => println!("{}", PLAY_HELP),
            "goals" => goals(&world),
            "look" => look(&mut world),
            _ => {
                let first = t.split_whitespace().next().unwrap_or("");
                match apply_editor_command(&mut world, t) {
                    Ok(out) => {
                        println!("{}", out);
                        if first == "tick" { goals(&world); }
                    }
                    Err(e) => println!("error: {}", e),
                }
            }
        }
    }
}
