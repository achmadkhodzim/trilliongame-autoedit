// takes strings. `en` is the shape; `id` must have the same keys (tsc checks it).
const en = {
  title: 'My takes',
  sub: 'Upload a take and follow its edit',
  account: 'Account',
  noAccount: 'No account',
  uploadVideos: 'Upload videos',
  fromDevice: ' from this device (or drop here)',
  pickAccountFirst: 'Pick an account first',
  uploading: (pct: number) => `Uploading… ${pct}%`,
  uploaded: (n: number) => `Uploaded ${n} video${n === 1 ? '' : 's'}`,
  uploadFailed: (msg: string) => `Upload failed: ${msg}`,
  noTakes: 'No takes yet',
  state: {
    waiting: 'Waiting',
    editing: 'Editing',
    done: 'Done',
    ready: 'Ready to upload',
    posted: 'Posted',
    failed: 'Failed',
  },
}

const id: typeof en = {
  title: 'Take saya',
  sub: 'Upload take dan pantau editnya',
  account: 'Akun',
  noAccount: 'Tanpa akun',
  uploadVideos: 'Upload video',
  fromDevice: ' dari perangkat ini (atau taruh di sini)',
  pickAccountFirst: 'Pilih akun dulu',
  uploading: (pct: number) => `Mengupload… ${pct}%`,
  uploaded: (n: number) => `${n} video diupload`,
  uploadFailed: (msg: string) => `Upload gagal: ${msg}`,
  noTakes: 'Belum ada take',
  state: {
    waiting: 'Menunggu',
    editing: 'Sedang diedit',
    done: 'Selesai',
    ready: 'Siap diupload',
    posted: 'Sudah diposting',
    failed: 'Gagal',
  },
}

export default { en, id }
