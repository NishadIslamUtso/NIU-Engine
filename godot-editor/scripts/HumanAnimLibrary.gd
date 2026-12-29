extends RefCounted
class_name HumanAnimLibrary

# Anatomically accurate, hierarchical parent-local hinge humanoid AnimationLibrary (14 looping clips).
#
# Key guarantees (fixes backwards knees/elbows & double-rotation permanently):
# 1. TRUE forward axis detected from Foot_end - Foot (Quaternius = -Y, Mixamo/MetaHuman = +Z).
# 2. UpperLeg / UpperArm rotate strictly in skeleton space relative to their REST pose.
# 3. LowerLeg (knee) & LowerArm (elbow) apply PURE LOCAL HINGE rotations ONLY around the
#    detected anatomical knee/elbow axis — ZERO world-space double-rotation on top of parents!
#    - Knees bend STRICTLY BACKWARD (0 deg straight .. 82 deg flexed back).
#    - Elbows bend STRICTLY FORWARD (10 deg relaxed .. 88 deg flexed forward).

const CLIP_NAMES := [
	"Idle", "Walk", "Run", "Work", "Farm", "CutWood", "Cook",
	"Eat", "Sit", "Talk", "Carry", "Build", "Fight", "Sleep",
]

const UAL_PATH := "res://assets/3d/ual_godot_standard.glb"
const UAL_ONE_SHOT_CLIPS := {
	"Death01": true, "Jump_Start": true, "Jump_Land": true,
	"Sitting_Enter": true, "Sitting_Exit": true,
	"Spell_Simple_Enter": true, "Spell_Simple_Exit": true,
	"Hit_Chest": true, "Hit_Head": true, "Roll": true, "Roll_RM": true,
	"Pistol_Reload": true, "Pistol_Shoot": true, "Punch_Enter": true,
}
const UAL_TO_KEY := {
	"DEF-hips": "hips",
	"DEF-spine.001": "abdomen",
	"DEF-spine.002": "spine",
	"DEF-spine.003": "chest",
	"DEF-neck": "neck",
	"DEF-head": "head",
	"DEF-shoulder.L": "l_shoulder",
	"DEF-shoulder.R": "r_shoulder",
	"DEF-upper_arm.L": "l_arm",
	"DEF-upper_arm.R": "r_arm",
	"DEF-forearm.L": "l_fore",
	"DEF-forearm.R": "r_fore",
	"DEF-hand.L": "l_hand",
	"DEF-hand.R": "r_hand",
	"DEF-thigh.L": "l_thigh",
	"DEF-thigh.R": "r_thigh",
	"DEF-shin.L": "l_shin",
	"DEF-shin.R": "r_shin",
	"DEF-foot.L": "l_foot",
	"DEF-foot.R": "r_foot",
}

static var _ual_cache: Dictionary = {}

static var _patterns := {
	"hips": ["hips", "pelvis", "root"],
	"abdomen": ["abdomen", "spine1", "spine.001"],
	"spine": ["torso", "spine2", "spine.002", "spine"],
	"chest": ["chest", "upperchest", "spine3", "spine.003"],
	"neck": ["neck"],
	"head": ["head", "neck"],
	"l_shoulder": ["shoulder.l", "leftshoulder", "clavicle.l"],
	"r_shoulder": ["shoulder.r", "rightshoulder", "clavicle.r"],
	"l_arm": ["upperarm.l", "upper_arm.l", "leftarm", "l_upperarm", "shoulder.l"],
	"r_arm": ["upperarm.r", "upper_arm.r", "rightarm", "r_upperarm", "shoulder.r"],
	"l_fore": ["lowerarm.l", "forearm.l", "leftforearm", "l_forearm"],
	"r_fore": ["lowerarm.r", "forearm.r", "rightforearm", "r_forearm"],
	"l_hand": ["hand.l", "lefthand", "wrist.l"],
	"r_hand": ["hand.r", "righthand", "wrist.r"],
	"l_thigh": ["upperleg.l", "thigh.l", "leftupleg", "l_thigh"],
	"r_thigh": ["upperleg.r", "thigh.r", "rightupleg", "r_thigh"],
	"l_shin": ["lowerleg.l", "shin.l", "calf.l", "leftleg"],
	"r_shin": ["lowerleg.r", "shin.r", "calf.r", "rightleg"],
	"l_foot": ["foot.l", "leftfoot", "ankle.l"],
	"r_foot": ["foot.r", "rightfoot", "ankle.r"],
	"l_toe": ["foot.l_end", "toe.l", "lefttoebase", "toebase.l"],
	"r_toe": ["foot.r_end", "toe.r", "righttoebase", "toebase.r"],
}

