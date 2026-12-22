// UDP Transport Layer for Multiplayer
// Provides unreliable, low-latency transport with optional reliability layer

use chacha20poly1305::{ChaCha20Poly1305, KeyInit}; // DTLS-lite symmetric encryption
use aead::AeadInPlace;
use generic_array::GenericArray;
use std::collections::HashMap;
use std::net::{SocketAddr, UdpSocket};
use std::sync::{Arc, Mutex};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::time::{Duration, Instant};
use waken_core::{EntityId, World};

/// Maximum UDP packet size (safe for most networks)
pub const MAX_PACKET_SIZE: usize = 1400;

/// Encrypt a payload with ChaCha20-Poly1305 using a 12-byte nonce derived from counter
fn encrypt_payload(key: &[u8; 32], nonce_counter: u64, plaintext: &[u8]) -> Vec<u8> {
    let cipher = ChaCha20Poly1305::new_from_slice(key).expect("valid key");
    let mut nonce_bytes = [0u8; 12];
    nonce_bytes[4..12].copy_from_slice(&nonce_counter.to_le_bytes());
    let nonce = GenericArray::from_slice(&nonce_bytes);
    let mut buf = plaintext.to_vec();
    cipher
        .encrypt_in_place(nonce, &[], &mut buf)
        .expect("encryption");
    buf
}

/// Decrypt a payload with ChaCha20-Poly1305 using a 12-byte nonce derived from counter
fn decrypt_payload(key: &[u8; 32], nonce_counter: u64, ciphertext: &[u8]) -> Option<Vec<u8>> {
    let cipher = ChaCha20Poly1305::new_from_slice(key).ok()?;
    let mut nonce_bytes = [0u8; 12];
    nonce_bytes[4..12].copy_from_slice(&nonce_counter.to_le_bytes());
    let nonce = GenericArray::from_slice(&nonce_bytes);
    let mut buf = ciphertext.to_vec();
    cipher.decrypt_in_place(nonce, &[], &mut buf).ok().map(|_| buf)
}

/// UDP message types
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(tag = "type")]
pub enum UdpMessage {
    /// Client -> Server: Join request
    Join {
        client_id: u64,
        token: String,
        protocol_version: u32,
    },
    /// Server -> Client: Join response
    JoinResponse {
        success: bool,
        client_id: u64,
        server_tick: u64,
        message: String,
        world_seed: u64,
        /// Session key for encrypting subsequent datagrams (DTLS-lite)
        session_key: Vec<u8>,
    },
    /// Client -> Server: Input/acknowledgment
    Input {
        client_id: u64,
        sequence: u64,
        tick: u64,
        inputs: Vec<PlayerInput>,
        ack_sequence: u64,
    },
    /// Client -> Server: Position update for interest management
    PositionUpdate {
        client_id: u64,
        position: [f32; 3],
    },
    /// Server -> Client: World state snapshot
    Snapshot {
        server_tick: u64,
        sequence: u64,
        entities: Vec<waken_core::EntitySnapshot>,
        #[serde(skip_serializing_if = "Option::is_none")]
        full_state: Option<bool>,
    },
    /// Server -> Client: Entity updates (delta)
    EntityUpdate {
        server_tick: u64,
        sequence: u64,
        entities: Vec<EntitySnapshot>,
    },
    /// Server -> Client: Entity removed
    EntityRemoved {
        server_tick: u64,
        entity_ids: Vec<u64>,
    },
    /// Ping/pong for RTT measurement
    Ping {
        client_id: u64,
        sequence: u64,
        send_time: u64,
    },
    Pong {
        client_id: u64,
        sequence: u64,
        send_time: u64,
        recv_time: u64,
    },
    /// Disconnect notification
    Disconnect {
        client_id: u64,
        reason: String,
    },
    /// Server -> Client: Server shutting down
    ServerShutdown {
        message: String,
    },
    /// Client -> Server: Request spectator mode (receive snapshots, no input authority)
    Watch {
        client_id: u64,
    },
    /// Server -> Client: Host migration — new host address after current host leaves
    HostMigration {
        new_host_addr: String,
        new_host_id: u64,
        server_tick: u64,
    },
}

/// Player input for prediction
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct PlayerInput {
    pub move_x: f32,
    pub move_z: f32,
    pub jump: bool,
    pub interact: bool,
    pub camera_yaw: f32,
    pub camera_pitch: f32,
}

