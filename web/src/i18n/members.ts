// members strings. `en` is the shape; `id` must have the same keys (tsc checks it).
const en = {
  title: 'Members',
  sub: 'Who can log in, and what they can do',
  username: 'Username',
  name: 'Name',
  role: 'Role',
  active: 'Active',
  you: 'you',
  roleOf: (user: string) => `Role of ${user}`,
  isActive: (user: string) => `${user} is active`,
  resetPassword: 'Reset password',
  newPasswordAsk: (user: string) => `New password for ${user} (at least 8 characters)`,
  passwordChanged: (user: string) => `Password changed for ${user}`,
  add: 'Add member',
  added: (user: string) => `Added ${user}`,
  password: 'Password',
  passwordHint: 'Password (at least 8 characters)',
}

const id: typeof en = {
  title: 'Anggota',
  sub: 'Siapa yang bisa masuk, dan apa yang bisa mereka lakukan',
  username: 'Username',
  name: 'Nama',
  role: 'Peran',
  active: 'Aktif',
  you: 'kamu',
  roleOf: (user: string) => `Peran ${user}`,
  isActive: (user: string) => `${user} aktif`,
  resetPassword: 'Reset password',
  newPasswordAsk: (user: string) => `Password baru untuk ${user} (minimal 8 karakter)`,
  passwordChanged: (user: string) => `Password ${user} sudah diganti`,
  add: 'Tambah anggota',
  added: (user: string) => `${user} ditambahkan`,
  password: 'Password',
  passwordHint: 'Password (minimal 8 karakter)',
}

export default { en, id }
