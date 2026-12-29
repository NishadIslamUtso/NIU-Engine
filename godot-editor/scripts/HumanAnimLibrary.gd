extends RefCounted
class_name HumanAnimLibrary

# Programmatically builds a real, looping, 14-clip Godot AnimationLibrary keyed
# directly onto ANY humanoid Skeleton3D (auto-adapts to BOTH Z-up Quaternius GLBs
# AND Y-up Mixamo/MetaHuman/Blender GLBs via detected rig_up / rig_left / rig_fwd!).

const CLIP_NAMES := [
	"Idle", "Walk", "Run", "Work", "Farm", "CutWood", "Cook",
	"Eat", "Sit", "Talk", "Carry", "Build", "Fight", "Sleep",
]

static var _patterns := {
	"hips": ["hips", "pelvis", "root"],
	"spine": ["torso", "spine", "chest", "abdomen"],
	"head": ["head", "neck"],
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
}

static func detect_rig(sk: Skeleton3D) -> Dictionary:
	var bone_idx: Dictionary = {}
	var rest_rot: Dictionary = {}
	var global_basis: Dictionary = {}
	var bone_names: Array[String] = []
	for i in range(sk.get_bone_count()):
		bone_names.append(sk.get_bone_name(i).to_lower())
	# Strict priority order so UpperArm.L always beats Shoulder.L!
	for key in _patterns.keys():
		var matched := false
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
	var rig_fwd := rig_left.cross(rig_up).normalized()
	if rig_fwd.length_squared() < 0.1:
		rig_fwd = Vector3.BACK

	# Rest limb directions in skeleton space
	var rest_dir: Dictionary = {}
	for pair in [["l_arm", "l_fore"], ["r_arm", "r_fore"], ["l_fore", "l_hand"], ["r_fore", "r_hand"], ["l_thigh", "l_shin"], ["r_thigh", "r_shin"], ["l_shin", "l_foot"], ["r_shin", "r_foot"]]:
		var ak: String = pair[0]
		var fk: String = pair[1]
		if bone_idx.has(ak) and bone_idx.has(fk):
			var d := sk.get_bone_global_rest(int(bone_idx[fk])).origin - sk.get_bone_global_rest(int(bone_idx[ak])).origin
			if d.length_squared() > 1e-10:
				rest_dir[ak] = d.normalized()

	return {
		"bone_idx": bone_idx,
		"rest_rot": rest_rot,
		"global_basis": global_basis,
		"rest_dir": rest_dir,
		"rig_up": rig_up,
		"rig_left": rig_left,
		"rig_fwd": rig_fwd,
	}

static func _aim_bone_local_q(rig: Dictionary, key: String, target_skel_dir: Vector3, twist_axis_angle: float = 0.0) -> Quaternion:
	var rest_q: Quaternion = rig["rest_rot"][key]
	if not rig["rest_dir"].has(key):
		return rest_q
	var cur_d: Vector3 = rig["rest_dir"][key]
	var tgt_d := target_skel_dir.normalized()
	var dot := clampf(cur_d.dot(tgt_d), -0.9999, 0.9999)
	var axis := cur_d.cross(tgt_d)
	var q_skel := Quaternion.IDENTITY
	if axis.length_squared() > 1e-6:
		q_skel = Quaternion(axis.normalized(), acos(dot))
	if absf(twist_axis_angle) > 0.001:
		q_skel = Quaternion(tgt_d, twist_axis_angle) * q_skel
	var g_basis: Basis = rig["global_basis"][key]
	var local_mat := g_basis.inverse() * Basis(q_skel) * g_basis
	return (rest_q * local_mat.get_rotation_quaternion()).normalized()

static func _skel_rot_local_q(rig: Dictionary, key: String, skel_axis: Vector3, angle: float) -> Quaternion:
	var rest_q: Quaternion = rig["rest_rot"][key]
	var q_skel := Quaternion(skel_axis.normalized(), angle)
	var g_basis: Basis = rig["global_basis"][key]
	var local_mat := g_basis.inverse() * Basis(q_skel) * g_basis
	return (rest_q * local_mat.get_rotation_quaternion()).normalized()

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

