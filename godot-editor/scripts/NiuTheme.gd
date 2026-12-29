extends RefCounted
class_name NiuTheme

# Exact design tokens from docs/DESIGN.md & frontend/src/index.css
const BG_VOID := Color("#0A0E15")
const BG_DIM := Color("#0F141A")
const BG_LOW := Color("#181C23")
const BG_CARD := Color("#1C2027")
const BG_HIGH := Color("#262A31")
const BG_HIGHEST := Color("#31353C")
const BORDER := Color("#363C45")
const BORDER_STRONG := Color("#717781")
const BORDER_FOCUS := Color("#9ECAFF")

const PRIMARY := Color("#9ECAFF")
const AZURE := Color("#3A7AB9")
const HARBOUR := Color("#004A77")
const ICE := Color("#CFE5FF")
const TEXT := Color("#DFE2EC")
const TEXT_MUTED := Color("#A8ABB4")
const TEXT_WHITE := Color("#FFFFFF")

const SUCCESS := Color("#63B85A")
const SUCCESS_BG := Color("#1E4D22")
const ERROR := Color("#FF897D")
const ERROR_BG := Color("#93000A")
const STEEL := Color("#A9BED4")

const AXIS_X := Color("#E05A5A")
const AXIS_Y := Color("#63B85A")
const AXIS_Z := Color("#4E8FE8")

static func box(
	bg: Color,
	border: Color,
	radius: int = 2,
	pad_x: int = 8,
	pad_y: int = 4,
	border_w: int = 1
) -> StyleBoxFlat:
	var sb := StyleBoxFlat.new()
	sb.bg_color = bg
	sb.border_color = border
	sb.set_border_width_all(border_w)
	sb.set_corner_radius_all(radius)
	sb.content_margin_left = pad_x
	sb.content_margin_right = pad_x
	sb.content_margin_top = pad_y
	sb.content_margin_bottom = pad_y
	return sb

static func make_card(pad_x: int = 8, pad_y: int = 7) -> PanelContainer:
	var pc := PanelContainer.new()
	pc.add_theme_stylebox_override("panel", box(BG_CARD, BORDER, 2, pad_x, pad_y, 1))
	return pc

static func make_section_header(title: String) -> Label:
	var lbl := Label.new()
	lbl.text = title.to_upper()
	lbl.add_theme_font_size_override("font_size", 10)
	lbl.add_theme_color_override("font_color", TEXT_MUTED)
	return lbl

static func make_v_divider() -> ColorRect:
	var cr := ColorRect.new()
	cr.color = BORDER
	cr.custom_minimum_size = Vector2(1, 18)
	cr.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	return cr

static func make_h_divider() -> ColorRect:
	var cr := ColorRect.new()
	cr.color = BORDER
	cr.custom_minimum_size = Vector2(0, 1)
	cr.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	return cr

