import type { ReactNode } from 'react';

/** The pictures of the push intro card: a phone with the one thing to tap in
 * the accent colour. Drawn, not screenshots, so they follow the theme and hold
 * no words to translate; the step beside each one says it. */
function Phone({ children }: { children: ReactNode }) {
  return (
    <svg aria-hidden="true" className="push-pic" viewBox="0 0 90 140">
      <rect className="push-pic__body" height="136" rx="12" width="86" x="2" y="2" />
      {children}
    </svg>
  );
}

function Lines({ y, count }: { y: number; count: number }) {
  return (
    <>
      {Array.from({ length: count }, (_, i) => y + i * 11).map((at, i) => (
        <rect
          className="push-pic__dim"
          height="4"
          key={at}
          rx="2"
          width={i % 2 === 0 ? 62 : 46}
          x="14"
          y={at}
        />
      ))}
    </>
  );
}

function Bell({ x, y }: { x: number; y: number }) {
  return (
    <path
      className="push-pic__on-hit"
      d="M-5 3.5h10M-3.5 3.5V-1a3.5 3.5 0 0 1 7 0v4.5M-1 6h2"
      transform={`translate(${x} ${y})`}
    />
  );
}

/** The browser's bottom bar, Share lit. */
export function SharePicture() {
  return (
    <Phone>
      <Lines count={6} y={20} />
      <path
        className="push-pic__line"
        d="M3 108h84M17 119l-4 4 4 4M27 119l4 4-4 4M61 119h7v8h-7zM75 119h5v8h-5z"
      />
      <circle className="push-pic__hit" cx="45" cy="122" r="12" />
      <path className="push-pic__on-hit" d="M42 121h-2v7h10v-7h-2M45 124v-9M42 118l3-3 3 3" />
    </Phone>
  );
}

/** The share sheet, Add to Home Screen lit. */
export function HomePicture() {
  return (
    <Phone>
      <Lines count={2} y={18} />
      <path
        className="push-pic__sheet"
        d="M3 50a8 8 0 0 1 8-8h68a8 8 0 0 1 8 8v76a11 11 0 0 1-11 11H14a11 11 0 0 1-11-11z"
      />
      <rect className="push-pic__dim" height="4" rx="2" width="40" x="14" y="56" />
      <rect className="push-pic__hit" height="24" rx="6" width="74" x="8" y="72" />
      <rect className="push-pic__on-hit-fill" height="4" rx="2" width="36" x="16" y="82" />
      <path className="push-pic__on-hit" d="M64 78h12v12H64zM70 81v6M67 84h6" />
      <rect className="push-pic__dim" height="4" rx="2" width="46" x="14" y="108" />
      <rect className="push-pic__dim" height="4" rx="2" width="34" x="14" y="121" />
    </Phone>
  );
}

/** This site, with the button lit. */
export function TurnOnPicture() {
  return (
    <Phone>
      <image height="22" href="/apple-touch-icon.png" width="22" x="34" y="18" />
      <Lines count={3} y={54} />
      <rect className="push-pic__hit" height="24" rx="6" width="70" x="10" y="94" />
      <Bell x={24} y={105} />
      <rect className="push-pic__on-hit-fill" height="4" rx="2" width="36" x="36" y="104" />
    </Phone>
  );
}

/** The permission question, Allow lit. */
export function AllowPicture() {
  return (
    <Phone>
      <Lines count={2} y={18} />
      <rect className="push-pic__sheet" height="72" rx="8" width="74" x="8" y="44" />
      <rect className="push-pic__dim" height="4" rx="2" width="54" x="18" y="54" />
      <rect className="push-pic__dim" height="4" rx="2" width="38" x="26" y="64" />
      <rect className="push-pic__hit" height="16" rx="8" width="58" x="16" y="76" />
      <path className="push-pic__on-hit" d="m40 84 4 4 7-8" />
      <rect className="push-pic__dim" height="4" rx="2" width="26" x="32" y="102" />
    </Phone>
  );
}

/** A locked phone with an alert on it. */
export function AlertPicture() {
  return (
    <Phone>
      <rect className="push-pic__dim" height="12" rx="3" width="40" x="25" y="22" />
      <rect className="push-pic__dim" height="4" rx="2" width="26" x="32" y="40" />
      <rect className="push-pic__hit" height="34" rx="7" width="76" x="7" y="58" />
      <Bell x={19} y={74} />
      <rect className="push-pic__on-hit-fill" height="4" rx="2" width="44" x="31" y="68" />
      <rect className="push-pic__on-hit-fill" height="4" rx="2" width="32" x="31" y="78" />
    </Phone>
  );
}
