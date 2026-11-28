import GObject from 'gi://GObject'
import Shell from 'gi://Shell'
import Cogl from 'gi://Cogl'
import Clutter from 'gi://Clutter'
import Global from '../../global.js'

// #region RoundClipEffect
// GNOME Shell 51 removed Shell.GLSLEffect. There, the effect is a Clutter.ShaderEffect
// whose shader snippet comes from vfunc_get_static_snippet. Older versions keep using
// Shell.GLSLEffect. Each class is only defined when its base class is available, so that
// this module loads on every supported version.
const GLSLEffect: any = (Shell as any).GLSLEffect

// Reset to default blend string.
const BLEND = 'RGBA = ADD(SRC_COLOR, DST_COLOR*(1-SRC_COLOR[A]))'

type CornersConfig = {
	padding?: { left: number, right: number, top: number, bottom: number },
	border_radius: number,
	smoothing: number,
}
type Bounds = { x1: number, x2: number, y1: number, y2: number }
type Border = {
	width: number
	color: [number, number, number, number]
}

// Uniform location cache (Shell.GLSLEffect)
class UniformLocations {
	bounds = 0
	clip_radius = 0
	exponent = 0
	inner_bounds = 0
	inner_clip_radius = 0
	pixel_step = 0
	border_width = 0
	border_color = 0
}
// [uniform name, components, values]
type UniformValues = [keyof UniformLocations, number, number[]][]

function computeUniforms (
	actor: Clutter.Actor,
	scale_factor: number,
	corners_cfg: CornersConfig,
	outer_bounds: Bounds,
	border?: Border,
	pixel_step?: [number, number]
): UniformValues {
	const border_width = (border?.width ?? 0) * scale_factor
	const border_color = border?.color ?? [0, 0, 0, 0]

	const outer_radius = corners_cfg.border_radius * scale_factor
	const { padding, smoothing } = corners_cfg

	const bounds = [
		outer_bounds.x1 + (padding ? (padding.left * scale_factor) : 0),
		outer_bounds.y1 + (padding ? (padding.top * scale_factor) : 0),
		outer_bounds.x2 - (padding ? (padding.right * scale_factor) : 0),
		outer_bounds.y2 - (padding ? (padding.bottom * scale_factor) : 0),
	]

	const inner_bounds = [
		bounds[0] + border_width,
		bounds[1] + border_width,
		bounds[2] - border_width,
		bounds[3] - border_width,
	]

	let inner_radius = outer_radius - border_width
	if (inner_radius < 0.001) {
		inner_radius = 0.0
	}

	if (!pixel_step) {
		pixel_step = [1 / actor.get_width (), 1 / actor.get_height ()]
	}

	// Setup with squircle shape
	let exponent = smoothing * 10.0 + 2.0
	let radius = outer_radius * 0.5 * exponent
	// bounds is [x1, y1, x2, y2]
	const max_radius = Math.min (bounds[2] - bounds[0], bounds[3] - bounds[1])
	if (radius > max_radius) {
		exponent *= max_radius / radius
		radius = max_radius
	}
	inner_radius *= radius / outer_radius

	return [
		["bounds", 4, bounds],
		["inner_bounds", 4, inner_bounds],
		["pixel_step", 2, pixel_step],
		["border_width", 1, [border_width]],
		["exponent", 1, [exponent]],
		["clip_radius", 1, [radius]],
		["border_color", 4, border_color],
		["inner_clip_radius", 1, [inner_radius]],
	]
}

// GNOME Shell 51 and later
function createShaderEffectClass () {
	class RoundClipShaderEffect extends Clutter.ShaderEffect {
		vfunc_get_static_snippet (): Cogl.Snippet {
			const [declarations, code] = Global.GetShader("media/rounded_corners.frag")
			// The code runs after the default fragment processing ("post"), like
			// Shell.GLSLEffect.add_glsl_snippet(..., false): it scales cogl_color_out
			return Cogl.Snippet.new(
				Cogl.SnippetHook.FRAGMENT as any,
				declarations,
				code
			)
		}

		vfunc_paint_target (node: Clutter.PaintNode, ctx: Clutter.PaintContext) {
			(this as any).get_pipeline?.()?.set_blend(BLEND)
			super.vfunc_paint_target(node, ctx)
		}

		updateUniforms (
			scale_factor: number,
			corners_cfg: CornersConfig,
			outer_bounds: Bounds,
			border?: Border,
			pixel_step?: [number, number]
		) {
			const values = computeUniforms(this.actor, scale_factor, corners_cfg, outer_bounds, border, pixel_step)
			for (const [name, components, value] of values) {
				// In GJS the float count comes from the array: (name, n_components, values)
				(this as any).set_uniform_float(name, components, value)
			}
			this.queue_repaint()
		}
	}
	GObject.registerClass(RoundClipShaderEffect)
	return RoundClipShaderEffect
}

// GNOME Shell 50 and earlier
function createGLSLEffectClass () {
	class RoundClipGLSLEffect extends GLSLEffect {
		static uniforms: UniformLocations|null = null

		vfunc_build_pipeline (): void {
			const [declarations, code] = Global.GetShader("media/rounded_corners.frag")
			this.add_glsl_snippet(
				// FIXME: waitting for type definition update
				Cogl.SnippetHook.FRAGMENT as any,
				declarations,
				code,
				false
			)
		}

		vfunc_paint_target (node: Clutter.PaintNode, ctx: Clutter.PaintContext) {
			this.get_pipeline()?.set_blend(BLEND)
			super.vfunc_paint_target(node, ctx)
		}

		updateUniforms (
			scale_factor: number,
			corners_cfg: CornersConfig,
			outer_bounds: Bounds,
			border?: Border,
			pixel_step?: [number, number]
		) {
			const values = computeUniforms(this.actor, scale_factor, corners_cfg, outer_bounds, border, pixel_step)
			const location = this.getLocation()
			for (const [name, components, value] of values) {
				this.set_uniform_float(location[name], components, value)
			}
			this.queue_repaint()
		}

		getLocation(): UniformLocations {
			let location = RoundClipGLSLEffect.uniforms
			if (!location) {
				location = new UniformLocations()
				for (const key in location) {
					location[key] = this.get_uniform_location(key)
				}
				RoundClipGLSLEffect.uniforms = location
			}
			return location
		}
	}
	GObject.registerClass(RoundClipGLSLEffect)
	return RoundClipGLSLEffect
}

type RoundClipEffectClass = ReturnType<typeof createShaderEffectClass>
export const RoundClipEffect: RoundClipEffectClass = GLSLEffect
	? createGLSLEffectClass() as unknown as RoundClipEffectClass
	: createShaderEffectClass()
export type RoundClipEffect = InstanceType<RoundClipEffectClass>
// #endregion RoundClipEffect
