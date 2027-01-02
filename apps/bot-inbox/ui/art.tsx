export function WelcomeArt() {
  return (
    <svg aria-hidden="true" width="260" height="166" viewBox="0 0 260 166" fill="none"
      stroke="#1f2322" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
      <g transform="rotate(8 169 63)">
        <path fill="#73a89a" d="M117 64Q116 29 148 28L190 27Q222 27 222 58Q223 84 208 92Q210 104 220 112Q201 111 189 98L147 99Q117 99 117 64Z" />
        <g fill="#1f2322">
          <circle cx="156" cy="62" r="4" />
          <circle cx="175" cy="62" r="4" />
          <circle cx="194" cy="62" r="4" />
        </g>
      </g>
      <g transform="rotate(-7 91 94)">
        <path d="M91 57V39" />
        <circle fill="#ed313e" cx="91" cy="36" r="6" />
        <path fill="#e1d5cd" d="M46 81Q32 78 32 91Q32 105 46 102ZM137 79Q152 77 152 90Q152 104 137 101Z" />
        <path fill="#1f2322" d="M43 107Q44 125 62 132L53 148Q68 150 85 136L116 135Q146 134 144 101Z" />
        <path fill="#fdfcfb" d="M41 91Q40 56 72 55L111 54Q144 53 143 91Q144 131 114 131L82 132Q70 144 51 146Q60 137 61 130Q40 125 41 91Z" />
        <path strokeWidth="8" d="M71 85v8m41-9v8" />
        <path strokeWidth="3.5" d="M81 103q11 14 22-1" />
        <path stroke="#e1d5cd" strokeWidth="5" d="M57 102h7m56-1h7" />
      </g>
      <path strokeWidth="2" strokeDasharray="3 6" d="M8 77Q8 51 38 40" />
      <path fill="#fdfcfb" strokeWidth="2" d="M22 29L64 12L50 49L40 36Z M40 36L64 12" />
      <path fill="#ed313e" stroke="none" d="M119 6Q120 18 130 19Q120 21 119 32Q117 21 107 19Q117 17 119 6Z" />
      <path stroke="#73a89a" d="M166 121q1 14 12 15q-11 2-12 13q-2-11-12-13q10-1 12-15Z" />
      <path d="M236 50l8-7m-5 18 12-2M25 128l-6 6" />
    </svg>
  )
}

export function ChatPattern() {
  return (
    <svg aria-hidden="true" width="100%" height="100%">
      <defs>
        <pattern id="inbox-doodles" width="300" height="246" patternUnits="userSpaceOnUse">
          <g fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path transform="rotate(-12 37 37)" d="M20 38q0-11 10-11h15q9 0 9 11t-9 11H30q-10 0-10-11ZM37 27v-7m-2 0h4m-9 15v3m14-3v3m-10 4q3 3 6 0M16 36v5m42-5v5" />
            <path d="M115 45l-10 15a8 8 0 0 1-13-9l13-19a5 5 0 0 1 8 6l-13 18q-4 1-3-3l10-15" />
            <g transform="rotate(-24 176 30)">
              <circle cx="176" cy="30" r="13" />
              <path d="M163 27c-31 11 56 11 26 0m-19-3 3-2" />
            </g>
            <path d="M241 28l37 9-7 27-36-9ZM241 28l15 20 22-11m-43 18 17-12m9 2 10 19" />

            <path d="M47 110l44-16-17 37-10-14ZM64 117l27-23m-27 23-2 11 7-4M58 131c-10 20-33 10-21 1s8 18-15 11" />
            <path d="M144 86q1 17 14 18-13 3-14 16-2-14-14-16 12-2 14-18Zm15 29v8m-4-4h8" />
            <path d="M200 128q2-18 21-15c25 5 16 39-7 32l-11 4 3-9q-7-6-6-12Zm17-3c-6-10-16 0-1 10 17-8 8-18 1-10Z" />
            <path d="M289 92l-19 21 10 1-4 14 18-22-10 1Z" />

            <path d="M14 209l4-12 21-21 8 8-22 21Zm4-12 7 8m9-24 8 8m-22 24q14-8 21-1t15 0" />
            <path transform="rotate(10 107 196)" d="M88 196a19 16 0 1 1 38 0q0 13-19 13t-19-13Zm6 0q0-7 13-7t13 7-13 7-13-7Zm8-1v2m8-1h4m-14 17h14" />
            <path d="M170 183l28-3q5 21-11 22t-17-19Zm29 1q13-3 8 6-2 4-9 4m-21-18q-5-4-2-9m9 8q-6-6-3-12" />
            <path d="M273 187l2 11 10 4-10 5-2 11-7-9-11 1 6-9-4-10 10 4Zm-25 22-14 6m15 0-21 12m30-10-12 9" />
          </g>
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="url(#inbox-doodles)" />
    </svg>
  )
}

const paths = {
  search: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0ZM16 16l5 5',
  filters: 'M4 7h4m4 0h8M4 17h8m4 0h4M8 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0m4 10a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  back: 'M20 12H4m7-7-7 7 7 7',
  refresh: 'M20 10a8.3 8.3 0 1 0-.9 6M20 4v6h-6',
  clip: 'M20 11l-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l9-9a3.8 3.8 0 1 1 5.4 5.4l-9 9a2 2 0 0 1-2.8-2.8l8-8',
  read: 'm2 13 5 5L17 6M12 16l2 2 8-10',
  send: 'M3 4l18 8-18 8 3-8-3-8ZM6 12h15',
  shield: 'M12 2 4 5v6q0 7 8 11 8-4 8-11V5ZM9 12l2 2 4-4',
  close: 'm6 6 12 12M18 6 6 18',
  inbox: 'M2 13 5.5 5h13l3.5 8v5a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2ZM2 13h6l2 3h4l2-3h6',
};
export function Icon({ name }: { name: keyof typeof paths }) {
  return <svg width="21" height="21" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]} />
    {name === 'inbox' && <path stroke="#ed313e" d="m9 9 3 2 3-2" />}
  </svg>;
}