static func detect_rig(sk: Skeleton3D) -> Dictionary:
	var bone_idx: Dictionary = {}
	var rest_rot: Dictionary = {}
	var global_basis: Dictionary = {}
	var bone_names: Array[String] = []
	for i in range(sk.get_bone_count()):
		bone_names.append(sk.get_bone_name(i).to_lower())
	# Exact match pass first, then substring priority pass so "foot.l" never grabs "foot.l_end"!
	for key in _patterns.keys():
		var matched := false
		for pat in _patterns[key]:
			if matched:
				break
			for i in range(bone_names.size()):
				if bone_names[i] == pat:
					bone_idx[key] = i
					rest_rot[key] = sk.get_bone_rest(i).basis.get_rotation_quaternion().normalized()
					global_basis[key] = sk.get_bone_global_rest(i).basis.orthonormalized()
					matched = true
					break
		if not matched:
			for pat in _patterns[key]:
				if matched:
					break
				for i in range(bone_names.size()):
					if bone_names[i].contains(pat):
						bone_idx[key] = i
						rest_rot[key] = sk.get_bone_rest(i).basis.get_rotation_quaternion().normalized()
						global_basis[key] = sk.get_bone_global_rest(i).basis.orthonormalized()
						matched = true
						break

	var rig_up := Vector3.UP
	var rig_left := Vector3.LEFT
	if bone_idx.has("head") and bone_idx.has("hips"):
		var u := sk.get_bone_global_rest(int(bone_idx["head"])).origin - sk.get_bone_global_rest(int(bone_idx["hips"])).origin
		if u.length_squared() > 1e-10:
			rig_up = u.normalized()
	if bone_idx.has("l_arm") and bone_idx.has("r_arm"):
		var s := sk.get_bone_global_rest(int(bone_idx["l_arm"])).origin - sk.get_bone_global_rest(int(bone_idx["r_arm"])).origin
		if s.length_squared() > 1e-10:
			rig_left = s.normalized()

	# TRUE forward axis from Foot_end - Foot (works for Quaternius -Y, Mixamo +Z, MetaHuman!)
	var rig_fwd := Vector3.ZERO
	if bone_idx.has("l_foot") and bone_idx.has("l_toe"):
		var f := sk.get_bone_global_rest(int(bone_idx["l_toe"])).origin - sk.get_bone_global_rest(int(bone_idx["l_foot"])).origin
		f = f - rig_up * f.dot(rig_up)
		if f.length_squared() > 1e-10:
			rig_fwd = f.normalized()
	elif bone_idx.has("r_foot") and bone_idx.has("r_toe"):
		var f2 := sk.get_bone_global_rest(int(bone_idx["r_toe"])).origin - sk.get_bone_global_rest(int(bone_idx["r_foot"])).origin
		f2 = f2 - rig_up * f2.dot(rig_up)
		if f2.length_squared() > 1e-10:
			rig_fwd = f2.normalized()
	if rig_fwd.length_squared() < 0.25:
		rig_fwd = rig_left.cross(rig_up).normalized()
		if rig_fwd.length_squared() < 0.25:
			rig_fwd = Vector3.BACK
	# Re-orthogonalize rig_left = rig_up x rig_fwd (or negate to match arm side)
	var orth_left := rig_up.cross(rig_fwd).normalized()
	if orth_left.dot(rig_left) < 0.0:
		orth_left = -orth_left
	rig_left = orth_left

	# Signed rotation angle around rig_left that swings (-rig_up) TOWARD (+rig_fwd)!
	var fwd_sign := 1.0 if rig_left.cross(-rig_up).dot(rig_fwd) >= 0.0 else -1.0

	# Rest arm direction in skeleton space (used ONLY to drop T-pose arms straight down once!)
	var rest_dir: Dictionary = {}
	for pair in [["l_arm", "l_fore"], ["r_arm", "r_fore"]]:
		var ak: String = pair[0]
		var fk: String = pair[1]
		if bone_idx.has(ak) and bone_idx.has(fk):
			var d := sk.get_bone_global_rest(int(bone_idx[fk])).origin - sk.get_bone_global_rest(int(bone_idx[ak])).origin
			if d.length_squared() > 1e-10:
				rest_dir[ak] = d.normalized()

	# Base quaternion putting each UpperArm straight down at rest side (-rig_up +- rig_left*0.12)
	var arm_down_q: Dictionary = {}
	var arm_drop_q: Dictionary = {}
	for side_pair in [["l_arm", 1.0], ["r_arm", -1.0]]:
		var ak: String = side_pair[0]
		var sgn: float = side_pair[1]
		if bone_idx.has(ak) and rest_dir.has(ak):
			var cur_d: Vector3 = rest_dir[ak]
			var tgt_d := (-rig_up * 0.985 + rig_left * (0.14 * sgn)).normalized()
			var dot := clampf(cur_d.dot(tgt_d), -0.9999, 0.9999)
			var ax := cur_d.cross(tgt_d)
			var q_drop := Quaternion(ax.normalized(), acos(dot)) if ax.length_squared() > 1e-6 else Quaternion.IDENTITY
			arm_drop_q[ak] = q_drop
			var gb: Basis = global_basis[ak]
			var lm := gb.inverse() * Basis(q_drop) * gb
			arm_down_q[ak] = (rest_rot[ak] * lm.get_rotation_quaternion()).normalized()

	var fore_down_basis: Dictionary = {}
	for pair2 in [["l_arm", "l_fore"], ["r_arm", "r_fore"]]:
		var ak2: String = pair2[0]
		var fk2: String = pair2[1]
		if bone_idx.has(ak2) and bone_idx.has(fk2):
			var qd: Quaternion = arm_drop_q.get(ak2, Quaternion.IDENTITY)
			fore_down_basis[fk2] = Basis(qd) * global_basis[fk2]

	return {
		"bone_idx": bone_idx,
		"rest_rot": rest_rot,
		"global_basis": global_basis,
		"arm_down_q": arm_down_q,
		"arm_drop_q": arm_drop_q,
		"fore_down_basis": fore_down_basis,
		"rig_up": rig_up,
		"rig_left": rig_left,
		"rig_fwd": rig_fwd,
		"fwd_sign": fwd_sign,
	}

