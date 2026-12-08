# Kodingin

Kodingin adalah asisten belajar programming berbasis AI yang membantumu
memahami konsep, logika, dan struktur kode melalui pembelajaran interaktif.
**Pahami Kodenya, Kuasai Logikanya.**

## Mulai menggunakan

1. Pasang extension Kodingin.
2. Klik ikon Kodingin di Activity Bar.
3. Pilih **Atur API key Gemini** dan masukkan key dari
   [Google AI Studio](https://aistudio.google.com/apikey). Key diperiksa lalu
   disimpan di VS Code SecretStorage, bukan di settings atau file proyek.
   Ikon tautan pada input key juga membuka halaman Google AI Studio.
4. Buka file kode dan blok fungsi atau beberapa baris.
5. Gunakan view **Tanya Mentor** di sidebar Kodingin untuk berdiskusi tanpa memilih kode.
   View **Beranda** tetap berisi tindakan untuk memahami, memeriksa logika, dan berlatih dari kode.
   Tombol ikon diskusi di toolbar editor juga membuka pertanyaan tentang kode
   yang sedang dipilih. Untuk diagnostic error (garis merah), buka menu Quick
   Fix pada error lalu pilih **Tanyakan error ini ke Kodingin**.

Tidak perlu menjalankan server Python atau backend terpisah.
Seluruh panel Kodingin—Beranda, chat Mentor, hasil, dan blok kode—mengikuti
warna latar, teks, input, dan border tema VS Code aktif dengan aksen hijau lime.
Logo extension dua warna lime-putih dengan latar transparan.
Jawaban penjelasan muncul kalimat demi kalimat, sedangkan chat Mentor
ditampilkan langsung saat Gemini mengirimkannya. Animasi menghormati preferensi
reduced motion.
Penjelasan kode diakhiri satu kuis pilihan ganda. Jika Kodingin mendeteksi bug
yang jelas, kuis dilewati dan diganti petunjuk agar kamu bisa mencoba
memperbaikinya sendiri.

## Ringkasan konteks proyek

Di panel Kodingin, pilih **Pilih file & buat ringkasan**. Pilih maksimal
8 file (maksimal 32.000 karakter gabungan); Kodingin meminta konfirmasi
sebelum mengirim isi pilihan langsung ke Gemini. File sumber tidak disimpan
Kodingin. Ringkasan hasil ditampilkan sebagai pratinjau yang dapat diedit
sebelum disimpan lokal di workspace.

Ringkasan yang tersimpan digunakan sebagai konteks pada permintaan fitur
Kodingin. Kamu bisa memperbarui dari pilihan file baru, mengedit ringkasan,
atau menghapusnya kapan saja. File `.env`, kredensial, file biner, serta folder
dependency dan build dikecualikan dari pilihan.
Ringkasan ini disimpan bersama data workspace VS Code; pertimbangkan ini saat
menggunakan workspace yang disinkronkan atau dibagikan.

## Fitur panel kode

Code block pada hasil dan chat memiliki tombol **Salin kode** serta
**Tanya tentang kode ini**. Kode yang dipilih untuk pertanyaan dikirim sebagai
konteks ke Gemini, dan tidak disimpan sebagai pesan terpisah. Percakapan chat
yang lengkap diolah menjadi catatan belajar setelah persetujuan. Catatan dapat
dilihat melalui ikon buku di Tanya Mentor dan dikelola dengan pencarian, edit,
pin, atau hapus. Percakapan sumber baru dihapus setelah catatan berhasil
disimpan; sesi yang belum lengkap atau gagal tetap dipertahankan untuk dicoba
kembali.

Pada Tanya Mentor, klik tombol **+** untuk melampirkan maksimal 3 file teks
UTF-8 (64 KB per file). Nama file ditampilkan sebagai chip dan lampiran dapat
dilepas sebelum mengirim. Kodingin meminta konfirmasi sebelum isi file dikirim
langsung ke Google Gemini. Isi file tidak disimpan di riwayat; hanya pesan chat
dan nama file yang disimpan.

## API key dan privasi

Setiap pengguna menggunakan API key Gemini miliknya sendiri. Kodingin
mengirim permintaan langsung dari extension ke Google Gemini; tidak ada server
Kodingin perantara. Potongan kode yang dianalisis dan pesan chat dikirim ke
Google untuk menghasilkan jawaban. Jangan kirim kode rahasia atau kredensial.
File proyek yang kamu pilih juga dikirim ke Google Gemini hanya saat membuat
atau memperbarui ringkasan konteks.

Pembuatan catatan mengirim percakapan dan konteks kode yang masih tersedia ke
Google Gemini setelah pengguna memberi persetujuan. Isi lampiran file tidak
ikut dirangkum. Catatan dan sesi yang belum selesai disimpan lokal dalam
`workspaceState` VS Code.

Kelola key melalui Command Palette:

- **Kodingin: Atur API key Gemini** — tambah atau ganti key.
- **Kodingin: Hapus API key Gemini** — hapus key dari penyimpanan VS Code.

## Pengujian extension

Dari folder `vscode-extension`, jalankan `npm test` untuk mengompilasi TypeScript
dan menjalankan tes regresi chat serta catatan belajar. Tes mencakup migrasi dan
pemulihan sesi, pembuatan catatan, persetujuan, retensi/retry saat Gemini atau
penyimpanan gagal, penanganan percakapan tidak lengkap, dan pengelolaan catatan.
Tes tidak memerlukan API key Gemini atau koneksi ke layanan AI.
