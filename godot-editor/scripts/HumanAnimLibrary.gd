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

static func build_library(sk: Skeleton3D, sk_path: String, rig: Dictionary) -> AnimationLibrary:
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
