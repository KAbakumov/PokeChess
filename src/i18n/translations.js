/**
 * Full English (en) & Russian (ru) localization dictionary.
 * Stores chosen language in BOTH cookie (pokechess_lang) and localStorage.
 */

const COOKIE_NAME = 'pokechess_lang';

export function getSavedLanguage() {
  try {
    const match = document.cookie.match(new RegExp(`(?:^|; )${COOKIE_NAME}=(en|ru)`));
    if (match) return match[1];
  } catch {}
  try {
    const ls = localStorage.getItem(COOKIE_NAME);
    if (ls === 'en' || ls === 'ru') return ls;
  } catch {}
  if (typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('ru')) {
    return 'ru';
  }
  return 'en';
}

export function saveLanguage(lang) {
  const valid = lang === 'ru' ? 'ru' : 'en';
  try {
    document.cookie = `${COOKIE_NAME}=${valid}; path=/; max-age=31536000; SameSite=Lax`;
  } catch {}
  try {
    localStorage.setItem(COOKIE_NAME, valid);
  } catch {}
  return valid;
}

export const TRANSLATIONS = {
  en: {
    appTitle: 'PokéChess Arena',
    appSubtitle: 'Classic Chess meets Pokémon Tactics, Lifelines & 3D Chapayev Penalty',
    noTimeLimit: 'No Time Limit',
    heroBadge: 'No Time Limit · 3D Chapayev · Depth-10+ AI',
    singlePlayer: 'Single Player vs AI',
    singlePlayerDesc: 'Challenge the strategic AI aware of Pokémon, HP, mud, and lifelines.',
    aiVsAi: 'Watch AI vs AI',
    aiVsAiDesc: 'Watch two Pokémon-aware AIs battle with animated moves, skills, and lifelines.',
    watchMatchBtn: 'Watch AI vs AI',
    aiWhiteLabel: 'White AI',
    aiBlackLabel: 'Black AI',
    aiWhiteWon: 'White AI Won!',
    aiBlackWon: 'Black AI Won!',
    spectatorBarTitle: 'AI vs AI Match',
    pauseBtn: 'Pause',
    resumeBtn: 'Resume',
    stepMoveBtn: 'Next Move',
    moveDelayLabel: 'Delay',
    pausedBadge: 'PAUSED',
    lastMoveBanner: 'Last move ({side}): {move}',
    aiUsedFiftyFifty: '{side} used 50:50 — froze {count} piece(s)!',
    aiUsedContest: '{side} activated Contest Move! Launching 3D Penalty…',
    aiSettleDeadlock: 'Deadlock reached — settling AI vs AI via 3D Penalty Series!',
    bothLifelinesTitle: 'AI Lifelines',
    bothCardsTitle: 'Remaining Pokémon Cards',
    aiWorkerError: 'AI encountered an error — retrying turn…',
    multiplayer: 'Play with a Friend',
    multiplayerDesc: 'Create a private room link and play online from any device.',
    tutorial: 'Interactive Tutorial',
    tutorialDesc: 'Learn Pokémon deployment, HP combat, lifelines & 3D Penalty hands-on.',
    practicePenalty: '3D Penalty Practice',
    practicePenaltyDesc: 'Try the physics-based 3D Chapayev shootout right now.',
    joinRoomPlaceholder: 'Room code',
    joinRoomBtn: 'Join',
    createRoomBtn: 'Create Friend Link',
    aiDifficulty: 'AI Strength',
    diffStandard: 'Standard',
    diffMaster: 'Master (Deep)',
    backToMenu: 'Menu',
    helpBtn: 'Rules & Help',
    soundOn: 'Sound On',
    soundOff: 'Muted',
    white: 'White',
    black: 'Black',
    you: 'You',
    opponent: 'Opponent',
    aiLabel: 'AI',
    yourTurn: 'Your Turn',
    oppTurn: 'Opponent’s Turn',
    aiThinking: 'AI is thinking…',
    waitingFriend: 'Waiting for your friend to join…',
    copyLink: 'Copy Invite Link',
    linkCopied: 'Link Copied!',
    roomLabel: 'Room',
    shareHint: 'Send this link to your friend so they join directly.',
    deployPrompt: 'Select an empty glowing tile on your first row to deploy {name}.',
    pushPrompt: 'Graveler push: click an empty adjacent cell to shove {name} there.',
    cancelSelection: 'Cancel',
    hpLabel: 'HP',
    muddyBadge: 'In Mud (1 step max)',
    frozenBadge: 'Frozen (1 turn)',
    cardsTitle: 'Your Pokémon Cards',
    oppCardsTitle: 'Opponent Cards',
    noCardsLeft: 'All cards deployed',
    lifelinesTitle: 'Lifelines',
    lifelineUsed: 'Used',
    activateBtn: 'Activate',
    closeBtn: 'Close',
    resignBtn: 'Resign',
    newGameBtn: 'New Match',
    rematchBtn: 'Rematch',
    settlePenaltyBtn: 'Settle via Penalty Series',
    settleProposed: '{side} proposed settling via 3D Chapayev Penalty Series!',
    acceptBtn: 'Accept',
    declineBtn: 'Decline',
    waitingPenaltyResp: 'Waiting for opponent to accept Penalty Series…',
    checkAlert: 'CHECK!',
    checkmateTitle: 'Checkmate!',
    stalemateTitle: 'Stalemate!',
    penaltyWinTitle: 'Penalty Series Victory!',
    resignTitle: 'Resigned',
    youWon: 'You Won!',
    youLost: 'You Lost',
    drawText: 'Draw!',
    contestCheckmateHint: 'You still have your Contest Move lifeline! Challenge the checkmate in 3D Penalty?',
    bannedMoveNotice: 'Penalty won! Opponent’s move was reversed and cannot be repeated this turn.',
    moveLogTitle: 'Moves',
    noMovesYet: 'Game started — no moves yet.',
    callFriendWorking: 'Consulting Grandmaster AI… Depth {depth}/10',
    callFriendResult: 'Depth {depth} Advice: {move}',
    callFriendApply: 'Play Suggested Move',
    fiftyFiftyDone: '{count} opponent piece(s) frozen for the next turn!',
    contestWon: 'Objection sustained! Previous move reversed.',
    contestLost: 'Objection overruled! The move stands.',
    errorRoomNotFound: 'Room not found or expired.',
    errorRoomFull: 'That room already has two players.',
    rejoinedMatch: 'Reconnected to your match!',
    errorIllegal: 'That move is not legal.',
    errorNotTurn: 'Wait for your turn.',
    errorLifelineUnavailable: 'That lifeline is not available right now.',
    errorContestUnavailable: 'You can only contest right after your opponent moves.',
    errorPenaltyActive: 'Finish the 3D Penalty Series first.',
    errorSettlementUnavailable: 'Penalty settlement is not available yet.',
    lifelineNeedTurn: 'Available on your turn.',
    lifelineNeedContest: 'Available right after your opponent moves.',
    moveToHint: 'Green dot = Move',
    attackHint: 'Red ring = Capture / Damage',
    mudHint: 'Brown aura = Mud (1 cell max)',
    pushHint: 'Amber = Graveler push',
    aiAdviceHint: 'Gold arrow = AI Suggestion',
    tutorialNext: 'Next Step',
    tutorialSkip: 'Exit Tutorial',
    tutorialDone: 'Tutorial Complete! Ready to play?',

    lifelines: {
      callFriend: {
        name: 'Call a Friend',
        short: 'Call a Friend',
        desc: 'Consults an advanced AI (min depth 10) aware of all Pokémon, HP, mud, and rules to suggest your smartest move. Does not consume your turn.',
      },
      fiftyFifty: {
        name: '50:50',
        short: '50:50',
        desc: 'Randomly freezes exactly half of your opponent’s pieces for their next turn only. Frozen pieces cannot move or attack until they thaw.',
      },
      contest: {
        name: 'Contest Move',
        short: 'Contest Move',
        desc: 'Challenge the opponent’s previous move (even Checkmate!) in a 3D Chapayev Penalty shootout. Win to reverse their move and force a different one.',
      },
    },

    pieces: {
      k: { name: 'King', hp: 2, role: 'Royal Piece', desc: 'Moves 1 cell in any direction (can castle if not in mud or check). Losing your King or getting checkmated loses the match.' },
      q: { name: 'Queen', hp: 2, role: 'Attacker', desc: 'Slides any distance orthogonally or diagonally. Reduced to 1 cell while standing in Grimer’s mud.' },
      r: { name: 'Rook', hp: 2, role: 'Attacker', desc: 'Slides any distance horizontally or vertically. Reduced to 1 cell while standing in mud.' },
      b: { name: 'Bishop', hp: 2, role: 'Attacker', desc: 'Slides any distance diagonally. Reduced to 1 cell while standing in mud.' },
      n: { name: 'Knight', hp: 2, role: 'Jumper', desc: 'Jumps in an L-shape over pieces. Stuck in mud: CANNOT move at all until Grimer moves away (since L-jumps exceed 1 cell).' },
      p: { name: 'Pawn', hp: 4, role: 'Tank (4 HP)', desc: 'Has 4 Hit Points (survives 3 Pokémon hits!). Moves forward 1 (or 2 from start if not in mud), captures diagonally, promotes on last rank.' },
      jigglypuff: { name: 'Jigglypuff', hp: 2, role: 'Blocker', desc: 'Slides any distance in 8 directions like a Queen, but CANNOT attack. Use it to block lanes, shield your King, or hold space.' },
      graveler: { name: 'Graveler', hp: 2, role: 'Mover / Pusher', desc: 'Moves 1 adjacent cell. Cannot attack. Ability: push ANY adjacent piece (yours or enemy) 1 cell in any direction into an empty square!' },
      grimer: { name: 'Grimer', hp: 2, role: 'Mud Control', desc: 'Moves 1 adjacent cell. Cannot attack. Passive: all 8 surrounding cells are muddy—pieces inside can only move 1 cell in their normally allowed directions (Knights cannot move at all; Kings are unaffected) until Grimer moves away.' },
      pikachu: { name: 'Pikachu', hp: 2, role: 'Chain Lightning', desc: 'Walks 1–2 cells in any direction (empty). Attacks an adjacent enemy in place with electricity: shocks the target and RECURSIVELY chains to ALL connected adjacent pieces of unlimited length (friendly & enemy), each losing 1 HP. Pikachu itself does NOT conduct electricity.' },
      charmander: { name: 'Charmander', hp: 2, role: 'Ranged Fire', desc: 'Walks 1–2 cells orthogonally (+ shape). Attacks in place at Knight L-shape squares with fire, dealing 1 HP damage over blockers.' },
    },

    helpTabs: {
      overview: 'Rules',
      pokemon: 'Pokémon',
      chess: 'Chess Pieces',
      lifelines: 'Lifelines & Penalty',
    },

    helpOverview: [
      'Each player starts with 5 identical Pokémon cards in hand. If your first row (Rank 1 / 8) has an empty cell, deploying a card there spends your turn.',
      'Hit Points (HP): Pawns start with 4 HP. All other pieces and Pokémon start with 2 HP. Standard chess captures still remove a piece instantly; Pikachu and Charmander deal 1 HP damage per attack.',
      'Games have NO time limit. In online rooms, even if you refresh or reconnect via the same link, your match resumes.',
      'When very few pieces remain or no progress can be made, players can agree to settle the match with the 3D Chapayev Penalty Series!',
    ],

    penalty: {
      title: '3D Chapayev Penalty Series',
      reasonContest: 'Contest Move Challenge',
      reasonSettlement: 'Match Settlement Shootout',
      reasonPractice: 'Practice Mode',
      roundLabel: 'Round',
      overtimeLabel: 'SUDDEN DEATH!',
      shooterLabel: 'Shooting',
      shotsLeft: 'Shots Left',
      dragHint: 'Touch the exact spot on a pawn to flick it — hit low & centered to slide cleanly; high or off-center hits make it tip & roll!',
      aiAiming: 'AI is lining up the shot…',
      waitingShooter: 'Opponent is aiming…',
      hitKing: 'KING KNOCKED DOWN! +1 POINT',
      missKing: 'King stayed standing!',
      suddenDeathToast: 'TIED! Extra pawn sudden-death round!',
      winBanner: '{winner} wins the Penalty Series!',
      continueBtn: 'Continue',
      practiceResetBtn: 'Play Again',
      closePracticeBtn: 'Close',
      shootPower: 'Power',
    },

    tutorialSteps: [
      {
        title: '1/6 — Deploy a Pokémon',
        body: 'Pokémon sit in your card hand. Click the glowing Pikachu card below and place it on the empty cell d1 on your first row!',
      },
      {
        title: '2/6 — HP & Recursive Chain Lightning',
        body: 'Pawns have 4 HP, pieces have 2 HP. Click your Pikachu on e4 and shock the enemy Pawn on e5 — lightning conducts recursively along ALL adjacent pieces (e5 → d6 → c7 → b7 and your Pawn on f5)! Only Pikachu does not conduct electricity.',
      },
      {
        title: '3/6 — Charmander Fire (L-Shape)',
        body: 'Charmander walks 1–2 squares orthogonally (+) and fires in Knight L-shapes without moving. Click Charmander on d4 and hit the Black Knight on e6!',
      },
      {
        title: '4/6 — Mud & Graveler Push',
        body: 'Grimer creates muddy cells all around it (limiting pieces inside to 1 step). Graveler can shove ANY adjacent piece 1 empty square. Try pushing the Black Pawn with Graveler on d4!',
      },
      {
        title: '5/6 — Lifelines (Once Per Game)',
        body: 'You have 3 Millionaire-style lifelines: Call a Friend (Depth-10+ AI), 50:50 (freeze half of enemy pieces for 1 turn), and Contest Move (challenge any move in 3D Penalty). Try activating 50:50 now!',
      },
      {
        title: '6/6 — 3D Chapayev Penalty',
        body: 'Whenever a move is contested or players agree to settle a stalemate, a 3D physics Penalty Series starts. Flick a pawn to knock the opponent’s King!',
      },
    ],
  },

  ru: {
    appTitle: 'ПокеШахматы Арена',
    appSubtitle: 'Шахматы с покемонами, подсказками и 3D-пенальти «Чапаев»',
    noTimeLimit: 'Без лимита времени',
    heroBadge: 'Без лимита времени · 3D Чапаев · ИИ глубина 10+',
    singlePlayer: 'Игра против ИИ',
    singlePlayerDesc: 'Сыграйте против умного ИИ, учитывающего покемонов, HP, грязь и подсказки.',
    aiVsAi: 'ИИ против ИИ',
    aiVsAiDesc: 'Наблюдайте за партией двух ИИ с анимацией ходов, способностями и подсказками.',
    watchMatchBtn: 'Смотреть ИИ vs ИИ',
    aiWhiteLabel: 'ИИ (Белые)',
    aiBlackLabel: 'ИИ (Чёрные)',
    aiWhiteWon: 'Победил ИИ (Белые)!',
    aiBlackWon: 'Победил ИИ (Чёрные)!',
    spectatorBarTitle: 'Матч ИИ против ИИ',
    pauseBtn: 'Пауза',
    resumeBtn: 'Продолжить',
    stepMoveBtn: 'Следующий ход',
    moveDelayLabel: 'Пауза',
    pausedBadge: 'ПАУЗА',
    lastMoveBanner: 'Последний ход ({side}): {move}',
    aiUsedFiftyFifty: '{side} применил 50:50 — заморожено фигур: {count}!',
    aiUsedContest: '{side} активировал «Оспорить ход»! Запуск 3D-пенальти…',
    aiSettleDeadlock: 'Тупик — исход ИИ vs ИИ решится в серии 3D-пенальти!',
    bothLifelinesTitle: 'Подсказки ИИ',
    bothCardsTitle: 'Оставшиеся карты покемонов',
    aiWorkerError: 'Ошибка ИИ — повторяем ход…',
    multiplayer: 'Играть с другом',
    multiplayerDesc: 'Создайте ссылку-приглашение и играйте онлайн с любого устройства.',
    tutorial: 'Обучение',
    tutorialDesc: 'Интерактивный курс: призыв покемонов, HP, способности, подсказки и 3D-пенальти.',
    practicePenalty: 'Тренировка пенальти',
    practicePenaltyDesc: 'Попробуйте физическую 3D-игру «Чапаев» прямо сейчас.',
    joinRoomPlaceholder: 'Код комнаты',
    joinRoomBtn: 'Войти',
    createRoomBtn: 'Создать ссылку для друга',
    aiDifficulty: 'Сила ИИ',
    diffStandard: 'Стандарт',
    diffMaster: 'Мастер (глубина)',
    backToMenu: 'Меню',
    helpBtn: 'Правила и помощь',
    soundOn: 'Звук вкл.',
    soundOff: 'Без звука',
    white: 'Белые',
    black: 'Чёрные',
    you: 'Вы',
    opponent: 'Соперник',
    aiLabel: 'ИИ',
    yourTurn: 'Ваш ход',
    oppTurn: 'Ход соперника',
    aiThinking: 'ИИ думает…',
    waitingFriend: 'Ждём подключения друга…',
    copyLink: 'Скопировать ссылку',
    linkCopied: 'Скопировано!',
    roomLabel: 'Комната',
    shareHint: 'Отправьте эту ссылку другу, чтобы он сразу присоединился.',
    deployPrompt: 'Выберите свободную подсвеченную клетку на первой линии, чтобы выставить {name}.',
    pushPrompt: 'Толчок Гравелера: нажмите на пустую соседнюю клетку, чтобы сдвинуть {name}.',
    cancelSelection: 'Отмена',
    hpLabel: 'HP',
    muddyBadge: 'В грязи (макс. 1 клетка)',
    frozenBadge: 'Заморожена (1 ход)',
    cardsTitle: 'Ваши карты покемонов',
    oppCardsTitle: 'Карты соперника',
    noCardsLeft: 'Все карты выставлены',
    lifelinesTitle: 'Подсказки',
    lifelineUsed: 'Исп.',
    activateBtn: 'Активировать',
    closeBtn: 'Закрыть',
    resignBtn: 'Сдаться',
    newGameBtn: 'Новая игра',
    rematchBtn: 'Реванш',
    settlePenaltyBtn: 'Решить серией пенальти',
    settleProposed: '{side} предлагает решить партию в 3D-пенальти «Чапаев»!',
    acceptBtn: 'Принять',
    declineBtn: 'Отклонить',
    waitingPenaltyResp: 'Ждём ответа соперника на пенальти…',
    checkAlert: 'ШАХ!',
    checkmateTitle: 'Мат!',
    stalemateTitle: 'Пат!',
    penaltyWinTitle: 'Победа в серии пенальти!',
    resignTitle: 'Сдача партии',
    youWon: 'Вы победили!',
    youLost: 'Вы проиграли',
    drawText: 'Ничья!',
    contestCheckmateHint: 'У вас ещё есть «Оспорить ход»! Оспорите мат в 3D-пенальти?',
    bannedMoveNotice: 'Пенальти выиграно! Ход соперника отменён — повторить его нельзя.',
    moveLogTitle: 'Ходы',
    noMovesYet: 'Партия началась — ходов пока нет.',
    callFriendWorking: 'Советуемся с ИИ… Глубина {depth}/10',
    callFriendResult: 'Совет (глубина {depth}): {move}',
    callFriendApply: 'Сделать этот ход',
    fiftyFiftyDone: 'Заморожено фигур соперника на следующий ход: {count}!',
    contestWon: 'Протест принят! Прошлый ход соперника отменён.',
    contestLost: 'Протест отклонён! Ход остаётся в силе.',
    errorRoomNotFound: 'Комната не найдена или устарела.',
    errorRoomFull: 'В этой комнате уже два игрока.',
    rejoinedMatch: 'Вы вернулись в матч!',
    errorIllegal: 'Недопустимый ход.',
    errorNotTurn: 'Сейчас не ваш ход.',
    errorLifelineUnavailable: 'Эта подсказка сейчас недоступна.',
    errorContestUnavailable: 'Оспорить ход можно сразу после хода соперника.',
    errorPenaltyActive: 'Сначала завершите серию 3D-пенальти.',
    errorSettlementUnavailable: 'Ничья по пенальти пока недоступна.',
    lifelineNeedTurn: 'Доступно в ваш ход.',
    lifelineNeedContest: 'Доступно сразу после хода соперника.',
    moveToHint: 'Зелёная точка = ход',
    attackHint: 'Красное кольцо = взятие / урон',
    mudHint: 'Бурая аура = грязь (1 клетка)',
    pushHint: 'Янтарь = толчок Гравелера',
    aiAdviceHint: 'Золотая стрелка = совет ИИ',
    tutorialNext: 'Далее',
    tutorialSkip: 'Выйти из обучения',
    tutorialDone: 'Обучение завершено! Готовы играть?',

    lifelines: {
      callFriend: {
        name: 'Звонок другу',
        short: 'Звонок другу',
        desc: 'Продвинутый ИИ (глубина не менее 10) с учётом покемонов, HP и грязи подскажет лучший ход. Не тратит ваш ход.',
      },
      fiftyFifty: {
        name: '50:50',
        short: '50:50',
        desc: 'Случайно замораживает ровно половину фигур соперника только на следующий ход. Замороженные фигуры не могут ходить и атаковать.',
      },
      contest: {
        name: 'Оспорить ход',
        short: 'Оспорить ход',
        desc: 'Оспорьте прошлый ход соперника (даже мат!) в 3D-пенальти «Чапаев». Победа отменит ход и заставит сделать другой.',
      },
    },

    pieces: {
      k: { name: 'Король', hp: 2, role: 'Главная фигура', desc: 'Ходит на 1 клетку в любом направлении (возможна рокировка вне грязи и шаха). Мат означает поражение.' },
      q: { name: 'Ферзь', hp: 2, role: 'Атакующий', desc: 'Ходит на любое число клеток по прямой и диагонали. В грязи Граймара — только на 1 клетку.' },
      r: { name: 'Ладья', hp: 2, role: 'Атакующий', desc: 'Ходит по вертикали и горизонтали. В грязи — только на 1 клетку.' },
      b: { name: 'Слон', hp: 2, role: 'Атакующий', desc: 'Ходит по диагоналям. В грязи — только на 1 клетку.' },
      n: { name: 'Конь', hp: 2, role: 'Прыгун', desc: 'Прыгает буквой «Г» через фигуры. В грязи НЕ может ходить вообще, пока Граймер не уйдёт (прыжок дальше 1 клетки).' },
      p: { name: 'Пешка', hp: 4, role: 'Танк (4 HP)', desc: '4 единицы здоровья (переживает 3 удара покемонов!). Ходит вперёд на 1 (или 2 со старта вне грязи), бьёт по диагонали.' },
      jigglypuff: { name: 'Джигглипафф', hp: 2, role: 'Блокиратор', desc: 'Ходит как ферзь на любое расстояние во все стороны, но НЕ атакует. Нужен для перекрытия линий и защиты.' },
      graveler: { name: 'Гравелер', hp: 2, role: 'Толкатель', desc: 'Ходит на 1 соседнюю клетку. Не атакует. Способность: сдвинуть ЛЮБУЮ соседнюю фигуру на 1 пустую клетку!' },
      grimer: { name: 'Граймер', hp: 2, role: 'Контроль грязи', desc: 'Ходит на 1 соседнюю клетку. Не атакует. Все 8 клеток вокруг — грязные: фигуры в них ходят лишь на 1 клетку в разрешённых направлениях (кони не ходят совсем, король не затронут), пока Граймер не отойдёт.' },
      pikachu: { name: 'Пикачу', hp: 2, role: 'Цепная молния', desc: 'Ходит на 1–2 пустые клетки в любом направлении. Бьёт молнией с места по соседнему врагу: удар РЕКУРСИВНО проходит по ВСЕМ соединённым соседним фигурам любой длины (своим и чужим), снимая по 1 HP. Сам Пикачу НЕ проводит электричество.' },
      charmander: { name: 'Чармандер', hp: 2, role: 'Дальний огонь', desc: 'Ходит на 1–2 пустые клетки крестом (+). Атакует огнём с места по траектории коня (буквой «Г»), снимая 1 HP.' },
    },

    helpTabs: {
      overview: 'Правила',
      pokemon: 'Покемоны',
      chess: 'Фигуры',
      lifelines: 'Подсказки и пенальти',
    },

    helpOverview: [
      'В начале у каждого игрока 5 одинаковых карт покемонов. Если на вашей первой линии (1-я / 8-я горизонталь) есть свободная клетка, можно выставить покемона вместо хода.',
      'Здоровье (HP): у пешки 4 HP, у остальных фигур и покемонов — 2 HP. Обычные шахматные взятия убирают фигуру сразу, а Пикачу и Чармандер снимают по 1 HP.',
      'В партии НЕТ лимита времени. В онлайн-комнате можно обновить страницу и продолжить по той же ссылке.',
      'Если фигур осталось мало или игра зашла в тупик, игроки могут согласиться решить партию в 3D-пенальти «Чапаев»!',
    ],

    penalty: {
      title: 'Серия пенальти «Чапаев» 3D',
      reasonContest: 'Оспаривание хода',
      reasonSettlement: 'Решающая серия пенальти',
      reasonPractice: 'Тренировка',
      roundLabel: 'Раунд',
      overtimeLabel: 'ДОП. ВРЕМЯ!',
      shooterLabel: 'Бьёт',
      shotsLeft: 'Осталось ударов',
      dragHint: 'Сила действует в точке касания пешки — бейте ниже и по центру для скольжения; удар высоко или сбоку завалит и закрутит её!',
      aiAiming: 'ИИ прицеливается…',
      waitingShooter: 'Соперник целится…',
      hitKing: 'КОРОЛЬ СБИТ! +1 ОЧКО',
      missKing: 'Король устоял!',
      suddenDeathToast: 'НИЧЬЯ! Дополнительный раунд по 1 пешке!',
      winBanner: '{winner} побеждает в серии пенальти!',
      continueBtn: 'Продолжить',
      practiceResetBtn: 'Сыграть снова',
      closePracticeBtn: 'Закрыть',
      shootPower: 'Сила',
    },

    tutorialSteps: [
      {
        title: '1/6 — Призыв покемона',
        body: 'Покемоны лежат у вас в руке. Нажмите на светящуюся карту Пикачу и поставьте его на пустую клетку d1 на первой линии!',
      },
      {
        title: '2/6 — HP и рекурсивная цепная молния',
        body: 'У пешки 4 HP, у остальных — 2 HP. Нажмите на Пикачу (e4) и ударьте вражескую пешку (e5) — молния рекурсивно пройдёт по ВСЕЙ цепи соседей (e5 → d6 → c7 → b7 и вашей пешке f5)! Только Пикачу не проводит электричество.',
      },
      {
        title: '3/6 — Огонь Чармандера (буквой «Г»)',
        body: 'Чармандер ходит на 1–2 клетки крестом (+) и бьёт огнём по ходу коня с места. Выберите Чармандера (d4) и ударьте чёрного коня (e6)!',
      },
      {
        title: '4/6 — Грязь и толчок Гравелера',
        body: 'Граймер создаёт грязь вокруг себя (макс. 1 клетка хода). Гравелер может толкнуть ЛЮБУЮ соседнюю фигуру на 1 пустую клетку. Сдвиньте чёрную пешку Гравелером (d4)!',
      },
      {
        title: '5/6 — Подсказки (по 1 разу за игру)',
        body: 'У вас 3 подсказки в стиле «Кто хочет стать миллионером»: Звонок другу (ИИ глубины 10+), 50:50 (заморозка половины врагов) и Оспорить ход (3D-пенальти). Активируйте 50:50!',
      },
      {
        title: '6/6 — 3D-пенальти «Чапаев»',
        body: 'При оспаривании хода или соглашении на ничью запускается физическая 3D-серия пенальти. Щёлкните пешкой по королю соперника!',
      },
    ],
  },
};

export function makeTranslator(lang) {
  const dict = TRANSLATIONS[lang] || TRANSLATIONS.en;
  return function t(keyPath, vars = {}) {
    const parts = keyPath.split('.');
    let cur = dict;
    for (const p of parts) {
      if (cur && typeof cur === 'object' && p in cur) cur = cur[p];
      else return keyPath;
    }
    if (typeof cur === 'string') {
      return cur.replace(/\{(\w+)\}/g, (_, k) => (k in vars ? String(vars[k]) : `{${k}}`));
    }
    return cur;
  };
}
