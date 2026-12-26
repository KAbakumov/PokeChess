/**
 * 6-Stage Hands-On Playable Tutorial for Pokémon Mod Chess.
 */

import { createEmptyBoard, createPiece, createInitialState } from '../engine/gameEngine.js';

export function buildTutorialStage(stageIndex) {
  const base = createInitialState();
  base.board = createEmptyBoard();
  base.turn = 'w';
  base.hands = { w: [], b: [] };
  base.lifelines = {
    w: { callFriend: false, fiftyFifty: false, contest: false },
    b: { callFriend: false, fiftyFifty: false, contest: false },
  };
  base.castling = { wK: false, wQ: false, bK: false, bQ: false };
  base.enPassant = null;
  base.status = 'active';
  base.winner = null;
  base.preLastMoveSnapshot = null;
  base.pendingContestOffer = false;

  if (stageIndex === 0) {
    // Stage 1: Deploy Pikachu onto empty Rank 1 (d1 -> r=7, c=3)
    base.board[7][4] = createPiece('k', 'w', 'tw_k');
    base.board[0][4] = createPiece('k', 'b', 'tb_k');
    base.board[1][4] = createPiece('p', 'b', 'tb_p1');
    base.board[6][4] = createPiece('p', 'w', 'tw_p1');
    base.hands.w = ['pikachu', 'charmander', 'jigglypuff'];
    return {
      stageIndex: 0,
      state: base,
      highlightSquares: [{ r: 7, c: 3 }],
      highlightCard: 'pikachu',
      highlightLifeline: null,
      launchPenalty: false,
      expectedCheck: (move) => move?.kind === 'deploy' && move.pokemonType === 'pikachu',
    };
  }

  if (stageIndex === 1) {
    // Stage 2: HP & Pikachu recursive chain lightning (unlimited length)
    base.board[7][4] = createPiece('k', 'w', 'tw_k');
    base.board[0][4] = createPiece('k', 'b', 'tb_k');
    base.board[4][4] = createPiece('pikachu', 'w', 'tw_pika'); // e4 (does not conduct)
    base.board[3][4] = createPiece('p', 'b', 'tb_pe5'); // e5 (hop 0, 4 HP)
    base.board[2][3] = createPiece('n', 'b', 'tb_nd6', true, { hp: 2 }); // d6 (hop 1)
    base.board[1][2] = createPiece('r', 'b', 'tb_rc7', true, { hp: 1 }); // c7 (hop 2 -> KO!)
    base.board[1][1] = createPiece('b', 'b', 'tb_bb7', true, { hp: 2 }); // b7 (hop 3)
    base.board[3][5] = createPiece('p', 'w', 'tw_pf5'); // f5 (hop 1, friendly splash!)
    base.board[5][0] = createPiece('p', 'b', 'tb_pa3'); // a3 (isolated — untouched)
    return {
      stageIndex: 1,
      state: base,
      highlightSquares: [{ r: 4, c: 4 }, { r: 3, c: 4 }],
      highlightCard: null,
      highlightLifeline: null,
      launchPenalty: false,
      expectedCheck: (move) => move?.kind === 'pikachu_attack',
    };
  }

  if (stageIndex === 2) {
    // Stage 3: Charmander L-shape fire attack
    base.board[7][4] = createPiece('k', 'w', 'tw_k');
    base.board[0][4] = createPiece('k', 'b', 'tb_k');
    base.board[4][3] = createPiece('charmander', 'w', 'tw_char'); // d4
    base.board[2][4] = createPiece('n', 'b', 'tb_ne6'); // e6 (L-shape from d4)
    base.board[3][3] = createPiece('p', 'w', 'tw_pd5'); // blocker proves fire jumps over!
    return {
      stageIndex: 2,
      state: base,
      highlightSquares: [{ r: 4, c: 3 }, { r: 2, c: 4 }],
      highlightCard: null,
      highlightLifeline: null,
      launchPenalty: false,
      expectedCheck: (move) => move?.kind === 'charmander_attack',
    };
  }

  if (stageIndex === 3) {
    // Stage 4: Grimer Mud & Graveler push
    base.board[7][4] = createPiece('k', 'w', 'tw_k');
    base.board[0][4] = createPiece('k', 'b', 'tb_k');
    base.board[3][1] = createPiece('grimer', 'b', 'tb_grimer'); // b5 creates mud around
    base.board[3][2] = createPiece('q', 'w', 'tw_qc5'); // c5 stuck in mud
    base.board[4][3] = createPiece('graveler', 'w', 'tw_grav'); // d4
    base.board[3][3] = createPiece('p', 'b', 'tb_pd5'); // d5 adjacent to Graveler
    return {
      stageIndex: 3,
      state: base,
      highlightSquares: [{ r: 4, c: 3 }, { r: 3, c: 3 }],
      highlightCard: null,
      highlightLifeline: null,
      launchPenalty: false,
      expectedCheck: (move) => move?.kind === 'graveler_push',
    };
  }

  if (stageIndex === 4) {
    // Stage 5: Lifelines (activate 50:50)
    base.board[7][4] = createPiece('k', 'w', 'tw_k');
    base.board[0][4] = createPiece('k', 'b', 'tb_k');
    base.board[1][2] = createPiece('p', 'b', 'tb_p1');
    base.board[1][3] = createPiece('r', 'b', 'tb_r1');
    base.board[1][5] = createPiece('q', 'b', 'tb_q1');
    base.board[1][6] = createPiece('n', 'b', 'tb_n1');
    base.board[6][4] = createPiece('p', 'w', 'tw_p1');
    return {
      stageIndex: 4,
      state: base,
      highlightSquares: [],
      highlightCard: null,
      highlightLifeline: 'fiftyFifty',
      launchPenalty: false,
      expectedCheck: () => false, // advances when fiftyFifty lifeline is activated
    };
  }

  // Stage 6: 3D Chapayev Penalty shootout
  return {
    stageIndex: 5,
    state: base,
    highlightSquares: [],
    highlightCard: null,
    highlightLifeline: null,
    launchPenalty: true,
    expectedCheck: () => false,
  };
}

export const TUTORIAL_TOTAL_STAGES = 6;
