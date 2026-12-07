// Pipeline step names, keyed by the step id the server reports.
const en = {
  match: 'Matching product',
  guess: 'Naming product',
  probe: 'Reading video',
  transcribe: 'Transcribing',
  trim: 'Cutting silences',
  retakes: 'Removing retakes',
  detect: 'Finding product',
  hook: 'Picking hook',
  edl: 'Planning edit',
  review: 'Reviewing cut',
  captions: 'Captions',
  render: 'Rendering',
  thumbnails: 'Thumbnails',
  cover: 'Cover',
  social: 'Post captions',
}

const id: typeof en = {
  match: 'Mencocokkan produk',
  guess: 'Menamai produk',
  probe: 'Membaca video',
  transcribe: 'Transkripsi',
  trim: 'Memotong jeda',
  retakes: 'Membuang retake',
  detect: 'Mencari produk',
  hook: 'Memilih hook',
  edl: 'Menyusun edit',
  review: 'Mengecek potongan',
  captions: 'Caption',
  render: 'Render',
  thumbnails: 'Thumbnail',
  cover: 'Cover',
  social: 'Caption posting',
}

export default { en, id }
