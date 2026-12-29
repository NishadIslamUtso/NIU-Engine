@tool
extends EditorPlugin

# Native Godot 4.4.1 Editor integration — deliberately uses Godot's own native
# editor theme & controls so it blends seamlessly alongside Scene, Inspector,
# FileSystem, and the 3D viewport gizmos.

var _dock: VBoxContainer
var _toolbar: HBoxContainer
var _sim: Node
var _status_label: Label
var _cmd_input: LineEdit
var _output_box: TextEdit

func _enter_tree() -> void:
	# 1. Native 3D viewport toolbar strip
	_toolbar = HBoxContainer.new()
	var run_tb := Button.new()
	run_tb.text = "▶ Run NIU World"
	run_tb.tooltip_text = "Launch Main.tscn with live Vulkan + threaded Rust physics core"
	run_tb.flat = true
	run_tb.pressed.connect(func(): EditorInterface.play_main_scene())
	_toolbar.add_child(run_tb)

	var chem_tb := Button.new()
	chem_tb.text = "Chem Probe"
	chem_tb.flat = true
	chem_tb.pressed.connect(func(): _run_cmd("chem_probe"))
	_toolbar.add_child(chem_tb)

	var dem_tb := Button.new()
	dem_tb.text = "DEM Probe"
	dem_tb.flat = true
	dem_tb.pressed.connect(func(): _run_cmd("dem_probe"))
	_toolbar.add_child(dem_tb)
	add_control_to_container(CONTAINER_SPATIAL_EDITOR_MENU, _toolbar)

	# 2. Native right-side dock
	_dock = VBoxContainer.new()
	_dock.name = "NIU Physics & AI"
	_dock.custom_minimum_size = Vector2(240, 220)

	var title := Label.new()
	title.text = "NIU Real-Physics Core"
	_dock.add_child(title)

	_status_label = Label.new()
	_status_label.text = "Checking GDExtension..."
	_status_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_dock.add_child(_status_label)

	var play_btn := Button.new()
	play_btn.text = "▶ Play Live World (F5)"
	play_btn.pressed.connect(func(): EditorInterface.play_main_scene())
	_dock.add_child(play_btn)

	var grid := GridContainer.new()
	grid.columns = 2
	for pair in [
		["Probe Chemistry", "chem_probe"],
		["Probe DEM-C", "dem_probe"],
		["Chrono Status", "chrono_status"],
		["SPH Status", "sph_status"],
	]:
		var b := Button.new()
		b.text = pair[0]
		b.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		var cmd: String = pair[1]
		b.pressed.connect(func(): _run_cmd(cmd))
		grid.add_child(b)
	_dock.add_child(grid)

	_cmd_input = LineEdit.new()
	_cmd_input.placeholder_text = "stats, help, chrono_status, dem_status"
	_cmd_input.text_submitted.connect(_run_cmd)
	_dock.add_child(_cmd_input)

	_output_box = TextEdit.new()
	_output_box.editable = false
	_output_box.custom_minimum_size = Vector2(0, 140)
	_output_box.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_dock.add_child(_output_box)

	add_control_to_dock(DOCK_SLOT_RIGHT_UL, _dock)
	_ensure_sim()

func _exit_tree() -> void:
	if _toolbar:
		remove_control_from_container(CONTAINER_SPATIAL_EDITOR_MENU, _toolbar)
		_toolbar.queue_free()
		_toolbar = null
	if _dock:
		remove_control_from_docks(_dock)
		_dock.queue_free()
		_dock = null
	if _sim:
		_sim.free()
		_sim = null

func _ensure_sim() -> bool:
	if _sim != null:
		return true
	if Engine.is_editor_hint() and DisplayServer.get_name() == "headless":
		_status_label.text = "Headless editor mode (GDExtension runtime deferred)."
		return false
	if ClassDB.class_exists("NiuSimulation"):
		_sim = ClassDB.instantiate("NiuSimulation")
		if _sim != null:
			var raw_audit = _sim.get_physics_audit()
			if raw_audit is Dictionary:
				var audit: Dictionary = raw_audit
				_status_label.text = "Threaded Rust Core: %s\nChemistry: %s\nChrono NSC: %s | DEM-C: %s\nFSI-SPH CUDA: %s\nAI RPC: 127.0.0.1:19420 (in play mode)" % [
					str(audit.get("sim_threaded", false)),
					str(audit.get("chem_backend", "unknown")),
					str(audit.get("chrono_available", false)),
					str(audit.get("dem_available", false)),
					str(audit.get("sph_available", false)),
				]
				return true
			_sim.free()
			_sim = null
	_status_label.text = "NiuSimulation GDExtension ready in play mode.\nRun tools/build_godot_ext.ps1 if missing."
	return false

func _run_cmd(text: String) -> void:
	if text.strip_edges().is_empty():
		return
	if not _ensure_sim():
		return
	var res: Dictionary = _sim.run_command(text)
	if res.get("ok", false):
		_output_box.text = str(res.get("output", "ok"))
	else:
		_output_box.text = "ERR: " + str(res.get("error", "failed"))
