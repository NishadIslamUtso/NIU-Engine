extends RefCounted
class_name CharacterAnimator

const HumanAnimLibrary := preload("res://scripts/HumanAnimLibrary.gd")

static var _lib_cache: Dictionary = {}

var skeleton: Skeleton3D
var anim_player: AnimationPlayer
var is_animal: bool = false
var bone_idx: Dictionary = {}
var clip_list: Array[String] = []
var current_clip: String = ""
var preview_active: bool = false
var preview_clip: String = ""
var preview_speed: float = 1.0
var preview_paused: bool = false
var walk_blend: float = 0.0
var phase_offset: float = 0.0
var hand_l_history: Array[Vector3] = []
var hand_r_history: Array[Vector3] = []
var foot_l_history: Array[Vector3] = []
var foot_r_history: Array[Vector3] = []

static func find_skeleton(root: Node) -> Skeleton3D:
	if root is Skeleton3D:
		return root
	for ch in root.get_children():
		var found := find_skeleton(ch)
		if found != null:
			return found
	return null

static func find_anim_player(root: Node) -> AnimationPlayer:
	if root is AnimationPlayer:
		return root
	for ch in root.get_children():
		var found := find_anim_player(ch)
		if found != null:
			return found
	return null

func bind(root: Node, seed_phase: float, animal_mode: bool = false, cache_key: String = "") -> bool:
	skeleton = find_skeleton(root)
	if skeleton == null:
		return false
	is_animal = animal_mode
	phase_offset = seed_phase

	var existing_ap := find_anim_player(root)
	if existing_ap != null and existing_ap.get_animation_list().size() > 0:
		# Real baked-in glTF animations (ALL 15 animals & fish!)
		anim_player = existing_ap
		clip_list.clear()
		for cn in anim_player.get_animation_list():
			if cn != "RESET":
				clip_list.append(str(cn))
		_start_clip(_pick_animal_idle(), 0.0, 1.0)
		return true

	if animal_mode:
		return false

	# Human rig: build/reuse our real 14-clip baked-in Godot AnimationLibrary!
	var rig := HumanAnimLibrary.detect_rig(skeleton)
	bone_idx = rig["bone_idx"]
	if bone_idx.size() < 4:
		return false

	var ap_host := skeleton.get_parent()
	if ap_host == null:
		ap_host = root
	anim_player = AnimationPlayer.new()
	anim_player.name = "NiuHumanAnimPlayer"
	ap_host.add_child(anim_player)

	var sk_rel_path := str(ap_host.get_path_to(skeleton))
	var lib_key := "%s|%d|%s" % [cache_key, skeleton.get_bone_count(), sk_rel_path]
	var lib: AnimationLibrary
	if _lib_cache.has(lib_key):
		lib = _lib_cache[lib_key]
	else:
		lib = HumanAnimLibrary.build_library(skeleton, sk_rel_path, rig)
		_lib_cache[lib_key] = lib
	anim_player.add_animation_library("", lib)
	clip_list.clear()
	var loaded_names := lib.get_animation_list()
	loaded_names.sort()
	for cn in loaded_names:
		var s := str(cn)
		if s != "RESET":
			clip_list.append(s)

	# Immediately enter Idle at staggered phase so paused villagers stand relaxed & natural!
	_start_clip("Idle", 0.0, 1.0)
	if anim_player.current_animation_length > 0.05:
		anim_player.seek(fmod(seed_phase, anim_player.current_animation_length), true)
	anim_player.pause()
	return true

func _pick_animal_idle() -> String:
	for pref in ["Idle", "Swim", "Eating", "Idle_2"]:
		for cn in clip_list:
			if cn.to_lower().ends_with(pref.to_lower()) or cn.to_lower().contains(pref.to_lower()):
				return cn
	return clip_list[0] if not clip_list.is_empty() else ""

func _pick_animal_move(speed_mps: float) -> String:
	var want_fast := speed_mps > 2.8
	var prefs := ["Gallop", "Run", "Walk", "Swim"] if want_fast else ["Walk", "Swim", "Gallop"]
	for pref in prefs:
		for cn in clip_list:
			if cn.to_lower().contains(pref.to_lower()):
				return cn
	return _pick_animal_idle()

func _pick_first_avail(prefs: Array[String]) -> String:
	if anim_player != null:
		for p in prefs:
			if anim_player.has_animation(p):
				return p
	return "Idle"

func _pick_human_clip(speed_mps: float, activity: String) -> String:
	var act := activity.to_lower()
	if speed_mps > 4.2:
		return _pick_first_avail(["Sprint", "Jog_Fwd", "Run"])
	if speed_mps > 2.4:
		return _pick_first_avail(["Jog_Fwd", "Run", "Walk"])
	if speed_mps > 0.45:
		return _pick_first_avail(["Push", "Carry", "Walk"]) if act.contains("carry") else _pick_first_avail(["Walk", "Jog_Fwd"])
	if act.contains("sleep") or act.contains("rest"): return _pick_first_avail(["Sitting_Idle", "Sleep", "Idle"])
	if act.contains("sit"): return _pick_first_avail(["Sitting_Idle", "Sit", "Idle"])
	if act.contains("fight") or act.contains("attack"): return _pick_first_avail(["Sword_Attack", "Punch_Cross", "Fight"])
	if act.contains("cut_wood") or act.contains("chop"): return _pick_first_avail(["Sword_Attack", "CutWood", "Interact"])
	if act.contains("farm") or act.contains("harvest") or act.contains("herd"): return _pick_first_avail(["Fixing_Kneeling", "Farm", "Interact"])
	if act.contains("build") or act.contains("work") or act.contains("mine") or act.contains("craft"): return _pick_first_avail(["Interact", "Work", "Build"])
	if act.contains("cook") or act.contains("eat"): return _pick_first_avail(["PickUp_Table", "Cook", "Eat", "Interact"])
	if act.contains("social") or act.contains("sell") or act.contains("buy") or act.contains("talk") or act.contains("learn") or act.contains("heal"): return _pick_first_avail(["Idle_Talking", "Talk", "Idle"])
	return _pick_first_avail(["Idle"])

