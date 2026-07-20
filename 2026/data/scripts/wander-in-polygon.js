const POLYGON_NAME = 'NPC Wander Area';

export function update(ctx) {
    const target = ctx.state.target;
    if (!Array.isArray(target) || Math.hypot(ctx.self.position[0] - target[0], ctx.self.position[2] - target[2]) < 0.3) {
        ctx.state.target = ctx.randomPointInPolygon(POLYGON_NAME);
    }
    if (Array.isArray(ctx.state.target)) ctx.moveTo(ctx.state.target, 'walk');
}
