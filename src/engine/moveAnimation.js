/**
 * Pure descriptor builder for board piece move & skill animations.
 * Keeps animation math deterministic and directly unit-testable in Node.
 */

export function computeMoveAnimation(preBoard, move, events, { dramatic = false, turnColor = null } = {}) {
  if (!preBoard || !move) return null;

  const duration = dramatic ? 580 : 350;
  const movers = [];
  const bumpers = [];
  const fadingVictims = [];
  const hiddenSquares = new Set();
  let projectile = null;

  const mover = move.from ? preBoard[move.from.r]?.[move.from.c] : null;

  if (move.kind === 'deploy') {
    const color = turnColor || (move.to.r === 7 ? 'w' : 'b');
    const deployedPiece = events?.deployed?.piece || { type: move.pokemonType, color, hp: 2, maxHp: 2 };
    movers.push({
      piece: deployedPiece,
      from: { r: move.to.r, c: move.to.c },
      to: { r: move.to.r, c: move.to.c },
      isDeploy: true,
      isJump: false,
    });
    hiddenSquares.add(`${move.to.r},${move.to.c}`);
  } else if (move.kind === 'graveler_push') {
    if (mover) {
      bumpers.push({ piece: mover, from: move.from, toward: move.target, ratio: 0.36 });
      hiddenSquares.add(`${move.from.r},${move.from.c}`);
    }
    const pushed = preBoard[move.target.r]?.[move.target.c];
    if (pushed) {
      const displayPiece = events?.promoted
        ? { ...pushed, type: events.promoted.type, hp: 2, maxHp: 2 }
        : pushed;
      movers.push({
        piece: displayPiece,
        from: move.target,
        to: move.to,
        isDeploy: false,
        isJump: false,
      });
      hiddenSquares.add(`${move.to.r},${move.to.c}`);
    }
  } else if (move.kind === 'pikachu_attack' || move.kind === 'charmander_attack') {
    if (mover) {
      bumpers.push({ piece: mover, from: move.from, toward: move.target, ratio: 0.28 });
      hiddenSquares.add(`${move.from.r},${move.from.c}`);
    }
    for (const cap of events?.captured || []) {
      fadingVictims.push({ piece: cap, at: { r: cap.r, c: cap.c } });
    }
    if (move.kind === 'charmander_attack') {
      projectile = { type: 'fire', from: move.from, to: move.target };
    }
  } else if (move.kind === 'castle_k' || move.kind === 'castle_q') {
    const homeRow = move.to.r;
    const rookFromC = move.kind === 'castle_k' ? 7 : 0;
    const rookToC = move.kind === 'castle_k' ? 5 : 3;
    if (mover) {
      movers.push({ piece: mover, from: move.from, to: move.to, isDeploy: false, isJump: false });
      hiddenSquares.add(`${move.to.r},${move.to.c}`);
    }
    const rook = preBoard[homeRow]?.[rookFromC];
    if (rook) {
      movers.push({
        piece: rook,
        from: { r: homeRow, c: rookFromC },
        to: { r: homeRow, c: rookToC },
        isDeploy: false,
        isJump: false,
      });
      hiddenSquares.add(`${homeRow},${rookToC}`);
    }
  } else {
    if (mover) {
      const displayPiece = events?.promoted
        ? { ...mover, type: events.promoted.type, hp: 2, maxHp: 2 }
        : mover;
      movers.push({
        piece: displayPiece,
        from: move.from,
        to: move.to,
        isDeploy: false,
        isJump: mover.type === 'n',
      });
      hiddenSquares.add(`${move.to.r},${move.to.c}`);
    }
    for (const cap of events?.captured || []) {
      fadingVictims.push({ piece: cap, at: { r: cap.r, c: cap.c } });
    }
  }

  if (movers.length === 0 && bumpers.length === 0 && fadingVictims.length === 0 && !projectile) {
    return null;
  }

  return {
    duration,
    movers,
    bumpers,
    fadingVictims,
    hiddenSquares,
    projectile,
  };
}
