// Waken interactive editor (the actual editor interface, text form).
// Usage: editor [scenario-or-save.json]
// Loads the shipped village by default. Type `help` for commands.
// Every edit is one undoable transaction; `tick` runs the simulation.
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

fn autosave_path() -> String {
    std::env::var("WAKEN_AUTOSAVE").unwrap_or_else(|_| "autosave_waken.json".into())
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let script_path = args.windows(2).find(|w| w[0] == "--script").map(|w| w[1].clone());
    let recover = args.iter().any(|a| a == "recover");
    let mut world = if recover {
        match std::fs::read_to_string(autosave_path()) {
            Ok(text) => { eprintln!("recovered autosave {}", autosave_path()); World::from_json(&text).expect("autosave") }
            Err(_) => { eprintln!("no autosave found, starting fresh scenario"); initial_world(None) }
        }
    } else {
        // First positional arg that is not a flag value = scenario/save.
        let mut scene_arg: Option<String> = None;
        let mut it = args.iter().skip(1).peekable();
        while let Some(a) = it.next() {
            if a == "--script" { it.next(); }
            else if !a.starts_with('-') && scene_arg.is_none() { scene_arg = Some(a.clone()); }
        }
        initial_world(scene_arg.as_ref())
    };
    eprintln!("waken editor — type `help` for commands, `quit` to exit");
    eprintln!("{}", apply_editor_command(&mut world, "stats").unwrap_or_default());
    // Script mode (workshop "run live" .bat): apply file lines first.
    if let Some(path) = &script_path {
        let text = std::fs::read_to_string(path).unwrap_or_else(|e| panic!("read {}: {}", path, e));
        for line in text.lines() {
            let t = line.trim();
            if t.is_empty() || t == "quit" || t == "exit" { continue; }
            match apply_editor_command(&mut world, t) {
                Ok(out) => println!("{}", out),
                Err(e) => println!("error: {} (in {})", e, t),
            }
        }
        eprintln!("script {} applied; entering interactive mode", path);
    }
    let mut ticks_since_save: u64 = 0;
    let stdin = std::io::stdin();
    let mut lines = stdin.lock().lines();
    loop {
        eprint!("waken> ");
        let _ = std::io::stderr().flush();
        let Some(line) = lines.next() else { break };
        let line = match line { Ok(l) => l, Err(_) => break };
        let t = line.trim();
        if t == "quit" || t == "exit" {
            let _ = std::fs::write(autosave_path(), world.to_json());
            eprintln!("autosaved to {}", autosave_path());
            break;
        }
        if t.is_empty() { continue; }
        match apply_editor_command(&mut world, t) {
            Ok(out) => println!("{}", out),
            Err(e) => println!("error: {}", e),
        }
        // Autosave every 50 simulated ticks (crash recovery).
        let parts: Vec<&str> = t.split_whitespace().collect();
        if !parts.is_empty() && parts[0] == "tick" {
            ticks_since_save += parts.get(1).and_then(|n| n.parse::<u64>().ok()).unwrap_or(1);
            if ticks_since_save >= 50 {
                ticks_since_save -= 50;
                let _ = std::fs::write(autosave_path(), world.to_json());
                eprintln!("autosaved to {}", autosave_path());
            }
        }
    }
}
