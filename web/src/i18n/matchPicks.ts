// matchPicks strings. `en` is the shape; `id` must have the same keys (tsc checks it).
const en = {
  title: 'AI guesses — pick one if right',
  by: { text: 'transcript', vision: 'picture', claude: 'Claude' },
}

const id: typeof en = {
  title: 'Tebakan AI — pilih kalau benar',
  by: { text: 'transkrip', vision: 'gambar', claude: 'Claude' },
}

export default { en, id }
