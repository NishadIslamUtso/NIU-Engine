@tool
extends EditorPlugin

var _dock: VBoxContainer
var _sim: Node
var _status_label: Label
var _cmd_input: LineEdit
var _output_box: TextEdit

func _enter_tree() -> void:
	_dock = VBoxContainer.new()
	_dock.name = "NIU Physics & AI"
	_dock.custom_minimum_size = Vector2(240, 200)

	var title := Label.new()
	title.text = "NIU Real-Physics Core"
	title.add_theme_font_size_override("font_size", 14)
	_dock.add_child(title)

	_status_label = Label.new()
	_status_label.text = "Checking GDExtension..."
	_status_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_dock.add_child(_status_label)

	var load_btn := Button.new()
	load_btn.text = "Run Chemistry Probe (Cantera + Reaktoro)"
	load_btn.pressed.connect(_on_chem_probe)
	_dock.add_child(load_btn)

	_cmd_input = LineEdit.new()
	_cmd_input.placeholder_text = "e.g. chrono_status, stats, help"
	_cmd_input.text_submitted.connect(_on_cmd_submit)
	_dock.add_child(_cmd_input)

	var run_btn := Button.new()
	run_btn.text = "Run Command"
	run_btn.pressed.connect(func(): _on_cmd_submit(_cmd_input.text))
	_dock.add_child(run_btn)

	_output_box = TextEdit.new()
	_output_box.editable = false
	_output_box.custom_minimum_size = Vector2(0, 140)
	_output_box.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_dock.add_child(_output_box)

	add_control_to_dock(DOCK_SLOT_RIGHT_UL, _dock)
	_ensure_sim()

func _exit_tree() -> void:
	if _dock:
		remove_control_from_docks(_dock)
		_dock.queue_free()
	if _sim:
		_sim.free()
		_sim = null

func _ensure_sim() -> bool:
	if _sim != null:
		return true
	if Engine.is_editor_hint() and DisplayServer.get_name() == "headless":
		_status_label.text = "Headless editor import mode (GDExtension runtime deferred)."
		return false
	if ClassDB.class_exists("NiuSimulation"):
		_sim = ClassDB.instantiate("NiuSimulation")
		if _sim != null:
			var raw_audit = _sim.get_physics_audit()
			if raw_audit is Dictionary:
				var audit: Dictionary = raw_audit
				_status_label.text = "Loaded: %s\nChrono: %s | SPH CUDA: %s\nAI RPC: 127.0.0.1:19420 (in play mode)" % [
					str(audit.get("chem_backend", "unknown")),
					str(audit.get("chrono_available", false)),
					str(audit.get("sph_available", false))
				]
				return true
			_sim.free()
			_sim = null
	_status_label.text = "NiuSimulation GDExtension ready in play mode.\nRun tools/build_godot_ext.ps1 if missing."
	return false

func _on_chem_probe() -> void:
	if not _ensure_sim():
		return
	var res: Dictionary = _sim.run_command("chem_probe")
	_output_box.text = str(res.get("output", res.get("error", "")))

func _on_cmd_submit(text: String) -> void:
	if not _ensure_sim():
		return
	var res: Dictionary = _sim.run_command(text)
	if res.get("ok", false):
		_output_box.text = str(res.get("output", "ok"))
	else:
		_output_box.text = "ERR: " + str(res.get("error", "failed"))
