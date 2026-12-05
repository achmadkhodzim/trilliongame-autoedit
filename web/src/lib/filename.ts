/** The download file name's stem, folded as the server does (backend/app/filenames.py):
 * accents dropped, lowercase, a-z0-9 only, at most 40 characters. */
export function foldFileName(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 40)
}