static func build() -> Theme:
	var t := Theme.new()
	t.default_font_size = 11

	# Label
	t.set_color("font_color", "Label", TEXT)
	t.set_font_size("font_size", "Label", 11)

	# PanelContainer
	t.set_stylebox("panel", "PanelContainer", box(BG_LOW, BORDER, 0, 0, 0, 1))

	# Button
	t.set_stylebox("normal", "Button", box(BG_VOID, BORDER, 2, 7, 3, 1))
	t.set_stylebox("hover", "Button", box(BG_HIGH, BORDER_STRONG, 2, 7, 3, 1))
	t.set_stylebox("pressed", "Button", box(HARBOUR, PRIMARY, 2, 7, 3, 1))
	t.set_stylebox("hover_pressed", "Button", box(AZURE, PRIMARY, 2, 7, 3, 1))
	t.set_stylebox("focus", "Button", box(Color(0, 0, 0, 0), BORDER_FOCUS, 2, 7, 3, 1))
	t.set_stylebox("disabled", "Button", box(BG_LOW, BORDER, 2, 7, 3, 1))
	t.set_color("font_color", "Button", TEXT)
	t.set_color("font_hover_color", "Button", TEXT_WHITE)
	t.set_color("font_pressed_color", "Button", ICE)
	t.set_color("font_hover_pressed_color", "Button", TEXT_WHITE)
	t.set_color("font_disabled_color", "Button", TEXT_MUTED)
	t.set_font_size("font_size", "Button", 11)

	# OptionButton
	t.set_stylebox("normal", "OptionButton", box(BG_VOID, BORDER, 2, 7, 3, 1))
	t.set_stylebox("hover", "OptionButton", box(BG_HIGH, BORDER_STRONG, 2, 7, 3, 1))
	t.set_stylebox("pressed", "OptionButton", box(BG_HIGHEST, PRIMARY, 2, 7, 3, 1))
	t.set_stylebox("focus", "OptionButton", box(Color(0, 0, 0, 0), BORDER_FOCUS, 2, 7, 3, 1))
	t.set_color("font_color", "OptionButton", TEXT)
	t.set_font_size("font_size", "OptionButton", 11)

	# LineEdit
	t.set_stylebox("normal", "LineEdit", box(BG_VOID, BORDER, 2, 6, 3, 1))
	t.set_stylebox("focus", "LineEdit", box(BG_VOID, BORDER_FOCUS, 2, 6, 3, 1))
	t.set_stylebox("read_only", "LineEdit", box(BG_LOW, BORDER, 2, 6, 3, 1))
	t.set_color("font_color", "LineEdit", TEXT)
	t.set_color("font_placeholder_color", "LineEdit", TEXT_MUTED)
	t.set_color("caret_color", "LineEdit", PRIMARY)
	t.set_color("selection_color", "LineEdit", HARBOUR)
	t.set_font_size("font_size", "LineEdit", 11)

	# TextEdit
	t.set_stylebox("normal", "TextEdit", box(BG_VOID, BORDER, 2, 6, 4, 1))
	t.set_stylebox("focus", "TextEdit", box(BG_VOID, BORDER_FOCUS, 2, 6, 4, 1))
	t.set_color("font_color", "TextEdit", TEXT)
	t.set_font_size("font_size", "TextEdit", 11)

	# RichTextLabel
	t.set_stylebox("normal", "RichTextLabel", box(BG_VOID, BORDER, 2, 6, 4, 1))
	t.set_color("default_color", "RichTextLabel", TEXT)
	t.set_font_size("normal_font_size", "RichTextLabel", 11)

	# TabContainer / TabBar
	t.set_stylebox("panel", "TabContainer", box(BG_LOW, BORDER, 0, 4, 4, 0))
	var tab_sel := box(BG_CARD, BORDER, 0, 7, 4, 0)
	tab_sel.border_width_bottom = 2
	tab_sel.border_color = PRIMARY
	var tab_unsel := box(BG_LOW, BORDER, 0, 7, 4, 0)
	var tab_hov := box(BG_HIGH, BORDER, 0, 7, 4, 0)
	t.set_stylebox("tab_selected", "TabContainer", tab_sel)
	t.set_stylebox("tab_unselected", "TabContainer", tab_unsel)
	t.set_stylebox("tab_hovered", "TabContainer", tab_hov)
	t.set_stylebox("tab_focus", "TabContainer", tab_sel)
	t.set_color("font_selected_color", "TabContainer", PRIMARY)
	t.set_color("font_unselected_color", "TabContainer", TEXT_MUTED)
	t.set_color("font_hovered_color", "TabContainer", TEXT)
	t.set_font_size("font_size", "TabContainer", 11)
	t.set_constant("side_margin", "TabContainer", 2)

	# ItemList
	t.set_stylebox("panel", "ItemList", box(BG_VOID, BORDER, 2, 2, 2, 1))
	t.set_stylebox("focus", "ItemList", box(BG_VOID, BORDER_FOCUS, 2, 2, 2, 1))
	t.set_stylebox("selected", "ItemList", box(HARBOUR, PRIMARY, 2, 4, 2, 0))
	t.set_stylebox("selected_focus", "ItemList", box(HARBOUR, PRIMARY, 2, 4, 2, 1))
	t.set_stylebox("hovered", "ItemList", box(BG_HIGH, BORDER, 2, 4, 2, 0))
	t.set_color("font_color", "ItemList", TEXT)
	t.set_color("font_selected_color", "ItemList", ICE)
	t.set_color("font_hovered_color", "ItemList", TEXT_WHITE)
	t.set_font_size("font_size", "ItemList", 11)
	t.set_constant("v_separation", "ItemList", 2)

	# HSplitContainer / VSplitContainer
	t.set_constant("separation", "HSplitContainer", 4)
	t.set_constant("separation", "VSplitContainer", 4)
	var grab := box(BORDER, BG_DIM, 0, 0, 0, 0)
	t.set_stylebox("split_bar_background", "HSplitContainer", grab)
	t.set_stylebox("split_bar_background", "VSplitContainer", grab)

	# HSlider
	var sl_track := box(BG_HIGH, BORDER, 2, 0, 2, 0)
	var sl_fill := box(PRIMARY, PRIMARY, 2, 0, 2, 0)
	t.set_stylebox("slider", "HSlider", sl_track)
	t.set_stylebox("grabber_area", "HSlider", sl_fill)
	t.set_stylebox("grabber_area_highlight", "HSlider", box(ICE, ICE, 2, 0, 2, 0))

	# ProgressBar
	var pb_bg := box(BG_VOID, BORDER, 2, 0, 0, 1)
	var pb_fill := box(SUCCESS, SUCCESS, 2, 0, 0, 0)
	t.set_stylebox("background", "ProgressBar", pb_bg)
	t.set_stylebox("fill", "ProgressBar", pb_fill)
	t.set_color("font_color", "ProgressBar", TEXT_WHITE)
	t.set_font_size("font_size", "ProgressBar", 10)

	# PopupMenu & PopupPanel
	t.set_stylebox("panel", "PopupMenu", box(BG_CARD, BORDER_STRONG, 3, 4, 4, 1))
	t.set_stylebox("hover", "PopupMenu", box(HARBOUR, PRIMARY, 2, 4, 2, 0))
	t.set_color("font_color", "PopupMenu", TEXT)
	t.set_color("font_hover_color", "PopupMenu", ICE)
	t.set_font_size("font_size", "PopupMenu", 11)
	t.set_stylebox("panel", "PopupPanel", box(BG_CARD, BORDER_STRONG, 3, 10, 8, 1))

	# VScrollBar
	t.set_stylebox("scroll", "VScrollBar", box(BG_LOW, BG_LOW, 0, 2, 0, 0))
	t.set_stylebox("grabber", "VScrollBar", box(BG_HIGHEST, BORDER, 2, 2, 0, 0))
	t.set_stylebox("grabber_highlight", "VScrollBar", box(BORDER_STRONG, PRIMARY, 2, 2, 0, 0))
	t.set_stylebox("grabber_pressed", "VScrollBar", box(AZURE, PRIMARY, 2, 2, 0, 0))

	# ScrollContainer
	t.set_stylebox("panel", "ScrollContainer", StyleBoxEmpty.new())

	return t
