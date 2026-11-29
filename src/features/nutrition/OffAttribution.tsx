import { useTranslation } from 'react-i18next'

import { ATTRIBUTION_URL } from '@/lib/off'

/**
 * Open Food Facts is ODbL, which requires the source to be named and linked
 * wherever its data is shown (GOAL.md §4, §8): on add-food, and on every screen
 * that shows values a scanned product brought with it. One quiet mono line.
 */
export function OffAttribution({ className = 'mt-8' }: { className?: string }) {
  const { t } = useTranslation()
  return (
    <p className={`${className} font-mono text-2xs text-ink-faint`}>
      {t('pages.food.scan.attribution')}{' '}
      {/* `inline-flex min-h-11` per §5.2: the hit area grows to 44px, the text
          and its underline stay exactly where they were. */}
      <a
        href={ATTRIBUTION_URL}
        target="_blank"
        rel="noreferrer"
        className="inline-flex min-h-11 items-center text-accent underline decoration-1 underline-offset-2"
      >
        {ATTRIBUTION_URL.replace('https://', '')}
      </a>
    </p>
  )
}