static func build_library(sk: Skeleton3D, sk_path: String, rig: Dictionary) -> AnimationLibrary:
	var lib := AnimationLibrary.new()
	var up: Vector3 = rig["rig_up"]
	var left: Vector3 = rig["rig_left"]
	var fwd: Vector3 = rig["rig_fwd"]
	var bidx: Dictionary = rig["bone_idx"]

	for clip_name in CLIP_NAMES:
		var anim := Animation.new()
		var dur := 2.0
		var samples := 9
		match clip_name:
			"Walk": dur = 1.05; samples = 9
			"Run": dur = 0.64; samples = 9
			"Carry": dur = 1.15; samples = 9
			"Work", "Build": dur = 0.95; samples = 9
			"Farm": dur = 1.25; samples = 9
			"CutWood": dur = 1.10; samples = 9
			"Fight": dur = 0.85; samples = 9
			"Cook": dur = 1.8; samples = 9
			"Eat": dur = 2.0; samples = 9
			"Talk": dur = 2.2; samples = 9
			"Idle": dur = 2.8; samples = 7
			"Sit": dur = 2.6; samples = 7
			"Sleep": dur = 3.2; samples = 7
		anim.length = dur
		anim.loop_mode = Animation.LOOP_LINEAR
		var tracks := {"bone_idx": bidx, "map": {}}

		for s in range(samples):
			var u := float(s) / float(samples - 1)
			var t := u * dur
			var ph := u * TAU
			var sn := sin(ph)
			var cs := cos(ph)

			# Neutral relaxed baseline in skeleton space
			var l_arm_d := -up * 0.97 + left * 0.14 + fwd * 0.03
			var r_arm_d := -up * 0.97 - left * 0.14 + fwd * 0.03
			var l_fore_d := -up * 0.96 + left * 0.10 + fwd * 0.18
			var r_fore_d := -up * 0.96 - left * 0.10 + fwd * 0.18
			var l_thigh_d := -up
			var r_thigh_d := -up
			var l_shin_d := -up
			var r_shin_d := -up
			var spine_lean := 0.0
			var spine_twist := 0.0
			var head_yaw := 0.0
			var head_pitch := 0.0

			match clip_name:
				"Idle":
					var br := sin(ph) * 0.025
					spine_lean = br
					head_yaw = sin(ph) * 0.08
					l_arm_d = -up * 0.97 + left * (0.14 + absf(br) * 0.4) + fwd * 0.04
					r_arm_d = -up * 0.97 - left * (0.14 + absf(br) * 0.4) + fwd * 0.04
					l_fore_d = -up * 0.94 + left * 0.10 + fwd * (0.18 + br)
					r_fore_d = -up * 0.94 - left * 0.10 + fwd * (0.18 + br)
				"Walk":
					spine_lean = 0.04 + absf(sn) * 0.02
					spine_twist = sn * 0.09
					head_yaw = -sn * 0.05
					l_thigh_d = -up + fwd * (sn * 0.46)
					r_thigh_d = -up + fwd * (-sn * 0.46)
					l_shin_d = -up + fwd * (sn * 0.46 - maxf(0.0, -cs) * 0.52)
					r_shin_d = -up + fwd * (-sn * 0.46 - maxf(0.0, cs) * 0.52)
					l_arm_d = -up * 0.95 + left * 0.13 + fwd * (-sn * 0.40)
					r_arm_d = -up * 0.95 - left * 0.13 + fwd * (sn * 0.40)
					l_fore_d = -up * 0.88 + left * 0.10 + fwd * (-sn * 0.40 + 0.28 + maxf(0.0, -sn) * 0.22)
					r_fore_d = -up * 0.88 - left * 0.10 + fwd * (sn * 0.40 + 0.28 + maxf(0.0, sn) * 0.22)
				"Run":
					spine_lean = 0.18
					spine_twist = sn * 0.16
					l_thigh_d = -up + fwd * (sn * 0.72)
					r_thigh_d = -up + fwd * (-sn * 0.72)
					l_shin_d = -up + fwd * (sn * 0.72 - (0.35 + maxf(0.0, -cs) * 0.75))
					r_shin_d = -up + fwd * (-sn * 0.72 - (0.35 + maxf(0.0, cs) * 0.75))
					l_arm_d = -up * 0.82 + left * 0.15 + fwd * (-sn * 0.62)
					r_arm_d = -up * 0.82 - left * 0.15 + fwd * (sn * 0.62)
					l_fore_d = -up * 0.35 + left * 0.08 + fwd * (0.85 - sn * 0.25)
					r_fore_d = -up * 0.35 - left * 0.08 + fwd * (0.85 + sn * 0.25)
				"Work", "Build":
					var strike := 0.5 - 0.5 * cos(ph)
					spine_lean = 0.12 + strike * 0.10
					spine_twist = -0.10 + strike * 0.16
					head_pitch = 0.16
					r_arm_d = -up * (0.70 - strike * 0.42) - left * 0.20 + fwd * (0.45 + strike * 0.45)
					r_fore_d = up * (0.28 - strike * 0.55) - left * 0.08 + fwd * 0.86
					l_arm_d = -up * 0.86 + left * 0.22 + fwd * 0.42
					l_fore_d = -up * 0.35 + left * 0.08 + fwd * 0.86
				"Farm":
					spine_lean = 0.24 + sn * 0.16
					head_pitch = 0.22
					l_arm_d = -up * 0.78 + left * 0.12 + fwd * (0.55 + sn * 0.28)
					r_arm_d = -up * 0.74 - left * 0.12 + fwd * (0.58 + sn * 0.30)
					l_fore_d = -up * 0.62 + fwd * (0.68 + sn * 0.24)
					r_fore_d = -up * 0.58 + fwd * (0.72 + sn * 0.26)
				"CutWood":
					spine_twist = sn * 0.34
					spine_lean = 0.16
					r_arm_d = -up * 0.60 - left * (0.28 + sn * 0.35) + fwd * (0.55 + cs * 0.22)
					l_arm_d = -up * 0.65 + left * (0.12 - sn * 0.28) + fwd * (0.60 + cs * 0.22)
					r_fore_d = -up * 0.20 - left * (sn * 0.25) + fwd * 0.92
					l_fore_d = -up * 0.20 - left * (sn * 0.25) + fwd * 0.92
				"Cook":
					spine_lean = 0.12
					head_pitch = 0.18
					r_arm_d = -up * 0.78 - left * 0.14 + fwd * 0.52
					r_fore_d = -up * 0.22 - left * (0.18 + sn * 0.24) + fwd * (0.85 + cs * 0.18)
					l_arm_d = -up * 0.88 + left * 0.18 + fwd * 0.35
					l_fore_d = -up * 0.45 + fwd * 0.78
				"Eat":
					var lift := maxf(0.0, sin(ph))
					head_pitch = 0.08 + lift * 0.06
					r_arm_d = -up * (0.88 - lift * 0.32) - left * 0.15 + fwd * (0.28 + lift * 0.45)
					r_fore_d = up * (lift * 0.65 - 0.18) - left * 0.12 + fwd * 0.72
				"Sit":
					spine_lean = -0.04 + sin(ph) * 0.02
					l_thigh_d = fwd * 0.96 - up * 0.16
					r_thigh_d = fwd * 0.96 - up * 0.16
					l_shin_d = -up * 0.98 + fwd * 0.12
					r_shin_d = -up * 0.98 + fwd * 0.12
					l_arm_d = -up * 0.92 + left * 0.18 + fwd * 0.28
					r_arm_d = -up * 0.92 - left * 0.18 + fwd * 0.28
					l_fore_d = -up * 0.18 + fwd * 0.95
					r_fore_d = -up * 0.18 + fwd * 0.95
				"Talk":
					head_yaw = sin(ph) * 0.14
					head_pitch = sin(ph * 2.0) * 0.06
					r_arm_d = -up * 0.86 - left * 0.20 + fwd * (0.28 + sn * 0.20)
					r_fore_d = -up * (0.38 - sn * 0.22) - left * (0.14 + cs * 0.18) + fwd * 0.86
					l_arm_d = -up * 0.90 + left * 0.18 + fwd * (0.18 - sn * 0.14)
					l_fore_d = -up * (0.50 + cs * 0.18) + left * 0.12 + fwd * 0.78
				"Carry":
					spine_lean = 0.06
					l_thigh_d = -up + fwd * (sn * 0.36)
					r_thigh_d = -up + fwd * (-sn * 0.36)
					l_shin_d = -up + fwd * (sn * 0.36 - maxf(0.0, -cs) * 0.42)
					r_shin_d = -up + fwd * (-sn * 0.36 - maxf(0.0, cs) * 0.42)
					l_arm_d = -up * 0.84 + left * 0.22 + fwd * 0.46
					r_arm_d = -up * 0.84 - left * 0.22 + fwd * 0.46
					l_fore_d = -up * 0.10 + left * (-0.28) + fwd * 0.92
					r_fore_d = -up * 0.10 + left * 0.28 + fwd * 0.92
				"Fight":
					var punch := maxf(0.0, sin(ph))
					spine_twist = -0.22 + punch * 0.48
					spine_lean = 0.14
					l_thigh_d = -up + fwd * 0.30
					r_thigh_d = -up - fwd * 0.30
					l_arm_d = -up * 0.55 + left * 0.25 + fwd * 0.72
					l_fore_d = up * 0.52 - left * 0.22 + fwd * 0.65
					r_arm_d = -up * (0.55 - punch * 0.45) - left * 0.22 + fwd * (0.55 + punch * 0.55)
					r_fore_d = up * (0.45 * (1.0 - punch)) + fwd * (0.68 + punch * 0.32)
				"Sleep":
					spine_lean = sin(ph) * 0.02
					l_arm_d = -up * 0.98 + left * 0.18 + fwd * 0.08
					r_arm_d = -up * 0.98 - left * 0.18 + fwd * 0.08
					l_fore_d = -up * 0.92 + fwd * 0.32
					r_fore_d = -up * 0.92 + fwd * 0.32

			if bidx.has("spine"):
				var q_sp := _skel_rot_local_q(rig, "spine", left, spine_lean)
				if absf(spine_twist) > 0.001:
					var q_tw := _skel_rot_local_q(rig, "spine", up, spine_twist)
					var rq: Quaternion = rig["rest_rot"]["spine"]
					q_sp = (q_tw * rq.inverse() * q_sp).normalized()
				_key_track(anim, tracks, sk, sk_path, "spine", t, q_sp)
			if bidx.has("head"):
				var q_h := _skel_rot_local_q(rig, "head", up, head_yaw)
				if absf(head_pitch) > 0.001:
					var q_p := _skel_rot_local_q(rig, "head", left, head_pitch)
					var rq2: Quaternion = rig["rest_rot"]["head"]
					q_h = (q_p * rq2.inverse() * q_h).normalized()
				_key_track(anim, tracks, sk, sk_path, "head", t, q_h)

			if bidx.has("l_arm"): _key_track(anim, tracks, sk, sk_path, "l_arm", t, _aim_bone_local_q(rig, "l_arm", l_arm_d))
			if bidx.has("r_arm"): _key_track(anim, tracks, sk, sk_path, "r_arm", t, _aim_bone_local_q(rig, "r_arm", r_arm_d))
			if bidx.has("l_fore"): _key_track(anim, tracks, sk, sk_path, "l_fore", t, _aim_bone_local_q(rig, "l_fore", l_fore_d))
			if bidx.has("r_fore"): _key_track(anim, tracks, sk, sk_path, "r_fore", t, _aim_bone_local_q(rig, "r_fore", r_fore_d))
			if bidx.has("l_thigh"): _key_track(anim, tracks, sk, sk_path, "l_thigh", t, _aim_bone_local_q(rig, "l_thigh", l_thigh_d))
			if bidx.has("r_thigh"): _key_track(anim, tracks, sk, sk_path, "r_thigh", t, _aim_bone_local_q(rig, "r_thigh", r_thigh_d))
			if bidx.has("l_shin"): _key_track(anim, tracks, sk, sk_path, "l_shin", t, _aim_bone_local_q(rig, "l_shin", l_shin_d))
			if bidx.has("r_shin"): _key_track(anim, tracks, sk, sk_path, "r_shin", t, _aim_bone_local_q(rig, "r_shin", r_shin_d))

		lib.add_animation(clip_name, anim)
	return lib
