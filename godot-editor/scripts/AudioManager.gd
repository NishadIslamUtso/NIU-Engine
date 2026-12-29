extends Node
class_name AudioManager

# Safe procedural ambient soundscape (meadow breeze + distance-modulated river flow)
# Uses AudioStreamGenerator so zero external MP3 dependencies can ever fail to load.

var master_vol: float = 0.55
var wind_vol: float = 0.45
var water_vol: float = 0.60
var muted: bool = false

var _player: AudioStreamPlayer
var _playback: AudioStreamGeneratorPlayback
var _wind_lp: float = 0.0
var _water_lp: float = 0.0
var _water_prox: float = 0.25
var _rng := RandomNumberGenerator.new()

func _ready() -> void:
	_rng.seed = 44711
	if DisplayServer.get_name() == "headless":
		return
	var gen := AudioStreamGenerator.new()
	gen.mix_rate = 22050.0
	gen.buffer_length = 0.18
	_player = AudioStreamPlayer.new()
	_player.name = "AmbientAudioPlayer"
	_player.stream = gen
	_player.volume_db = -12.0
	add_child(_player)
	_player.play()
	_playback = _player.get_stream_playback() as AudioStreamGeneratorPlayback

func set_water_proximity(prox: float) -> void:
	_water_prox = clampf(prox, 0.0, 1.0)

func set_volumes(master: float, wind: float, water: float, is_muted: bool) -> void:
	master_vol = clampf(master, 0.0, 1.0)
	wind_vol = clampf(wind, 0.0, 1.0)
	water_vol = clampf(water, 0.0, 1.0)
	muted = is_muted

func _process(_delta: float) -> void:
	if _playback == null:
		return
	var avail := _playback.get_frames_available()
	if avail <= 0:
		return
	var gain := 0.0 if muted else master_vol * 0.22
	var wg := wind_vol * 0.65
	var rg := water_vol * _water_prox * 0.85
	for _i in range(avail):
		var n1 := _rng.randf() * 2.0 - 1.0
		var n2 := _rng.randf() * 2.0 - 1.0
		_wind_lp += (n1 - _wind_lp) * 0.018
		_water_lp += (n2 - _water_lp) * 0.11
		var sample := (_wind_lp * wg + (_water_lp - _wind_lp * 0.2) * rg) * gain
		_playback.push_frame(Vector2(sample, sample))