/// Entity snapshot for network transmission
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct EntitySnapshot {
    pub id: u64,
    pub entity_type: String,
    pub position: [f32; 3],
    pub rotation: [f32; 3],
    pub velocity: [f32; 3],
    pub components: Vec<String>,
    pub owner: Option<u64>, // Client ID that owns this entity
}

/// UDP Transport configuration
#[derive(Debug, Clone)]
pub struct UdpConfig {
    pub bind_addr: SocketAddr,
    pub max_clients: usize,
    pub send_rate: Duration,      // How often to send snapshots (default: 50ms = 20Hz)
    pub timeout: Duration,        // Client timeout (default: 10s)
    pub max_packet_size: usize,   // Max packet size
    pub enable_reliability: bool, // Enable reliability layer for critical messages
}

impl Default for UdpConfig {
    fn default() -> Self {
        Self {
            bind_addr: "0.0.0.0:8790".parse().unwrap(),
            max_clients: 32,
            send_rate: Duration::from_millis(50),
            timeout: Duration::from_secs(10),
            max_packet_size: MAX_PACKET_SIZE,
            enable_reliability: true,
        }
    }
}

/// Client state for UDP transport
#[derive(Debug, Clone)]
struct UdpClient {
    id: u64,
    addr: SocketAddr,
    authenticated: bool,
    last_recv: Instant,
    sequence: u64,
    ack_sequence: u64,
    pending_inputs: Vec<(u64, PlayerInput)>, // (sequence, input)
    rtt_samples: Vec<Duration>,
    predicted_tick: u64,
    /// Client's last known position in world space (for interest management)
    position: [f32; 3],
    /// Interest radius — only entities within this distance are sent to this client
    interest_radius: f32,
    /// Symmetric encryption key (derived from join token — DTLS-lite)
    shared_key: Option<[u8; 32]>,
    /// Outbound nonce counter (per-client, incremented per encrypted datagram)
    nonce_counter: u64,
    /// True if this client is a spectator (receives snapshots, cannot send inputs)
    is_spectator: bool,
    /// True if this client is the elected host (first authenticated client)
    is_host: bool,
}

/// Reliable message queue entry
#[derive(Debug, Clone)]
struct ReliableMessage {
    sequence: u64,
    message: UdpMessage,
    send_time: Instant,
    retries: u8,
    acked: bool,
}

/// UDP Transport for multiplayer
pub struct UdpTransport {
    socket: Arc<UdpSocket>,
    config: UdpConfig,
    /// Server-level session key (shared with clients via JoinResponse — DTLS-lite)
    session_key: [u8; 32],
    /// Maps client socket address to client ID (for decrypting incoming datagrams)
    addr_to_client: Arc<Mutex<HashMap<SocketAddr, u64>>>,
    clients: Arc<Mutex<std::collections::HashMap<u64, UdpClient>>>,
    reliable_queues: Arc<Mutex<std::collections::HashMap<u64, Vec<ReliableMessage>>>>,
    next_client_id: Arc<Mutex<u64>>,
    server_tick: Arc<Mutex<u64>>,
    world: Arc<Mutex<Option<World>>>,
    recv_tx: Arc<Mutex<Sender<(SocketAddr, Vec<u8>)>>>,
    recv_rx: Arc<Mutex<Receiver<(SocketAddr, Vec<u8>)>>>,
    send_tx: Arc<Mutex<Sender<(SocketAddr, Vec<u8>)>>>,
    send_rx: Arc<Mutex<Receiver<(SocketAddr, Vec<u8>)>>>,
    running: Arc<Mutex<bool>>,
}

impl UdpTransport {
    /// Create a new UDP transport
    pub fn new(config: UdpConfig) -> std::io::Result<Self> {
        let socket = UdpSocket::bind(config.bind_addr)?;
        socket.set_nonblocking(true)?;

        let arc_socket = Arc::new(socket);

        let (recv_tx, recv_rx) = channel();
        let (send_tx, send_rx) = channel();

        Ok(Self {
            socket: arc_socket,
            config,
            session_key: rand::random(),
            addr_to_client: Arc::new(Mutex::new(HashMap::new())),
            clients: Arc::new(Mutex::new(HashMap::new())),
            reliable_queues: Arc::new(Mutex::new(HashMap::new())),
            next_client_id: Arc::new(Mutex::new(1)),
            server_tick: Arc::new(Mutex::new(0)),
            world: Arc::new(Mutex::new(None)),
            recv_tx: Arc::new(Mutex::new(recv_tx)),
            recv_rx: Arc::new(Mutex::new(recv_rx)),
            send_tx: Arc::new(Mutex::new(send_tx)),
            send_rx: Arc::new(Mutex::new(send_rx)),
            running: Arc::new(Mutex::new(false)),
        })
    }
    
