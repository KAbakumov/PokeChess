/**
 * Crisp inline SVG renderers for:
 * - Classic Staunton chess pieces (White ivory / Black obsidian)
 * - 5 Custom Pokémon board pieces on team-colored pedestals (White gold / Black crimson)
 * - Who Wants to Be a Millionaire-inspired Lifeline oval medallions
 */

export function renderPieceSvg(type, color) {
  const isW = color === 'w';
  const fill = isW ? '#FAF3E3' : '#262322';
  const stroke = isW ? '#433422' : '#E7C878';
  const accent = isW ? '#D4B47C' : '#574F49';

  switch (type) {
    case 'p':
      return `<svg viewBox="0 0 64 64" class="piece-svg" aria-hidden="true">
        <ellipse cx="32" cy="54" rx="18" ry="5" fill="${fill}" stroke="${stroke}" stroke-width="2.5"/>
        <path d="M20 52 C22 42 25 36 27 29 L37 29 C39 36 42 42 44 52 Z" fill="${fill}" stroke="${stroke}" stroke-width="2.5" stroke-linejoin="round"/>
        <rect x="23" y="26" width="18" height="4.5" rx="2.2" fill="${accent}" stroke="${stroke}" stroke-width="2"/>
        <circle cx="32" cy="18" r="9.5" fill="${fill}" stroke="${stroke}" stroke-width="2.5"/>
        <circle cx="29" cy="15" r="2.2" fill="#fff" opacity="${isW ? 0.65 : 0.22}"/>
      </svg>`;

    case 'r':
      return `<svg viewBox="0 0 64 64" class="piece-svg" aria-hidden="true">
        <rect x="14" y="49" width="36" height="8" rx="3" fill="${fill}" stroke="${stroke}" stroke-width="2.5"/>
        <path d="M19 49 L21 25 L43 25 L45 49 Z" fill="${fill}" stroke="${stroke}" stroke-width="2.5"/>
        <path d="M16 25 L16 11 L24 11 L24 17 L28 17 L28 11 L36 11 L36 17 L40 17 L40 11 L48 11 L48 25 Z" fill="${fill}" stroke="${stroke}" stroke-width="2.5" stroke-linejoin="round"/>
        <rect x="20" y="24" width="24" height="4" rx="1.5" fill="${accent}" stroke="${stroke}" stroke-width="1.8"/>
        <rect x="29" y="33" width="6" height="9" rx="3" fill="${stroke}" opacity="0.4"/>
      </svg>`;

    case 'n':
      return `<svg viewBox="0 0 64 64" class="piece-svg" aria-hidden="true">
        <rect x="14" y="49" width="36" height="8" rx="3" fill="${fill}" stroke="${stroke}" stroke-width="2.5"/>
        <path d="M20 49 C20 40 24 34 27 29 C23 30 19 32 15 30 C13 28 16 21 21 17 L22 10 L28 15 C36 14 45 20 45 31 C45 39 42 44 43 49 Z" fill="${fill}" stroke="${stroke}" stroke-width="2.5" stroke-linejoin="round"/>
        <path d="M31 18 C38 22 40 31 38 43" fill="none" stroke="${accent}" stroke-width="3" stroke-linecap="round"/>
        <circle cx="25.5" cy="21" r="2.2" fill="${stroke}"/>
        <circle cx="17.5" cy="27.5" r="1.3" fill="${stroke}"/>
      </svg>`;

    case 'b':
      return `<svg viewBox="0 0 64 64" class="piece-svg" aria-hidden="true">
        <ellipse cx="32" cy="53" rx="19" ry="5.5" fill="${fill}" stroke="${stroke}" stroke-width="2.5"/>
        <path d="M21 51 C23 41 25 36 26 32 L38 32 C39 36 41 41 43 51 Z" fill="${fill}" stroke="${stroke}" stroke-width="2.5"/>
        <path d="M32 13 C23 18 20 26 24 32 L40 32 C44 26 41 18 32 13 Z" fill="${fill}" stroke="${stroke}" stroke-width="2.5" stroke-linejoin="round"/>
        <path d="M29 21 L35 27 M35 21 L29 27" stroke="${stroke}" stroke-width="2.4" stroke-linecap="round"/>
        <circle cx="32" cy="10" r="3.5" fill="${accent}" stroke="${stroke}" stroke-width="2"/>
        <rect x="22" y="31" width="20" height="4" rx="2" fill="${accent}" stroke="${stroke}" stroke-width="1.8"/>
      </svg>`;

    case 'q':
      return `<svg viewBox="0 0 64 64" class="piece-svg" aria-hidden="true">
        <ellipse cx="32" cy="53" rx="20" ry="5.5" fill="${fill}" stroke="${stroke}" stroke-width="2.5"/>
        <path d="M18 50 L21 40 L43 40 L46 50 Z" fill="${fill}" stroke="${stroke}" stroke-width="2.5"/>
        <path d="M14 21 L21 40 L43 40 L50 21 L40 31 L32 15 L24 31 Z" fill="${fill}" stroke="${stroke}" stroke-width="2.5" stroke-linejoin="round"/>
        <circle cx="14" cy="17" r="3.6" fill="${accent}" stroke="${stroke}" stroke-width="2"/>
        <circle cx="24" cy="12" r="3.6" fill="${accent}" stroke="${stroke}" stroke-width="2"/>
        <circle cx="32" cy="10" r="3.8" fill="${accent}" stroke="${stroke}" stroke-width="2"/>
        <circle cx="40" cy="12" r="3.6" fill="${accent}" stroke="${stroke}" stroke-width="2"/>
        <circle cx="50" cy="17" r="3.6" fill="${accent}" stroke="${stroke}" stroke-width="2"/>
        <rect x="20" y="38" width="24" height="4.5" rx="2" fill="${accent}" stroke="${stroke}" stroke-width="1.8"/>
      </svg>`;

    case 'k':
      return `<svg viewBox="0 0 64 64" class="piece-svg" aria-hidden="true">
        <path d="M32 6 L32 19 M26 11 L38 11" stroke="${stroke}" stroke-width="3.6" stroke-linecap="round"/>
        <ellipse cx="32" cy="53" rx="20" ry="5.5" fill="${fill}" stroke="${stroke}" stroke-width="2.5"/>
        <path d="M19 50 L21 40 L43 40 L45 50 Z" fill="${fill}" stroke="${stroke}" stroke-width="2.5"/>
        <path d="M15 28 C15 19 25 18 32 24 C39 18 49 19 49 28 C49 34 45 38 43 40 L21 40 C19 38 15 34 15 28 Z" fill="${fill}" stroke="${stroke}" stroke-width="2.5" stroke-linejoin="round"/>
        <path d="M32 24 L32 40" stroke="${stroke}" stroke-width="2" opacity="0.5"/>
        <rect x="20" y="38" width="24" height="4.5" rx="2" fill="${accent}" stroke="${stroke}" stroke-width="1.8"/>
      </svg>`;

    // --- Pokémon Chess Tokens with team pedestals ---
    case 'jigglypuff':
      return renderPokemonToken(color, `
        <path d="M19 22 L17 11 L27 17 Z" fill="#F9B8CE" stroke="#5A283A" stroke-width="2.2" stroke-linejoin="round"/>
        <path d="M45 22 L47 11 L37 17 Z" fill="#F9B8CE" stroke="#5A283A" stroke-width="2.2" stroke-linejoin="round"/>
        <path d="M19 19 L19 14 L24 17 Z" fill="#4A2D38"/>
        <path d="M45 19 L45 14 L40 17 Z" fill="#4A2D38"/>
        <circle cx="32" cy="31" r="16" fill="#FCC7DA" stroke="#5A283A" stroke-width="2.4"/>
        <path d="M27 17 C31 12 37 13 38 19 C38 22 33 23 32 20" fill="#F9B8CE" stroke="#5A283A" stroke-width="2.1" stroke-linecap="round"/>
        <circle cx="25" cy="30" r="5" fill="#fff" stroke="#5A283A" stroke-width="1.6"/>
        <circle cx="39" cy="30" r="5" fill="#fff" stroke="#5A283A" stroke-width="1.6"/>
        <circle cx="25.5" cy="30.5" r="3.4" fill="#1C9EA6"/>
        <circle cx="38.5" cy="30.5" r="3.4" fill="#1C9EA6"/>
        <circle cx="24.2" cy="29" r="1.4" fill="#fff"/>
        <circle cx="37.2" cy="29" r="1.4" fill="#fff"/>
        <path d="M29 37 Q32 40 35 37" fill="none" stroke="#5A283A" stroke-width="2" stroke-linecap="round"/>
      `);

    case 'graveler':
      return renderPokemonToken(color, `
        <path d="M16 32 L11 26 L16 21" fill="#8C7E71" stroke="#362C24" stroke-width="2.2" stroke-linejoin="round"/>
        <path d="M48 32 L53 26 L48 21" fill="#8C7E71" stroke="#362C24" stroke-width="2.2" stroke-linejoin="round"/>
        <polygon points="22,16 32,12 42,16 48,27 45,40 32,46 19,40 16,27" fill="#A09080" stroke="#362C24" stroke-width="2.4" stroke-linejoin="round"/>
        <path d="M22 16 L28 24 L20 31 M42 16 L36 24 L44 31 M28 38 L36 38" fill="none" stroke="#6E6053" stroke-width="2"/>
        <path d="M22 26 L29 29 L23 31 Z" fill="#FDE68A" stroke="#362C24" stroke-width="1.5"/>
        <path d="M42 26 L35 29 L41 31 Z" fill="#FDE68A" stroke="#362C24" stroke-width="1.5"/>
        <path d="M25 36 L39 36" stroke="#362C24" stroke-width="2.4" stroke-linecap="round"/>
        <path d="M28 35 L29 38 M36 35 L35 38" stroke="#fff" stroke-width="1.6"/>
      `);

    case 'grimer':
      return renderPokemonToken(color, `
        <path d="M13 43 C14 34 19 30 22 23 C25 14 35 12 40 20 C44 26 49 28 51 39 C52 44 45 47 32 47 C19 47 12 46 13 43 Z" fill="#9260B8" stroke="#3B1D54" stroke-width="2.4" stroke-linejoin="round"/>
        <path d="M19 32 C24 30 28 34 32 32 C36 30 41 33 45 31" fill="none" stroke="#B687DA" stroke-width="2.4" stroke-linecap="round"/>
        <circle cx="26" cy="25" r="4.5" fill="#fff" stroke="#3B1D54" stroke-width="1.8"/>
        <circle cx="37" cy="24" r="4.2" fill="#fff" stroke="#3B1D54" stroke-width="1.8"/>
        <circle cx="26.5" cy="25.5" r="1.8" fill="#1E1426"/>
        <circle cx="36.5" cy="24.5" r="1.7" fill="#1E1426"/>
        <path d="M22 33 Q32 44 42 33 Z" fill="#512470" stroke="#3B1D54" stroke-width="2"/>
        <path d="M16 45 C18 49 24 49 26 46 C31 50 38 49 41 46" fill="#7D4C9E" opacity="0.85"/>
      `);

    case 'pikachu':
      return renderPokemonToken(color, `
        <path d="M22 24 L13 9 L28 19 Z" fill="#FDE047" stroke="#4D3604" stroke-width="2.2" stroke-linejoin="round"/>
        <path d="M13 9 L19 13 L16 16 Z" fill="#2A2118"/>
        <path d="M42 24 L51 9 L36 19 Z" fill="#FDE047" stroke="#4D3604" stroke-width="2.2" stroke-linejoin="round"/>
        <path d="M51 9 L45 13 L48 16 Z" fill="#2A2118"/>
        <path d="M44 35 L54 27 L49 22 L56 15" fill="none" stroke="#FACC15" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/>
        <circle cx="32" cy="31" r="15" fill="#FDE047" stroke="#4D3604" stroke-width="2.4"/>
        <circle cx="22.5" cy="34.5" r="3.8" fill="#EF4444" opacity="0.9"/>
        <circle cx="41.5" cy="34.5" r="3.8" fill="#EF4444" opacity="0.9"/>
        <circle cx="26.5" cy="28" r="2.7" fill="#23190B"/>
        <circle cx="37.5" cy="28" r="2.7" fill="#23190B"/>
        <circle cx="25.7" cy="27" r="1" fill="#fff"/>
        <circle cx="36.7" cy="27" r="1" fill="#fff"/>
        <path d="M28 35 Q32 38 36 35" fill="none" stroke="#23190B" stroke-width="2" stroke-linecap="round"/>
      `);

    case 'charmander':
      return renderPokemonToken(color, `
        <path d="M45 36 C51 35 53 31 53 24" fill="none" stroke="#EA580C" stroke-width="4" stroke-linecap="round"/>
        <path d="M53 24 C50 20 53 14 55 12 C56 16 60 19 57 24 C56 26 54 26 53 24 Z" fill="#FACC15" stroke="#B91C1C" stroke-width="1.6"/>
        <ellipse cx="30" cy="38" rx="12" ry="9" fill="#F97316" stroke="#5C2006" stroke-width="2.2"/>
        <ellipse cx="30" cy="40" rx="7.5" ry="6" fill="#FDE68A"/>
        <circle cx="30" cy="24" r="12.5" fill="#F97316" stroke="#5C2006" stroke-width="2.4"/>
        <circle cx="25.5" cy="22.5" r="3.2" fill="#fff" stroke="#5C2006" stroke-width="1.4"/>
        <circle cx="34.5" cy="22.5" r="3.2" fill="#fff" stroke="#5C2006" stroke-width="1.4"/>
        <circle cx="26" cy="23" r="1.9" fill="#0F766E"/>
        <circle cx="34" cy="23" r="1.9" fill="#0F766E"/>
        <path d="M24 29 Q30 34 36 29" fill="none" stroke="#5C2006" stroke-width="2" stroke-linecap="round"/>
      `);

    default:
      return '';
  }
}