# Pure anatomical hinge rotation in a bone's REST local frame around a skeleton-space axis.
# Applying this to `rest_rot[key]` rotates ONLY that joint cleanly relative to its parent —
# knees NEVER invert and elbows NEVER double-rotate when the upper limb swings!
static func _local_hinge_from_base(base_q: Quaternion, g_basis: Basis, skel_axis: Vector3, angle: float) -> Quaternion:
	if absf(angle) < 0.0005:
		return base_q
	var local_axis := (g_basis.inverse() * skel_axis).normalized()
	return (base_q * Quaternion(local_axis, angle)).normalized()

static func _local_arm_pose(rig: Dictionary, key: String, pitch_rad: float, side_abduct_rad: float) -> Quaternion:
	var q_drop: Quaternion = rig["arm_drop_q"].get(key, Quaternion.IDENTITY)
	var fs: float = rig["fwd_sign"]
	var q_pitch := Quaternion(rig["rig_left"], pitch_rad * fs)
	var abd_sign := 1.0 if rig["rig_fwd"].cross(-rig["rig_up"]).dot(rig["rig_left"]) >= 0.0 else -1.0
	var s_dir := 1.0 if key == "l_arm" else -1.0
	var q_abd := Quaternion(rig["rig_fwd"], side_abduct_rad * s_dir * abd_sign)
	var q_total := (q_pitch * q_abd * q_drop).normalized()
	var gb: Basis = rig["global_basis"][key]
	var lm := gb.inverse() * Basis(q_total) * gb
	return (rig["rest_rot"][key] * lm.get_rotation_quaternion()).normalized()

