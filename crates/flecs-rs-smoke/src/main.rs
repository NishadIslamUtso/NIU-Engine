use flecs_ecs::prelude::*;

#[derive(Component, Debug)]
pub struct Position {
    pub x: f32,
    pub y: f32,
}

#[derive(Component, Debug)]
pub struct Velocity {
    pub x: f32,
    pub y: f32,
}

fn main() {
    let world = World::new();

    world
        .system::<(&mut Position, &Velocity)>()
        .each(|(pos, vel)| {
            pos.x += vel.x;
            pos.y += vel.y;
        });

    let bob = world
        .entity_named("Bob")
        .set(Position { x: 0.0, y: 0.0 })
        .set(Velocity { x: 1.0, y: 2.0 });

    world.progress();
    world.progress();

    let mut seen: Option<(f32, f32)> = None;
    bob.get::<&Position>(|pos| {
        seen = Some((pos.x, pos.y));
        println!("Bob's position: {:?}", pos);
    });

    let (x, y) = seen.expect("Bob position not read back");
    assert_eq!((x, y), (2.0, 4.0));
    println!("flecs_ecs (rust) ok: Bob at ({}, {})", x, y);
    println!("flecs-rs smoke: PASS");
}