function renderPokemonToken(color, innerSvg) {
  const isW = color === 'w';
  const rim = isW ? '#F8EED3' : '#231D1E';
  const ring = isW ? '#C89B3C' : '#DC4A4A';
  const baseShadow = isW ? '#8C6B23' : '#6A1C1C';
  return `<svg viewBox="0 0 64 64" class="piece-svg piece-pokemon" aria-hidden="true">
    <ellipse cx="32" cy="54" rx="22" ry="6.5" fill="${baseShadow}" opacity="0.55"/>
    <ellipse cx="32" cy="51" rx="22" ry="6.5" fill="${rim}" stroke="${ring}" stroke-width="2.8"/>
    <ellipse cx="32" cy="49" rx="18" ry="4.5" fill="${isW ? '#FFFFFF' : '#3B3033'}" opacity="0.6"/>
    ${innerSvg}
    <circle cx="51" cy="49" r="5" fill="${ring}" stroke="${isW ? '#fff' : '#FDE68A'}" stroke-width="1.5"/>
  </svg>`;
}

/**
 * Who Wants to Be a Millionaire-inspired oval Lifeline medallion SVGs.
 */
export function renderLifelineIcon(kind) {
  if (kind === 'callFriend') {
    return `<svg viewBox="0 0 80 48" class="lifeline-medallion-svg" aria-hidden="true">
      <defs>
        <linearGradient id="llBlue1" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#224494"/>
          <stop offset="50%" stop-color="#0D1F52"/>
          <stop offset="100%" stop-color="#19347A"/>
        </linearGradient>
        <linearGradient id="llGold1" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#F6DC94"/>
          <stop offset="50%" stop-color="#B98A32"/>
          <stop offset="100%" stop-color="#F7E3AA"/>
        </linearGradient>
      </defs>
      <ellipse cx="40" cy="24" rx="37" ry="21" fill="url(#llBlue1)" stroke="url(#llGold1)" stroke-width="3"/>
      <path d="M29 17 C29 14 33 13 35 16 L37 20 C38 22 36 24 35 25 C37 28 40 31 43 33 C44 32 46 30 48 31 L52 33 C55 35 54 39 51 39 C40 39 29 28 29 17 Z" fill="#F8FAFC" stroke="#F6DC94" stroke-width="1.5"/>
      <path d="M46 14 C51 14 55 18 55 23 M46 19 C48.5 19 50.5 21 50.5 23.5" fill="none" stroke="#F6DC94" stroke-width="2" stroke-linecap="round"/>
    </svg>`;
  }

  if (kind === 'fiftyFifty') {
    return `<svg viewBox="0 0 80 48" class="lifeline-medallion-svg" aria-hidden="true">
      <defs>
        <linearGradient id="llBlue2" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#224494"/>
          <stop offset="50%" stop-color="#0D1F52"/>
          <stop offset="100%" stop-color="#19347A"/>
        </linearGradient>
        <linearGradient id="llGold2" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#F6DC94"/>
          <stop offset="50%" stop-color="#B98A32"/>
          <stop offset="100%" stop-color="#F7E3AA"/>
        </linearGradient>
      </defs>
      <ellipse cx="40" cy="24" rx="37" ry="21" fill="url(#llBlue2)" stroke="url(#llGold2)" stroke-width="3"/>
      <text x="40" y="30" text-anchor="middle" fill="#FFFFFF" font-family="Rubik, sans-serif" font-weight="700" font-size="19" letter-spacing="0.5">50:50</text>
    </svg>`;
  }

  // Court hammer / gavel for Contest Move
  return `<svg viewBox="0 0 80 48" class="lifeline-medallion-svg" aria-hidden="true">
    <defs>
      <linearGradient id="llBlue3" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#224494"/>
        <stop offset="50%" stop-color="#0D1F52"/>
        <stop offset="100%" stop-color="#19347A"/>
      </linearGradient>
      <linearGradient id="llGold3" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#F6DC94"/>
        <stop offset="50%" stop-color="#B98A32"/>
        <stop offset="100%" stop-color="#F7E3AA"/>
      </linearGradient>
    </defs>
    <ellipse cx="40" cy="24" rx="37" ry="21" fill="url(#llBlue3)" stroke="url(#llGold3)" stroke-width="3"/>
    <rect x="26" y="13" width="17" height="10" rx="2.5" transform="rotate(-32 34 18)" fill="#F6DC94" stroke="#5A3912" stroke-width="1.6"/>
    <rect x="37" y="19" width="20" height="4.5" rx="2" transform="rotate(58 37 19)" fill="#F8FAFC" stroke="#5A3912" stroke-width="1.2"/>
    <rect x="22" y="34" width="22" height="4.5" rx="2" fill="#B98A32" stroke="#F6DC94" stroke-width="1.2"/>
  </svg>`;
}
