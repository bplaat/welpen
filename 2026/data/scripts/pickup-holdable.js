/* Project scripts run inside the game script worker. */

export function update(ctx) {
    if (ctx.state.pickedUp || ctx.distanceToPlayer() > 1.5) return;
    ctx.state.pickedUp = true;
    ctx.giveHoldable(ctx.self.defId);
    ctx.destroySelf();
}