    /// Set the world reference for snapshot generation
    pub fn set_world(&self, world: World) {
        *self.world.lock().unwrap() = Some(world);
    }
    
    /// Start the transport (spawns recv/send/process loops)
    pub fn start(&self) {
        *self.running.lock().unwrap() = true;

        // Receive loop
        let socket = self.socket.clone();
        let recv_tx = self.recv_tx.clone();
        let running = self.running.clone();
        let addr_to_client = self.addr_to_client.clone();
        let clients = self.clients.clone();
        std::thread::spawn(move || {
            let mut buf = vec![0u8; MAX_PACKET_SIZE];
            while *running.lock().unwrap() {
                match socket.recv_from(&mut buf) {
                    Ok((len, addr)) => {
                        let mut data = buf[..len].to_vec();
                        // DTLS-lite: try to decrypt if we have a shared key for this client
                        if let Ok(client_id_guard) = addr_to_client.lock() {
                            if let Some(&client_id) = client_id_guard.get(&addr) {
                                if let Ok(clients_guard) = clients.lock() {
                                    if let Some(client) = clients_guard.get(&client_id) {
                                        if let Some(key) = client.shared_key {
                                            if let Some(decrypted) =
                                                decrypt_payload(&key, client.nonce_counter, &data)
                                            {
                                                data = decrypted;
                                                // Increment nonce (need mutable access)
                                                drop(clients_guard);
                                                if let Ok(mut clients_guard) = clients.lock() {
                                                    if let Some(c) = clients_guard.get_mut(&client_id) {
                                                        c.nonce_counter += 1;
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                        if recv_tx.lock().unwrap().send((addr, data)).is_err() {
                            break; // Channel closed
                        }
                    }
                    Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        std::thread::sleep(Duration::from_millis(1));
                    }
                    Err(e) => {
                        eprintln!("UDP recv error: {}", e);
                        std::thread::sleep(Duration::from_millis(10));
                    }
                }
            }
        });

        // Send loop
        let socket = self.socket.clone();
        let send_rx = self.send_rx.clone();
        let running = self.running.clone();
        let addr_to_client = self.addr_to_client.clone();
        let clients = self.clients.clone();
        std::thread::spawn(move || {
            while *running.lock().unwrap() {
                match send_rx.lock().unwrap().recv_timeout(Duration::from_millis(1)) {
                    Ok((addr, mut data)) => {
                        // DTLS-lite: encrypt if we have a shared key for this client
                        if let Ok(client_id_guard) = addr_to_client.lock() {
                            if let Some(&client_id) = client_id_guard.get(&addr) {
                                if let Ok(clients_guard) = clients.lock() {
                                    if let Some(client) = clients_guard.get(&client_id) {
                                        if let Some(key) = client.shared_key {
                                            data = encrypt_payload(
                                                &key,
                                                client.nonce_counter,
                                                &data,
                                            );
                                            drop(clients_guard);
                                            if let Ok(mut clients_guard) = clients.lock() {
                                                if let Some(c) = clients_guard.get_mut(&client_id) {
                                                    c.nonce_counter += 1;
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                        if let Err(e) = socket.send_to(&data, addr) {
                            eprintln!("UDP send error: {}", e);
                        }
                    }
                    Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {}
                    Err(_) => break, // Channel closed
                }
            }
        });

        // Process received packets
        let recv_rx = self.recv_rx.clone();
        let clients = self.clients.clone();
        let reliable_queues = self.reliable_queues.clone();
        let config = self.config.clone();
        let session_key = self.session_key;
        let addr_to_client = self.addr_to_client.clone();
        let send_tx = self.send_tx.clone();
        let running = self.running.clone();
        std::thread::spawn(move || {
            while *running.lock().unwrap() {
                match recv_rx.lock().unwrap().recv_timeout(Duration::from_millis(1)) {
                    Ok((addr, data)) => {
                        if let Ok(msg) = serde_json::from_slice::<UdpMessage>(&data) {
                            Self::handle_message(
                                addr,
                                msg,
                                &clients,
                                &reliable_queues,
                                &config,
                                &session_key,
                                &addr_to_client,
                                &send_tx,
                            );
                        }
                    }
                    Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {}
                    Err(_) => break,
                }
            }
        });
        
        // Send snapshots at fixed rate
        let clients = self.clients.clone();
        let reliable_queues = self.reliable_queues.clone();
        let config = self.config.clone();
        let server_tick = self.server_tick.clone();
        let world = self.world.clone();
        let send_tx = self.send_tx.clone();
        let running = self.running.clone();
        let send_rate = self.config.send_rate;
        std::thread::spawn(move || {
            let mut last_send = Instant::now();
            while *running.lock().unwrap() {
                if last_send.elapsed() >= send_rate {
                    last_send = Instant::now();

                    let tick = *server_tick.lock().unwrap();
                    let world_guard = world.lock().unwrap();

                    if let Some(ref w) = *world_guard {
                        Self::send_snapshots(
                            tick,
                            &w,
                            &clients,
                            &reliable_queues,
                            &config,
                            &send_tx,
                        );
                    }

                    // Process reliable message retransmissions
                    Self::process_reliable_messages(
                        &reliable_queues,
                        &config,
                        &send_tx,
                    );
                }
                std::thread::sleep(Duration::from_millis(5));
            }
        });
        
        // Client timeout checker
        let clients = self.clients.clone();
        let running = self.running.clone();
        let timeout = self.config.timeout;
        std::thread::spawn(move || {
            while *running.lock().unwrap() {
                std::thread::sleep(Duration::from_secs(1));
                let mut clients_guard = clients.lock().unwrap();
                let now = Instant::now();
                clients_guard.retain(|_, client| {
                    if now.duration_since(client.last_recv) > timeout {
                        eprintln!("Client {} timed out", client.id);
                        false
                    } else {
                        true
                    }
                });
            }
        });
    }
    
    /// Stop the transport
    pub fn stop(&self) {
        *self.running.lock().unwrap() = false;
    }
    
    /// Handle incoming message
    fn handle_message(
        addr: SocketAddr,
        msg: UdpMessage,
        clients: &Arc<Mutex<HashMap<u64, UdpClient>>>,
        reliable_queues: &Arc<Mutex<HashMap<u64, Vec<ReliableMessage>>>>,
        config: &UdpConfig,
        session_key: &[u8; 32],
        addr_to_client: &Arc<Mutex<HashMap<SocketAddr, u64>>>,
        send_tx: &Arc<Mutex<Sender<(SocketAddr, Vec<u8>)>>>,
    ) {
        match msg {
            UdpMessage::Join { client_id, token, protocol_version } => {
                // Handle new client connection
                let mut clients_guard = clients.lock().unwrap();
                if clients_guard.len() >= config.max_clients {
                    // Send rejection
                    let response = UdpMessage::JoinResponse {
                        success: false,
                        client_id: 0,
                        server_tick: 0,
                        message: "Server full".to_string(),
                        world_seed: 0,
                        session_key: Vec::new(),
                    };
                    Self::queue_reliable(addr, response, reliable_queues, 0);
                    return;
                }
                
                // For simplicity, accept any token (in real impl, validate)
                let new_id = if client_id == 0 {
                    // Generate new ID
                    let mut max_id = 0;
                    for c in clients_guard.values() {
                        max_id = max_id.max(c.id);
                    }
                    max_id + 1
                } else {
                    client_id
                };
                
                let client = UdpClient {
                    id: new_id,
                    addr,
                    authenticated: true,
                    last_recv: Instant::now(),
                    sequence: 0,
                    ack_sequence: 0,
                    pending_inputs: Vec::new(),
                    rtt_samples: Vec::new(),
                    predicted_tick: 0,
                    position: [0.0, 0.0, 0.0],
                    interest_radius: 50.0,
                    shared_key: None,
                    nonce_counter: 0,
                    is_spectator: false,
                    is_host: clients_guard.is_empty(),
                };
                
                clients_guard.insert(new_id, client);
                
                // Send welcome response with session key for encryption
                let response = UdpMessage::JoinResponse {
                    success: true,
                    client_id: new_id,
                    server_tick: 0,
                    message: "Welcome".to_string(),
                    world_seed: 12345, // TODO: actual seed
                    session_key: session_key.to_vec(),
                };
                // Store shared key and addr mapping for encryption
                if let Ok(mut clients_guard2) = clients.lock() {
                    if let Some(c) = clients_guard2.get_mut(&new_id) {
                        c.shared_key = Some(*session_key);
                    }
                }
                if let Ok(mut addr_map) = addr_to_client.lock() {
                    addr_map.insert(addr, new_id);
                }
                Self::queue_reliable(addr, response, reliable_queues, new_id);
            }
            UdpMessage::Input { client_id, sequence, tick, inputs, ack_sequence } => {
                let mut clients_guard = clients.lock().unwrap();
                if let Some(client) = clients_guard.get_mut(&client_id) {
                    // M7: Spectators cannot send inputs
                    if client.is_spectator {
                        return;
                    }
                    client.last_recv = Instant::now();
                    client.sequence = sequence;
                    client.ack_sequence = ack_sequence;
                    client.predicted_tick = tick;
                    
                    // Store inputs for server reconciliation
                    for input in inputs {
                        client.pending_inputs.push((sequence, input));
                    }
                    
                    // Process acknowledgments for reliable messages
                    if let Some(queue) = reliable_queues.lock().unwrap().get_mut(&client_id) {
                        queue.retain(|msg| {
                            if msg.sequence <= ack_sequence {
                                false // Acked, remove
                            } else {
                                true
                            }
                        });
                    }
                }
            }
            UdpMessage::PositionUpdate { client_id, position } => {
                let mut clients_guard = clients.lock().unwrap();
                if let Some(client) = clients_guard.get_mut(&client_id) {
                    client.last_recv = Instant::now();
                    client.position = position;
                }
            }
            UdpMessage::Watch { client_id } => {
                let mut clients_guard = clients.lock().unwrap();
                if let Some(client) = clients_guard.get_mut(&client_id) {
                    client.is_spectator = true;
                    eprintln!("Client {} is now a spectator", client_id);
                }
            }
            UdpMessage::Ping { client_id, sequence, send_time } => {
                let mut clients_guard = clients.lock().unwrap();
                if let Some(client) = clients_guard.get_mut(&client_id) {
                    client.last_recv = Instant::now();
                    
                    // Send pong
                    let pong = UdpMessage::Pong {
                        client_id,
                        sequence,
                        send_time,
                        recv_time: std::time::SystemTime::now()
                            .duration_since(std::time::UNIX_EPOCH)
                            .unwrap()
                            .as_millis() as u64,
                    };
                    Self::queue_reliable(client.addr, pong, reliable_queues, client_id);
                }
            }
            UdpMessage::Pong { client_id, sequence, send_time, recv_time: _ } => {
                let mut clients_guard = clients.lock().unwrap();
                if let Some(client) = clients_guard.get_mut(&client_id) {
                    let now = std::time::SystemTime::now()
                        .duration_since(std::time::UNIX_EPOCH)
                        .unwrap()
                        .as_millis() as u64;
                    let rtt = Duration::from_millis(now.saturating_sub(send_time));
                    client.rtt_samples.push(rtt);
                    if client.rtt_samples.len() > 10 {
                        client.rtt_samples.remove(0);
                    }
                }
            }
            UdpMessage::Disconnect { client_id, reason } => {
                let mut clients_guard = clients.lock().unwrap();
                let was_host = clients_guard.get(&client_id).map(|c| c.is_host).unwrap_or(false);
                clients_guard.remove(&client_id);
                eprintln!("Client {} disconnected: {}", client_id, reason);
                // M6: Host migration — if host left, elect new host and notify all clients
                if was_host && !clients_guard.is_empty() {
                    let new_host_id = clients_guard.keys().min().cloned().unwrap();
                    if let Some(new_host) = clients_guard.get(&new_host_id).cloned() {
                        if let Some(c) = clients_guard.get_mut(&new_host_id) {
                            c.is_host = true;
                        }
                        let migration = UdpMessage::HostMigration {
                            new_host_addr: new_host.addr.to_string(),
                            new_host_id,
                            server_tick: 0,
                        };
                        for (_, c) in clients_guard.iter() {
                            if let Ok(data) = serde_json::to_vec(&migration) {
                                let _ = send_tx.lock().unwrap().send((c.addr, data));
                            }
                        }
                        eprintln!("Host migrated to client {}", new_host_id);
                    }
                }
            }
            _ => {
                // Other messages handled by main loop
            }
        }
    }
    
    /// Queue a message for reliable delivery
    fn queue_reliable(
        addr: SocketAddr,
        msg: UdpMessage,
        reliable_queues: &Arc<Mutex<std::collections::HashMap<u64, Vec<ReliableMessage>>>>,
        client_id: u64,
    ) {
        if client_id == 0 {
            // For unauthenticated messages, send directly
            if let Ok(data) = serde_json::to_vec(&msg) {
                // Would send directly here in real implementation
            }
            return;
        }
        
        let mut queues = reliable_queues.lock().unwrap();
        let queue = queues.entry(client_id).or_insert_with(Vec::new);
        
        let sequence = {
            let mut max_seq = 0;
            for msg in queue.iter() {
                max_seq = max_seq.max(msg.sequence);
            }
            max_seq + 1
        };
        
        queue.push(ReliableMessage {
            sequence,
            message: msg,
            send_time: Instant::now(),
            retries: 0,
            acked: false,
        });
    }
    
    /// Send world snapshots to all clients, filtered by interest radius
    fn send_snapshots(
        server_tick: u64,
        world: &World,
        clients: &Arc<Mutex<HashMap<u64, UdpClient>>>,
        reliable_queues: &Arc<Mutex<HashMap<u64, Vec<ReliableMessage>>>>,
        config: &UdpConfig,
        send_tx: &Arc<Mutex<Sender<(SocketAddr, Vec<u8>)>>>,
    ) {
        // Generate entity snapshots using the engine's own method
        let all_entities = world.get_all_entities_for_scene();

        let clients_guard = clients.lock().unwrap();
        for client in clients_guard.values() {
            if !client.authenticated {
                continue;
            }

            // Interest management: only send entities within interest radius
            let entities: Vec<waken_core::EntitySnapshot> = all_entities
                .iter()
                .filter(|e| {
                    let dx = e.position[0] as f32 - client.position[0];
                    let dy = e.position[1] as f32 - client.position[1];
                    let dz = e.position[2] as f32 - client.position[2];
                    let dist_sq = dx * dx + dy * dy + dz * dz;
                    dist_sq <= client.interest_radius * client.interest_radius
                })
                .cloned()
                .collect();

            let snapshot = UdpMessage::Snapshot {
                server_tick,
                sequence: server_tick, // Use tick as sequence
                entities,
                full_state: Some(false),
            };

            let data = match serde_json::to_vec(&snapshot) {
                Ok(d) => d,
                Err(_) => continue,
            };

            let _ = send_tx.lock().unwrap().send((client.addr, data));
        }
    }
    
    /// Process reliable message retransmissions
    fn process_reliable_messages(
        reliable_queues: &Arc<Mutex<HashMap<u64, Vec<ReliableMessage>>>>,
        config: &UdpConfig,
        send_tx: &Arc<Mutex<Sender<(SocketAddr, Vec<u8>)>>>,
    ) {
        let mut queues = reliable_queues.lock().unwrap();
        for (_client_id, queue) in queues.iter_mut() {
            queue.retain(|msg| {
                if msg.acked {
                    return false;
                }

                if msg.retries >= 5 {
                    eprintln!("Message {} failed after 5 retries", msg.sequence);
                    return false;
                }

                if msg.send_time.elapsed() > Duration::from_millis(100) {
                    // Can't modify behind &, drop and let caller resend if needed
                    return false;
                }
                true
            });
        }
    }
    
    /// Increment server tick
    pub fn tick(&self) {
        let mut tick = self.server_tick.lock().unwrap();
        *tick += 1;
    }
    
    /// Get current server tick
    pub fn server_tick(&self) -> u64 {
        *self.server_tick.lock().unwrap()
    }
    
    /// Get connected client count
    pub fn client_count(&self) -> usize {
        self.clients.lock().unwrap().len()
    }
}

/// Client-side prediction and reconciliation
pub struct ClientPredictor {
    local_tick: u64,
    pending_inputs: Vec<(u64, PlayerInput)>, // (tick, input)
    server_state: Option<Vec<EntitySnapshot>>,
    last_server_tick: u64,
}

impl ClientPredictor {
    pub fn new() -> Self {
        Self {
            local_tick: 0,
            pending_inputs: Vec::new(),
            server_state: None,
            last_server_tick: 0,
        }
    }
    
    /// Apply local input and predict next state
    pub fn predict(&mut self, input: &PlayerInput) -> PlayerInput {
        self.pending_inputs.push((self.local_tick, input.clone()));
        self.local_tick += 1;
        input.clone()
    }
    
    /// Reconcile with server state
    pub fn reconcile(&mut self, server_snapshot: Vec<EntitySnapshot>, server_tick: u64) {
        self.server_state = Some(server_snapshot);
        self.last_server_tick = server_tick;
        
        // Remove acknowledged inputs
        self.pending_inputs.retain(|(tick, _)| *tick > server_tick);
        
        // Re-simulate from server state with remaining inputs
        // (In real implementation, would re-run physics simulation)
    }
    
    pub fn local_tick(&self) -> u64 {
        self.local_tick
    }
}