// The product mark and the pill it sits in. Kept apart from the shell so that pages without the command centre can use them.
import type { ReactNode } from 'react';
import { APP_NAME } from '../../config';
import { Mark } from '../Brand';

/** The mark of the whole product (components/Brand.tsx), for the round badges and pills of the command centre. */
export function Logo({ size = 22 }: { size?: number }) {
  return <Mark size={size} />;
}

/**
 * Glass search pill at the top left: the product mark, then whatever search the page offers.
 * It never clips: search results hang below it. `tight`: on small screens the name gives way to the search box.
 */
export function EarthBar({ children, tight }: { children?: ReactNode; tight?: boolean }) {
  return (
    <div className="float-card !rounded-full !overflow-visible flex items-center h-12 pl-3 pr-1.5 gap-2 min-w-0">
      <a href="#/" className="flex items-center gap-2 pr-1 flex-none rounded-full focus-visible:outline-2" title="Back to the PYRASENSE overview">
        <span className="w-8 h-8 rounded-full grid place-items-center bg-s2 border border-line"><Logo size={21} /></span>
        <span className={`font-semibold tracking-[0.02em] text-[14px] hidden ${tight ? 'lg:inline' : 'sm:inline'}`}>{APP_NAME}</span>
      </a>
      {children && <span className={`w-px h-6 bg-white/10 flex-none hidden ${tight ? 'lg:block' : 'sm:block'}`} />}
      {children}
    </div>
  );
}