static func _key_track(anim: Animation, tracks: Dictionary, sk: Skeleton3D, sk_path: String, key: String, t: float, q: Quaternion) -> void:
	var bidx: Dictionary = tracks["bone_idx"]
	if not bidx.has(key):
		return
	var tr: int
	if tracks["map"].has(key):
		tr = int(tracks["map"][key])
	else:
		tr = anim.add_track(Animation.TYPE_ROTATION_3D)
		var bn := sk.get_bone_name(int(bidx[key]))
		anim.track_set_path(tr, NodePath("%s:%s" % [sk_path, bn]))
		anim.track_set_interpolation_type(tr, Animation.INTERPOLATION_LINEAR)
		tracks["map"][key] = tr
	anim.rotation_track_insert_key(tr, t, q)

static func _find_node_by_type(root: Node, want_skel: bool) -> Node:
	if (want_skel and root is Skeleton3D) or (not want_skel and root is AnimationPlayer):
		return root
	for ch in root.get_children():
		var found := _find_node_by_type(ch, want_skel)
		if found != null:
			return found
	return null

static func _load_ual_source() -> Dictionary:
	if not _ual_cache.is_empty():
		return _ual_cache
	if not ResourceLoader.exists(UAL_PATH):
		return {}
	var packed := load(UAL_PATH) as PackedScene
	if packed == null:
		return {}
	var inst := packed.instantiate()
	if inst == null:
		return {}
	var usk := _find_node_by_type(inst, true) as Skeleton3D
	var uap := _find_node_by_type(inst, false) as AnimationPlayer
	if usk == null or uap == null:
		inst.free()
		return {}

	var rest_rot: Dictionary = {}
	var global_basis: Dictionary = {}
	var hips_rest_pos := Vector3.ZERO
	var hips_h := 0.85
	var u_hips := usk.find_bone("DEF-hips")
	var u_foot := usk.find_bone("DEF-foot.L")
	if u_hips >= 0:
		hips_rest_pos = usk.get_bone_rest(u_hips).origin
		if u_foot >= 0:
			hips_h = maxf(0.1, usk.get_bone_global_rest(u_hips).origin.y - usk.get_bone_global_rest(u_foot).origin.y)
	for ub in UAL_TO_KEY.keys():
		var bi := usk.find_bone(ub)
		if bi >= 0:
			rest_rot[ub] = usk.get_bone_rest(bi).basis.get_rotation_quaternion().normalized()
			global_basis[ub] = usk.get_bone_global_rest(bi).basis.orthonormalized()

	var anims: Dictionary = {}
	for cn in uap.get_animation_list():
		var s := str(cn)
		if s == "RESET" or s == "A_TPose":
			continue
		var a := uap.get_animation(cn)
		if a == null:
			continue
		var rot_tracks: Dictionary = {}
		var hips_pos_times: Array[float] = []
		var hips_pos_vals: Array[Vector3] = []
		for ti in range(a.get_track_count()):
			var tp := str(a.track_get_path(ti))
			var col := tp.rfind(":")
			if col < 0:
				continue
			var bname := tp.substr(col + 1)
			var ttype := a.track_get_type(ti)
			if ttype == Animation.TYPE_ROTATION_3D and UAL_TO_KEY.has(bname):
				var kc := a.track_get_key_count(ti)
				var ts: Array[float] = []
				var qs: Array[Quaternion] = []
				for ki in range(kc):
					ts.append(a.track_get_key_time(ti, ki))
					qs.append((a.track_get_key_value(ti, ki) as Quaternion).normalized())
				rot_tracks[bname] = {"times": ts, "quats": qs}
			elif ttype == Animation.TYPE_POSITION_3D and bname == "DEF-hips":
				var kc2 := a.track_get_key_count(ti)
				for ki in range(kc2):
					hips_pos_times.append(a.track_get_key_time(ti, ki))
					hips_pos_vals.append(a.track_get_key_value(ti, ki) as Vector3)
		anims[s] = {
			"length": a.length,
			"rot_tracks": rot_tracks,
			"hips_pos_times": hips_pos_times,
			"hips_pos_vals": hips_pos_vals,
		}
	inst.free()
	_ual_cache = {
		"rest_rot": rest_rot,
		"global_basis": global_basis,
		"hips_rest_pos": hips_rest_pos,
		"hips_h": hips_h,
		"b_src": Basis(Vector3.RIGHT, Vector3.UP, Vector3.BACK),
		"anims": anims,
	}
	return _ual_cache

