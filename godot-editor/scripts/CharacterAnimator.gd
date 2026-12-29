extends RefCounted
class_name CharacterAnimator

var skeleton: Skeleton3D
var rest_poses: Dictionary = {}
var rest_global_basis: Dictionary = {}
var rest_arm_dir: Dictionary = {}
var bone_idx: Dictionary = {}
var rig_up: Vector3 = Vector3.UP
var rig_left: Vector3 = Vector3.LEFT
var rig_fwd: Vector3 = Vector3.BACK
var phase: float = 0.0
var walk_blend: float = 0.0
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

func bind(root: Node, seed_phase: float) -> bool:
	skeleton = find_skeleton(root)
	if skeleton == null:
		return false
	phase = seed_phase
	var targets := {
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
	# Match patterns in STRICT priority order so "upperarm.l" always beats "shoulder.l"!
	var bone_names: Array[String] = []
	for i in range(skeleton.get_bone_count()):
		bone_names.append(skeleton.get_bone_name(i).to_lower())
	for key in targets.keys():
		var matched := false
		for pat in targets[key]:
			if matched:
				break
			for i in range(bone_names.size()):
				if bone_names[i].contains(pat):
					bone_idx[key] = i
					rest_poses[key] = skeleton.get_bone_rest(i).basis.get_rotation_quaternion()
					rest_global_basis[key] = skeleton.get_bone_global_rest(i).basis.orthonormalized()
					matched = true
					break

	# Detect exact skeleton-space basis (handles BOTH Z-up Quaternius GLBs AND Y-up Mixamo/MetaHuman GLBs!)
	if bone_idx.has("head") and bone_idx.has("hips"):
		var u := skeleton.get_bone_global_rest(int(bone_idx["head"])).origin - skeleton.get_bone_global_rest(int(bone_idx["hips"])).origin
		if u.length_squared() > 1e-10:
			rig_up = u.normalized()
	if bone_idx.has("l_arm") and bone_idx.has("r_arm"):
		var s := skeleton.get_bone_global_rest(int(bone_idx["l_arm"])).origin - skeleton.get_bone_global_rest(int(bone_idx["r_arm"])).origin
		if s.length_squared() > 1e-10:
			rig_left = s.normalized()
	rig_fwd = rig_left.cross(rig_up).normalized()
	if rig_fwd.length_squared() < 0.1:
		rig_fwd = Vector3.BACK

	# Compute exact rig-agnostic skeleton-space arm rest direction vectors!
	for pair in [["l_arm", "l_fore"], ["r_arm", "r_fore"]]:
		var ak: String = pair[0]
		var fk: String = pair[1]
		if bone_idx.has(ak):
			var a_orig := skeleton.get_bone_global_rest(int(bone_idx[ak])).origin
			if bone_idx.has(fk):
				var f_orig := skeleton.get_bone_global_rest(int(bone_idx[fk])).origin
				var dir := (f_orig - a_orig)
				if dir.length_squared() > 1e-10:
					rest_arm_dir[ak] = dir.normalized()
			if not rest_arm_dir.has(ak):
				rest_arm_dir[ak] = (rest_global_basis[ak] as Basis).y.normalized()

	# Immediately relax arms naturally at sides in the rig's ACTUAL coordinate frame!
	_apply_arm_dir("l_arm", -rig_up * 0.98 + rig_left * 0.14 + rig_fwd * 0.04)
	_apply_arm_dir("r_arm", -rig_up * 0.98 - rig_left * 0.14 + rig_fwd * 0.04)
	return bone_idx.size() >= 4

func _apply_arm_dir(key: String, target_char_dir: Vector3) -> void:
	if not bone_idx.has(key) or not rest_arm_dir.has(key):
		return
	var cur_dir: Vector3 = rest_arm_dir[key]
	var tgt_dir := target_char_dir.normalized()
	var dot := clampf(cur_dir.dot(tgt_dir), -0.9999, 0.9999)
	var axis := cur_dir.cross(tgt_dir)
	var q_char := Quaternion.IDENTITY
	if axis.length_squared() > 1e-6:
		q_char = Quaternion(axis.normalized(), acos(dot))
	var g_basis: Basis = rest_global_basis[key]
	var g_inv := g_basis.inverse()
	# Convert character-space delta rotation cleanly into bone-local space
	var local_mat := g_inv * Basis(q_char) * g_basis
	var rq: Quaternion = rest_poses[key]
	skeleton.set_bone_pose_rotation(int(bone_idx[key]), (rq * local_mat.get_rotation_quaternion()).normalized())

func _set_rot(key: String, delta_q: Quaternion) -> void:
	if not bone_idx.has(key):
		return
	var idx: int = bone_idx[key]
	var rq: Quaternion = rest_poses[key]
	skeleton.set_bone_pose_rotation(idx, (rq * delta_q).normalized())

func update_pose(delta: float, sim_running: bool, speed_mps: float, activity: String) -> void:
	if skeleton == null:
		return
	if not sim_running:
		walk_blend = 0.0
		return

	var target_blend := clampf(speed_mps / 1.1, 0.0, 1.0)
	walk_blend = lerpf(walk_blend, target_blend, clampf(delta * 9.0, 0.0, 1.0))
	phase += delta * (1.8 + walk_blend * 5.6)

	var stride := sin(phase)
	var stride_opp := sin(phase + PI)
	var act := activity.to_lower()

	# Determine natural opposite-phase arm swing while walking; blend subtle gestures ONLY when standing still!
	var l_swing := stride_opp * 0.42 * walk_blend
	var r_swing := stride * 0.42 * walk_blend
	var fore_l_bend := clampf(0.12 + maxf(0.0, -stride_opp) * 0.24 * walk_blend, 0.08, 0.42)
	var fore_r_bend := clampf(0.12 + maxf(0.0, -stride) * 0.24 * walk_blend, 0.08, 0.42)
	var still_blend := 1.0 - smoothstep(0.15, 0.55, walk_blend)

	if still_blend > 0.01:
		if act.contains("work") or act.contains("build") or act.contains("cut_wood") or act.contains("farm"):
			r_swing = lerpf(r_swing, 0.24 + sin(phase * 1.2) * 0.16, still_blend)
			fore_r_bend = lerpf(fore_r_bend, clampf(0.28 + sin(phase * 1.2) * 0.10, 0.08, 0.42), still_blend)
		elif act.contains("cook") or act.contains("eat"):
			r_swing = lerpf(r_swing, 0.28 + sin(phase * 1.3) * 0.12, still_blend)
			l_swing = lerpf(l_swing, 0.18, still_blend)
			fore_r_bend = lerpf(fore_r_bend, 0.36, still_blend)
		elif act.contains("social") or act.contains("sell") or act.contains("buy") or act.contains("learn"):
			r_swing = lerpf(r_swing, 0.18 + sin(phase * 0.9) * 0.12, still_blend)
			fore_r_bend = lerpf(fore_r_bend, 0.24, still_blend)

	_apply_arm_dir("l_arm", -rig_up * 0.96 + rig_left * 0.14 + rig_fwd * l_swing)
	_apply_arm_dir("r_arm", -rig_up * 0.96 - rig_left * 0.14 + rig_fwd * r_swing)
	_set_rot("l_fore", Quaternion(Vector3(1, 0, 0), -fore_l_bend))
	_set_rot("r_fore", Quaternion(Vector3(1, 0, 0), -fore_r_bend))

	var leg_l_pitch := stride * 0.56 * walk_blend
	var leg_r_pitch := stride_opp * 0.56 * walk_blend
	var knee_l := maxf(0.0, -stride) * 0.68 * walk_blend
	var knee_r := maxf(0.0, -stride_opp) * 0.68 * walk_blend

	_set_rot("l_thigh", Quaternion(Vector3(1, 0, 0), leg_l_pitch))
	_set_rot("r_thigh", Quaternion(Vector3(1, 0, 0), leg_r_pitch))
	_set_rot("l_shin", Quaternion(Vector3(1, 0, 0), knee_l))
	_set_rot("r_shin", Quaternion(Vector3(1, 0, 0), knee_r))

	var twist := stride * 0.08 * walk_blend
	_set_rot("spine", Quaternion(Vector3(0, 1, 0), twist) * Quaternion(Vector3(1, 0, 0), sin(phase * 0.5) * 0.02))
	_set_rot("head", Quaternion(Vector3(0, 1, 0), sin(phase * 0.35) * 0.06))

	_record_rel("l_hand", hand_l_history)
	_record_rel("r_hand", hand_r_history)
	_record_rel("l_foot", foot_l_history)
	_record_rel("r_foot", foot_r_history)

func _record_rel(key: String, hist: Array[Vector3]) -> void:
	if not bone_idx.has(key):
		return
	var wp := skeleton.global_transform * skeleton.get_bone_global_pose(bone_idx[key]).origin
	var rel := wp - skeleton.global_position
	hist.append(rel)
	if hist.size() > 28:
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
