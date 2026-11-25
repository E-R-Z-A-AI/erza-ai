import { cx } from './ui.tsx';

export function BrandMark({ brand, name, className }: { brand?: string | null; name: string; className?: string }) {
  const base = 'inline-flex size-5 shrink-0 items-center justify-center rounded-box text-ink';
  if (brand) {
    return (
      <span aria-hidden data-brand={brand} className={cx(base, className)}>
        <span className="size-3.5 bg-current" style={{ maskImage: `url(/brands/${brand}.svg)`, WebkitMaskImage: `url(/brands/${brand}.svg)`, maskSize: 'contain', WebkitMaskSize: 'contain', maskRepeat: 'no-repeat', WebkitMaskRepeat: 'no-repeat', maskPosition: 'center', WebkitMaskPosition: 'center' }} />
      </span>
    );
  }
  return <span aria-hidden data-brand="monogram" className={cx(base, 'bg-sunk text-label font-semibold text-muted', className)}>{name.trim().charAt(0).toUpperCase()}</span>;
}
