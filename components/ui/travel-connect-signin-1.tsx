import { useId } from "react";

const continents = [
  "M14 45 43 32 77 28 103 18 126 29 132 44 115 55 111 77 97 87 84 82 76 101 65 94 53 76 34 71 29 61Z",
  "M133 25 158 12 178 19 166 42 147 54 135 43Z",
  "M82 105 100 101 123 116 137 135 126 152 117 171 102 188 93 174 94 151 83 132Z",
  "M176 63 191 48 210 52 222 38 250 33 277 19 307 27 326 42 347 43 366 52 353 62 334 66 322 87 302 94 291 117 281 107 270 92 253 105 245 90 227 90 214 78 193 83Z",
  "M178 89 201 81 222 94 234 110 221 125 212 149 197 155 184 137 180 120 169 106Z",
  "M285 121 297 117 316 127 312 136 299 132Z",
  "M308 153 330 142 351 151 365 166 355 178 332 176 318 183 302 170Z",
];

const nodes = [[53, 64], [91, 117], [191, 70], [241, 101], [313, 66], [335, 158]] as const;

export function TravelConnectSignIn({ className }: { className?: string }) {
  const dots = useId();
  return (
    <svg className={className} viewBox="0 0 390 202" aria-hidden="true" focusable="false">
      <defs>
        <pattern id={dots} width="5" height="5" patternUnits="userSpaceOnUse">
          <circle cx="2.5" cy="2.5" r=".87" fill="#879ff3" />
        </pattern>
      </defs>
      {continents.map((shape) => <path key={shape} d={shape} fill={`url(#${dots})`} />)}
      <path d="M53 64 91 117 191 70 241 101 313 66 335 158" fill="none" stroke="#5576ed" strokeWidth="1.35" />
      {nodes.map(([x, y]) => (
        <g key={x}>
          <circle cx={x} cy={y} r="5.5" fill="#c0cdfc" />
          <circle cx={x} cy={y} r="2.6" fill="#4a68df" />
        </g>
      ))}
    </svg>
  );
}