static func build_ual_retargeted_library(sk: Skeleton3D, sk_path: String, rig: Dictionary) -> AnimationLibrary:
	var ual := _load_ual_source()
	if ual.is_empty():
		return null
	var bidx: Dictionary = rig["bone_idx"]
	if not bidx.has("hips") or not bidx.has("l_arm") or not bidx.has("l_thigh"):
		return null

	var r_left: Vector3 = (rig["rig_left"] as Vector3).normalized()
	var r_up: Vector3 = (rig["rig_up"] as Vector3).normalized()
	var r_fwd: Vector3 = (rig["rig_fwd"] as Vector3).normalized()
	var b_dst := Basis(r_left, r_up, r_fwd)
	if b_dst.determinant() < 0.0:
		b_dst = Basis(-r_left, r_up, r_fwd)
	b_dst = b_dst.orthonormalized()
	var b_src: Basis = ual["b_src"]
	var c_mat := (b_dst * b_src.inverse()).orthonormalized()
	var c_inv := c_mat.inverse()

	var u_rest: Dictionary = ual["rest_rot"]
	var u_gb: Dictionary = ual["global_basis"]
	var t_rest: Dictionary = rig["rest_rot"]
	var t_gb: Dictionary = rig["global_basis"]

	# Precompute exact per-bone similarity conjugation matrices once for all 45 clips
	var bone_maps: Dictionary = {}
	for ub in UAL_TO_KEY.keys():
		var t_key: String = UAL_TO_KEY[ub]
		if not bidx.has(t_key) or not u_gb.has(ub) or not t_gb.has(t_key):
			continue
		var gu: Basis = u_gb[ub]
		var gt: Basis = t_gb[t_key]
		bone_maps[ub] = {
			"t_key": t_key,
			"t_name": sk.get_bone_name(int(bidx[t_key])),
			"m_left": gt.inverse() * c_mat * gu,
			"m_right": gu.inverse() * c_inv * gt,
			"qu_rest_inv": (u_rest[ub] as Quaternion).inverse(),
			"qt_rest": t_rest[t_key] as Quaternion,
		}

	var t_hips_idx := int(bidx["hips"])
	var t_hips_rest_pos: Vector3 = sk.get_bone_rest(t_hips_idx).origin
	var t_hips_parent := sk.get_bone_parent(t_hips_idx)
	var t_hips_parent_basis: Basis = sk.get_bone_global_rest(t_hips_parent).basis.orthonormalized() if t_hips_parent >= 0 else Basis.IDENTITY
	var t_hips_parent_inv := t_hips_parent_basis.inverse()
	var t_hips_h := 0.85
	var foot_key := "l_foot" if bidx.has("l_foot") else ("r_foot" if bidx.has("r_foot") else "")
	if not foot_key.is_empty():
		var dh := sk.get_bone_global_rest(t_hips_idx).origin - sk.get_bone_global_rest(int(bidx[foot_key])).origin
		t_hips_h = maxf(0.001, dh.dot(r_up))
	var h_ratio := t_hips_h / maxf(float(ual["hips_h"]), 0.1)
	var u_hips_rest_pos: Vector3 = ual["hips_rest_pos"]

	var lib := AnimationLibrary.new()
	var anims: Dictionary = ual["anims"]
	var sorted_names := anims.keys()
	sorted_names.sort()
	for cn in sorted_names:
		var ad: Dictionary = anims[cn]
		var anim := Animation.new()
		anim.length = maxf(0.05, float(ad["length"]))
		anim.loop_mode = Animation.LOOP_NONE if UAL_ONE_SHOT_CLIPS.has(cn) else Animation.LOOP_LINEAR
		var rtracks: Dictionary = ad["rot_tracks"]
		for ub in rtracks.keys():
			if not bone_maps.has(ub):
				continue
			var bm: Dictionary = bone_maps[ub]
			var tr := anim.add_track(Animation.TYPE_ROTATION_3D)
			anim.track_set_path(tr, NodePath("%s:%s" % [sk_path, String(bm["t_name"])]))
			anim.track_set_interpolation_type(tr, Animation.INTERPOLATION_LINEAR)
			var m_l: Basis = bm["m_left"]
			var m_r: Basis = bm["m_right"]
			var qu_inv: Quaternion = bm["qu_rest_inv"]
			var qt_r: Quaternion = bm["qt_rest"]
			var ts: Array = rtracks[ub]["times"]
			var qs: Array = rtracks[ub]["quats"]
			for ki in range(ts.size()):
				var dq_u := (qu_inv * (qs[ki] as Quaternion)).normalized()
				var r_dst := (m_l * Basis(dq_u) * m_r).orthonormalized()
				var qt := (qt_r * r_dst.get_rotation_quaternion()).normalized()
				anim.rotation_track_insert_key(tr, float(ts[ki]), qt)

		var hpt: Array = ad["hips_pos_times"]
		var hpv: Array = ad["hips_pos_vals"]
		if hpt.size() > 0:
			var ptr := anim.add_track(Animation.TYPE_POSITION_3D)
			anim.track_set_path(ptr, NodePath("%s:%s" % [sk_path, sk.get_bone_name(t_hips_idx)]))
			anim.track_set_interpolation_type(ptr, Animation.INTERPOLATION_LINEAR)
			for ki in range(hpt.size()):
				var dy := ((hpv[ki] as Vector3) - u_hips_rest_pos).y
				var dp_local := t_hips_parent_inv * (r_up * (dy * h_ratio))
				anim.position_track_insert_key(ptr, float(hpt[ki]), t_hips_rest_pos + dp_local)

		lib.add_animation(str(cn), anim)
	return lib

