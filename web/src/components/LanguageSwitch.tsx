import { Segmented } from '@/components/Segmented'
import { LANG_NAME, LANGS, type Lang } from '@/lib/i18n'

/** English / Bahasa Indonesia, each named in its own language. */
export function LanguageSwitch({ value, onChange, label, className }: { value: Lang; onChange: (l: Lang) => void; label: string; className?: string }) {
  return <Segmented value={value} onChange={onChange} label={label} className={className} options={LANGS.map((l) => ({ value: l, label: LANG_NAME[l], lang: l }))} />
}
