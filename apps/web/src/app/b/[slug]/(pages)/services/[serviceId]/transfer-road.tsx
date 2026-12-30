import { cn } from '@/lib/utils';

/** The van of the road drawing, in the business's colour. */
export function Van({
  at,
  scale,
  still = false,
}: {
  at: [number, number];
  scale: number;
  /** Parked, without driving in. */
  still?: boolean;
}) {
  return (
    <g transform={`translate(${at[0]} ${at[1]}) scale(${scale})`}>
      <g
        className={cn(
          !still && 'motion-safe:animate-[transfer-drive_1.1s_cubic-bezier(.16,.8,.3,1)_backwards]',
        )}
      >
        <rect x="26" y="2" width="30" height="13" rx="3" fill="#facc15" />
        <rect x="60" y="5" width="24" height="10" rx="3" fill="#64748b" />
        <path
          d="M8 24a10 10 0 0 1 10-10h84c9 0 15 3 20 10l11 15 15 4c5 1.5 8 5 8 10v9a5 5 0 0 1-5 5H13a5 5 0 0 1-5-5z"
          fill="var(--primary)"
        />
        <path d="M18 22h26v17H18zM50 22h26v17H50zM82 22h19c6 0 10 2 13 6l8 11H82z" fill="#e0f2fe" />
        <path d="M8 50h148" stroke="#ffffff" strokeWidth="3" />
        <rect x="149" y="50" width="8" height="7" rx="2" fill="#fef3c7" />
        {[38, 126].map((x) => (
          <g key={x}>
            <circle cx={x} cy="66" r="12" fill="#1e293b" />
            <circle cx={x} cy="66" r="5" fill="#cbd5e1" />
          </g>
        ))}
      </g>
    </g>
  );
}

function Pin({ at, scale }: { at: [number, number]; scale: number }) {
  return (
    <g transform={`translate(${at[0]} ${at[1]}) scale(${scale})`}>
      <path d="M12 30C18 22 24 16 24 11a12 12 0 1 0-24 0c0 5 6 11 12 19Z" fill="var(--primary)" />
      <circle cx="12" cy="12" r="4.2" fill="#ffffff" />
    </g>
  );
}

const FAR = 'color-mix(in oklab, var(--primary) 22%, var(--background))';
const NEAR = 'color-mix(in oklab, var(--primary) 38%, var(--background))';

/** The road from one place to the other (boards TransferGuest and TransferGuestDesktop). */
export function TransferRoad({ wide }: { wide: boolean }) {
  return (
    <>
      <svg
        viewBox="0 0 390 128"
        aria-hidden="true"
        className={cn('block h-auto w-full', wide && 'sm:hidden')}
      >
        <path d="M0 70c50-46 90-46 140-8 50-52 110-56 150-14 34-26 66-28 100-8v110H0z" fill={FAR} />
        <path d="M0 92c70-34 150-26 210-6 60-22 120-24 180-4v70H0z" fill={NEAR} />
        <path
          d="M-20 104C70 60 130 132 200 98S320 60 420 96"
          fill="none"
          stroke="#0f172a"
          strokeWidth="38"
        />
        <path
          d="M-20 104C70 60 130 132 200 98S320 60 420 96"
          fill="none"
          stroke="#ffffff"
          strokeWidth="2.5"
          strokeDasharray="12 12"
        />
        <circle cx="200" cy="98" r="9" fill="#ffffff" stroke="#0f172a" strokeWidth="4" />
        <Pin at={[335, 36]} scale={1.42} />
        <Van at={[24, 24]} scale={0.65} />
      </svg>
      {wide && (
        <svg viewBox="0 0 1280 230" aria-hidden="true" className="hidden h-auto w-full sm:block">
          <path
            d="M0 96c120-76 230-78 340-14 130-96 280-92 380-8 120-66 260-70 350 0 70-34 140-40 210-22v180H0z"
            fill={FAR}
          />
          <path
            d="M0 142c170-58 330-46 480-12 180-46 360-40 520-6 100-22 190-22 280-4v112H0z"
            fill={NEAR}
          />
          <path
            d="M-20 160C180 70 380 200 640 148S1060 70 1300 142"
            fill="none"
            stroke="#0f172a"
            strokeWidth="62"
          />
          <path
            d="M-20 160C180 70 380 200 640 148S1060 70 1300 142"
            fill="none"
            stroke="#ffffff"
            strokeWidth="4"
            strokeDasharray="26 24"
          />
          <circle cx="640" cy="148" r="13" fill="#ffffff" stroke="#0f172a" strokeWidth="5" />
          <Pin at={[1104, 37]} scale={2.17} />
          <Van at={[116, 20]} scale={1.225} />
        </svg>
      )}
    </>
  );
}