func _start_clip(clip_name: String, blend: float, speed_scale: float) -> void:
	if anim_player == null or clip_name.is_empty() or not anim_player.has_animation(clip_name):
		return
	var anim := anim_player.get_animation(clip_name)
	if anim != null and anim.loop_mode == Animation.LOOP_NONE:
		var low := clip_name.to_lower()
		if not low.contains("death") and not low.contains("attack"):
			anim.loop_mode = Animation.LOOP_LINEAR
	if current_clip != clip_name:
		current_clip = clip_name
		anim_player.play(clip_name, blend, speed_scale)
		if blend == 0.0 and anim_player.current_animation_length > 0.05:
			anim_player.seek(fmod(phase_offset, anim_player.current_animation_length), true)
	else:
		anim_player.speed_scale = speed_scale
		if not anim_player.is_playing() and not preview_paused:
			anim_player.play(clip_name, 0.0, speed_scale)

func set_preview(clip_name: String, speed: float = 1.0, paused: bool = false) -> void:
	preview_active = true
	preview_clip = clip_name
	preview_speed = clampf(speed, 0.05, 3.0)
	preview_paused = paused
	if anim_player != null and anim_player.has_animation(clip_name):
		if current_clip != clip_name:
			current_clip = clip_name
			anim_player.play(clip_name, 0.16, preview_speed)
		anim_player.speed_scale = preview_speed
		if paused:
			anim_player.pause()
		elif not anim_player.is_playing():
			anim_player.play(clip_name, 0.0, preview_speed)

func seek_normalized(t_norm: float) -> void:
	if anim_player == null:
		return
	var dur := anim_player.current_animation_length
	if dur > 0.001:
		anim_player.seek(clampf(t_norm, 0.0, 1.0) * dur, true)

func clear_preview() -> void:
	preview_active = false
	preview_paused = false

func set_culled(culled: bool) -> void:
	if anim_player == null:
		return
	if preview_active:
		anim_player.active = true
		return
	var want_active := not culled
	if anim_player.active != want_active:
		anim_player.active = want_active

func get_anim_info() -> Dictionary:
	var bones: Array[String] = []
	if skeleton != null:
		for i in range(skeleton.get_bone_count()):
			bones.append(skeleton.get_bone_name(i))
	return {
		"bone_count": bones.size(),
		"bones": bones,
		"clips": clip_list,
		"current_clip": current_clip,
		"is_animal": is_animal,
		"pos": anim_player.current_animation_position if anim_player != null else 0.0,
		"len": anim_player.current_animation_length if anim_player != null else 0.0,
	}

func update_pose(delta: float, sim_running: bool, speed_mps: float, activity: String) -> void:
	if anim_player == null:
		return
	if preview_active:
		if not preview_paused:
			anim_player.speed_scale = preview_speed
		return
	if not sim_running:
		walk_blend = 0.0
		if anim_player.is_playing():
			anim_player.pause()
		return

	var target_blend := clampf(speed_mps / 1.4, 0.0, 1.0)
	walk_blend = lerpf(walk_blend, target_blend, 1.0 - exp(-8.0 * delta))

	if is_animal:
		var clip := _pick_animal_move(speed_mps) if speed_mps > 0.35 else _pick_animal_idle()
		var spd := clampf(0.85 + speed_mps * 0.22, 0.75, 1.8) if speed_mps > 0.35 else 1.0
		_start_clip(clip, 0.25, spd)
		return

	var clip := _pick_human_clip(speed_mps, activity)
	var spd := 1.0
	if clip == "Walk" or clip == "Push":
		spd = clampf(0.75 + speed_mps * 0.30, 0.75, 1.65)
	elif clip == "Jog_Fwd" or clip == "Sprint" or clip == "Run":
		spd = clampf(0.85 + speed_mps * 0.14, 0.85, 1.75)
	_start_clip(clip, 0.22, spd)

	_record_rel("l_hand", hand_l_history)
	_record_rel("r_hand", hand_r_history)
	_record_rel("l_foot", foot_l_history)
	_record_rel("r_foot", foot_r_history)

func _record_rel(key: String, hist: Array[Vector3]) -> void:
	if skeleton == null or not bone_idx.has(key):
		return
	var wp := skeleton.global_transform * skeleton.get_bone_global_pose(int(bone_idx[key])).origin
	var rel := wp - skeleton.global_position
	hist.append(rel)
	if hist.size() > 32:
		hist.pop_front()

func max_hand_arc() -> float:
	return maxf(_arc_of(hand_l_history), _arc_of(hand_r_history))

func max_foot_arc() -> float:
	return maxf(_arc_of(foot_l_history), _arc_of(foot_r_history))

static func _arc_of(pts: Array[Vector3]) -> float:
	var best := 0.0
	for i in range(pts.size()):
		for j in range(i + 1, pts.size()):
			best = maxf(best, pts[i].distance_to(pts[j]))
	return best