static func build_library(sk: Skeleton3D, sk_path: String, rig: Dictionary) -> AnimationLibrary:
	var ual_lib := build_ual_retargeted_library(sk, sk_path, rig)
	if ual_lib != null and ual_lib.get_animation_list().size() >= 20:
		return ual_lib
	var lib := AnimationLibrary.new()
	var up: Vector3 = rig["rig_up"]
	var left: Vector3 = rig["rig_left"]
	var fs: float = rig["fwd_sign"]
	var bidx: Dictionary = rig["bone_idx"]
	var rrot: Dictionary = rig["rest_rot"]
	var gb: Dictionary = rig["global_basis"]
	var fore_gb: Dictionary = rig["fore_down_basis"]

	for clip_name in CLIP_NAMES:
		var anim := Animation.new()
		var dur := 2.0
		var samples := 9
		match clip_name:
			"Walk": dur = 1.00; samples = 9
			"Run": dur = 0.62; samples = 9
			"Carry": dur = 1.12; samples = 9
			"Work", "Build": dur = 0.96; samples = 9
			"Farm": dur = 1.25; samples = 9
			"CutWood": dur = 1.08; samples = 9
			"Fight": dur = 0.85; samples = 9
			"Cook": dur = 1.80; samples = 9
			"Eat": dur = 2.00; samples = 9
			"Talk": dur = 2.20; samples = 9
			"Idle": dur = 2.80; samples = 7
			"Sit": dur = 2.60; samples = 7
			"Sleep": dur = 3.20; samples = 7
		anim.length = dur
		anim.loop_mode = Animation.LOOP_LINEAR
		var tracks := {"bone_idx": bidx, "map": {}}

		for s in range(samples):
			var u := float(s) / float(samples - 1)
			var t := u * dur
			var ph := u * TAU
			var sn := sin(ph)
			var cs := cos(ph)

			# Positive values follow TRUE human anatomy:
			#   hip_pitch > 0   -> thigh swings FORWARD
			#   knee_flex >= 0  -> shin bends STRICTLY BACKWARD
			#   arm_pitch > 0   -> upper arm swings FORWARD
			#   elbow_flex >= 0 -> forearm bends STRICTLY FORWARD
			var l_hip := 0.0; var r_hip := 0.0
			var l_knee := 0.05; var r_knee := 0.05
			var l_ankle := 0.0; var r_ankle := 0.0
			var l_arm_p := 0.05; var r_arm_p := 0.05
			var l_arm_a := 0.02; var r_arm_a := 0.02
			var l_elb := 0.20; var r_elb := 0.20
			var spine_p := 0.0; var spine_y := 0.0
			var head_p := 0.0; var head_y := 0.0

			match clip_name:
				"Idle":
					var br := sn * 0.025
					spine_p = br
					head_y = sn * 0.09
					l_arm_p = 0.04 + absf(br) * 0.4
					r_arm_p = 0.04 + absf(br) * 0.4
					l_elb = 0.22 + br * 0.6
					r_elb = 0.22 + br * 0.6
				"Walk":
					# Realistic human gait: hip +-26 deg, knee bends BACKWARD 6..52 deg, arms opposite +-22 deg
					spine_p = 0.06
					spine_y = -sn * 0.08
					head_y = sn * 0.05
					l_hip = sn * 0.45
					r_hip = -sn * 0.45
					l_knee = clampf(0.10 + maxf(0.0, -cs) * 0.78 + maxf(0.0, -sn) * 0.12, 0.05, 0.92)
					r_knee = clampf(0.10 + maxf(0.0, cs) * 0.78 + maxf(0.0, sn) * 0.12, 0.05, 0.92)
					l_ankle = -sn * 0.14
					r_ankle = sn * 0.14
					l_arm_p = -sn * 0.38
					r_arm_p = sn * 0.38
					l_elb = clampf(0.22 + maxf(0.0, -sn) * 0.40, 0.18, 0.68)
					r_elb = clampf(0.22 + maxf(0.0, sn) * 0.40, 0.18, 0.68)
				"Run":
					spine_p = 0.22
					spine_y = -sn * 0.14
					l_hip = sn * 0.72
					r_hip = -sn * 0.72
					l_knee = clampf(0.22 + maxf(0.0, -cs) * 1.15, 0.15, 1.38)
					r_knee = clampf(0.22 + maxf(0.0, cs) * 1.15, 0.15, 1.38)
					l_arm_p = -sn * 0.66
					r_arm_p = sn * 0.66
					l_elb = 1.28
					r_elb = 1.28
				"Work", "Build":
					var strike := 0.5 - 0.5 * cs
					spine_p = 0.16 + strike * 0.12
					spine_y = -0.10 + strike * 0.14
					head_p = 0.18
					r_arm_p = 0.42 + (1.0 - strike) * 0.65
					r_arm_a = 0.14
					r_elb = 0.95 - strike * 0.45
					l_arm_p = 0.40
					l_arm_a = 0.12
					l_elb = 0.85
				"Farm":
					spine_p = 0.28 + sn * 0.18
					head_p = 0.22
					l_arm_p = 0.52 + sn * 0.26
					r_arm_p = 0.56 + sn * 0.28
					l_elb = 0.58
					r_elb = 0.55
				"CutWood":
					spine_p = 0.18
					spine_y = sn * 0.32
					r_arm_p = 0.62 + cs * 0.38
					l_arm_p = 0.58 + cs * 0.34
					r_arm_a = 0.22
					l_arm_a = 0.12
					r_elb = 0.78
					l_elb = 0.78
				"Cook":
					spine_p = 0.14
					head_p = 0.20
					r_arm_p = 0.52 + sn * 0.14
					r_arm_a = 0.12 + cs * 0.10
					r_elb = 0.95 + sn * 0.18
					l_arm_p = 0.36
					l_elb = 0.72
				"Eat":
					var lift := maxf(0.0, sn)
					head_p = 0.08 + lift * 0.05
					r_arm_p = 0.34 + lift * 0.52
					r_elb = 0.78 + lift * 0.70
					l_arm_p = 0.10
					l_elb = 0.28
				"Sit":
					spine_p = -0.04 + sn * 0.02
					l_hip = 1.48; r_hip = 1.48
					l_knee = 1.45; r_knee = 1.45
					l_arm_p = 0.30; r_arm_p = 0.30
					l_elb = 0.92; r_elb = 0.92
				"Talk":
					head_y = sn * 0.14
					head_p = sin(ph * 2.0) * 0.06
					r_arm_p = 0.32 + sn * 0.18
					r_arm_a = 0.10 + maxf(0.0, cs) * 0.10
					r_elb = 0.88 + sn * 0.22
					l_arm_p = 0.22 - sn * 0.14
					l_elb = 0.72 + cs * 0.18
				"Carry":
					spine_p = 0.08
					l_hip = sn * 0.35; r_hip = -sn * 0.35
					l_knee = clampf(0.10 + maxf(0.0, -cs) * 0.62, 0.06, 0.75)
					r_knee = clampf(0.10 + maxf(0.0, cs) * 0.62, 0.06, 0.75)
					l_arm_p = 0.52; r_arm_p = 0.52
					l_arm_a = 0.14; r_arm_a = 0.14
					l_elb = 1.18; r_elb = 1.18
				"Fight":
					var punch := maxf(0.0, sn)
					spine_p = 0.14
					spine_y = -0.18 + punch * 0.42
					l_hip = 0.34; r_hip = -0.28
					l_knee = 0.25; r_knee = 0.18
					l_arm_p = 0.62; l_elb = 1.32
					r_arm_p = 0.58 + punch * 0.78
					r_elb = 1.25 - punch * 0.95
				"Sleep":
					spine_p = sn * 0.02
					l_arm_p = 0.06; r_arm_p = 0.06
					l_elb = 0.28; r_elb = 0.28

			# Note anatomical signs:
			#   UpperLeg forward pitch: +l_hip * fs around rig_left
			#   LowerLeg backward flex: -l_knee * fs around rig_left (opposite of thigh forward!)
			#   LowerArm forward flex:  +l_elb * fs around rig_left (same side as upper arm forward!)
			if bidx.has("spine"):
				var q_sp := _local_hinge_from_base(rrot["spine"], gb["spine"], left, spine_p * (-fs))
				q_sp = _local_hinge_from_base(q_sp, gb["spine"], up, spine_y)
				_key_track(anim, tracks, sk, sk_path, "spine", t, q_sp)
			if bidx.has("head"):
				var q_hd := _local_hinge_from_base(rrot["head"], gb["head"], up, head_y)
				q_hd = _local_hinge_from_base(q_hd, gb["head"], left, head_p * (-fs))
				_key_track(anim, tracks, sk, sk_path, "head", t, q_hd)

			if bidx.has("l_thigh"):
				_key_track(anim, tracks, sk, sk_path, "l_thigh", t, _local_hinge_from_base(rrot["l_thigh"], gb["l_thigh"], left, l_hip * fs))
			if bidx.has("r_thigh"):
				_key_track(anim, tracks, sk, sk_path, "r_thigh", t, _local_hinge_from_base(rrot["r_thigh"], gb["r_thigh"], left, r_hip * fs))
			if bidx.has("l_shin"):
				_key_track(anim, tracks, sk, sk_path, "l_shin", t, _local_hinge_from_base(rrot["l_shin"], gb["l_shin"], left, -l_knee * fs))
			if bidx.has("r_shin"):
				_key_track(anim, tracks, sk, sk_path, "r_shin", t, _local_hinge_from_base(rrot["r_shin"], gb["r_shin"], left, -r_knee * fs))
			if bidx.has("l_foot"):
				_key_track(anim, tracks, sk, sk_path, "l_foot", t, _local_hinge_from_base(rrot["l_foot"], gb["l_foot"], left, l_ankle * fs))
			if bidx.has("r_foot"):
				_key_track(anim, tracks, sk, sk_path, "r_foot", t, _local_hinge_from_base(rrot["r_foot"], gb["r_foot"], left, r_ankle * fs))

			if bidx.has("l_arm"):
				_key_track(anim, tracks, sk, sk_path, "l_arm", t, _local_arm_pose(rig, "l_arm", l_arm_p, l_arm_a))
			if bidx.has("r_arm"):
				_key_track(anim, tracks, sk, sk_path, "r_arm", t, _local_arm_pose(rig, "r_arm", r_arm_p, r_arm_a))
			if bidx.has("l_fore"):
				_key_track(anim, tracks, sk, sk_path, "l_fore", t, _local_hinge_from_base(rrot["l_fore"], fore_gb.get("l_fore", gb["l_fore"]), left, l_elb * fs))
			if bidx.has("r_fore"):
				_key_track(anim, tracks, sk, sk_path, "r_fore", t, _local_hinge_from_base(rrot["r_fore"], fore_gb.get("r_fore", gb["r_fore"]), left, r_elb * fs))

		lib.add_animation(clip_name, anim)
	return lib
