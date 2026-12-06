// settings strings. `en` is the shape; `id` must have the same keys (tsc checks it).
const en = {
  title: 'Settings',
  saved: 'Settings saved',
  limitsSaved: 'Seller link limits saved',
  limitInvalid: (platform: string) => `${platform}: enter a whole number of 1 or more, or leave it empty for no limit`,
  pc: {
    title: 'This PC',
    gpu: (name: string) => `GPU: ${name}`,
    noGpu: 'GPU not found (nvidia-smi)',
    ollamaOk: (n: number) => `Ollama running (${n} model${n === 1 ? '' : 's'})`,
    ollamaDown: (url: string) => `Ollama not reachable at ${url}. Run “ollama serve”.`,
  },
  phone: {
    title: 'Open on your phone',
    sub: 'Phone and PC on the same Wi-Fi.',
    install: 'iPhone: Safari → Share → Add to Home Screen. Android: Chrome menu → Add to Home screen.',
  },
  folders: {
    title: 'Folders',
    sub: 'Set MEDIA_ROOT in the .env file at the repo root, then restart the server.',
    names: { media_root: 'Media root', input: 'Input', output: 'Output', work: 'Work' } as Record<string, string>,
  },
  models: {
    title: 'AI models',
    sub: 'All run locally. Changes apply to new edits.',
    llm: 'Language model (Ollama)',
    whisper: 'Speech-to-text (Whisper)',
    detector: 'Product detector',
    similarity: 'Photo matcher',
  },
  limits: {
    title: 'Seller links per video',
    sub: 'The most seller links one video can carry in its upload report. Leave a field empty for no limit.',
    noLimit: 'No limit',
    save: 'Save limits',
  },
  telegram: {
    title: 'Telegram bot',
    sub: 'Coming soon: send a video to the bot and get the edit back. Settings are saved now.',
    token: 'Bot token',
    tokenSaved: 'saved',
    tokenKeep: '•••••••• (leave empty to keep)',
    tokenFrom: 'from @BotFather',
    chatId: 'Your chat ID',
  },
  notify: {
    title: 'Notifications',
    sub: 'A pop-up shows in the app whenever a task finishes: an edit done, failed or waiting for its product, a redo note read, a product added, a cover title ready.',
    subSystem: 'Switch on to also get a system notification while this tab is in the background.',
    blockedToast: 'The browser blocked notifications. Allow them in the site settings (lock icon in the address bar).',
    unsupported:
      'System notifications only work when the dashboard is opened on this PC at http://localhost:8000 (browsers block them on LAN addresses). In-app pop-ups work everywhere.',
    blocked: 'Blocked by the browser: allow notifications for this site (lock icon in the address bar), then switch on.',
    test: 'Send a test',
    testHint: 'Shows up within a few seconds (switch to another tab first to test the system one).',
    toggle: 'System notifications',
  },
}

const id: typeof en = {
  title: 'Pengaturan',
  saved: 'Pengaturan tersimpan',
  limitsSaved: 'Batas link seller tersimpan',
  limitInvalid: (platform: string) => `${platform}: isi angka bulat minimal 1, atau kosongkan kalau tanpa batas`,
  pc: {
    title: 'PC ini',
    gpu: (name: string) => `GPU: ${name}`,
    noGpu: 'GPU tidak ditemukan (nvidia-smi)',
    ollamaOk: (n: number) => `Ollama jalan (${n} model)`,
    ollamaDown: (url: string) => `Ollama tidak bisa dihubungi di ${url}. Jalankan “ollama serve”.`,
  },
  phone: {
    title: 'Buka di HP',
    sub: 'HP dan PC di Wi-Fi yang sama.',
    install: 'iPhone: Safari → Bagikan → Tambah ke Layar Utama. Android: menu Chrome → Tambahkan ke Layar utama.',
  },
  folders: {
    title: 'Folder',
    sub: 'Atur MEDIA_ROOT di file .env di root repo, lalu restart server.',
    names: { media_root: 'Folder media', input: 'Folder input', output: 'Folder output', work: 'Folder kerja' },
  },
  models: {
    title: 'Model AI',
    sub: 'Semua jalan lokal. Perubahan berlaku untuk edit baru.',
    llm: 'Model bahasa (Ollama)',
    whisper: 'Suara ke teks (Whisper)',
    detector: 'Pendeteksi produk',
    similarity: 'Pencocok foto',
  },
  limits: {
    title: 'Link seller per video',
    sub: 'Jumlah maksimal link seller di laporan upload satu video. Kosongkan kalau tanpa batas.',
    noLimit: 'Tanpa batas',
    save: 'Simpan batas',
  },
  telegram: {
    title: 'Bot Telegram',
    sub: 'Segera hadir: kirim video ke bot, hasil edit dikirim balik. Pengaturan sudah bisa disimpan.',
    token: 'Token bot',
    tokenSaved: 'tersimpan',
    tokenKeep: '•••••••• (kosongkan untuk tetap)',
    tokenFrom: 'dari @BotFather',
    chatId: 'Chat ID kamu',
  },
  notify: {
    title: 'Notifikasi',
    sub: 'Pop-up muncul di aplikasi tiap kali tugas selesai: edit selesai, gagal atau menunggu produknya, catatan redo terbaca, produk ditambah, judul cover siap.',
    subSystem: 'Aktifkan untuk juga dapat notifikasi sistem saat tab ini di latar belakang.',
    blockedToast: 'Browser memblokir notifikasi. Izinkan di pengaturan situs (ikon gembok di address bar).',
    unsupported:
      'Notifikasi sistem cuma jalan kalau dashboard dibuka di PC ini lewat http://localhost:8000 (browser memblokirnya di alamat LAN). Pop-up di aplikasi jalan di mana saja.',
    blocked: 'Diblokir browser: izinkan notifikasi untuk situs ini (ikon gembok di address bar), lalu aktifkan.',
    test: 'Kirim tes',
    testHint: 'Muncul dalam beberapa detik (pindah ke tab lain dulu untuk tes notifikasi sistem).',
    toggle: 'Notifikasi sistem',
  },
}

export default { en, id }
